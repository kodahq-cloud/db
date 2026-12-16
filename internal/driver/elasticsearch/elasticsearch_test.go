package elasticsearch

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/kodahq-cloud/db/internal/driver"
)

func TestElasticsearchDriverLifecycleAndQueries(t *testing.T) {
	var lastAuth, lastPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lastAuth = r.Header.Get("Authorization")
		lastPath = r.URL.Path
		w.Header().Set("Content-Type", "application/json")

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/":
			_, _ = w.Write([]byte(`{"name":"es-node","cluster_name":"test"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/_cat/indices":
			_, _ = w.Write([]byte(`[
				{"index":"articles","docs.count":"120","store.size":"45kb","health":"green","status":"open"},
				{"index":".kibana_1","docs.count":"5","store.size":"10kb","health":"green","status":"open"}
			]`))
		case r.Method == http.MethodGet && r.URL.Path == "/articles/_mapping":
			_, _ = w.Write([]byte(`{
				"articles": {
					"mappings": {
						"properties": {
							"title": {"type": "text"},
							"embedding": {"type": "dense_vector", "dims": 768, "similarity": "cosine"}
						}
					}
				}
			}`))
		case r.Method == http.MethodPost && r.URL.Path == "/articles/_search":
			_, _ = w.Write([]byte(`{
				"hits": {
					"hits": [
						{"_id": "doc-1", "_score": 0.92, "_source": {"title": "Vector DB", "embedding": [0.1, 0.2, 0.3]}}
					]
				}
			}`))
		case r.Method == http.MethodPost && r.URL.Path == "/articles/_count":
			_, _ = w.Write([]byte(`{"count": 120}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "elastic", "changeme", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	if err := drv.Ping(ctx); err != nil {
		t.Fatalf("Ping: %v", err)
	}
	if !strings.HasPrefix(lastAuth, "Basic ") {
		t.Fatalf("expected Basic auth header, got %q", lastAuth)
	}

	objs, err := drv.ListObjects(ctx, "default", "default")
	if err != nil || len(objs) != 1 || objs[0].Name != "articles" || objs[0].RowEstimate != 120 {
		t.Fatalf("unexpected ListObjects (system indices should be filtered): %+v, err=%v", objs, err)
	}

	st, err := drv.GetTableStructure(ctx, "default", "default", "articles")
	if err != nil {
		t.Fatalf("GetTableStructure: %v", err)
	}
	foundVec := false
	for _, col := range st.Columns {
		if col.Name == "embedding" && col.DataType == "dense_vector(768, cosine)" && col.RawType == "vector" {
			foundVec = true
		}
	}
	if !foundVec {
		t.Fatalf("expected dense_vector(768, cosine) column, got %+v", st.Columns)
	}

	// Pseudo-SQL SELECT *
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT * FROM articles WHERE title = 'Vector' LIMIT 10`})
	if err != nil || len(res.Rows) != 1 || !res.IsEditable {
		t.Fatalf("unexpected SELECT result: %+v, err=%v", res, err)
	}

	// Kibana HTTP kNN search
	knnRes, err := drv.Execute(ctx, driver.QueryRequest{
		SQL: "POST /articles/_search\n" + `{"knn":{"field":"embedding","query_vector":[0.1,0.2,0.3],"k":5}}`,
	})
	if err != nil || !strings.HasSuffix(lastPath, "/articles/_search") || len(knnRes.Rows) != 1 {
		t.Fatalf("unexpected kNN result: %+v, err=%v", knnRes, err)
	}

	// Pseudo-SQL COUNT
	cntRes, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT COUNT(*) FROM articles`})
	if err != nil || len(cntRes.Rows) != 1 {
		t.Fatalf("Execute COUNT: %+v, err=%v", cntRes, err)
	}
	if got, _ := json.Marshal(cntRes.Rows[0][0]); string(got) != "120" {
		t.Fatalf("expected count 120, got %s", got)
	}
}

func TestElasticsearchAdvancedQueriesAndBulk(t *testing.T) {
	var bulkBody string
	var bulkContentType string
	var lastSearchBody map[string]any
	isOpenSearch := false

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/":
			if isOpenSearch {
				_, _ = w.Write([]byte(`{"name":"os-node","version":{"number":"2.11.0","distribution":"opensearch"}}`))
			} else {
				_, _ = w.Write([]byte(`{"name":"es-node","version":{"number":"8.12.0"}}`))
			}
		case r.Method == http.MethodGet && r.URL.Path == "/logs-2026.11.23/_mapping":
			_, _ = w.Write([]byte(`{
				"logs-2026.11.23": {
					"mappings": {
						"properties": {
							"status": {"type": "text", "fields": {"keyword": {"type": "keyword"}}},
							"views": {"type": "long"},
							"vec": {"type": "knn_vector", "dimension": 3, "method": {"space_type": "l2"}}
						}
					}
				}
			}`))
		case r.Method == http.MethodPost && r.URL.Path == "/logs-2026.11.23/_search":
			_ = json.NewDecoder(r.Body).Decode(&lastSearchBody)
			if _, hasAggs := lastSearchBody["aggs"]; hasAggs {
				_, _ = w.Write([]byte(`{
					"hits": {"total": {"value": 100}, "hits": []},
					"aggregations": {"by_status": {"buckets": [{"key": "ok", "doc_count": 100}]}}
				}`))
				return
			}
			_, _ = w.Write([]byte(`{
				"hits": {
					"total": {"value": 250, "relation": "eq"},
					"hits": [
						{"_id": "1", "_score": 1.0, "_source": {"status": "ok", "views": 9007199254740993}}
					]
				}
			}`))
		case r.Method == http.MethodPost && r.URL.Path == "/logs-2026.11.23/_bulk":
			bulkContentType = r.Header.Get("Content-Type")
			buf := new(strings.Builder)
			b := make([]byte, 4096)
			for {
				n, err := r.Body.Read(b)
				if n > 0 {
					buf.Write(b[:n])
				}
				if err != nil {
					break
				}
			}
			bulkBody = buf.String()
			_, _ = w.Write([]byte(`{"took":5,"errors":false,"items":[{"index":{"_id":"1","status":201}},{"delete":{"_id":"2","status":200}}]}`))
		case r.Method == http.MethodPost && r.URL.Path == "/_plugins/_sql":
			_, _ = w.Write([]byte(`{
				"schema": [{"name": "status", "type": "keyword"}],
				"datarows": [["ok"]]
			}`))
		case r.Method == http.MethodPost && r.URL.Path == "/_query":
			_, _ = w.Write([]byte(`{
				"columns": [{"name": "status", "type": "keyword"}, {"name": "cnt", "type": "long"}],
				"values": [["ok", 42]]
			}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	ver, err := drv.ServerVersion(ctx)
	if err != nil || !strings.Contains(ver, "8.12.0") {
		t.Fatalf("unexpected ServerVersion: %q, err=%v", ver, err)
	}

	// Dotted index name + complex WHERE + keyword sort fallback + int64 precision + HasMore
	res, err := drv.Execute(ctx, driver.QueryRequest{
		SQL: `SELECT status, views FROM "logs-2026.11.23" WHERE status != 'err' AND views >= 10 ORDER BY status DESC LIMIT 1`,
	})
	if err != nil {
		t.Fatalf("Execute on dotted index failed: %v", err)
	}
	if !res.HasMore {
		t.Fatalf("expected HasMore=true, got HasMore=%v", res.HasMore)
	}
	if len(res.Rows) != 1 || res.Rows[0][1] != "9007199254740993" {
		t.Fatalf("expected int64 precision preserved as string above 2^53-1, got %#v", res.Rows)
	}

	// Aggregations with size: 0 (empty hits.hits) must return tabular aggregation bucket rows
	aggRes, err := drv.Execute(ctx, driver.QueryRequest{
		SQL: "POST /logs-2026.11.23/_search\n" + `{"size":0,"aggs":{"by_status":{"terms":{"field":"status.keyword"}}}}`,
	})
	if err != nil || len(aggRes.Rows) != 1 || len(aggRes.Columns) < 3 {
		t.Fatalf("expected tabular aggregation bucket rows when hits is empty, got %+v, err=%v", aggRes, err)
	}

	// Bulk ApplyChanges with NDJSON
	affected, err := drv.ApplyChanges(ctx, "default", "default", "logs-2026.11.23", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"_id": "1", "status": "ok"}},
		{Type: "delete", PrimaryKey: map[string]any{"_id": "2"}},
	})
	if err != nil || affected != 2 {
		t.Fatalf("ApplyChanges bulk failed: affected=%d, err=%v", affected, err)
	}
	if bulkContentType != "application/x-ndjson" || !strings.HasSuffix(bulkBody, "\n") {
		t.Fatalf("expected application/x-ndjson with trailing newline, got content-type=%q body=%q", bulkContentType, bulkBody)
	}

	// OpenSearch knn_vector mapping & /_plugins/_sql fallback
	isOpenSearch = true
	drv.distro = ""
	if _, err := drv.ServerVersion(ctx); err != nil {
		t.Fatalf("ServerVersion OpenSearch: %v", err)
	}
	st, err := drv.GetTableStructure(ctx, "default", "default", "logs-2026.11.23")
	if err != nil {
		t.Fatalf("GetTableStructure: %v", err)
	}
	foundKNN := false
	for _, col := range st.Columns {
		if col.Name == "vec" && col.RawType == "vector" && strings.Contains(col.DataType, "(3, l2)") {
			foundKNN = true
		}
	}
	if !foundKNN {
		t.Fatalf("expected OpenSearch knn_vector column, got %+v", st.Columns)
	}
	osSQLRes, err := drv.Execute(ctx, driver.QueryRequest{
		SQL: `SELECT status FROM "logs-2026.11.23" GROUP BY status`,
	})
	if err != nil || len(osSQLRes.Rows) != 1 || osSQLRes.Rows[0][0] != "ok" {
		t.Fatalf("expected OpenSearch /_plugins/_sql fallback to succeed, got %+v, err=%v", osSQLRes, err)
	}

	// ES|QL piped query support (FROM ... | STATS ... | LIMIT ...)
	esqlRes, err := drv.Execute(ctx, driver.QueryRequest{
		SQL: `FROM logs-2026.11.23 | STATS cnt = COUNT(*) BY status | LIMIT 10`,
	})
	if err != nil || len(esqlRes.Columns) != 2 || len(esqlRes.Rows) != 1 || esqlRes.Rows[0][1] != int64(42) {
		t.Fatalf("expected ES|QL query result, got %+v, err=%v", esqlRes, err)
	}
}

func TestElasticsearchDeepPaginationAndAuthModes(t *testing.T) {
	var seenAuth []string
	var seenHost string
	var pitCreated, pitDeleted, searchAfterUsed bool

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenAuth = append(seenAuth, r.Header.Get("Authorization"))
		seenHost = r.Host
		w.Header().Set("Content-Type", "application/json")

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/":
			_, _ = w.Write([]byte(`{"name":"es-node","version":{"number":"8.15.0"}}`))
		case r.Method == http.MethodPost && r.URL.Path == "/big_idx/_pit":
			pitCreated = true
			_, _ = w.Write([]byte(`{"id":"pit-123"}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/_pit":
			pitDeleted = true
			_, _ = w.Write([]byte(`{"succeeded":true}`))
		case r.Method == http.MethodPost && r.URL.Path == "/_search":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			if _, hasSA := body["search_after"]; hasSA {
				searchAfterUsed = true
				_, _ = w.Write([]byte(`{
					"hits":{"hits":[{"_id":"doc-10051","_source":{"title":"Deep Doc"}}]}
				}`))
			} else {
				_, _ = w.Write([]byte(`{
					"hits":{"hits":[{"_id":"doc-step","sort":[10050]}]}
				}`))
			}
		case r.Method == http.MethodGet && r.URL.Path == "/big_idx/_mapping":
			_, _ = w.Write([]byte(`{"big_idx":{"mappings":{"properties":{"title":{"type":"text"}}}}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/_cat/indices":
			_, _ = w.Write([]byte(`[{"index":"big_idx","health":"green","docs.count":"20000"}]`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	ctx := context.Background()

	// 1. API Key auth + Host header override (SSH tunnel)
	apiDrv, err := NewElasticsearchDriver(srv.URL, "__apikey__", "id123:secret456", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver apikey: %v", err)
	}
	apiDrv.SetHostHeader("es.internal.example.com")
	if _, err := apiDrv.Execute(ctx, driver.QueryRequest{SQL: `GET /_cat/indices?format=json`}); err != nil {
		t.Fatalf("cat indices failed: %v", err)
	}
	_ = apiDrv.Close()
	if seenHost != "es.internal.example.com" {
		t.Fatalf("expected Host header override es.internal.example.com, got %q", seenHost)
	}
	if len(seenAuth) == 0 || !strings.HasPrefix(seenAuth[0], "ApiKey ") {
		t.Fatalf("expected ApiKey auth header, got %v", seenAuth)
	}

	// 2. Bearer token auth + Deep Pagination (offset > 10000 via PIT + search_after)
	bearerDrv, err := NewElasticsearchDriver(srv.URL, "__bearer__", "my-jwt-token", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver bearer: %v", err)
	}
	defer bearerDrv.Close()
	res, err := bearerDrv.Execute(ctx, driver.QueryRequest{
		SQL:    `SELECT * FROM big_idx`,
		Offset: 10050,
		Limit:  10,
	})
	if err != nil {
		t.Fatalf("Deep pagination failed: %v", err)
	}
	if !pitCreated || !pitDeleted || !searchAfterUsed {
		t.Fatalf("expected PIT lifecycle + search_after, got pitCreated=%v pitDeleted=%v searchAfterUsed=%v", pitCreated, pitDeleted, searchAfterUsed)
	}
	if len(res.Rows) != 1 || res.Rows[0][0] != "doc-10051" {
		t.Fatalf("unexpected deep pagination result: %+v", res.Rows)
	}
}

func TestElasticsearchUnsafePathRejected(t *testing.T) {
	drv, err := NewElasticsearchDriver("http://127.0.0.1:9200", "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	for _, p := range []string{"/../_cluster/health", "/idx/%2e%2e/_search", `/idx\foo`} {
		if _, _, err := drv.doRequest(context.Background(), "GET", p, nil); err == nil {
			t.Errorf("expected doRequest to reject unsafe path %q", p)
		}
	}
}

func TestParseESFieldValuePreservesLargeInt64(t *testing.T) {
	objVal := parseESFieldValue(`{"id":9007199254740993,"nested":{"neg":-9007199254740995}}`)
	objMap, ok := objVal.(map[string]any)
	if !ok {
		t.Fatalf("expected map[string]any, got %T", objVal)
	}
	if num, ok := objMap["id"].(json.Number); !ok || num.String() != "9007199254740993" {
		t.Fatalf("expected json.Number 9007199254740993, got %T (%v)", objMap["id"], objMap["id"])
	}
	rawObj, err := json.Marshal(objVal)
	if err != nil {
		t.Fatalf("json.Marshal(objVal): %v", err)
	}
	if !strings.Contains(string(rawObj), "9007199254740993") || !strings.Contains(string(rawObj), "-9007199254740995") {
		t.Fatalf("int64 precision lost after marshal: %s", rawObj)
	}

	arrVal := parseESFieldValue(`[9007199254740993, 42]`)
	arrSlice, ok := arrVal.([]any)
	if !ok || len(arrSlice) != 2 {
		t.Fatalf("expected []any of len 2, got %T (%v)", arrVal, arrVal)
	}
	if num, ok := arrSlice[0].(json.Number); !ok || num.String() != "9007199254740993" {
		t.Fatalf("expected json.Number 9007199254740993, got %T (%v)", arrSlice[0], arrSlice[0])
	}

	// Trailing garbage should not be parsed as JSON
	trailing := `{"a":1} trailing`
	if got := parseESFieldValue(trailing); got != trailing {
		t.Fatalf("expected trailing garbage string to remain string, got %T (%v)", got, got)
	}
}

func TestElasticsearchApplyChangesMissingDocErrors(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/items/_update/missing-update":
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"type":"document_missing_exception","reason":"[missing-update]: document missing"}}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/items/_doc/missing-delete-404":
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"_index":"items","_id":"missing-delete-404","result":"not_found"}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/items/_doc/missing-delete-200":
			_, _ = w.Write([]byte(`{"_index":"items","_id":"missing-delete-200","result":"not_found"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/items/_bulk":
			// Elasticsearch returns errors:false when a bulk delete hits a missing doc (status 404, result not_found)
			_, _ = w.Write([]byte(`{
				"took": 4,
				"errors": false,
				"items": [
					{"index": {"_id": "1", "status": 201, "result": "created"}},
					{"delete": {"_id": "missing-bulk", "status": 404, "result": "not_found"}}
				]
			}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()
	ctx := context.Background()

	// Single-doc update 404
	if affected, err := drv.ApplyChanges(ctx, "default", "default", "items", []driver.RowChange{
		{Type: "update", PrimaryKey: map[string]any{"_id": "missing-update"}, Changes: map[string]any{"name": "x"}},
	}); err == nil || affected != 0 {
		t.Fatalf("expected error on missing single-doc update, got affected=%d err=%v", affected, err)
	}

	// Single-doc delete 404
	if affected, err := drv.ApplyChanges(ctx, "default", "default", "items", []driver.RowChange{
		{Type: "delete", PrimaryKey: map[string]any{"_id": "missing-delete-404"}},
	}); err == nil || affected != 0 {
		t.Fatalf("expected error on missing single-doc delete (404), got affected=%d err=%v", affected, err)
	}

	// Single-doc delete 200 with result=not_found
	if affected, err := drv.ApplyChanges(ctx, "default", "default", "items", []driver.RowChange{
		{Type: "delete", PrimaryKey: map[string]any{"_id": "missing-delete-200"}},
	}); err == nil || affected != 0 {
		t.Fatalf("expected error on missing single-doc delete (result=not_found), got affected=%d err=%v", affected, err)
	}

	// Bulk delete 404 with errors:false
	affected, err := drv.ApplyChanges(ctx, "default", "default", "items", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"_id": "1", "name": "ok"}},
		{Type: "delete", PrimaryKey: map[string]any{"_id": "missing-bulk"}},
	})
	if err == nil || affected != 1 {
		t.Fatalf("expected bulk error with affected=1 on missing doc delete, got affected=%d err=%v", affected, err)
	}

	// Bulk delete with empty _id must error rather than silently skip
	if _, err := drv.ApplyChanges(ctx, "default", "default", "items", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"_id": "1", "name": "ok"}},
		{Type: "delete", PrimaryKey: map[string]any{}},
	}); err == nil {
		t.Fatalf("expected error on bulk delete with empty _id")
	}
}

func TestElasticsearchStreamQueryPITAndScrollFallback(t *testing.T) {
	// 1. Elasticsearch PIT + search_after streaming
	var pitCreated, pitDeleted bool
	var searchBodies []map[string]any

	esSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/events/_pit":
			if r.URL.Query().Get("keep_alive") != "2m" {
				t.Errorf("expected keep_alive=2m, got %q", r.URL.RawQuery)
			}
			pitCreated = true
			_, _ = w.Write([]byte(`{"id":"pit-stream-1"}`))
		case r.Method == http.MethodDelete && r.URL.Path == "/_pit":
			pitDeleted = true
			_, _ = w.Write([]byte(`{"succeeded":true}`))
		case r.Method == http.MethodPost && r.URL.Path == "/_search":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			searchBodies = append(searchBodies, body)
			if _, hasSA := body["search_after"]; !hasSA {
				// Return full batch? No, let's test Limit=2 or full page; wait: defaultStreamBatchSize is 1000,
				// so let's verify search_after is used when 1000 hits are returned OR let's return 1000 hits on page 1 and 1 hit on page 2.
				hits := make([]map[string]any, 1000)
				for i := range hits {
					hits[i] = map[string]any{
						"_id":     "id-" + string(rune('a'+i%26)),
						"sort":    []any{i + 1},
						"_source": map[string]any{"msg": "p1"},
					}
				}
				_ = json.NewEncoder(w).Encode(map[string]any{
					"hits": map[string]any{"hits": hits},
				})
			} else {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"hits": map[string]any{
						"hits": []map[string]any{
							{"_id": "id-last", "sort": []any{1001}, "_source": map[string]any{"msg": "p2"}},
						},
					},
				})
			}
		case r.Method == http.MethodGet && r.URL.Path == "/events/_mapping":
			_, _ = w.Write([]byte(`{"events":{"mappings":{"properties":{"msg":{"type":"text"}}}}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer esSrv.Close()

	esDrv, err := NewElasticsearchDriver(esSrv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer esDrv.Close()

	var streamedCount int
	var lastRowMsg any
	err = esDrv.StreamQuery(context.Background(), driver.QueryRequest{
		SQL: `SELECT msg FROM events`,
	}, func(cols []driver.ColumnMeta, row []any) error {
		streamedCount++
		lastRowMsg = row[0]
		return nil
	})
	if err != nil {
		t.Fatalf("StreamQuery PIT failed: %v", err)
	}
	if !pitCreated || !pitDeleted {
		t.Fatalf("expected PIT create and delete, got pitCreated=%v pitDeleted=%v", pitCreated, pitDeleted)
	}
	if len(searchBodies) != 2 {
		t.Fatalf("expected 2 PIT search pages, got %d", len(searchBodies))
	}
	if _, hasSA := searchBodies[1]["search_after"]; !hasSA {
		t.Fatalf("expected second page to use search_after, got %+v", searchBodies[1])
	}
	if streamedCount != 1001 || lastRowMsg != "p2" {
		t.Fatalf("expected 1001 streamed rows ending with p2, got count=%d last=%v", streamedCount, lastRowMsg)
	}

	// 2. Scroll fallback when PIT is unsupported (404 / OpenSearch)
	var scrollInit, scrollNext, scrollDeleted bool
	scrollSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/legacy/_pit":
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":"no handler found for uri [/legacy/_pit]"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/legacy/_search":
			if r.URL.Query().Get("scroll") != "2m" {
				t.Errorf("expected scroll=2m, got %q", r.URL.RawQuery)
			}
			scrollInit = true
			hits := make([]map[string]any, 1000)
			for i := range hits {
				hits[i] = map[string]any{"_id": "s1", "_source": map[string]any{"v": i}}
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"_scroll_id": "scroll-abc",
				"hits":       map[string]any{"hits": hits},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/_search/scroll":
			scrollNext = true
			_ = json.NewEncoder(w).Encode(map[string]any{
				"_scroll_id": "scroll-abc",
				"hits": map[string]any{
					"hits": []map[string]any{{"_id": "s2", "_source": map[string]any{"v": 9999}}},
				},
			})
		case r.Method == http.MethodDelete && r.URL.Path == "/_search/scroll":
			scrollDeleted = true
			_, _ = w.Write([]byte(`{"succeeded":true}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer scrollSrv.Close()

	scrollDrv, err := NewElasticsearchDriver(scrollSrv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver scroll: %v", err)
	}
	defer scrollDrv.Close()

	scrollCount := 0
	err = scrollDrv.StreamQuery(context.Background(), driver.QueryRequest{
		SQL: `SELECT v FROM legacy`,
	}, func(cols []driver.ColumnMeta, row []any) error {
		scrollCount++
		return nil
	})
	if err != nil {
		t.Fatalf("StreamQuery scroll fallback failed: %v", err)
	}
	if !scrollInit || !scrollNext || !scrollDeleted {
		t.Fatalf("expected scroll lifecycle, got init=%v next=%v deleted=%v", scrollInit, scrollNext, scrollDeleted)
	}
	if scrollCount != 1001 {
		t.Fatalf("expected 1001 streamed rows via scroll, got %d", scrollCount)
	}
}

func TestElasticsearchWhereKeywordSubfieldRewrite(t *testing.T) {
	var capturedBodies []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/orders/_mapping":
			_, _ = w.Write([]byte(`{
				"orders": {
					"mappings": {
						"properties": {
							"status": {"type": "text", "fields": {"keyword": {"type": "keyword"}}},
							"title": {"type": "text"},
							"region": {"type": "keyword"}
						}
					}
				}
			}`))
		case r.Method == http.MethodPost && r.URL.Path == "/orders/_search":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			capturedBodies = append(capturedBodies, body)
			_, _ = w.Write([]byte(`{"hits":{"hits":[]}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	queries := []string{
		`SELECT * FROM orders WHERE status = 'shipped'`,
		`SELECT * FROM orders WHERE status != 'cancelled'`,
		`SELECT * FROM orders WHERE status IN ('pending', 'shipped')`,
		`SELECT * FROM orders WHERE status.keyword = 'shipped' AND title = 'hello' AND region = 'us-east'`,
	}
	for _, q := range queries {
		if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: q}); err != nil {
			t.Fatalf("Execute(%q) failed: %v", q, err)
		}
	}

	if len(capturedBodies) != 4 {
		t.Fatalf("expected 4 search requests, got %d", len(capturedBodies))
	}

	raw0, _ := json.Marshal(capturedBodies[0]["query"])
	if !strings.Contains(string(raw0), `"status.keyword":"shipped"`) {
		t.Fatalf("expected = to rewrite status to status.keyword, got %s", raw0)
	}

	raw1, _ := json.Marshal(capturedBodies[1]["query"])
	if !strings.Contains(string(raw1), `"must_not":[{"match":{"status.keyword":"cancelled"}}]`) {
		t.Fatalf("expected != to rewrite status to status.keyword, got %s", raw1)
	}

	raw2, _ := json.Marshal(capturedBodies[2]["query"])
	if !strings.Contains(string(raw2), `"status.keyword":"pending"`) || !strings.Contains(string(raw2), `"status.keyword":"shipped"`) {
		t.Fatalf("expected IN to rewrite status to status.keyword, got %s", raw2)
	}

	raw3, _ := json.Marshal(capturedBodies[3]["query"])
	if strings.Contains(string(raw3), `"status.keyword.keyword"`) {
		t.Fatalf("must not double-append .keyword: %s", raw3)
	}
	if !strings.Contains(string(raw3), `"title":"hello"`) || !strings.Contains(string(raw3), `"region":"us-east"`) {
		t.Fatalf("expected text-without-keyword and keyword fields to remain unchanged, got %s", raw3)
	}
}

func TestElasticsearchMultiIndexConcreteIndexAndApplyChanges(t *testing.T) {
	var updatePath string
	var updateBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/logs-alias/_search":
			_, _ = w.Write([]byte(`{
				"hits": {
					"hits": [
						{"_index": "logs-2026.01", "_id": "d1", "_source": {"msg": "a"}},
						{"_index": "logs-2026.02", "_id": "d2", "_source": {"msg": "b"}}
					]
				}
			}`))
		case r.Method == http.MethodPost && r.URL.Path == "/logs-2026.02/_update/d2":
			updatePath = r.URL.Path
			_ = json.NewDecoder(r.Body).Decode(&updateBody)
			_, _ = w.Write([]byte(`{"_index":"logs-2026.02","_id":"d2","result":"updated"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT * FROM "logs-alias"`})
	if err != nil {
		t.Fatalf("Execute alias query failed: %v", err)
	}
	if len(res.Columns) < 2 || res.Columns[0].Name != "_id" || res.Columns[1].Name != "_index" {
		t.Fatalf("expected _index column for multi-index/alias hits, got %+v", res.Columns)
	}
	if res.Rows[0][1] != "logs-2026.01" || res.Rows[1][1] != "logs-2026.02" {
		t.Fatalf("unexpected _index row values: %+v", res.Rows)
	}

	affected, err := drv.ApplyChanges(ctx, "default", "default", "logs-alias", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"_id": "d2", "_index": "logs-2026.02"},
			Changes:    map[string]any{"_index": "logs-2026.02", "msg": "updated"},
		},
	})
	if err != nil || affected != 1 {
		t.Fatalf("ApplyChanges failed: affected=%d err=%v", affected, err)
	}
	if updatePath != "/logs-2026.02/_update/d2" {
		t.Fatalf("expected ApplyChanges to target concrete index, got path %q", updatePath)
	}
	if docMap, _ := updateBody["doc"].(map[string]any); docMap["_index"] != nil {
		t.Fatalf("expected _index to be excluded from _source doc, got %+v", docMap)
	}
}

func TestPing_RejectsHTMLAndRedirectAndNonESJSON(t *testing.T) {
	t.Run("rejects HTML 200", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<html><body>hello</body></html>`))
		}))
		defer srv.Close()

		drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
		if err != nil {
			t.Fatalf("NewElasticsearchDriver: %v", err)
		}
		defer drv.Close()

		if err := drv.Ping(context.Background()); err == nil {
			t.Fatal("expected Ping to reject HTML 200 response")
		}
	})

	t.Run("rejects 3xx redirect with Location", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "https://es.example.com:9200/", http.StatusMovedPermanently)
		}))
		defer srv.Close()

		drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
		if err != nil {
			t.Fatalf("NewElasticsearchDriver: %v", err)
		}
		defer drv.Close()

		err = drv.Ping(context.Background())
		if err == nil {
			t.Fatal("expected Ping to reject 301 redirect")
		}
		if !strings.Contains(err.Error(), "301") || !strings.Contains(err.Error(), "https://es.example.com:9200/") {
			t.Fatalf("expected redirect error to include status 301 and Location, got: %v", err)
		}
	})

	t.Run("rejects non-Elasticsearch JSON", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"hello":"world"}`))
		}))
		defer srv.Close()

		drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
		if err != nil {
			t.Fatalf("NewElasticsearchDriver: %v", err)
		}
		defer drv.Close()

		if err := drv.Ping(context.Background()); err == nil {
			t.Fatal("expected Ping to reject non-Elasticsearch JSON response")
		}
	})
}

func TestDoRequest_PlainHTTPToHTTPSHint(t *testing.T) {
	t.Run("TLS server returning 400 HTTP-to-HTTPS", func(t *testing.T) {
		tlsSrv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = w.Write([]byte(`{"cluster_name":"es","version":{"number":"8.15.0"}}`))
		}))
		defer tlsSrv.Close()

		plainURL := strings.Replace(tlsSrv.URL, "https://", "http://", 1)
		drv, err := NewElasticsearchDriver(plainURL, "", "", nil)
		if err != nil {
			t.Fatalf("NewElasticsearchDriver: %v", err)
		}
		defer drv.Close()

		err = drv.Ping(context.Background())
		if err == nil {
			t.Fatal("expected Ping over http:// to TLS server to fail")
		}
		if !strings.Contains(err.Error(), "Elasticsearch 8+ enables HTTPS by default on port 9200") {
			t.Fatalf("expected HTTPS hint in error, got: %v", err)
		}
	})

	t.Run("EOF on http://", func(t *testing.T) {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatalf("net.Listen: %v", err)
		}
		defer ln.Close()
		go func() {
			for {
				conn, err := ln.Accept()
				if err != nil {
					return
				}
				_ = conn.Close()
			}
		}()

		drv, err := NewElasticsearchDriver("http://"+ln.Addr().String(), "", "", nil)
		if err != nil {
			t.Fatalf("NewElasticsearchDriver: %v", err)
		}
		defer drv.Close()

		err = drv.Ping(context.Background())
		if err == nil {
			t.Fatal("expected Ping over http:// to closed connection to fail")
		}
		if !strings.Contains(err.Error(), "Elasticsearch 8+ enables HTTPS by default on port 9200") {
			t.Fatalf("expected HTTPS hint in error, got: %v", err)
		}
	})
}

func TestExecute_ExplainSelectTranslatesToDSL(t *testing.T) {
	t.Run("Elasticsearch /_sql/translate", func(t *testing.T) {
		var gotPath, gotQuery string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch {
			case r.Method == http.MethodGet && r.URL.Path == "/":
				_, _ = w.Write([]byte(`{"name":"es-node","version":{"number":"8.15.0"}}`))
			case r.Method == http.MethodPost && r.URL.Path == "/_sql/translate":
				gotPath = r.URL.Path
				var body map[string]string
				_ = json.NewDecoder(r.Body).Decode(&body)
				gotQuery = body["query"]
				_, _ = w.Write([]byte(`{"size":1000,"_source":false,"query":{"range":{"views":{"gt":10}}}}`))
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
		if err != nil {
			t.Fatalf("NewElasticsearchDriver: %v", err)
		}
		defer drv.Close()

		res, err := drv.Execute(context.Background(), driver.QueryRequest{
			ExecutionID: "es-explain-1",
			SQL:         "EXPLAIN SELECT status FROM logs WHERE views > 10;",
		})
		if err != nil {
			t.Fatalf("Execute EXPLAIN failed: %v", err)
		}
		if gotPath != "/_sql/translate" {
			t.Fatalf("expected POST /_sql/translate, got %q", gotPath)
		}
		if gotQuery != "SELECT status FROM logs WHERE views > 10" {
			t.Fatalf("expected inner SQL without semicolon, got %q", gotQuery)
		}
		if len(res.Columns) != 1 || res.Columns[0].Name != "query_dsl" || res.Columns[0].RawType != "json" {
			t.Fatalf("unexpected columns: %+v", res.Columns)
		}
		if len(res.Rows) != 1 || !strings.Contains(res.Rows[0][0].(string), `"range"`) {
			t.Fatalf("expected formatted Query DSL JSON row, got %+v", res.Rows)
		}
	})

	t.Run("OpenSearch /_plugins/_sql/_explain", func(t *testing.T) {
		var gotPath, gotQuery string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch {
			case r.Method == http.MethodGet && r.URL.Path == "/":
				_, _ = w.Write([]byte(`{"name":"os-node","version":{"distribution":"opensearch","number":"2.11.0"}}`))
			case r.Method == http.MethodPost && r.URL.Path == "/_plugins/_sql/_explain":
				gotPath = r.URL.Path
				var body map[string]string
				_ = json.NewDecoder(r.Body).Decode(&body)
				gotQuery = body["query"]
				_, _ = w.Write([]byte(`{"root":{"name":"OpenSearchQueryRequest","description":{"request":"{\"query\":{\"match_all\":{}}}"}}}`))
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
		if err != nil {
			t.Fatalf("NewElasticsearchDriver: %v", err)
		}
		defer drv.Close()

		if err := drv.Ping(context.Background()); err != nil {
			t.Fatalf("Ping: %v", err)
		}
		res, err := drv.Execute(context.Background(), driver.QueryRequest{
			ExecutionID: "os-explain-1",
			SQL:         "explain select status from logs where views > 10",
		})
		if err != nil {
			t.Fatalf("Execute EXPLAIN failed: %v", err)
		}
		if gotPath != "/_plugins/_sql/_explain" {
			t.Fatalf("expected POST /_plugins/_sql/_explain, got %q", gotPath)
		}
		if gotQuery != "select status from logs where views > 10" {
			t.Fatalf("unexpected inner SQL: %q", gotQuery)
		}
		if len(res.Rows) != 1 || !strings.Contains(res.Rows[0][0].(string), "OpenSearchQueryRequest") {
			t.Fatalf("unexpected rows: %+v", res.Rows)
		}
	})

	t.Run("Non-SELECT EXPLAIN returns validate/query hint", func(t *testing.T) {
		drv, err := NewElasticsearchDriver("http://127.0.0.1:1", "", "", nil)
		if err != nil {
			t.Fatalf("NewElasticsearchDriver: %v", err)
		}
		defer drv.Close()

		_, err = drv.Execute(context.Background(), driver.QueryRequest{SQL: "EXPLAIN DELETE FROM logs"})
		if err == nil || !strings.Contains(err.Error(), "_validate/query?explain=true") {
			t.Fatalf("expected _validate/query?explain=true hint error, got: %v", err)
		}
	})
}

func TestKeywordSubfieldCacheInvalidatedOnPutMapping(t *testing.T) {
	var mu sync.Mutex
	hasNewColKeyword := false
	var sortFields []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/idx/_mapping":
			mu.Lock()
			hasKW := hasNewColKeyword
			mu.Unlock()
			if hasKW {
				_, _ = w.Write([]byte(`{"idx":{"mappings":{"properties":{"title":{"type":"text","fields":{"keyword":{"type":"keyword"}}},"new_col":{"type":"text","fields":{"keyword":{"type":"keyword"}}}}}}}`))
			} else {
				_, _ = w.Write([]byte(`{"idx":{"mappings":{"properties":{"title":{"type":"text","fields":{"keyword":{"type":"keyword"}}}}}}}`))
			}
		case r.Method == http.MethodPut && r.URL.Path == "/idx/_mapping":
			mu.Lock()
			hasNewColKeyword = true
			mu.Unlock()
			_, _ = w.Write([]byte(`{"acknowledged":true}`))
		case r.Method == http.MethodPost && r.URL.Path == "/idx/_search":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			if sorts, ok := body["sort"].([]any); ok && len(sorts) > 0 {
				if m, ok := sorts[0].(map[string]any); ok {
					for k := range m {
						mu.Lock()
						sortFields = append(sortFields, k)
						mu.Unlock()
					}
				}
			}
			_, _ = w.Write([]byte(`{"hits":{"hits":[{"_id":"1","_score":1.0,"_source":{"title":"a","new_col":"b"}}]}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	// 1. Before PUT /idx/_mapping: new_col is not in mapping, so sort uses "new_col"
	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT * FROM idx ORDER BY new_col"}); err != nil {
		t.Fatalf("first SELECT failed: %v", err)
	}

	// 2. PUT /idx/_mapping adds new_col.keyword -> must invalidate keywordSubfieldMap cache
	if _, err := drv.Execute(ctx, driver.QueryRequest{
		SQL: "PUT /idx/_mapping\n" + `{"properties":{"new_col":{"type":"text","fields":{"keyword":{"type":"keyword"}}}}}`,
	}); err != nil {
		t.Fatalf("PUT /idx/_mapping failed: %v", err)
	}

	// 3. After PUT /idx/_mapping: sort must automatically resolve to "new_col.keyword"
	if _, err := drv.Execute(ctx, driver.QueryRequest{SQL: "SELECT * FROM idx ORDER BY new_col"}); err != nil {
		t.Fatalf("second SELECT failed: %v", err)
	}

	mu.Lock()
	gotSortFields := append([]string(nil), sortFields...)
	mu.Unlock()
	if len(gotSortFields) != 2 || gotSortFields[0] != "new_col" || gotSortFields[1] != "new_col.keyword" {
		t.Fatalf("expected sort fields [new_col new_col.keyword], got %v", gotSortFields)
	}

	// 4. Concurrent SetHostHeader + doRequest must be race-free
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			drv.SetHostHeader("es.internal:9200")
		}()
		go func() {
			defer wg.Done()
			_, _, _ = drv.doRequest(ctx, http.MethodGet, "/idx/_mapping", nil)
		}()
	}
	wg.Wait()
}

func TestExecuteMSearch_ReturnsMultipleStatementResults(t *testing.T) {
	var capturedBody string
	var capturedCT string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == http.MethodPost && r.URL.Path == "/articles/_msearch" {
			b, _ := io.ReadAll(r.Body)
			capturedBody = string(b)
			capturedCT = r.Header.Get("Content-Type")
			_, _ = w.Write([]byte(`{
				"took": 5,
				"responses": [
					{
						"took": 2,
						"hits": {
							"total": {"value": 1, "relation": "eq"},
							"hits": [
								{"_index": "articles", "_id": "1", "_score": 1.2, "_source": {"title": "Go 1.25"}}
							]
						}
					},
					{
						"took": 3,
						"hits": {
							"total": {"value": 2, "relation": "eq"},
							"hits": [
								{"_index": "articles", "_id": "2", "_score": 0.9, "_source": {"title": "Elasticsearch"}},
								{"_index": "articles", "_id": "3", "_score": 0.8, "_source": {"title": "NDJSON"}}
							]
						}
					}
				]
			}`))
			return
		}
		if r.Method == http.MethodPost && r.URL.Path == "/_msearch" {
			_, _ = w.Write([]byte(`{
				"took": 4,
				"responses": [
					{
						"took": 1,
						"hits": {"total": {"value": 0, "relation": "eq"}, "hits": []},
						"aggregations": {
							"by_status": {
								"buckets": [
									{"key": "published", "doc_count": 12}
								]
							}
						}
					},
					{
						"error": {
							"type": "index_not_found_exception",
							"reason": "no such index [missing]"
						},
						"status": 404
					}
				]
			}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	query := "POST /articles/_msearch\n" +
		"{}\n" +
		"{\n  \"query\": {\n    \"match\": {\"title\": \"Go\"}\n  }\n}\n" +
		"{}\n" +
		"{\"query\": {\"match_all\": {}}}"

	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: query})
	if err != nil {
		t.Fatalf("Execute _msearch failed: %v", err)
	}
	if len(res.Results) != 2 {
		t.Fatalf("expected 2 StatementResult tabs, got %d", len(res.Results))
	}
	if len(res.Results[0].Rows) != 1 || res.Results[0].RowsAffected != 1 {
		t.Fatalf("expected first sub-search to have 1 row, got %d rows (affected=%d)", len(res.Results[0].Rows), res.Results[0].RowsAffected)
	}
	if len(res.Results[1].Rows) != 2 || res.Results[1].RowsAffected != 2 {
		t.Fatalf("expected second sub-search to have 2 rows, got %d rows (affected=%d)", len(res.Results[1].Rows), res.Results[1].RowsAffected)
	}
	if capturedCT != "application/x-ndjson" {
		t.Fatalf("expected Content-Type application/x-ndjson, got %q", capturedCT)
	}
	expectedNDJSON := "{}\n{\"query\":{\"match\":{\"title\":\"Go\"}}}\n{}\n{\"query\":{\"match_all\":{}}}\n"
	if capturedBody != expectedNDJSON {
		t.Fatalf("expected compacted NDJSON body:\n%q\ngot:\n%q", expectedNDJSON, capturedBody)
	}

	// Verify aggregation + error sub-response handling on /_msearch
	res2, err := drv.Execute(ctx, driver.QueryRequest{
		SQL: "POST /_msearch\n{}\n{\"size\":0}\n{\"index\":\"missing\"}\n{\"query\":{\"match_all\":{}}}",
	})
	if err != nil {
		t.Fatalf("Execute /_msearch failed: %v", err)
	}
	if len(res2.Results) != 2 {
		t.Fatalf("expected 2 StatementResult tabs, got %d", len(res2.Results))
	}
	if len(res2.Results[0].Rows) != 1 {
		t.Fatalf("expected aggregation sub-search to have 1 row, got %d", len(res2.Results[0].Rows))
	}
	if res2.Results[1].Error == "" || !strings.Contains(res2.Results[1].Error, "index_not_found_exception") {
		t.Fatalf("expected error on second sub-search, got %q", res2.Results[1].Error)
	}
}

func TestCompactNDJSONObjects(t *testing.T) {
	multiLineBulk := "{\n  \"index\": {\n    \"_index\": \"articles\",\n    \"_id\": \"1\"\n  }\n}\n" +
		"{\n  \"title\": \"Hello\\nWorld\",\n  \"meta\": \"{braces} and \\\"quotes\\\"\"\n}\n" +
		"{\"delete\":{\"_index\":\"articles\",\"_id\":\"2\"}}"

	got := compactNDJSONObjects(multiLineBulk)
	want := "{\"index\":{\"_index\":\"articles\",\"_id\":\"1\"}}\n" +
		"{\"title\":\"Hello\\nWorld\",\"meta\":\"{braces} and \\\"quotes\\\"\"}\n" +
		"{\"delete\":{\"_index\":\"articles\",\"_id\":\"2\"}}\n"
	if got != want {
		t.Fatalf("compactNDJSONObjects mismatch:\nwant: %q\ngot:  %q", want, got)
	}

	// End-to-end POST /_bulk sends compacted NDJSON ending in newline
	var receivedBulkBody string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == http.MethodPost && r.URL.Path == "/_bulk" {
			b, _ := io.ReadAll(r.Body)
			receivedBulkBody = string(b)
			_, _ = w.Write([]byte(`{"took":1,"errors":false,"items":[{"index":{"_index":"articles","_id":"1","status":201,"result":"created"}}]}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()

	bulkSQL := "POST /_bulk\n{\n  \"index\": {\n    \"_index\": \"articles\",\n    \"_id\": \"1\"\n  }\n}\n{\n  \"title\": \"Test\"\n}"
	res, err := drv.Execute(context.Background(), driver.QueryRequest{SQL: bulkSQL})
	if err != nil {
		t.Fatalf("Execute _bulk failed: %v", err)
	}
	if res.RowsAffected != 1 {
		t.Fatalf("expected 1 bulk row affected, got %d", res.RowsAffected)
	}
	wantBulk := "{\"index\":{\"_index\":\"articles\",\"_id\":\"1\"}}\n{\"title\":\"Test\"}\n"
	if receivedBulkBody != wantBulk {
		t.Fatalf("expected _bulk body %q, got %q", wantBulk, receivedBulkBody)
	}
}

func TestElasticsearch_ServerInfo(t *testing.T) {
	tests := []struct {
		name        string
		payload     string
		wantFlavor  string
		wantVersion string
		wantMajor   int
		wantMinor   int
		wantPatch   int
	}{
		{
			name:        "Elasticsearch 7",
			payload:     `{"name":"es7","cluster_name":"es-cluster","version":{"number":"7.17.10"},"tagline":"You Know, for Search"}`,
			wantFlavor:  "Elasticsearch",
			wantVersion: "7.17.10",
			wantMajor:   7,
			wantMinor:   17,
			wantPatch:   10,
		},
		{
			name:        "Elasticsearch 8",
			payload:     `{"name":"es8","cluster_name":"es-cluster","version":{"number":"8.15.0","build_flavor":"default"},"tagline":"You Know, for Search"}`,
			wantFlavor:  "Elasticsearch",
			wantVersion: "8.15.0",
			wantMajor:   8,
			wantMinor:   15,
			wantPatch:   0,
		},
		{
			name:        "OpenSearch 2 via distribution",
			payload:     `{"name":"os2","cluster_name":"os-cluster","version":{"distribution":"opensearch","number":"2.11.0"},"tagline":"The OpenSearch Project: https://opensearch.org/"}`,
			wantFlavor:  "OpenSearch",
			wantVersion: "2.11.0",
			wantMajor:   2,
			wantMinor:   11,
			wantPatch:   0,
		},
		{
			name:        "OpenSearch 2 via tagline fallback",
			payload:     `{"name":"os2","cluster_name":"os-cluster","version":{"number":"2.13.0"},"tagline":"The OpenSearch Project: https://opensearch.org/"}`,
			wantFlavor:  "OpenSearch",
			wantVersion: "2.13.0",
			wantMajor:   2,
			wantMinor:   13,
			wantPatch:   0,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			hits := 0
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodGet && r.URL.Path == "/" {
					hits++
					w.Header().Set("Content-Type", "application/json")
					_, _ = w.Write([]byte(tc.payload))
					return
				}
				http.NotFound(w, r)
			}))
			defer srv.Close()

			drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
			if err != nil {
				t.Fatalf("NewElasticsearchDriver: %v", err)
			}
			defer drv.Close()

			var sip driver.ServerInfoProvider = drv
			ctx := context.Background()
			info, err := sip.ServerInfo(ctx)
			if err != nil {
				t.Fatalf("ServerInfo: %v", err)
			}
			if info.Flavor != tc.wantFlavor || info.Version != tc.wantVersion ||
				info.Major != tc.wantMajor || info.Minor != tc.wantMinor || info.Patch != tc.wantPatch {
				t.Fatalf("unexpected ServerInfo: got %+v, want Flavor=%q Version=%q %d.%d.%d",
					info, tc.wantFlavor, tc.wantVersion, tc.wantMajor, tc.wantMinor, tc.wantPatch)
			}

			// Second call should use cached distro/version without another GET /
			info2, err := sip.ServerInfo(ctx)
			if err != nil {
				t.Fatalf("cached ServerInfo: %v", err)
			}
			if hits != 1 {
				t.Fatalf("expected 1 GET / request due to caching, got %d", hits)
			}
			if info2.Flavor != tc.wantFlavor || info2.Version != tc.wantVersion {
				t.Fatalf("cached ServerInfo mismatch: %+v", info2)
			}
		})
	}
}

func TestElasticsearch_ResponseSizeCap(t *testing.T) {
	const testCap = 1 << 20 // 1 MiB
	const oversized = 2 << 20

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/big/_search":
			_, _ = w.Write([]byte(`{"data":"`))
			chunk := strings.Repeat("a", 64*1024)
			for written := 0; written < oversized; written += len(chunk) {
				_, _ = w.Write([]byte(chunk))
			}
			_, _ = w.Write([]byte(`"}`))
		case "/small/_search":
			_, _ = w.Write([]byte(`{"hits":{"hits":[{"_id":"1","_source":{"ok":true}}]}}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()
	drv.maxRespBytes = testCap

	ctx := context.Background()
	_, _, err = drv.doRequest(ctx, http.MethodPost, "/big/_search", map[string]any{"size": 10000})
	if err == nil || !strings.Contains(err.Error(), "1 MiB safety limit") {
		t.Fatalf("expected 1 MiB safety limit error, got %v", err)
	}

	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT * FROM small`})
	if err != nil {
		t.Fatalf("expected small response within cap to succeed, got %v", err)
	}
	if len(res.Rows) != 1 {
		t.Fatalf("expected 1 row, got %d", len(res.Rows))
	}
}

func TestElasticsearch_DataCorruptionRegressions(t *testing.T) {
	var lastUpdatePath string
	var lastUpdateBody string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/events/_search":
			_, _ = w.Write([]byte(`{
				"hits": {
					"hits": [
						{
							"_index": "events",
							"_id": "e1",
							"_source": {
								"id": 9007199254740993,
								"neg_id": -9007199254740995,
								"user": {"name": "Alice", "role": "admin", "seq": 9007199254740999}
							}
						}
					]
				}
			}`))
		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/events/_update/"):
			lastUpdatePath = r.URL.Path
			b, _ := io.ReadAll(r.Body)
			lastUpdateBody = string(b)
			_, _ = w.Write([]byte(`{"_index":"events","_id":"e1","result":"updated"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	drv, err := NewElasticsearchDriver(srv.URL, "", "", nil)
	if err != nil {
		t.Fatalf("NewElasticsearchDriver: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()

	// 1. 64-bit integer precision preserved across Execute -> columns/rows
	res, err := drv.Execute(ctx, driver.QueryRequest{SQL: `SELECT * FROM events`})
	if err != nil {
		t.Fatalf("Execute events failed: %v", err)
	}
	if len(res.Rows) != 1 {
		t.Fatalf("expected 1 row, got %d", len(res.Rows))
	}
	colIdx := make(map[string]int, len(res.Columns))
	for i, c := range res.Columns {
		colIdx[c.Name] = i
	}
	gotID := res.Rows[0][colIdx["id"]]
	gotNegID := res.Rows[0][colIdx["neg_id"]]
	if gotID != int64(9007199254740993) && gotID != "9007199254740993" {
		t.Fatalf("64-bit integer precision lost for id: %T (%v)", gotID, gotID)
	}
	if gotNegID != int64(-9007199254740995) && gotNegID != "-9007199254740995" {
		t.Fatalf("64-bit integer precision lost for neg_id: %T (%v)", gotNegID, gotNegID)
	}
	userRaw, ok := res.Rows[0][colIdx["user"]].(string)
	if !ok || !strings.Contains(userRaw, "9007199254740999") {
		t.Fatalf("nested object 64-bit integer precision lost: %T (%v)", res.Rows[0][colIdx["user"]], res.Rows[0][colIdx["user"]])
	}

	// 2. Partial update on nested object + json.Number int64 uses _update doc merge without float64 rounding
	affected, err := drv.ApplyChanges(ctx, "default", "default", "events", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"_id": "e1"},
			Changes: map[string]any{
				"id":   json.Number("9007199254740993"),
				"user": `{"name":"Bob"}`,
			},
		},
	})
	if err != nil || affected != 1 {
		t.Fatalf("ApplyChanges failed: affected=%d err=%v", affected, err)
	}
	if lastUpdatePath != "/events/_update/e1" {
		t.Fatalf("expected /events/_update/e1, got %q", lastUpdatePath)
	}
	if !strings.Contains(lastUpdateBody, "9007199254740993") {
		t.Fatalf("expected exact 64-bit integer in _update body, got %s", lastUpdateBody)
	}
	if !strings.Contains(lastUpdateBody, `"user":{"name":"Bob"}`) {
		t.Fatalf("expected nested object partial doc in _update body, got %s", lastUpdateBody)
	}
}

