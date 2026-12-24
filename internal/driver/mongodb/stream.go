package mongodb

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

const streamBatchSize = int32(1000)

// StreamQuery implements driver.RowStreamer for MongoDB, streaming documents
// from a cursor in batches of 1000 without loading the entire collection into RAM.
func (m *MongoDBDriver) StreamQuery(ctx context.Context, req driver.QueryRequest, onRow func(cols []driver.ColumnMeta, row []any) error) error {
	dbName := m.targetDatabase(req.Database)
	cur, cancel, ok, err := m.openStreamCursor(ctx, dbName, req)
	if cancel != nil {
		defer cancel()
	}
	if err != nil {
		return err
	}
	if !ok {
		res, execErr := m.Execute(ctx, req)
		if execErr != nil {
			return execErr
		}
		for _, row := range res.Rows {
			if cbErr := onRow(res.Columns, row); cbErr != nil {
				return cbErr
			}
		}
		return nil
	}
	defer cur.Close(ctx)

	return streamCursorRows(ctx, cur, onRow)
}

// StreamExtJSON implements driver.ExtJSONStreamer, streaming raw Extended JSON v2
// documents directly from bson.Raw without flattening through bsonValueToCleanValue.
func (m *MongoDBDriver) StreamExtJSON(ctx context.Context, req driver.QueryRequest, canonical bool, onDoc func(rawExtJSON []byte) error) error {
	dbName := m.targetDatabase(req.Database)
	cur, cancel, ok, err := m.openStreamCursor(ctx, dbName, req)
	if cancel != nil {
		defer cancel()
	}
	if err != nil {
		return err
	}
	if !ok {
		res, execErr := m.Execute(ctx, req)
		if execErr != nil {
			return execErr
		}
		for _, row := range res.Rows {
			doc := make(bson.M, len(res.Columns))
			for i, c := range res.Columns {
				if i < len(row) {
					doc[c.Name] = row[i]
				}
			}
			raw, mErr := bson.MarshalExtJSON(doc, canonical, false)
			if mErr != nil {
				return mErr
			}
			if cbErr := onDoc(raw); cbErr != nil {
				return cbErr
			}
		}
		return nil
	}
	defer cur.Close(ctx)

	for cur.Next(ctx) {
		rawExt, mErr := marshalRawExtJSON(cur.Current, canonical)
		if mErr != nil {
			return mErr
		}
		if cbErr := onDoc(rawExt); cbErr != nil {
			return cbErr
		}
	}
	return cur.Err()
}

func marshalRawExtJSON(raw bson.Raw, canonical bool) ([]byte, error) {
	return bson.MarshalExtJSON(raw, canonical, false)
}

func streamCursorRows(ctx context.Context, cur *mongo.Cursor, onRow func(cols []driver.ColumnMeta, row []any) error) error {
	const sampleCap = 200
	sampleDocs := make([]bson.M, 0, sampleCap)
	var cols []driver.ColumnMeta

	for cur.Next(ctx) {
		var doc bson.M
		if err := cur.Decode(&doc); err != nil {
			return err
		}
		if cols == nil {
			sampleDocs = append(sampleDocs, doc)
			if len(sampleDocs) < sampleCap {
				continue
			}
			cols = buildColumnsFromDocs(sampleDocs)
			for _, sd := range sampleDocs {
				if err := onRow(cols, docToRow(sd, cols)); err != nil {
					return err
				}
			}
			sampleDocs = nil
			continue
		}
		if err := onRow(cols, docToRow(doc, cols)); err != nil {
			return err
		}
	}
	if err := cur.Err(); err != nil {
		return err
	}
	if cols == nil && len(sampleDocs) > 0 {
		cols = buildColumnsFromDocs(sampleDocs)
		for _, sd := range sampleDocs {
			if err := onRow(cols, docToRow(sd, cols)); err != nil {
				return err
			}
		}
	}
	return nil
}

func buildColumnsFromDocs(docs []bson.M) []driver.ColumnMeta {
	colTypes := make(map[string]map[string]int)
	hasID := false
	for _, doc := range docs {
		for k, v := range doc {
			if k == "_id" {
				hasID = true
			}
			if _, ok := colTypes[k]; !ok {
				colTypes[k] = make(map[string]int)
			}
			t := inferBsonType(v)
			if t != "null" {
				colTypes[k][t]++
			}
		}
	}

	colNames := make([]string, 0, len(colTypes))
	for k := range colTypes {
		if k == "_id" {
			continue
		}
		colNames = append(colNames, k)
	}
	sort.Strings(colNames)
	if hasID {
		colNames = append([]string{"_id"}, colNames...)
	}

	cols := make([]driver.ColumnMeta, len(colNames))
	for i, name := range colNames {
		hist := colTypes[name]
		dtype := "null"
		if len(hist) == 1 {
			for t := range hist {
				dtype = t
			}
		} else if len(hist) > 1 {
			dtype = "mixed"
		}
		cols[i] = driver.ColumnMeta{
			Name:         name,
			DataType:     dtype,
			RawType:      rawTypeFromBson(dtype),
			IsNullable:   name != "_id",
			IsPrimaryKey: name == "_id",
		}
	}
	return cols
}

func docToRow(doc bson.M, cols []driver.ColumnMeta) []any {
	row := make([]any, len(cols))
	for i, col := range cols {
		val, exists := doc[col.Name]
		if !exists || val == nil {
			row[i] = nil
		} else {
			row[i] = bsonValueToCleanValue(val)
		}
	}
	return row
}

func (m *MongoDBDriver) openStreamCursor(ctx context.Context, dbName string, req driver.QueryRequest) (*mongo.Cursor, context.CancelFunc, bool, error) {
	stmts := splitMongoShellStatements(req.SQL)
	if len(stmts) != 1 {
		return nil, nil, false, nil
	}
	parsed, err := parseMongoStatement(stmts[0])
	if err != nil || parsed.kind != stmtCollMethod || len(parsed.calls) == 0 {
		return nil, nil, false, nil
	}

	coll := m.client.Database(dbName).Collection(parsed.target)
	primary := parsed.calls[0]
	method := strings.ToLower(primary.name)
	args := splitTopLevelArgs(primary.argsRaw)

	switch method {
	case "find":
		filter := any(bson.M{})
		if len(args) >= 1 && strings.TrimSpace(args[0]) != "" {
			doc, err := unmarshalExtJSONDoc(args[0])
			if err != nil {
				return nil, nil, false, fmt.Errorf("invalid filter in find: %w", err)
			}
			filter = doc
		}
		var projection any
		if len(args) >= 2 && strings.TrimSpace(args[1]) != "" {
			proj, err := unmarshalExtJSONDoc(args[1])
			if err != nil {
				return nil, nil, false, fmt.Errorf("invalid projection in find: %w", err)
			}
			projection = proj
		}

		findOpts := options.Find().SetBatchSize(streamBatchSize)
		var cancelFn context.CancelFunc
		if req.Limit > 0 {
			findOpts.SetLimit(int64(req.Limit))
		}
		if req.Offset > 0 {
			findOpts.SetSkip(int64(req.Offset))
		}
		if projection != nil {
			findOpts.SetProjection(projection)
		}

		for _, ch := range parsed.calls[1:] {
			cName := strings.ToLower(ch.name)
			cArgs := splitTopLevelArgs(ch.argsRaw)
			switch cName {
			case "sort":
				if len(cArgs) >= 1 {
					d, err := unmarshalExtJSONDoc(cArgs[0])
					if err != nil {
						return nil, cancelFn, false, fmt.Errorf("invalid sort document: %w", err)
					}
					findOpts.SetSort(d)
				}
			case "skip":
				if len(cArgs) >= 1 {
					if v, err := strconv.ParseInt(strings.TrimSpace(cArgs[0]), 10, 64); err == nil && v >= 0 {
						findOpts.SetSkip(v)
					}
				}
			case "limit":
				if len(cArgs) >= 1 {
					if v, err := strconv.ParseInt(strings.TrimSpace(cArgs[0]), 10, 64); err == nil && v > 0 {
						findOpts.SetLimit(v)
					}
				}
			case "projection":
				if len(cArgs) >= 1 {
					d, err := unmarshalExtJSONDoc(cArgs[0])
					if err != nil {
						return nil, cancelFn, false, fmt.Errorf("invalid projection document: %w", err)
					}
					findOpts.SetProjection(d)
				}
			case "hint":
				if len(cArgs) >= 1 {
					rawHint := strings.TrimSpace(cArgs[0])
					if strings.HasPrefix(rawHint, "{") {
						if d, err := unmarshalExtJSONDoc(rawHint); err == nil {
							findOpts.SetHint(d)
						}
					} else {
						findOpts.SetHint(stripSingleOrDoubleQuotes(rawHint))
					}
				}
			case "collation":
				if len(cArgs) >= 1 {
					if d, err := unmarshalExtJSONDoc(cArgs[0]); err == nil {
						b, _ := bson.Marshal(d)
						var col options.Collation
						if bson.Unmarshal(b, &col) == nil {
							findOpts.SetCollation(&col)
						}
					}
				}
			case "maxtimems":
				if len(cArgs) >= 1 {
					if v, err := strconv.ParseInt(strings.TrimSpace(cArgs[0]), 10, 64); err == nil && v > 0 {
						if cancelFn != nil {
							cancelFn()
						}
						ctx, cancelFn = context.WithTimeout(ctx, time.Duration(v)*time.Millisecond)
					}
				}
			case "count", "size", "explain":
				return nil, cancelFn, false, nil
			}
		}

		cur, err := coll.Find(ctx, filter, findOpts)
		if err != nil {
			return nil, cancelFn, false, err
		}
		return cur, cancelFn, true, nil

	case "aggregate":
		if len(args) < 1 {
			return nil, nil, false, fmt.Errorf("aggregate requires a pipeline array")
		}
		pipeline, err := unmarshalExtJSONArray(args[0])
		if err != nil {
			return nil, nil, false, fmt.Errorf("invalid pipeline in aggregate: %w", err)
		}
		for _, ch := range parsed.calls[1:] {
			if strings.ToLower(ch.name) == "explain" {
				return nil, nil, false, nil
			}
		}
		aggOpts := options.Aggregate().SetAllowDiskUse(true).SetBatchSize(streamBatchSize)
		cur, err := coll.Aggregate(ctx, pipeline, aggOpts)
		if err != nil {
			return nil, nil, false, err
		}
		return cur, nil, true, nil

	default:
		return nil, nil, false, nil
	}
}
