package mysqlmeta

import (
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
)

const maxWKBDepth = 8

// SpatialWKT represents a parsed WKT geometry with an optional SRID for parameterized SQL writes.
type SpatialWKT struct {
	SRID uint32
	WKT  string
}

// VectorText represents a parsed vector literal (e.g. "[0.1, 0.2]") for parameterized SQL writes.
type VectorText struct {
	Text string
}

// IsSpatialType reports whether typeName is a MySQL/MariaDB spatial/GIS column type.
func IsSpatialType(typeName string) bool {
	switch strings.ToUpper(strings.TrimSpace(typeName)) {
	case "GEOMETRY", "POINT", "LINESTRING", "POLYGON",
		"MULTIPOINT", "MULTILINESTRING", "MULTIPOLYGON", "GEOMETRYCOLLECTION":
		return true
	}
	return false
}

// IsVectorType reports whether typeName is a MySQL 9.0 / MariaDB 11.7 VECTOR column type.
func IsVectorType(typeName string) bool {
	return strings.ToUpper(strings.TrimSpace(typeName)) == "VECTOR"
}

// FormatSpatialRead formats MySQL/MariaDB internal spatial bytes (4-byte LE SRID + WKB)
// as human-readable WKT (with "SRID=<n>;" prefix when SRID != 0), falling back to "0x<hex>"
// if the bytes cannot be decoded.
func FormatSpatialRead(b []byte) string {
	if len(b) == 0 {
		return "0x"
	}
	srid, wkt, ok := DecodeMySQLGeometry(b)
	if !ok {
		return "0x" + hex.EncodeToString(b)
	}
	if srid != 0 {
		return fmt.Sprintf("SRID=%d;%s", srid, wkt)
	}
	return wkt
}

// FormatVectorRead formats little-endian IEEE-754 float32 VECTOR bytes as "[f1, f2, ...]",
// falling back to "0x<hex>" if the byte length is not a positive multiple of 4 or contains NaN/Inf.
func FormatVectorRead(b []byte) string {
	if len(b) == 0 || len(b)%4 != 0 {
		return "0x" + hex.EncodeToString(b)
	}
	n := len(b) / 4
	var sb strings.Builder
	sb.WriteByte('[')
	for i := 0; i < n; i++ {
		if i > 0 {
			sb.WriteString(", ")
		}
		bits := binary.LittleEndian.Uint32(b[i*4 : i*4+4])
		f := float64(math.Float32frombits(bits))
		if math.IsNaN(f) || math.IsInf(f, 0) {
			return "0x" + hex.EncodeToString(b)
		}
		sb.WriteString(strconv.FormatFloat(f, 'g', -1, 32))
	}
	sb.WriteByte(']')
	return sb.String()
}

// DecodeMySQLGeometry decodes MySQL/MariaDB's wire geometry format:
// 4-byte little-endian SRID followed by standard WKB.
func DecodeMySQLGeometry(b []byte) (srid uint32, wkt string, ok bool) {
	if len(b) < 9 {
		return 0, "", false
	}
	srid = binary.LittleEndian.Uint32(b[:4])
	wkb := b[4:]
	wkt, consumed, ok := decodeWKB(wkb, 0)
	if !ok || consumed != len(wkb) {
		return 0, "", false
	}
	return srid, wkt, true
}

func decodeWKB(data []byte, depth int) (wkt string, consumed int, ok bool) {
	if depth > maxWKBDepth || len(data) < 5 {
		return "", 0, false
	}
	var bo binary.ByteOrder
	switch data[0] {
	case 0:
		bo = binary.BigEndian
	case 1:
		bo = binary.LittleEndian
	default:
		return "", 0, false
	}
	geomType := bo.Uint32(data[1:5])
	pos := 5

	switch geomType {
	case 1: // Point
		if len(data)-pos < 16 {
			return "", 0, false
		}
		x := math.Float64frombits(bo.Uint64(data[pos : pos+8]))
		y := math.Float64frombits(bo.Uint64(data[pos+8 : pos+16]))
		if math.IsNaN(x) || math.IsInf(x, 0) || math.IsNaN(y) || math.IsInf(y, 0) {
			return "", 0, false
		}
		return fmt.Sprintf("POINT(%s %s)", formatCoord(x), formatCoord(y)), pos + 16, true

	case 2: // LineString
		coords, n, ok := readPointSeq(data[pos:], bo)
		if !ok {
			return "", 0, false
		}
		if len(coords) == 0 {
			return "LINESTRING EMPTY", pos + n, true
		}
		return "LINESTRING(" + coords + ")", pos + n, true

	case 3: // Polygon
		if len(data)-pos < 4 {
			return "", 0, false
		}
		numRings := bo.Uint32(data[pos : pos+4])
		pos += 4
		if uint64(numRings)*4 > uint64(len(data)-pos) {
			return "", 0, false
		}
		if numRings == 0 {
			return "POLYGON EMPTY", pos, true
		}
		rings := make([]string, 0, numRings)
		for i := uint32(0); i < numRings; i++ {
			coords, n, ok := readPointSeq(data[pos:], bo)
			if !ok {
				return "", 0, false
			}
			pos += n
			rings = append(rings, "("+coords+")")
		}
		return "POLYGON(" + strings.Join(rings, ", ") + ")", pos, true

	case 4: // MultiPoint
		return decodeWKBCollection(data, pos, bo, depth, "MULTIPOINT", 1, func(sub string) string {
			// Strip leading "POINT" so MULTIPOINT((x1 y1), (x2 y2)) is emitted.
			return strings.TrimPrefix(sub, "POINT")
		})

	case 5: // MultiLineString
		return decodeWKBCollection(data, pos, bo, depth, "MULTILINESTRING", 2, func(sub string) string {
			return strings.TrimPrefix(sub, "LINESTRING")
		})

	case 6: // MultiPolygon
		return decodeWKBCollection(data, pos, bo, depth, "MULTIPOLYGON", 3, func(sub string) string {
			return strings.TrimPrefix(sub, "POLYGON")
		})

	case 7: // GeometryCollection
		return decodeWKBCollection(data, pos, bo, depth, "GEOMETRYCOLLECTION", 0, func(sub string) string {
			return sub
		})

	default:
		return "", 0, false
	}
}

func decodeWKBCollection(
	data []byte,
	pos int,
	bo binary.ByteOrder,
	depth int,
	name string,
	expectedSubType uint32,
	transform func(string) string,
) (string, int, bool) {
	if len(data)-pos < 4 {
		return "", 0, false
	}
	numGeoms := bo.Uint32(data[pos : pos+4])
	pos += 4
	if uint64(numGeoms)*5 > uint64(len(data)-pos) {
		return "", 0, false
	}
	if numGeoms == 0 {
		return name + " EMPTY", pos, true
	}
	parts := make([]string, 0, numGeoms)
	for i := uint32(0); i < numGeoms; i++ {
		if expectedSubType != 0 && len(data)-pos >= 5 {
			var subBO binary.ByteOrder
			switch data[pos] {
			case 0:
				subBO = binary.BigEndian
			case 1:
				subBO = binary.LittleEndian
			default:
				return "", 0, false
			}
			if subBO.Uint32(data[pos+1:pos+5]) != expectedSubType {
				return "", 0, false
			}
		}
		sub, n, ok := decodeWKB(data[pos:], depth+1)
		if !ok {
			return "", 0, false
		}
		pos += n
		parts = append(parts, transform(sub))
	}
	return name + "(" + strings.Join(parts, ", ") + ")", pos, true
}

func readPointSeq(data []byte, bo binary.ByteOrder) (string, int, bool) {
	if len(data) < 4 {
		return "", 0, false
	}
	numPoints := bo.Uint32(data[:4])
	pos := 4
	if uint64(numPoints)*16 > uint64(len(data)-pos) {
		return "", 0, false
	}
	if numPoints == 0 {
		return "", pos, true
	}
	var sb strings.Builder
	for i := uint32(0); i < numPoints; i++ {
		if i > 0 {
			sb.WriteString(", ")
		}
		x := math.Float64frombits(bo.Uint64(data[pos : pos+8]))
		y := math.Float64frombits(bo.Uint64(data[pos+8 : pos+16]))
		if math.IsNaN(x) || math.IsInf(x, 0) || math.IsNaN(y) || math.IsInf(y, 0) {
			return "", 0, false
		}
		sb.WriteString(formatCoord(x))
		sb.WriteByte(' ')
		sb.WriteString(formatCoord(y))
		pos += 16
	}
	return sb.String(), pos, true
}

func formatCoord(f float64) string {
	if f == 0 {
		return "0"
	}
	return strconv.FormatFloat(f, 'g', -1, 64)
}

// ParseSpatialWKT parses a WKT string with optional "SRID=<n>;" prefix.
func ParseSpatialWKT(s string) (SpatialWKT, error) {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return SpatialWKT{}, fmt.Errorf("spatial value cannot be empty")
	}
	var srid uint32
	wkt := trimmed
	if len(trimmed) >= 5 && strings.EqualFold(trimmed[:5], "SRID=") {
		semi := strings.IndexByte(trimmed, ';')
		if semi < 0 {
			return SpatialWKT{}, fmt.Errorf("spatial value %q with SRID= must include ';' before WKT", s)
		}
		n, err := strconv.ParseUint(strings.TrimSpace(trimmed[5:semi]), 10, 32)
		if err != nil {
			return SpatialWKT{}, fmt.Errorf("invalid SRID in %q: %w", s, err)
		}
		srid = uint32(n)
		wkt = strings.TrimSpace(trimmed[semi+1:])
	}
	if !looksLikeWKT(wkt) {
		return SpatialWKT{}, fmt.Errorf("spatial value %q must be WKT (e.g. POINT(1 2)) or 0x hex", s)
	}
	return SpatialWKT{SRID: srid, WKT: wkt}, nil
}

func looksLikeWKT(wkt string) bool {
	upper := strings.ToUpper(wkt)
	prefixes := []string{
		"POINT", "LINESTRING", "POLYGON",
		"MULTIPOINT", "MULTILINESTRING", "MULTIPOLYGON",
		"GEOMETRYCOLLECTION",
	}
	for _, p := range prefixes {
		if strings.HasPrefix(upper, p) {
			rest := strings.TrimSpace(upper[len(p):])
			if strings.HasPrefix(rest, "(") || rest == "EMPTY" {
				return true
			}
		}
	}
	return false
}

// ParseVectorValue normalizes a vector input (JSON float array string or Go slice) into VectorText.
func ParseVectorValue(v any) (VectorText, error) {
	var floats []float64
	switch val := v.(type) {
	case string:
		s := strings.TrimSpace(val)
		if err := json.Unmarshal([]byte(s), &floats); err != nil {
			return VectorText{}, fmt.Errorf("vector value %q must be a JSON float array (e.g. [0.1, 0.2]) or 0x hex: %w", val, err)
		}
	case []float32:
		floats = make([]float64, len(val))
		for i, f := range val {
			floats[i] = float64(f)
		}
	case []float64:
		floats = val
	case []any:
		raw, err := json.Marshal(val)
		if err != nil {
			return VectorText{}, fmt.Errorf("invalid vector slice: %w", err)
		}
		if err := json.Unmarshal(raw, &floats); err != nil {
			return VectorText{}, fmt.Errorf("vector array must contain only numbers: %w", err)
		}
	default:
		return VectorText{}, fmt.Errorf("unsupported vector value type %T", v)
	}
	if len(floats) == 0 {
		return VectorText{}, fmt.Errorf("vector value cannot be empty")
	}
	var sb strings.Builder
	sb.WriteByte('[')
	for i, f := range floats {
		if math.IsNaN(f) || math.IsInf(f, 0) {
			return VectorText{}, fmt.Errorf("vector value cannot contain NaN or Inf")
		}
		if i > 0 {
			sb.WriteString(", ")
		}
		sb.WriteString(strconv.FormatFloat(f, 'g', -1, 32))
	}
	sb.WriteByte(']')
	return VectorText{Text: sb.String()}, nil
}
