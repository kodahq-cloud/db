package mysqlsession

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	drv "github.com/kodahq-cloud/db/internal/driver"
)

func TestExtractUseDatabase(t *testing.T) {
	cases := []struct {
		stmt string
		want string
	}{
		{"USE mydb;", "mydb"},
		{"use  test_db ", "test_db"},
		{"/* comment */ USE `my``db`;", "my`db"},
		{`USE "quoted_db"`, "quoted_db"},
		{"SELECT 1", ""},
	}
	for _, tc := range cases {
		if got := extractUseDatabase(tc.stmt); got != tc.want {
			t.Errorf("extractUseDatabase(%q) = %q, want %q", tc.stmt, got, tc.want)
		}
	}
}

type fakeServer struct {
	mu          sync.Mutex
	nextConnID  atomic.Int64
	execLog     []string
	pingErrIDs  map[int64]error
	execErrOn   map[string]error
	closeCount  atomic.Int64
	killReplies map[string]error
}

type fakeConnector struct{ srv *fakeServer }

func (c *fakeConnector) Connect(context.Context) (driver.Conn, error) {
	id := c.srv.nextConnID.Add(1)
	return &fakeConn{srv: c.srv, id: id}, nil
}
func (c *fakeConnector) Driver() driver.Driver { return nil }

type fakeConn struct {
	srv    *fakeServer
	id     int64
	closed atomic.Bool
}

func (c *fakeConn) Ping(context.Context) error {
	c.srv.mu.Lock()
	err := c.srv.pingErrIDs[c.id]
	c.srv.mu.Unlock()
	return err
}

func (c *fakeConn) Prepare(q string) (driver.Stmt, error) {
	return &fakeStmt{srv: c.srv, connID: c.id, q: q}, nil
}
func (c *fakeConn) Close() error {
	if c.closed.CompareAndSwap(false, true) {
		c.srv.closeCount.Add(1)
	}
	return nil
}
func (c *fakeConn) Begin() (driver.Tx, error) { return &fakeTx{}, nil }
func (c *fakeConn) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	c.srv.mu.Lock()
	c.srv.execLog = append(c.srv.execLog, query)
	if err, ok := c.srv.killReplies[query]; ok {
		c.srv.mu.Unlock()
		return nil, err
	}
	for prefix, err := range c.srv.execErrOn {
		if strings.HasPrefix(query, prefix) {
			c.srv.mu.Unlock()
			return nil, err
		}
	}
	c.srv.mu.Unlock()
	return driver.RowsAffected(1), nil
}

type fakeTx struct{}

func (t *fakeTx) Commit() error   { return nil }
func (t *fakeTx) Rollback() error { return nil }

type fakeStmt struct {
	srv    *fakeServer
	connID int64
	q      string
}

func (s *fakeStmt) Close() error  { return nil }
func (s *fakeStmt) NumInput() int { return -1 }
func (s *fakeStmt) Exec([]driver.Value) (driver.Result, error) {
	s.srv.mu.Lock()
	s.srv.execLog = append(s.srv.execLog, s.q)
	for prefix, err := range s.srv.execErrOn {
		if strings.HasPrefix(s.q, prefix) {
			s.srv.mu.Unlock()
			return nil, err
		}
	}
	s.srv.mu.Unlock()
	return driver.RowsAffected(1), nil
}
func (s *fakeStmt) Query([]driver.Value) (driver.Rows, error) {
	if strings.EqualFold(strings.TrimSpace(s.q), "SELECT CONNECTION_ID()") {
		return &fakeRows{cols: []string{"CONNECTION_ID()"}, rows: [][]driver.Value{{s.connID}}}, nil
	}
	return &fakeRows{cols: []string{"v"}, rows: [][]driver.Value{{int64(1)}}}, nil
}

type fakeRows struct {
	cols []string
	rows [][]driver.Value
	idx  int
}

func (r *fakeRows) Columns() []string { return r.cols }
func (r *fakeRows) Close() error      { return nil }
func (r *fakeRows) Next(dest []driver.Value) error {
	if r.idx >= len(r.rows) {
		return io.EOF
	}
	copy(dest, r.rows[r.idx])
	r.idx++
	return nil
}

func newFakeManager(t *testing.T, maxSess int, idle time.Duration) (*Manager, *fakeServer) {
	t.Helper()
	srv := &fakeServer{
		pingErrIDs:  make(map[int64]error),
		execErrOn:   make(map[string]error),
		killReplies: make(map[string]error),
	}
	metaPool := sql.OpenDB(&fakeConnector{srv: srv})
	sessionPool := sql.OpenDB(&fakeConnector{srv: srv})
	m := &Manager{
		metaPool:    metaPool,
		sessionPool: sessionPool,
		defaultDB:   "appdb",
		dialect:     "mysql",
		maxSessions: maxSess,
		idleTimeout: idle,
		sessions:    make(map[string]*tabSession),
		execs:       make(map[string]int64),
	}
	t.Cleanup(func() { _ = m.Close() })
	return m, srv
}

func TestManager_SessionLifecycleAndLRUEviction(t *testing.T) {
	m, _ := newFakeManager(t, 2, 10*time.Minute)
	ctx := context.Background()

	// Create tab1 and start a transaction so it is pinned (inTx = true).
	tx, err := m.BeginTxForTab(ctx, "tab1", "appdb")
	if err != nil {
		t.Fatalf("BeginTxForTab: %v", err)
	}
	_ = tx.Rollback()

	// Create tab2 (not inTx).
	if _, err := m.Execute(ctx, drv.QueryRequest{TabID: "tab2", SQL: "SELECT 1"}, ""); err != nil {
		t.Fatalf("Execute tab2: %v", err)
	}
	if got := m.ActiveSessionCount(); got != 2 {
		t.Fatalf("ActiveSessionCount = %d, want 2", got)
	}

	// Create tab3: maxSessions=2, tab1 is inTx so tab2 must be evicted instead of tab1.
	if _, err := m.Execute(ctx, drv.QueryRequest{TabID: "tab3", SQL: "SELECT 1"}, ""); err != nil {
		t.Fatalf("Execute tab3: %v", err)
	}
	m.mu.Lock()
	_, hasTab1 := m.sessions["tab1"]
	_, hasTab2 := m.sessions["tab2"]
	_, hasTab3 := m.sessions["tab3"]
	m.mu.Unlock()
	if !hasTab1 || hasTab2 || !hasTab3 {
		t.Fatalf("unexpected sessions after LRU eviction: tab1=%v tab2=%v tab3=%v", hasTab1, hasTab2, hasTab3)
	}

	// Ending tx on tab1 makes it eligible for eviction.
	m.TxEnded("tab1")
	m.mu.Lock()
	m.sessions["tab1"].lastUsed.Store(time.Now().Add(-time.Minute).UnixNano())
	m.mu.Unlock()

	if _, err := m.Execute(ctx, drv.QueryRequest{TabID: "tab4", SQL: "SELECT 1"}, ""); err != nil {
		t.Fatalf("Execute tab4: %v", err)
	}
	m.mu.Lock()
	_, hasTab1After := m.sessions["tab1"]
	m.mu.Unlock()
	if hasTab1After {
		t.Error("expected tab1 to be evicted after TxEnded")
	}

	m.CloseSession("tab3")
	if got := m.ActiveSessionCount(); got != 1 {
		t.Errorf("ActiveSessionCount after CloseSession = %d, want 1", got)
	}
}

func TestManager_IdleTimeoutEviction(t *testing.T) {
	m, _ := newFakeManager(t, 16, 5*time.Millisecond)
	ctx := context.Background()

	if _, err := m.Execute(ctx, drv.QueryRequest{TabID: "old", SQL: "SELECT 1"}, ""); err != nil {
		t.Fatal(err)
	}
	m.mu.Lock()
	m.sessions["old"].lastUsed.Store(time.Now().Add(-time.Second).UnixNano())
	m.mu.Unlock()

	if _, err := m.Execute(ctx, drv.QueryRequest{TabID: "fresh", SQL: "SELECT 1"}, ""); err != nil {
		t.Fatal(err)
	}
	m.mu.Lock()
	_, hasOld := m.sessions["old"]
	m.mu.Unlock()
	if hasOld {
		t.Error("expected idle session 'old' to be evicted")
	}
}

func TestManager_ConnectionLostRecovery(t *testing.T) {
	m, srv := newFakeManager(t, 8, time.Minute)
	ctx := context.Background()

	if _, err := m.Execute(ctx, drv.QueryRequest{TabID: "tab1", SQL: "SELECT 1"}, ""); err != nil {
		t.Fatal(err)
	}
	m.mu.Lock()
	firstID := m.sessions["tab1"].connID
	m.mu.Unlock()

	// Simulate dead connection on next Ping (ErrBadConn discards it from database/sql pool).
	srv.mu.Lock()
	srv.pingErrIDs[firstID] = driver.ErrBadConn
	srv.mu.Unlock()

	res, err := m.Execute(ctx, drv.QueryRequest{TabID: "tab1", SQL: "SELECT 1"}, "")
	if err != nil {
		t.Fatalf("Execute after reconnect: %v", err)
	}
	if !res.SessionReset {
		t.Error("expected SessionReset = true after pinned connection replacement")
	}
	m.mu.Lock()
	secondID := m.sessions["tab1"].connID
	m.mu.Unlock()
	if secondID == firstID {
		t.Errorf("expected new connID after reconnect, still %d", secondID)
	}
}

func TestManager_UseDatabaseAndPooledRestore(t *testing.T) {
	m, srv := newFakeManager(t, 8, time.Minute)
	ctx := context.Background()

	res, err := m.Execute(ctx, drv.QueryRequest{TabID: "tab1", SQL: "USE analytics"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if res.ActiveDatabase != "analytics" {
		t.Errorf("ActiveDatabase = %q, want analytics", res.ActiveDatabase)
	}

	// Pooled query targeting another DB should switch to it and restore defaultDB.
	if _, err := m.Execute(ctx, drv.QueryRequest{SQL: "SELECT 1"}, "reporting"); err != nil {
		t.Fatal(err)
	}
	srv.mu.Lock()
	logs := append([]string(nil), srv.execLog...)
	srv.mu.Unlock()
	var sawReporting, sawRestore bool
	for _, q := range logs {
		if q == "USE `reporting`" {
			sawReporting = true
		}
		if q == "USE `appdb`" {
			sawRestore = true
		}
	}
	if !sawReporting || !sawRestore {
		t.Errorf("expected USE reporting and restore USE appdb, got %v", logs)
	}
}

func TestManager_CancelExecutionAndTrackExecution(t *testing.T) {
	m, srv := newFakeManager(t, 8, time.Minute)
	ctx := context.Background()

	if ok, err := m.CancelExecution("unknown"); ok || err != nil {
		t.Errorf("CancelExecution(unknown) = (%v, %v), want (false, nil)", ok, err)
	}

	if _, err := m.Execute(ctx, drv.QueryRequest{TabID: "tab1", SQL: "SELECT 1"}, ""); err != nil {
		t.Fatal(err)
	}
	m.mu.Lock()
	connID := m.sessions["tab1"].connID
	m.mu.Unlock()

	untrack := m.TrackExecution("exec-1", "tab1")
	ok, err := m.CancelExecution("exec-1")
	if !ok || err != nil {
		t.Fatalf("CancelExecution(exec-1) = (%v, %v)", ok, err)
	}
	untrack()

	// 1094 Unknown thread id is treated as already finished (nil error).
	m.trackConnID("exec-2", connID)
	srv.mu.Lock()
	srv.killReplies["KILL QUERY 1"] = errors.New("Error 1094: Unknown thread id")
	srv.killReplies["KILL QUERY 2"] = errors.New("Error 1094: Unknown thread id")
	srv.mu.Unlock()
	if ok, err := m.CancelExecution("exec-2"); !ok || err != nil {
		t.Errorf("1094 should return (true, nil), got (%v, %v)", ok, err)
	}
	m.untrackExec("exec-2")
}

func TestManager_ConcurrentRace(t *testing.T) {
	m, _ := newFakeManager(t, 4, time.Minute)
	ctx := context.Background()

	var wg sync.WaitGroup
	for g := 0; g < 8; g++ {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			tab := "tab-" + string(rune('a'+id%4))
			for i := 0; i < 10; i++ {
				_, _ = m.Execute(ctx, drv.QueryRequest{TabID: tab, ExecutionID: "e", SQL: "SELECT 1"}, "")
				untrack := m.TrackExecution("e", tab)
				_, _ = m.CancelExecution("e")
				untrack()
				if i%3 == 0 {
					m.TxEnded(tab)
				}
			}
			m.CloseSession(tab)
		}(g)
	}
	wg.Wait()
}
