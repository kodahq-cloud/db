package mysqlmeta

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"math"
	"testing"
)

func buildPointWKB(bo binary.ByteOrder, x, y float64) []byte {
	buf := make([]byte, 21)
	if bo == binary.BigEndian {
		buf[0] = 0
	} else {
		buf[0] = 1
	}
	bo.PutUint32(buf[1:5], 1)
	bo.PutUint64(buf[5:13], math.Float64bits(x))
	bo.PutUint64(buf[13:21], math.Float64bits(y))
	return buf
}

func buildLineStringWKB(bo binary.ByteOrder, pts [][2]float64) []byte {
	buf := make([]byte, 9+len(pts)*16)
	if bo == binary.BigEndian {
		buf[0] = 0
	} else {
		buf[0] = 1
	}
	bo.PutUint32(buf[1:5], 2)
	bo.PutUint32(buf[5:9], uint32(len(pts)))
	pos := 9
	for _, p := range pts {
		bo.PutUint64(buf[pos:pos+8], math.Float64bits(p[0]))
		bo.PutUint64(buf[pos+8:pos+16], math.Float64bits(p[1]))
		pos += 16
	}
	return buf
}

func buildPolygonWKB(bo binary.ByteOrder, rings [][][2]float64) []byte {
	var buf bytes.Buffer
	if bo == binary.BigEndian {
		buf.WriteByte(0)
	} else {
		buf.WriteByte(1)
	}
	var tmp [8]byte
	bo.PutUint32(tmp[:4], 3)
	buf.Write(tmp[:4])
	bo.PutUint32(tmp[:4], uint32(len(rings)))
	buf.Write(tmp[:4])
	for _, ring := range rings {
		bo.PutUint32(tmp[:4], uint32(len(ring)))
		buf.Write(tmp[:4])
		for _, p := range ring {
			bo.PutUint64(tmp[:8], math.Float64bits(p[0]))
			buf.Write(tmp[:8])
			bo.PutUint64(tmp[:8], math.Float64bits(p[1]))
			buf.Write(tmp[:8])
		}
	}
	return buf.Bytes()
}

func wrapSRID(srid uint32, wkb []byte) []byte {
	out := make([]byte, 4+len(wkb))
	binary.LittleEndian.PutUint32(out[:4], srid)
	copy(out[4:], wkb)
	return out
}

func TestFormatSpatialRead_PointLinePolygon_LEAndBE(t *testing.T) {
	for _, tc := range []struct {
		name string
		bo   binary.ByteOrder
	}{
		{"LittleEndian", binary.LittleEndian},
		{"BigEndian", binary.BigEndian},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pt := wrapSRID(0, buildPointWKB(tc.bo, 106.8, -6.2))
			if got, ok := FormatRead("POINT", pt); !ok || got != "POINT(106.8 -6.2)" {
				t.Errorf("POINT SRID=0: got (%v, %v), want POINT(106.8 -6.2)", got, ok)
			}

			pt4326 := wrapSRID(4326, buildPointWKB(tc.bo, 1, 2))
			if got, ok := FormatRead("geometry", pt4326); !ok || got != "SRID=4326;POINT(1 2)" {
				t.Errorf("POINT SRID=4326: got (%v, %v), want SRID=4326;POINT(1 2)", got, ok)
			}

			line := wrapSRID(0, buildLineStringWKB(tc.bo, [][2]float64{{0, 0}, {1, 1}, {2, 0}}))
			if got, ok := FormatRead("linestring", line); !ok || got != "LINESTRING(0 0, 1 1, 2 0)" {
				t.Errorf("LINESTRING: got (%v, %v)", got, ok)
			}

			poly := wrapSRID(4326, buildPolygonWKB(tc.bo, [][][2]float64{
				{{0, 0}, {4, 0}, {4, 4}, {0, 4}, {0, 0}},
			}))
			wantPoly := "SRID=4326;POLYGON((0 0, 4 0, 4 4, 0 4, 0 0))"
			if got, ok := FormatRead("polygon", poly); !ok || got != wantPoly {
				t.Errorf("POLYGON: got (%v, %v), want %q", got, ok, wantPoly)
			}
		})
	}
}

func TestFormatSpatialRead_Collections(t *testing.T) {
	bo := binary.LittleEndian
	var mp bytes.Buffer
	mp.WriteByte(1)
	var u32 [4]byte
	bo.PutUint32(u32[:], 4)
	mp.Write(u32[:])
	bo.PutUint32(u32[:], 2)
	mp.Write(u32[:])
	mp.Write(buildPointWKB(bo, 1, 2))
	mp.Write(buildPointWKB(bo, 3, 4))

	if got := FormatSpatialRead(wrapSRID(0, mp.Bytes())); got != "MULTIPOINT((1 2), (3 4))" {
		t.Errorf("MULTIPOINT = %q", got)
	}

	var gc bytes.Buffer
	gc.WriteByte(1)
	bo.PutUint32(u32[:], 7)
	gc.Write(u32[:])
	bo.PutUint32(u32[:], 2)
	gc.Write(u32[:])
	gc.Write(buildPointWKB(bo, 5, 6))
	gc.Write(buildLineStringWKB(bo, [][2]float64{{0, 0}, {1, 1}}))

	if got := FormatSpatialRead(wrapSRID(3857, gc.Bytes())); got != "SRID=3857;GEOMETRYCOLLECTION(POINT(5 6), LINESTRING(0 0, 1 1))" {
		t.Errorf("GEOMETRYCOLLECTION = %q", got)
	}
}

func TestFormatSpatialRead_CorruptFallbackToHex(t *testing.T) {
	cases := [][]byte{
		nil,
		{0x01, 0x02, 0x03},                                     // too short
		{0x00, 0x00, 0x00, 0x00, 0x09, 0x01, 0x00, 0x00, 0x00}, // invalid byte order 0x09
		{0x00, 0x00, 0x00, 0x00, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00}, // truncated point
		{0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff}, // huge count
	}
	for _, b := range cases {
		got, ok := FormatRead("geometry", b)
		if !ok {
			t.Fatalf("expected ok=true for spatial fallback")
		}
		want := "0x" + hex.EncodeToString(b)
		if got != want {
			t.Errorf("corrupt %x: got %q, want %q", b, got, want)
		}
	}
}

func TestFormatVectorRead(t *testing.T) {
	buf := make([]byte, 12)
	binary.LittleEndian.PutUint32(buf[0:4], math.Float32bits(0.5))
	binary.LittleEndian.PutUint32(buf[4:8], math.Float32bits(-1.25))
	binary.LittleEndian.PutUint32(buf[8:12], math.Float32bits(3))

	got, ok := FormatRead("VECTOR", buf)
	if !ok || got != "[0.5, -1.25, 3]" {
		t.Errorf("FormatRead(VECTOR) = (%v, %v), want [0.5, -1.25, 3]", got, ok)
	}

	// Non-multiple of 4 bytes falls back to hex
	bad := []byte{0x01, 0x02, 0x03}
	if got, ok := FormatRead("vector", bad); !ok || got != "0x010203" {
		t.Errorf("FormatRead(vector, bad) = (%v, %v), want 0x010203", got, ok)
	}
}

func TestConvertForWrite_SpatialAndVector(t *testing.T) {
	got, err := ConvertForWrite("point", "SRID=4326;POINT(106.8 -6.2)")
	if err != nil {
		t.Fatal(err)
	}
	sw, ok := got.(SpatialWKT)
	if !ok || sw.SRID != 4326 || sw.WKT != "POINT(106.8 -6.2)" {
		t.Errorf("got %#v", got)
	}

	gotHex, err := ConvertForWrite("geometry", "0x0102")
	if err != nil || !bytes.Equal(gotHex.([]byte), []byte{0x01, 0x02}) {
		t.Errorf("spatial hex failed: %v, %v", gotHex, err)
	}

	if _, err := ConvertForWrite("point", "not-a-wkt"); err == nil {
		t.Error("expected error for invalid WKT")
	}

	vGot, err := ConvertForWrite("vector", "[0.1, 0.2, -3]")
	if err != nil {
		t.Fatal(err)
	}
	vt, ok := vGot.(VectorText)
	if !ok || vt.Text != "[0.1, 0.2, -3]" {
		t.Errorf("got %#v", vGot)
	}

	if _, err := ConvertForWrite("vector", "[]"); err == nil {
		t.Error("expected error for empty vector")
	}
}
