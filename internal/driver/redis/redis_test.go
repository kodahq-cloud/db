package redis

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"math/big"
	"net"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	goredis "github.com/redis/go-redis/v9"
)

func TestParseRedisCommandArgs(t *testing.T) {
	tests := []struct {
		input    string
		expected []any
	}{
		{
			input:    "PING",
			expected: []any{"PING"},
		},
		{
			input:    `SET "my key" "hello world"`,
			expected: []any{"SET", "my key", "hello world"},
		},
		{
			input:    `HSET user:1 name 'John Doe' age 30`,
			expected: []any{"HSET", "user:1", "name", "John Doe", "age", "30"},
		},
		{
			input:    `KEYS *`,
			expected: []any{"KEYS", "*"},
		},
	}

	for _, tt := range tests {
		actual := ParseRedisCommandArgs(tt.input)
		if !reflect.DeepEqual(actual, tt.expected) {
			t.Errorf("ParseRedisCommandArgs(%q) = %v, expected %v", tt.input, actual, tt.expected)
		}
	}
}

func TestSplitRedisStatements(t *testing.T) {
	input := `# Comment line
-- Another comment
SET foo 1; GET foo

# End comment
KEYS *`

	expected := []string{"SET foo 1", "GET foo", "KEYS *"}
	actual := splitRedisStatements(input)

	if !reflect.DeepEqual(actual, expected) {
		t.Errorf("splitRedisStatements() = %v, expected %v", actual, expected)
	}
}

func TestExtractKeyName(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		{input: `"users"`, expected: "users"},
		{input: "`db0`.`users`", expected: "users"},
		{input: `"db0"."my_key"`, expected: "my_key"},
		{input: "users", expected: "users"},
	}

	for _, tt := range tests {
		actual := extractKeyName(tt.input)
		if actual != tt.expected {
			t.Errorf("extractKeyName(%q) = %q, expected %q", tt.input, actual, tt.expected)
		}
	}
}

func TestGenerateDMLPreview(t *testing.T) {
	r := &RedisDriver{}
	changes := []driver.RowChange{
		{
			Type: "insert",
			Changes: map[string]any{
				"value": "bar",
			},
		},
		{
			Type: "delete",
			PrimaryKey: map[string]any{
				"field": "age",
			},
		},
	}

	stmts, err := r.GenerateDMLPreview("db0", "db0", "mykey", changes)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(stmts) != 2 {
		t.Fatalf("expected 2 statements, got %d", len(stmts))
	}
	if stmts[0] != `SET mykey "bar"` {
		t.Errorf("expected SET mykey \"bar\", got %q", stmts[0])
	}
	if stmts[1] != `HDEL mykey age` {
		t.Errorf("expected HDEL mykey age, got %q", stmts[1])
	}
}

func TestRedisTTLHandling(t *testing.T) {
	// 1. parseRedisTTL test
	dur, isPersist, err := parseRedisTTL("no ttl")
	if err != nil || !isPersist {
		t.Errorf("parseRedisTTL('no ttl') error = %v, isPersist = %v", err, isPersist)
	}

	dur, isPersist, err = parseRedisTTL("60")
	if err != nil || isPersist || dur.Seconds() != 60 {
		t.Errorf("parseRedisTTL('60') dur = %v, want 60s", dur)
	}

	dur, isPersist, err = parseRedisTTL("1h")
	if err != nil || isPersist || dur.Hours() != 1 {
		t.Errorf("parseRedisTTL('1h') dur = %v, want 1h", dur)
	}

	dur, isPersist, err = parseRedisTTL("2d")
	if err != nil || isPersist || dur.Hours() != 48 {
		t.Errorf("parseRedisTTL('2d') dur = %v, want 48h", dur)
	}

	// 2. GenerateDMLPreview with TTL
	r := &RedisDriver{}
	changes := []driver.RowChange{
		{
			Type: "update",
			PrimaryKey: map[string]any{
				"key": "user_session",
			},
			Changes: map[string]any{
				"ttl": "3600",
			},
		},
		{
			Type: "update",
			PrimaryKey: map[string]any{
				"key": "persistent_key",
			},
			Changes: map[string]any{
				"ttl": "no ttl",
			},
		},
	}

	stmts, err := r.GenerateDMLPreview("db0", "db0", "keys", changes)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(stmts) != 2 {
		t.Fatalf("expected 2 stmts, got %d", len(stmts))
	}
	if stmts[0] != "EXPIRE user_session 3600" {
		t.Errorf("expected 'EXPIRE user_session 3600', got %q", stmts[0])
	}
	if stmts[1] != "PERSIST persistent_key" {
		t.Errorf("expected 'PERSIST persistent_key', got %q", stmts[1])
	}
}

type mockClusterSlot struct {
	start int
	end   int
	host  string
	port  int
	id    string
}

type mockRedisServer struct {
	ln            net.Listener
	mu            sync.Mutex
	commands      [][]string
	lists         map[string][]string
	types         map[string]string
	kv            map[string]string
	zsets         map[string][]goredis.Z
	scanKeys      []string
	rejectDB      bool
	infoServer    string
	modules       []string
	moduleListErr string
	clusterSlots  []mockClusterSlot
	pubsubSubs    map[net.Conn]*mockPubSubSub
}

type mockPubSubSub struct {
	conn     net.Conn
	writeMu  sync.Mutex
	channels map[string]bool
	patterns map[string]bool
}

func newMockRedisServer(t *testing.T) *mockRedisServer {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	s := &mockRedisServer{
		ln:    ln,
		lists:      make(map[string][]string),
		types:      make(map[string]string),
		kv:         make(map[string]string),
		zsets:      make(map[string][]goredis.Z),
		pubsubSubs: make(map[net.Conn]*mockPubSubSub),
	}
	go s.serve()
	t.Cleanup(func() { _ = ln.Close() })
	return s
}

func (s *mockRedisServer) addr() string {
	return s.ln.Addr().String()
}

func (s *mockRedisServer) recorded() [][]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([][]string, len(s.commands))
	copy(out, s.commands)
	return out
}

func (s *mockRedisServer) serve() {
	for {
		conn, err := s.ln.Accept()
		if err != nil {
			return
		}
		go s.handleConn(conn)
	}
}

func readRESPCommand(r *bufio.Reader) ([]string, error) {
	line, err := r.ReadString('\n')
	if err != nil {
		return nil, err
	}
	line = strings.TrimRight(line, "\r\n")
	if !strings.HasPrefix(line, "*") {
		return strings.Fields(line), nil
	}
	n, err := strconv.Atoi(line[1:])
	if err != nil {
		return nil, err
	}
	args := make([]string, 0, n)
	for i := 0; i < n; i++ {
		hdr, err := r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		hdr = strings.TrimRight(hdr, "\r\n")
		if !strings.HasPrefix(hdr, "$") {
			return nil, fmt.Errorf("unexpected resp hdr %q", hdr)
		}
		sz, err := strconv.Atoi(hdr[1:])
		if err != nil {
			return nil, err
		}
		buf := make([]byte, sz+2)
		if _, err := io.ReadFull(r, buf); err != nil {
			return nil, err
		}
		args = append(args, string(buf[:sz]))
	}
	return args, nil
}

func (s *mockRedisServer) handleConn(c net.Conn) {
	defer func() {
		s.mu.Lock()
		delete(s.pubsubSubs, c)
		s.mu.Unlock()
		c.Close()
	}()
	r := bufio.NewReader(c)
	inMulti := false
	queuedCount := 0

	for {
		args, err := readRESPCommand(r)
		if err != nil {
			return
		}
		if len(args) == 0 {
			continue
		}
		cmd := strings.ToUpper(args[0])

		s.mu.Lock()
		s.commands = append(s.commands, args)
		s.mu.Unlock()

		// Handle connection handshake/maintenance commands
		switch cmd {
		case "HELLO":
			// Force RESP2 fallback or reply with simple error so go-redis uses RESP2
			_, _ = c.Write([]byte("-ERR unknown command 'HELLO'\r\n"))
			continue
		case "CLIENT":
			_, _ = c.Write([]byte("+OK\r\n"))
			continue
		case "PING":
			_, _ = c.Write([]byte("+PONG\r\n"))
			continue
		case "QUIT":
			_, _ = c.Write([]byte("+OK\r\n"))
			return
		case "SELECT":
			if s.rejectDB {
				_, _ = c.Write([]byte("-ERR SELECT is not allowed in cluster mode\r\n"))
				continue
			}
			_, _ = c.Write([]byte("+OK\r\n"))
			continue
		case "MULTI":
			inMulti = true
			queuedCount = 0
			_, _ = c.Write([]byte("+OK\r\n"))
			continue
		case "EXEC":
			inMulti = false
			_, _ = fmt.Fprintf(c, "*%d\r\n", queuedCount)
			for i := 0; i < queuedCount; i++ {
				_, _ = c.Write([]byte(":1\r\n"))
			}
			queuedCount = 0
			continue
		case "DISCARD":
			inMulti = false
			queuedCount = 0
			_, _ = c.Write([]byte("+OK\r\n"))
			continue
		}

		if inMulti {
			queuedCount++
			_, _ = c.Write([]byte("+QUEUED\r\n"))
			continue
		}

		switch cmd {
		case "SCAN":
			var typeOpt string
			for i := 2; i+1 < len(args); i++ {
				if strings.EqualFold(args[i], "TYPE") {
					typeOpt = args[i+1]
				}
			}
			s.mu.Lock()
			var matched []string
			for _, k := range s.scanKeys {
				if typeOpt != "" {
					kt := s.types[k]
					if kt == "" {
						kt = "string"
					}
					if !strings.EqualFold(kt, typeOpt) {
						continue
					}
				}
				matched = append(matched, k)
			}
			s.mu.Unlock()
			_, _ = fmt.Fprintf(c, "*2\r\n$1\r\n0\r\n*%d\r\n", len(matched))
			for _, k := range matched {
				_, _ = fmt.Fprintf(c, "$%d\r\n%s\r\n", len(k), k)
			}
		case "TYPE":
			s.mu.Lock()
			t := s.types[args[1]]
			s.mu.Unlock()
			if t == "" {
				t = "string"
			}
			_, _ = fmt.Fprintf(c, "+%s\r\n", t)
		case "GET":
			s.mu.Lock()
			val, ok := s.kv[args[1]]
			s.mu.Unlock()
			if !ok {
				_, _ = c.Write([]byte("$-1\r\n"))
			} else {
				_, _ = fmt.Fprintf(c, "$%d\r\n%s\r\n", len(val), val)
			}
		case "STRLEN":
			s.mu.Lock()
			val := s.kv[args[1]]
			s.mu.Unlock()
			_, _ = fmt.Fprintf(c, ":%d\r\n", len(val))
		case "GETRANGE":
			s.mu.Lock()
			val := s.kv[args[1]]
			s.mu.Unlock()
			startIdx, _ := strconv.Atoi(args[2])
			endIdx, _ := strconv.Atoi(args[3])
			if startIdx < 0 {
				startIdx = len(val) + startIdx
			}
			if endIdx < 0 {
				endIdx = len(val) + endIdx
			}
			if startIdx < 0 {
				startIdx = 0
			}
			if endIdx >= len(val) {
				endIdx = len(val) - 1
			}
			var sub string
			if len(val) > 0 && startIdx <= endIdx && startIdx < len(val) {
				sub = val[startIdx : endIdx+1]
			}
			_, _ = fmt.Fprintf(c, "$%d\r\n%s\r\n", len(sub), sub)
		case "XLEN":
			_, _ = c.Write([]byte(":0\r\n"))
		case "MEMORY":
			_, _ = c.Write([]byte(":64\r\n"))
		case "INFO":
			s.mu.Lock()
			info := s.infoServer
			s.mu.Unlock()
			if info == "" {
				info = "# Server\r\nredis_version:7.4.1\r\nredis_mode:standalone\r\n"
			}
			_, _ = fmt.Fprintf(c, "$%d\r\n%s\r\n", len(info), info)
		case "MODULE":
			s.mu.Lock()
			modErr := s.moduleListErr
			mods := append([]string(nil), s.modules...)
			s.mu.Unlock()
			if modErr != "" {
				_, _ = fmt.Fprintf(c, "-%s\r\n", modErr)
			} else {
				_, _ = fmt.Fprintf(c, "*%d\r\n", len(mods))
				for _, m := range mods {
					_, _ = fmt.Fprintf(c, "*4\r\n$4\r\nname\r\n$%d\r\n%s\r\n$3\r\nver\r\n:1\r\n", len(m), m)
				}
			}
		case "HGET":
			_, _ = c.Write([]byte("$3\r\nval\r\n"))
		case "ZSCORE":
			_, _ = c.Write([]byte("$3\r\n100\r\n"))
		case "ZRANGE":
			key := ""
			if len(args) > 1 {
				key = args[1]
			}
			s.mu.Lock()
			items := append([]goredis.Z(nil), s.zsets[key]...)
			s.mu.Unlock()
			withScores := len(args) > 4 && strings.EqualFold(args[4], "WITHSCORES")
			if withScores {
				_, _ = fmt.Fprintf(c, "*%d\r\n", len(items)*2)
				for _, item := range items {
					mStr := fmt.Sprint(item.Member)
					var sStr string
					if math.IsInf(item.Score, 1) {
						sStr = "inf"
					} else if math.IsInf(item.Score, -1) {
						sStr = "-inf"
					} else {
						sStr = strconv.FormatFloat(item.Score, 'g', -1, 64)
					}
					_, _ = fmt.Fprintf(c, "$%d\r\n%s\r\n$%d\r\n%s\r\n", len(mStr), mStr, len(sStr), sStr)
				}
			} else {
				_, _ = fmt.Fprintf(c, "*%d\r\n", len(items))
				for _, item := range items {
					mStr := fmt.Sprint(item.Member)
					_, _ = fmt.Fprintf(c, "$%d\r\n%s\r\n", len(mStr), mStr)
				}
			}
		case "XADD":
			_, _ = c.Write([]byte("$3\r\n1-0\r\n"))
		case "SET":
			_, _ = c.Write([]byte("+OK\r\n"))
		case "PTTL", "TTL":
			_, _ = c.Write([]byte(":-1\r\n"))
		case "HSET", "HDEL", "RPUSH", "SADD", "SREM", "ZADD", "ZREM", "XDEL", "JSON.DEL", "DEL", "PEXPIRE", "EXPIRE", "PERSIST":
			_, _ = c.Write([]byte(":1\r\n"))
		case "DBSIZE":
			s.mu.Lock()
			n := len(s.scanKeys)
			s.mu.Unlock()
			_, _ = fmt.Fprintf(c, ":%d\r\n", n)
		case "CLUSTER":
			if len(args) > 1 && strings.EqualFold(args[1], "SLOTS") {
				s.mu.Lock()
				slots := append([]mockClusterSlot(nil), s.clusterSlots...)
				s.mu.Unlock()
				_, _ = fmt.Fprintf(c, "*%d\r\n", len(slots))
				for _, sl := range slots {
					_, _ = fmt.Fprintf(c, "*3\r\n:%d\r\n:%d\r\n*3\r\n$%d\r\n%s\r\n:%d\r\n$%d\r\n%s\r\n",
						sl.start, sl.end,
						len(sl.host), sl.host,
						sl.port,
						len(sl.id), sl.id,
					)
				}
			} else {
				_, _ = c.Write([]byte("-ERR unknown CLUSTER subcommand\r\n"))
			}
		case "FT._LIST":
			_, _ = c.Write([]byte("*0\r\n"))
		case "EVALSHA":
			_, _ = c.Write([]byte("-NOSCRIPT No matching script. Please use EVAL.\r\n"))
		case "EVAL":
			// EVAL <script> 1 <key> <idx> <sentinel>
			if len(args) >= 6 {
				key := args[3]
				idx, _ := strconv.Atoi(args[4])
				s.mu.Lock()
				lst := s.lists[key]
				var removed int
				if idx >= 0 && idx < len(lst) {
					s.lists[key] = append(lst[:idx], lst[idx+1:]...)
					removed = 1
				}
				s.mu.Unlock()
				_, _ = fmt.Fprintf(c, ":%d\r\n", removed)
			} else {
				_, _ = c.Write([]byte(":0\r\n"))
			}
		case "SUBSCRIBE":
			s.mu.Lock()
			sub := s.pubsubSubs[c]
			if sub == nil {
				sub = &mockPubSubSub{
					conn:     c,
					channels: make(map[string]bool),
					patterns: make(map[string]bool),
				}
				s.pubsubSubs[c] = sub
			}
			for _, ch := range args[1:] {
				sub.channels[ch] = true
			}
			total := len(sub.channels) + len(sub.patterns)
			s.mu.Unlock()
			sub.writeMu.Lock()
			for _, ch := range args[1:] {
				_, _ = fmt.Fprintf(c, "*3\r\n$9\r\nsubscribe\r\n$%d\r\n%s\r\n:%d\r\n", len(ch), ch, total)
			}
			sub.writeMu.Unlock()
		case "PSUBSCRIBE":
			s.mu.Lock()
			sub := s.pubsubSubs[c]
			if sub == nil {
				sub = &mockPubSubSub{
					conn:     c,
					channels: make(map[string]bool),
					patterns: make(map[string]bool),
				}
				s.pubsubSubs[c] = sub
			}
			for _, pat := range args[1:] {
				sub.patterns[pat] = true
			}
			total := len(sub.channels) + len(sub.patterns)
			s.mu.Unlock()
			sub.writeMu.Lock()
			for _, pat := range args[1:] {
				_, _ = fmt.Fprintf(c, "*3\r\n$10\r\npsubscribe\r\n$%d\r\n%s\r\n:%d\r\n", len(pat), pat, total)
			}
			sub.writeMu.Unlock()
		case "UNSUBSCRIBE":
			s.mu.Lock()
			sub := s.pubsubSubs[c]
			if sub != nil {
				if len(args) == 1 {
					sub.channels = make(map[string]bool)
				} else {
					for _, ch := range args[1:] {
						delete(sub.channels, ch)
					}
				}
			}
			s.mu.Unlock()
			if sub != nil {
				sub.writeMu.Lock()
				for _, ch := range args[1:] {
					_, _ = fmt.Fprintf(c, "*3\r\n$11\r\nunsubscribe\r\n$%d\r\n%s\r\n:0\r\n", len(ch), ch)
				}
				sub.writeMu.Unlock()
			}
		case "PUNSUBSCRIBE":
			s.mu.Lock()
			sub := s.pubsubSubs[c]
			if sub != nil {
				if len(args) == 1 {
					sub.patterns = make(map[string]bool)
				} else {
					for _, pat := range args[1:] {
						delete(sub.patterns, pat)
					}
				}
			}
			s.mu.Unlock()
			if sub != nil {
				sub.writeMu.Lock()
				for _, pat := range args[1:] {
					_, _ = fmt.Fprintf(c, "*3\r\n$12\r\npunsubscribe\r\n$%d\r\n%s\r\n:0\r\n", len(pat), pat)
				}
				sub.writeMu.Unlock()
			}
		case "PUBLISH":
			if len(args) < 3 {
				_, _ = c.Write([]byte("-ERR wrong number of arguments for 'publish' command\r\n"))
				continue
			}
			ch := args[1]
			payload := args[2]
			var delivered int
			type delivery struct {
				sub     *mockPubSubSub
				pattern string
			}
			var deliveries []delivery
			s.mu.Lock()
			for _, sub := range s.pubsubSubs {
				if sub.channels[ch] {
					deliveries = append(deliveries, delivery{sub: sub})
				}
				for pat := range sub.patterns {
					if matched, _ := filepath.Match(pat, ch); matched {
						deliveries = append(deliveries, delivery{sub: sub, pattern: pat})
					}
				}
			}
			s.mu.Unlock()
			for _, d := range deliveries {
				d.sub.writeMu.Lock()
				if d.pattern != "" {
					_, _ = fmt.Fprintf(d.sub.conn, "*4\r\n$8\r\npmessage\r\n$%d\r\n%s\r\n$%d\r\n%s\r\n$%d\r\n%s\r\n",
						len(d.pattern), d.pattern, len(ch), ch, len(payload), payload)
				} else {
					_, _ = fmt.Fprintf(d.sub.conn, "*3\r\n$7\r\nmessage\r\n$%d\r\n%s\r\n$%d\r\n%s\r\n",
						len(ch), ch, len(payload), payload)
				}
				d.sub.writeMu.Unlock()
				delivered++
			}
			_, _ = fmt.Fprintf(c, ":%d\r\n", delivered)
		default:
			_, _ = c.Write([]byte("+OK\r\n"))
		}
	}
}

func TestNoSelectSentForDB0(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.rejectDB = true

	drv, err := NewRedisDriverWithOptions(&goredis.Options{
		Addr:     srv.addr(),
		PoolSize: 2,
	}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	if _, err := drv.ListObjects(ctx, "db0", "db0"); err != nil {
		t.Fatalf("ListObjects(db0) failed: %v", err)
	}
	if _, err := drv.GetTableStructure(ctx, "db0", "db0", "mykey"); err != nil {
		t.Fatalf("GetTableStructure(db0) failed: %v", err)
	}
	if _, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: "GET foo"}); err != nil {
		t.Fatalf("Execute(db0) failed: %v", err)
	}
	if _, err := drv.ApplyChanges(ctx, "db0", "db0", "keys", []driver.RowChange{
		{Type: "insert", PrimaryKey: map[string]any{"key": "k1"}, Changes: map[string]any{"value": "v1"}},
	}); err != nil {
		t.Fatalf("ApplyChanges(db0) failed: %v", err)
	}

	for _, cmd := range srv.recorded() {
		if strings.EqualFold(cmd[0], "SELECT") {
			t.Fatalf("unexpected SELECT command sent for db0: %v", cmd)
		}
	}
}

func TestMultiWithoutExecDoesNotPoisonPool(t *testing.T) {
	srv := newMockRedisServer(t)
	drv, err := NewRedisDriverWithOptions(&goredis.Options{
		Addr:     srv.addr(),
		PoolSize: 1,
	}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	res, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: "MULTI"})
	if err != nil {
		t.Fatalf("Execute(MULTI) failed: %v", err)
	}
	if len(res.Results) < 2 || !strings.Contains(res.Results[len(res.Results)-1].Error, "not committed") {
		t.Fatalf("expected uncommitted MULTI warning in Results, got %+v", res.Results)
	}

	// PoolSize is 1; subsequent ApplyChanges and ListObjects must NOT receive +QUEUED
	affected, err := drv.ApplyChanges(ctx, "db0", "db0", "keys", []driver.RowChange{
		{Type: "insert", PrimaryKey: map[string]any{"key": "k1"}, Changes: map[string]any{"value": "v1"}},
	})
	if err != nil || affected != 1 {
		t.Fatalf("ApplyChanges after MULTI failed: affected=%d err=%v", affected, err)
	}
	if _, err := drv.ListObjects(ctx, "db0", "db0"); err != nil {
		t.Fatalf("ListObjects after MULTI failed: %v", err)
	}
}

func TestBlockingMonitorAndSubscribeRejectedInConsole(t *testing.T) {
	srv := newMockRedisServer(t)
	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	for _, cmd := range []string{"MONITOR", "SUBSCRIBE ch", "PSUBSCRIBE ch:*"} {
		if _, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: cmd}); err == nil {
			t.Fatalf("expected error for blocking command %q, got nil", cmd)
		}
	}
}

func TestApplyChangesStreamDeleteUsesXDel(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.types["mystream"] = "stream"
	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	n, err := drv.ApplyChanges(ctx, "db0", "db0", "mystream", []driver.RowChange{
		{Type: "delete", PrimaryKey: map[string]any{"id": "1-0"}},
	})
	if err != nil || n != 1 {
		t.Fatalf("ApplyChanges stream delete failed: n=%d err=%v", n, err)
	}

	var sawXDel bool
	for _, cmd := range srv.recorded() {
		if strings.EqualFold(cmd[0], "DEL") {
			t.Fatalf("unexpected DEL command on stream delete: %v", cmd)
		}
		if strings.EqualFold(cmd[0], "XDEL") && len(cmd) == 3 && cmd[1] == "mystream" && cmd[2] == "1-0" {
			sawXDel = true
		}
	}
	if !sawXDel {
		t.Fatalf("expected XDEL mystream 1-0, recorded: %v", srv.recorded())
	}
}

func TestApplyChangesJSONDeleteUsesJSONDel(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.types["myjson"] = "ReJSON-RL"
	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	n, err := drv.ApplyChanges(ctx, "db0", "db0", "myjson", []driver.RowChange{
		{Type: "delete", PrimaryKey: map[string]any{"path": "$.a"}},
	})
	if err != nil || n != 1 {
		t.Fatalf("ApplyChanges json delete failed: n=%d err=%v", n, err)
	}
	if _, err := drv.ApplyChanges(ctx, "db0", "db0", "myjson", []driver.RowChange{
		{Type: "delete", PrimaryKey: map[string]any{"path": "$"}},
	}); err == nil {
		t.Fatalf("expected error when deleting root JSON path '$'")
	}

	var sawJSONDel bool
	for _, cmd := range srv.recorded() {
		if strings.EqualFold(cmd[0], "DEL") {
			t.Fatalf("unexpected DEL command on JSON delete: %v", cmd)
		}
		if strings.EqualFold(cmd[0], "JSON.DEL") && len(cmd) == 3 && cmd[1] == "myjson" && cmd[2] == "$.a" {
			sawJSONDel = true
		}
	}
	if !sawJSONDel {
		t.Fatalf("expected JSON.DEL myjson $.a, recorded: %v", srv.recorded())
	}
}

func TestApplyChangesListMultiDeleteDescendingAndAtomic(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.types["mylist"] = "list"
	srv.lists["mylist"] = []string{"a", "b", "c", "d"}
	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	// Delete index 1 ("b") and index 2 ("c") in ascending input order
	n, err := drv.ApplyChanges(ctx, "db0", "db0", "mylist", []driver.RowChange{
		{Type: "delete", PrimaryKey: map[string]any{"index": 1}},
		{Type: "delete", PrimaryKey: map[string]any{"index": 2}},
	})
	if err != nil || n != 2 {
		t.Fatalf("ApplyChanges list multi-delete failed: n=%d err=%v", n, err)
	}

	srv.mu.Lock()
	got := append([]string(nil), srv.lists["mylist"]...)
	srv.mu.Unlock()
	want := []string{"a", "d"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("list after multi-delete = %v, want %v", got, want)
	}
}

func TestParseAndPreviewSubSecondTTL(t *testing.T) {
	dur, isPersist, err := parseRedisTTL("500ms")
	if err != nil || isPersist || dur != 500*time.Millisecond {
		t.Fatalf("parseRedisTTL('500ms') = (%v, %v, %v), want (500ms, false, nil)", dur, isPersist, err)
	}
	if _, _, err := parseRedisTTL("0"); err == nil {
		t.Fatalf("expected error for parseRedisTTL('0')")
	}

	r := &RedisDriver{}
	stmts, err := r.GenerateDMLPreview("db0", "db0", "keys", []driver.RowChange{
		{
			Type:       "update",
			PrimaryKey: map[string]any{"key": "mykey"},
			Changes:    map[string]any{"ttl": "500ms"},
		},
		{
			Type:       "update",
			PrimaryKey: map[string]any{"key": "mykey"},
			Changes:    map[string]any{"value": "bar"},
		},
	})
	if err != nil {
		t.Fatalf("GenerateDMLPreview: %v", err)
	}
	if len(stmts) != 2 {
		t.Fatalf("expected 2 stmts, got %d: %v", len(stmts), stmts)
	}
	if stmts[0] != "PEXPIRE mykey 500" {
		t.Errorf("stmts[0] = %q, want 'PEXPIRE mykey 500'", stmts[0])
	}
	if stmts[1] != `SET mykey "bar" KEEPTTL` {
		t.Errorf("stmts[1] = %q, want 'SET mykey \"bar\" KEEPTTL'", stmts[1])
	}
}

func TestFormatRedisResult_RESP3Types(t *testing.T) {
	// 1. map[any]any sorted alphabetically
	cols, rows, affected, errMsg := formatRedisResult("HGETALL", map[any]any{
		"b": "2",
		"a": int64(1),
		"nested": map[any]any{
			"x": []any{"p", "q"},
		},
	}, nil)
	if errMsg != "" {
		t.Fatalf("unexpected error: %s", errMsg)
	}
	if len(cols) != 2 || cols[0].Name != "Key" || cols[1].Name != "Value" {
		t.Fatalf("unexpected columns: %+v", cols)
	}
	if affected != 3 || len(rows) != 3 {
		t.Fatalf("expected 3 rows, got affected=%d rows=%v", affected, rows)
	}
	if !reflect.DeepEqual(rows[0], []any{"a", "1"}) {
		t.Errorf("rows[0] = %v, want [a 1]", rows[0])
	}
	if !reflect.DeepEqual(rows[1], []any{"b", "2"}) {
		t.Errorf("rows[1] = %v, want [b 2]", rows[1])
	}
	if rows[2][0] != "nested" || rows[2][1] != `{"x":["p","q"]}` {
		t.Errorf("rows[2] = %v, want [nested {\"x\":[\"p\",\"q\"]}]", rows[2])
	}

	// 2. float64 finite, +Inf, -Inf, NaN
	_, fRows, _, _ := formatRedisResult("ZSCORE", float64(3.14), nil)
	if !reflect.DeepEqual(fRows, [][]any{{float64(3.14)}}) {
		t.Errorf("float64(3.14) = %v", fRows)
	}
	_, infRows, _, _ := formatRedisResult("ZSCORE", math.Inf(1), nil)
	if !reflect.DeepEqual(infRows, [][]any{{"+inf"}}) {
		t.Errorf("+Inf = %v", infRows)
	}
	_, negInfRows, _, _ := formatRedisResult("ZSCORE", math.Inf(-1), nil)
	if !reflect.DeepEqual(negInfRows, [][]any{{"-inf"}}) {
		t.Errorf("-Inf = %v", negInfRows)
	}
	_, nanRows, _, _ := formatRedisResult("ZSCORE", math.NaN(), nil)
	if !reflect.DeepEqual(nanRows, [][]any{{"nan"}}) {
		t.Errorf("NaN = %v", nanRows)
	}

	// 3. *big.Int
	_, bigRows, _, _ := formatRedisResult("GET", big.NewInt(999), nil)
	if !reflect.DeepEqual(bigRows, [][]any{{"999"}}) {
		t.Errorf("big.Int = %v", bigRows)
	}

	// 4. SCAN result [cursor, [k1, k2]]
	scanCols, scanRows, scanAffected, _ := formatRedisResult("SCAN", []any{"42", []any{"k1", "k2"}}, nil)
	if len(scanCols) != 3 || scanCols[0].Name != "Cursor" || scanCols[1].Name != "#" || scanCols[2].Name != "Member/Key" {
		t.Fatalf("unexpected SCAN columns: %+v", scanCols)
	}
	if scanAffected != 2 || len(scanRows) != 2 {
		t.Fatalf("expected 2 SCAN rows, got affected=%d rows=%v", scanAffected, scanRows)
	}
	if !reflect.DeepEqual(scanRows[0], []any{"42", 1, "k1"}) || !reflect.DeepEqual(scanRows[1], []any{"42", 2, "k2"}) {
		t.Errorf("unexpected SCAN rows: %v", scanRows)
	}
}

func TestExtractKeyNameWithDotsSpacesSemicolons(t *testing.T) {
	tests := []struct {
		input    string
		expected string
	}{
		{input: `"ratelimit:192.168.1.1"`, expected: "ratelimit:192.168.1.1"},
		{input: `"db0"."ratelimit:192.168.1.1"`, expected: "ratelimit:192.168.1.1"},
		{input: "`db0`.`user.keys`", expected: "user.keys"},
		{input: `"my key;v1"`, expected: "my key;v1"},
		{input: `app.config`, expected: "app.config"},
		{input: `db0.mykey`, expected: "mykey"},
		{input: `rate:1.2.3.4`, expected: "rate:1.2.3.4"},
	}
	for _, tt := range tests {
		actual := extractKeyName(tt.input)
		if actual != tt.expected {
			t.Errorf("extractKeyName(%q) = %q, expected %q", tt.input, actual, tt.expected)
		}
	}
}

func TestExecuteSelectStarOnDottedAndSpacedKey(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.kv["ratelimit:192.168.1.1"] = "99"
	srv.kv["my key;v1"] = "hello"
	srv.types["user.keys"] = "string"
	srv.kv["user.keys"] = "not-the-keys-list"

	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()

	res1, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: `SELECT * FROM "ratelimit:192.168.1.1"`})
	if err != nil {
		t.Fatalf("Execute dotted key: %v", err)
	}
	if len(res1.Rows) != 1 || res1.Rows[0][0] != "ratelimit:192.168.1.1" || res1.Rows[0][1] != "99" {
		t.Fatalf("unexpected rows for dotted key: %v", res1.Rows)
	}

	res2, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: `SELECT * FROM "my key;v1"`})
	if err != nil {
		t.Fatalf("Execute spaced/semicolon key: %v", err)
	}
	if len(res2.Rows) != 1 || res2.Rows[0][0] != "my key;v1" || res2.Rows[0][1] != "hello" {
		t.Fatalf("unexpected rows for spaced/semicolon key: %v", res2.Rows)
	}

	res3, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: `SELECT COUNT(*) FROM "my key;v1"`})
	if err != nil {
		t.Fatalf("Execute COUNT(*) spaced/semicolon key: %v", err)
	}
	if len(res3.Rows) != 1 || res3.Rows[0][0] != int64(1) {
		t.Fatalf("unexpected COUNT(*) rows: %v", res3.Rows)
	}

	// Key named "user.keys" must not be treated as the database "keys" list view
	st, err := drv.GetTableStructure(ctx, "db0", "db0", "user.keys")
	if err != nil {
		t.Fatalf("GetTableStructure('user.keys'): %v", err)
	}
	if st.Name != "user.keys" || len(st.Columns) != 4 {
		t.Fatalf("GetTableStructure('user.keys') misidentified table: %+v", st)
	}
}

func TestExecuteKeysListQueryWithGlobPatterns(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.scanKeys = []string{"user:1", "apikey:abc", "my_session_1", "other"}
	srv.types["user:1"] = "hash"
	srv.types["apikey:abc"] = "string"
	srv.types["my_session_1"] = "string"
	srv.types["other"] = "string"

	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()
	cases := []struct {
		sql      string
		wantKeys []string
	}{
		{sql: `SELECT * FROM keys WHERE (key LIKE 'user:*')`, wantKeys: []string{"user:1"}},
		{sql: `SELECT * FROM keys WHERE (key MATCH 'apikey:*')`, wantKeys: []string{"apikey:abc"}},
		{sql: `SELECT * FROM keys WHERE (key LIKE '*session*')`, wantKeys: []string{"my_session_1"}},
		{sql: `SELECT * FROM keys WHERE (key LIKE 'u?er:[0-9]')`, wantKeys: []string{"user:1"}},
		{sql: `SELECT * FROM keys WHERE (type = 'hash')`, wantKeys: []string{"user:1"}},
	}

	for _, tc := range cases {
		res, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: tc.sql})
		if err != nil {
			t.Fatalf("Execute(%q): %v", tc.sql, err)
		}
		var got []string
		for _, r := range res.Rows {
			got = append(got, fmt.Sprint(r[0]))
		}
		if !reflect.DeepEqual(got, tc.wantKeys) {
			t.Errorf("Execute(%q) keys = %v, want %v", tc.sql, got, tc.wantKeys)
		}
	}
}

func TestApplyChangesAllCollectionTypes(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.types["myhash"] = "hash"
	srv.types["mylist"] = "list"
	srv.types["myset"] = "set"
	srv.types["myzset"] = "zset"
	srv.types["myjson"] = "ReJSON-RL"
	srv.types["mystream"] = "stream"

	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()
	ctx := context.Background()

	// 1. Hash insert & update with field rename
	if n, err := drv.ApplyChanges(ctx, "db0", "db0", "myhash", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"field": "f1", "value": "v1"}},
		{Type: "update", PrimaryKey: map[string]any{"field": "f1"}, Changes: map[string]any{"field": "f2"}},
	}); err != nil || n != 2 {
		t.Fatalf("Hash ApplyChanges failed: n=%d err=%v", n, err)
	}

	// 2. List insert & update
	if n, err := drv.ApplyChanges(ctx, "db0", "db0", "mylist", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"value": "item1"}},
		{Type: "update", PrimaryKey: map[string]any{"index": 0}, Changes: map[string]any{"value": "item1_edited"}},
	}); err != nil || n != 2 {
		t.Fatalf("List ApplyChanges failed: n=%d err=%v", n, err)
	}

	// 3. Set insert & update
	if n, err := drv.ApplyChanges(ctx, "db0", "db0", "myset", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"member": "m1"}},
		{Type: "update", PrimaryKey: map[string]any{"member": "m1"}, Changes: map[string]any{"member": "m2"}},
	}); err != nil || n != 2 {
		t.Fatalf("Set ApplyChanges failed: n=%d err=%v", n, err)
	}

	// 4. ZSet insert & update
	if n, err := drv.ApplyChanges(ctx, "db0", "db0", "myzset", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"member": "alice", "score": 100}},
		{Type: "update", PrimaryKey: map[string]any{"member": "alice"}, Changes: map[string]any{"score": 250}},
	}); err != nil || n != 2 {
		t.Fatalf("ZSet ApplyChanges failed: n=%d err=%v", n, err)
	}

	// 5. JSON update (JSON.SET) and invalid JSON rejection
	if n, err := drv.ApplyChanges(ctx, "db0", "db0", "myjson", []driver.RowChange{
		{Type: "update", PrimaryKey: map[string]any{"path": "$"}, Changes: map[string]any{"value": `{"a":1}`}},
	}); err != nil || n != 1 {
		t.Fatalf("JSON ApplyChanges failed: n=%d err=%v", n, err)
	}
	if _, err := drv.ApplyChanges(ctx, "db0", "db0", "myjson", []driver.RowChange{
		{Type: "update", PrimaryKey: map[string]any{"path": "$"}, Changes: map[string]any{"value": `{not-json`}},
	}); err == nil {
		t.Fatalf("expected error for invalid JSON value")
	}

	// 6. Stream insert (XADD) and immutable update rejection
	if n, err := drv.ApplyChanges(ctx, "db0", "db0", "mystream", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"id": "*", "fields": `{"event":"login"}`}},
	}); err != nil || n != 1 {
		t.Fatalf("Stream insert failed: n=%d err=%v", n, err)
	}
	if _, err := drv.ApplyChanges(ctx, "db0", "db0", "mystream", []driver.RowChange{
		{Type: "update", PrimaryKey: map[string]any{"id": "1-0"}, Changes: map[string]any{"fields": `{"event":"logout"}`}},
	}); err == nil {
		t.Fatalf("expected error for stream in-place update")
	}

	// 7. RediSearch insert
	if n, err := drv.ApplyChanges(ctx, "db0", "db0", "idx:users", []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"_key": "doc:1", "name": "Alice"}},
	}); err != nil || n != 1 {
		t.Fatalf("RediSearch insert failed: n=%d err=%v", n, err)
	}

	// Verify key commands were sent
	recorded := srv.recorded()
	wantCmds := map[string]bool{
		"HSET":     false,
		"HDEL":     false,
		"RPUSH":    false,
		"LSET":     false,
		"SADD":     false,
		"SREM":     false,
		"ZADD":     false,
		"JSON.SET": false,
		"XADD":     false,
	}
	for _, cmd := range recorded {
		upper := strings.ToUpper(cmd[0])
		if _, ok := wantCmds[upper]; ok {
			wantCmds[upper] = true
		}
	}
	for k, seen := range wantCmds {
		if !seen {
			t.Errorf("expected command %s to be sent, recorded=%v", k, recorded)
		}
	}
}

func TestExecuteKeysListQueryUsesGetRangeAndStrLen(t *testing.T) {
	srv := newMockRedisServer(t)
	bigVal := strings.Repeat("a", 2048)
	srv.scanKeys = []string{"bigkey", "smallkey"}
	srv.types["bigkey"] = "string"
	srv.types["smallkey"] = "string"
	srv.kv["bigkey"] = bigVal
	srv.kv["smallkey"] = "hello"

	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	res, err := drv.Execute(context.Background(), driver.QueryRequest{
		Database: "db0",
		SQL:      "SELECT * FROM keys",
	})
	if err != nil {
		t.Fatalf("Execute keys: %v", err)
	}
	if len(res.Rows) != 2 {
		t.Fatalf("expected 2 rows, got %d", len(res.Rows))
	}

	// Verify no full GET command was sent and STRLEN + GETRANGE 0 511 were used
	sawStrLen := false
	sawGetRange := false
	for _, cmd := range srv.recorded() {
		upper := strings.ToUpper(cmd[0])
		if upper == "GET" {
			t.Fatalf("unexpected full GET command sent by executeKeysListQuery: %v", cmd)
		}
		if upper == "STRLEN" {
			sawStrLen = true
		}
		if upper == "GETRANGE" && len(cmd) == 4 && cmd[2] == "0" && cmd[3] == "511" {
			sawGetRange = true
		}
	}
	if !sawStrLen || !sawGetRange {
		t.Fatalf("expected STRLEN (%v) and GETRANGE 0 511 (%v)", sawStrLen, sawGetRange)
	}

	rowByKey := make(map[string][]any)
	for _, r := range res.Rows {
		rowByKey[fmt.Sprint(r[0])] = r
	}
	if gotSize := rowByKey["bigkey"][3]; gotSize != int64(2048) {
		t.Errorf("bigkey size = %v, want 2048", gotSize)
	}
	if gotVal := fmt.Sprint(rowByKey["bigkey"][4]); gotVal != strings.Repeat("a", 512)+"…" {
		t.Errorf("bigkey preview unexpected length=%d", len(gotVal))
	}
	if gotSize := rowByKey["smallkey"][3]; gotSize != int64(5) {
		t.Errorf("smallkey size = %v, want 5", gotSize)
	}
	if gotVal := fmt.Sprint(rowByKey["smallkey"][4]); gotVal != "hello" {
		t.Errorf("smallkey value = %q, want %q", gotVal, "hello")
	}
}

func TestNonUTF8ValueEncodedSafely(t *testing.T) {
	binVal := "\x80\xff\x00"
	binKey := "bin:\x80\xfe"

	srv := newMockRedisServer(t)
	srv.scanKeys = []string{binKey}
	srv.types[binKey] = "string"
	srv.kv[binKey] = binVal

	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	ctx := context.Background()

	// 1. Keys list view encodes non-UTF8 key and value without \ufffd
	listRes, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: "SELECT * FROM keys"})
	if err != nil {
		t.Fatalf("Execute keys: %v", err)
	}
	if len(listRes.Rows) != 1 {
		t.Fatalf("expected 1 row, got %d", len(listRes.Rows))
	}
	if listRes.Columns[0].RawType != "binary" || listRes.Columns[4].RawType != "binary" {
		t.Errorf("expected binary RawType on key and value columns, got %+v", listRes.Columns)
	}
	if listRes.Rows[0][0] != "0x62696e3a80fe" {
		t.Errorf("encoded binary key = %v, want 0x62696e3a80fe", listRes.Rows[0][0])
	}
	if listRes.Rows[0][4] != "0x80ff00" {
		t.Errorf("encoded binary value = %v, want 0x80ff00", listRes.Rows[0][4])
	}
	if b, err := json.Marshal(listRes); err != nil || strings.Contains(string(b), `\ufffd`) {
		t.Errorf("JSON serialization corrupted binary data: err=%v json=%s", err, string(b))
	}

	// 2. Single key view locks plain-text editing and marks binary
	singleRes, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: fmt.Sprintf(`SELECT * FROM "%s"`, binKey)})
	if err != nil {
		t.Fatalf("Execute single key: %v", err)
	}
	if len(singleRes.Rows) != 1 {
		t.Fatalf("expected 1 row, got %d", len(singleRes.Rows))
	}
	if singleRes.IsEditable {
		t.Errorf("expected IsEditable=false for binary string key")
	}
	if singleRes.Columns[1].RawType != "binary" {
		t.Errorf("expected value column RawType=binary, got %q", singleRes.Columns[1].RawType)
	}
	if singleRes.Rows[0][1] != "0x80ff00" {
		t.Errorf("single key value = %v, want 0x80ff00", singleRes.Rows[0][1])
	}

	// 3. formatRedisResult encodes binary string safely
	cols, rows, _, _ := formatRedisResult("GET", binVal, nil)
	if cols[0].RawType != "binary" || rows[0][0] != "0x80ff00" {
		t.Errorf("formatRedisResult binary mismatch: cols=%+v rows=%+v", cols, rows)
	}

	// 4. Multi-byte UTF-8 rune split at 512-byte boundary is trimmed cleanly instead of hex-encoded
	splitPreview := strings.Repeat("a", 511) + "\xc3" // first byte of 'é' (\xc3\xa9)
	gotPreview, isBin := safeRedisPreview(splitPreview, 600, 512)
	if isBin {
		t.Errorf("expected split UTF-8 preview not to be treated as binary")
	}
	if gotPreview != strings.Repeat("a", 511)+"…" {
		t.Errorf("unexpected split UTF-8 preview: %q", gotPreview)
	}
}

func TestServerInfoFlavorsAndModules(t *testing.T) {
	ctx := context.Background()

	cases := []struct {
		name          string
		infoServer    string
		modules       []string
		moduleListErr string
		wantFlavor    string
		wantVersion   string
		wantMajor     int
		wantMinor     int
		wantPatch     int
		wantStr       string
		wantComment   string
	}{
		{
			name:        "Valkey 8.0 with modules",
			infoServer:  "# Server\r\nserver_name:valkey\r\nvalkey_version:8.0.2\r\nredis_mode:standalone\r\n",
			modules:     []string{"search", "ReJSON"},
			wantFlavor:  "Valkey",
			wantVersion: "8.0.2",
			wantMajor:   8,
			wantMinor:   0,
			wantPatch:   2,
			wantStr:     "Valkey 8.0.2",
			wantComment: "mode: standalone; modules: search, ReJSON",
		},
		{
			name:        "Dragonfly",
			infoServer:  "# Server\r\ndragonfly_version:1.21.2\r\nredis_mode:standalone\r\n",
			wantFlavor:  "Dragonfly",
			wantVersion: "1.21.2",
			wantMajor:   1,
			wantMinor:   21,
			wantPatch:   2,
			wantStr:     "Dragonfly 1.21.2",
			wantComment: "mode: standalone",
		},
		{
			name:        "KeyDB",
			infoServer:  "# Server\r\nkeydb_version:6.3.4\r\nredis_version:6.0.0\r\n",
			wantFlavor:  "KeyDB",
			wantVersion: "6.3.4",
			wantMajor:   6,
			wantMinor:   3,
			wantPatch:   4,
			wantStr:     "KeyDB 6.3.4",
		},
		{
			name:        "Garnet",
			infoServer:  "# Server\r\ngarnet_version:1.0.30\r\n",
			wantFlavor:  "Garnet",
			wantVersion: "1.0.30",
			wantMajor:   1,
			wantMinor:   0,
			wantPatch:   30,
			wantStr:     "Garnet 1.0.30",
		},
		{
			name:          "Redis 7.4 with MODULE LIST ACL error",
			infoServer:    "# Server\r\nredis_version:7.4.1\r\nredis_mode:cluster\r\n",
			moduleListErr: "NOPERM this user has no permissions to run the 'module' command",
			wantFlavor:    "Redis",
			wantVersion:   "7.4.1",
			wantMajor:     7,
			wantMinor:     4,
			wantPatch:     1,
			wantStr:       "Redis 7.4.1",
			wantComment:   "mode: cluster",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := newMockRedisServer(t)
			srv.infoServer = tc.infoServer
			srv.modules = tc.modules
			srv.moduleListErr = tc.moduleListErr

			drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
			if err != nil {
				t.Fatalf("NewRedisDriverWithOptions: %v", err)
			}
			defer drv.Close()

			var sip driver.ServerInfoProvider = drv
			info, err := sip.ServerInfo(ctx)
			if err != nil {
				t.Fatalf("ServerInfo: %v", err)
			}
			if info.Flavor != tc.wantFlavor || info.Version != tc.wantVersion {
				t.Errorf("got Flavor=%q Version=%q, want Flavor=%q Version=%q", info.Flavor, info.Version, tc.wantFlavor, tc.wantVersion)
			}
			if info.Major != tc.wantMajor || info.Minor != tc.wantMinor || info.Patch != tc.wantPatch {
				t.Errorf("got triplet %d.%d.%d, want %d.%d.%d", info.Major, info.Minor, info.Patch, tc.wantMajor, tc.wantMinor, tc.wantPatch)
			}
			if info.VersionComment != tc.wantComment {
				t.Errorf("got VersionComment=%q, want %q", info.VersionComment, tc.wantComment)
			}

			verStr, err := drv.ServerVersion(ctx)
			if err != nil {
				t.Fatalf("ServerVersion: %v", err)
			}
			if verStr != tc.wantStr {
				t.Errorf("ServerVersion = %q, want %q", verStr, tc.wantStr)
			}
		})
	}
}

func TestRedisClusterForEachMasterScan(t *testing.T) {
	ctx := context.Background()

	m1 := newMockRedisServer(t)
	m1.rejectDB = true
	m1.scanKeys = []string{"alpha:1", "alpha:2"}
	m1.types["alpha:1"] = "string"
	m1.types["alpha:2"] = "hash"
	m1.kv["alpha:1"] = "v1"

	m2 := newMockRedisServer(t)
	m2.rejectDB = true
	m2.scanKeys = []string{"beta:1", "beta:2", "beta:3"}
	m2.types["beta:1"] = "string"
	m2.types["beta:2"] = "list"
	m2.types["beta:3"] = "set"
	m2.kv["beta:1"] = "v2"

	host1, portStr1, _ := net.SplitHostPort(m1.addr())
	port1, _ := strconv.Atoi(portStr1)
	host2, portStr2, _ := net.SplitHostPort(m2.addr())
	port2, _ := strconv.Atoi(portStr2)

	slots := []mockClusterSlot{
		{start: 0, end: 8191, host: host1, port: port1, id: "node1"},
		{start: 8192, end: 16383, host: host2, port: port2, id: "node2"},
	}
	m1.clusterSlots = slots
	m2.clusterSlots = slots

	drv, err := NewRedisDriverWithUniversalOptions(&goredis.UniversalOptions{
		Addrs:         []string{m1.addr(), m2.addr()},
		IsClusterMode: true,
	}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithUniversalOptions: %v", err)
	}
	defer drv.Close()

	dbs, err := drv.ListDatabases(ctx)
	if err != nil {
		t.Fatalf("ListDatabases: %v", err)
	}
	if !reflect.DeepEqual(dbs, []string{"db0"}) {
		t.Fatalf("ListDatabases = %v, want [db0]", dbs)
	}

	objs, err := drv.ListObjects(ctx, "db0", "")
	if err != nil {
		t.Fatalf("ListObjects: %v", err)
	}
	var gotNames []string
	for _, o := range objs {
		gotNames = append(gotNames, o.Name)
	}
	wantNames := []string{"alpha:1", "alpha:2", "beta:1", "beta:2", "beta:3"}
	if !reflect.DeepEqual(gotNames, wantNames) {
		t.Fatalf("ListObjects names = %v, want %v", gotNames, wantNames)
	}

	countRes, err := drv.Execute(ctx, driver.QueryRequest{
		Database: "db0",
		SQL:      "SELECT COUNT(*) FROM keys",
	})
	if err != nil {
		t.Fatalf("Execute COUNT(*): %v", err)
	}
	if len(countRes.Rows) != 1 || len(countRes.Rows[0]) != 1 || countRes.Rows[0][0] != int64(5) {
		t.Fatalf("COUNT(*) rows = %v, want [[5]]", countRes.Rows)
	}

	listRes, err := drv.Execute(ctx, driver.QueryRequest{
		Database: "db0",
		SQL:      "SELECT * FROM keys",
		Limit:    20,
	})
	if err != nil {
		t.Fatalf("Execute SELECT * FROM keys: %v", err)
	}
	if len(listRes.Rows) != 5 {
		t.Fatalf("SELECT * FROM keys got %d rows, want 5", len(listRes.Rows))
	}
}

func TestRedisUniversalOptionsSentinelAndClientForDB(t *testing.T) {
	drv, err := NewRedisDriverWithUniversalOptions(&goredis.UniversalOptions{
		Addrs:            []string{"127.0.0.1:26379", "127.0.0.1:26380"},
		MasterName:       "mymaster",
		SentinelUsername: "sentinel-user",
		SentinelPassword: "sentinel-pass",
		DB:               1,
	}, true)
	if err != nil {
		t.Fatalf("NewRedisDriverWithUniversalOptions: %v", err)
	}
	defer drv.Close()

	if drv.isCluster {
		t.Fatalf("expected Sentinel failover client not to be marked isCluster")
	}
	if !drv.readOnly {
		t.Fatalf("expected readOnly=true")
	}

	c1 := drv.clientForDB(1)
	c2 := drv.clientForDB(2)
	if c1 == nil || c2 == nil {
		t.Fatalf("expected non-nil clients for db1 and db2")
	}
	if c1 == c2 {
		t.Fatalf("expected distinct client instances for db1 and db2")
	}
	if c1Again := drv.clientForDB(1); c1Again != c1 {
		t.Fatalf("expected cached client for db1")
	}
}

func TestRedisUniversalOptionsSentinelAndReadOnly(t *testing.T) {
	drv, err := NewRedisDriverWithUniversalOptions(&goredis.UniversalOptions{
		Addrs:            []string{"127.0.0.1:26379", "127.0.0.1:26380"},
		MasterName:       "mymaster",
		SentinelUsername: "suser",
		SentinelPassword: "spass",
		DB:               1,
	}, true)
	if err != nil {
		t.Fatalf("NewRedisDriverWithUniversalOptions: %v", err)
	}
	defer drv.Close()

	if drv.isCluster {
		t.Fatalf("expected sentinel failover client to have isCluster=false")
	}
	c1 := drv.clientForDB(1)
	c2 := drv.clientForDB(2)
	if c1 == nil || c2 == nil || c1 == c2 {
		t.Fatalf("expected distinct per-DB UniversalClient instances for db1 and db2")
	}

	_, err = drv.Execute(context.Background(), driver.QueryRequest{
		Database: "db1",
		SQL:      "SET foo bar",
	})
	if err == nil || !strings.Contains(err.Error(), "read-only") {
		t.Fatalf("expected read-only error, got: %v", err)
	}
}

func TestRedisPubSubLifecycle(t *testing.T) {
	srv := newMockRedisServer(t)

	drv, err := NewRedisDriverWithOptions(&goredis.Options{
		Addr:     srv.addr(),
		PoolSize: 2,
	}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()

	received := make(chan PubSubMessage, 8)
	sub, err := drv.SubscribePubSub(
		context.Background(),
		[]string{"alerts"},
		[]string{"events:*"},
		func(msg PubSubMessage) {
			received <- msg
		},
	)
	if err != nil {
		t.Fatalf("SubscribePubSub: %v", err)
	}

	// Publish to pattern-matched channel.
	count, err := drv.Publish(context.Background(), "events:login", `{"user":"budi"}`)
	if err != nil {
		t.Fatalf("Publish(events:login): %v", err)
	}
	if count != 1 {
		t.Fatalf("Publish(events:login) delivered = %d, want 1", count)
	}

	select {
	case msg := <-received:
		if msg.Channel != "events:login" {
			t.Errorf("Channel = %q, want events:login", msg.Channel)
		}
		if msg.Pattern != "events:*" {
			t.Errorf("Pattern = %q, want events:*", msg.Pattern)
		}
		if msg.Payload != `{"user":"budi"}` {
			t.Errorf("Payload = %q, want %q", msg.Payload, `{"user":"budi"}`)
		}
		if msg.Timestamp == "" {
			t.Error("expected non-empty Timestamp")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for pattern pub/sub message")
	}

	// Publish to exact channel.
	count, err = drv.Publish(context.Background(), "alerts", "disk-full")
	if err != nil {
		t.Fatalf("Publish(alerts): %v", err)
	}
	if count != 1 {
		t.Fatalf("Publish(alerts) delivered = %d, want 1", count)
	}

	select {
	case msg := <-received:
		if msg.Channel != "alerts" || msg.Pattern != "" || msg.Payload != "disk-full" {
			t.Errorf("unexpected exact channel message: %+v", msg)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for exact pub/sub message")
	}

	// Regular pooled commands must still work unaffected while Pub/Sub is active.
	if err := drv.Ping(context.Background()); err != nil {
		t.Fatalf("Ping while PubSub active: %v", err)
	}

	// Close must stop the reader goroutine cleanly without leaking.
	if err := sub.Close(); err != nil {
		t.Fatalf("sub.Close(): %v", err)
	}
	select {
	case <-sub.Done():
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for PubSubSubscription.Done() after Close()")
	}
}

func TestRedisPubSubReadOnlyAndValidation(t *testing.T) {
	srv := newMockRedisServer(t)

	roDrv, err := NewRedisDriverWithOptions(&goredis.Options{
		Addr:     srv.addr(),
		PoolSize: 2,
	}, true)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer roDrv.Close()

	// Subscribe/PSubscribe is passive and allowed on read-only connections.
	sub, err := roDrv.SubscribePubSub(context.Background(), nil, []string{"events:*"}, nil)
	if err != nil {
		t.Fatalf("SubscribePubSub on read-only connection failed: %v", err)
	}
	defer sub.Close()

	// Empty channels + patterns must be rejected.
	if _, err := roDrv.SubscribePubSub(context.Background(), nil, []string{"   "}, nil); err == nil {
		t.Fatal("expected error when both channels and patterns are empty")
	}

	// Publish must be blocked on read-only connections.
	if _, err := roDrv.Publish(context.Background(), "events:login", "hello"); err == nil || !strings.Contains(err.Error(), "read-only") {
		t.Fatalf("expected read-only error on Publish, got: %v", err)
	}
}

func TestZSetInfScoresMarshalAndApply(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.types["myzset"] = "zset"
	srv.zsets["myzset"] = []goredis.Z{
		{Score: math.Inf(-1), Member: "min"},
		{Score: 42.5, Member: "mid"},
		{Score: math.Inf(1), Member: "max"},
	}

	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()
	ctx := context.Background()

	res, err := drv.Execute(ctx, driver.QueryRequest{Database: "db0", SQL: `SELECT * FROM "myzset"`})
	if err != nil {
		t.Fatalf("Execute SELECT * FROM myzset: %v", err)
	}
	if res.Error != "" {
		t.Fatalf("QueryResult error: %s", res.Error)
	}
	if _, err := json.Marshal(res); err != nil {
		t.Fatalf("json.Marshal(QueryResult) failed with +Inf/-Inf: %v", err)
	}
	if len(res.Rows) != 3 {
		t.Fatalf("expected 3 rows, got %d: %v", len(res.Rows), res.Rows)
	}
	if res.Rows[0][0] != "min" || res.Rows[0][1] != "-inf" {
		t.Errorf("row 0 = %v, want [min -inf]", res.Rows[0])
	}
	if res.Rows[1][0] != "mid" || res.Rows[1][1] != 42.5 {
		t.Errorf("row 1 = %v, want [mid 42.5]", res.Rows[1])
	}
	if res.Rows[2][0] != "max" || res.Rows[2][1] != "+inf" {
		t.Errorf("row 2 = %v, want [max +inf]", res.Rows[2])
	}

	changes := []driver.RowChange{
		{Type: "insert", Changes: map[string]any{"member": "neg_inf", "score": "-inf"}},
		{Type: "insert", Changes: map[string]any{"member": "pos_inf", "score": "+inf"}},
		{Type: "update", PrimaryKey: map[string]any{"member": "mid"}, Changes: map[string]any{"score": "inf"}},
	}
	stmts, err := drv.GenerateDMLPreview("db0", "db0", "myzset", changes)
	if err != nil {
		t.Fatalf("GenerateDMLPreview: %v", err)
	}
	wantPreview := []string{
		"ZADD myzset -inf neg_inf",
		"ZADD myzset +inf pos_inf",
		"ZADD myzset +inf mid",
	}
	if !reflect.DeepEqual(stmts, wantPreview) {
		t.Errorf("GenerateDMLPreview = %v, want %v", stmts, wantPreview)
	}

	n, err := drv.ApplyChanges(ctx, "db0", "db0", "myzset", changes)
	if err != nil || n != 3 {
		t.Fatalf("ApplyChanges: n=%d err=%v", n, err)
	}

	var zaddScores []string
	for _, cmd := range srv.recorded() {
		if strings.EqualFold(cmd[0], "ZADD") && len(cmd) >= 4 {
			zaddScores = append(zaddScores, cmd[2]+"="+cmd[3])
		}
	}
	if len(zaddScores) != 3 {
		t.Fatalf("expected 3 ZADD commands, got %v", zaddScores)
	}
	if !strings.EqualFold(zaddScores[0], "-inf=neg_inf") {
		t.Errorf("zaddScores[0] = %q, want -inf=neg_inf", zaddScores[0])
	}
	if !strings.EqualFold(zaddScores[1], "+inf=pos_inf") && !strings.EqualFold(zaddScores[1], "inf=pos_inf") {
		t.Errorf("zaddScores[1] = %q, want +inf=pos_inf", zaddScores[1])
	}
	if !strings.EqualFold(zaddScores[2], "+inf=mid") && !strings.EqualFold(zaddScores[2], "inf=mid") {
		t.Errorf("zaddScores[2] = %q, want +inf=mid", zaddScores[2])
	}

	if _, err := parseZSetScore("nan"); err == nil {
		t.Errorf("expected parseZSetScore('nan') to return error")
	}
	if _, err := parseZSetScore("not-a-score"); err == nil {
		t.Errorf("expected parseZSetScore('not-a-score') to return error")
	}
}

func TestDMLPreviewMatchesApplyChangesCommands(t *testing.T) {
	srv := newMockRedisServer(t)
	srv.types["myhash"] = "hash"
	srv.types["mylist"] = "list"
	srv.lists["mylist"] = []string{"a", "b", "c"}
	srv.types["myset"] = "set"
	srv.types["myzset"] = "zset"
	srv.types["mystream"] = "stream"
	srv.types["myjson"] = "ReJSON-RL"

	drv, err := NewRedisDriverWithOptions(&goredis.Options{Addr: srv.addr()}, false)
	if err != nil {
		t.Fatalf("NewRedisDriverWithOptions: %v", err)
	}
	defer drv.Close()
	ctx := context.Background()

	cases := []struct {
		name         string
		table        string
		changes      []driver.RowChange
		wantPreviews []string
		wantCmds     []string
	}{
		{
			name:  "string insert update KEEPTTL and TTL",
			table: "keys",
			changes: []driver.RowChange{
				{Type: "insert", Changes: map[string]any{"key": "s1", "value": "v1"}},
				{Type: "update", PrimaryKey: map[string]any{"key": "s1"}, Changes: map[string]any{"value": "v2"}},
				{Type: "update", PrimaryKey: map[string]any{"key": "s1"}, Changes: map[string]any{"ttl": "500ms"}},
				{Type: "update", PrimaryKey: map[string]any{"key": "s1"}, Changes: map[string]any{"ttl": "no ttl"}},
				{Type: "delete", PrimaryKey: map[string]any{"key": "s1"}},
			},
			wantPreviews: []string{
				`SET s1 "v1"`,
				`SET s1 "v2" KEEPTTL`,
				`PEXPIRE s1 500`,
				`PERSIST s1`,
				`DEL s1`,
			},
			wantCmds: []string{"SET", "PEXPIRE", "PERSIST", "DEL"},
		},
		{
			name:  "hash insert rename and delete",
			table: "myhash",
			changes: []driver.RowChange{
				{Type: "insert", Changes: map[string]any{"field": "f1", "value": "v1"}},
				{Type: "update", PrimaryKey: map[string]any{"field": "f1"}, Changes: map[string]any{"field": "f2", "value": "v2"}},
				{Type: "delete", PrimaryKey: map[string]any{"field": "f2"}},
			},
			wantPreviews: []string{
				`HSET myhash f1 "v1"`,
				`HSET myhash f2 "v2"; HDEL myhash f1`,
				`HDEL myhash f2`,
			},
			wantCmds: []string{"HSET", "HDEL"},
		},
		{
			name:  "list insert update and delete",
			table: "mylist",
			changes: []driver.RowChange{
				{Type: "insert", Changes: map[string]any{"index": 3, "value": "d"}},
				{Type: "update", PrimaryKey: map[string]any{"index": 0}, Changes: map[string]any{"value": "a2"}},
				{Type: "delete", PrimaryKey: map[string]any{"index": 1}},
			},
			wantPreviews: []string{
				`RPUSH mylist "d"`,
				`LSET mylist 0 "a2"`,
				`-- remove list item at index 1 from mylist (atomic Lua LSET + LREM)`,
			},
			wantCmds: []string{"RPUSH", "LSET"},
		},
		{
			name:  "set insert rename and delete",
			table: "myset",
			changes: []driver.RowChange{
				{Type: "insert", Changes: map[string]any{"member": "m1"}},
				{Type: "update", PrimaryKey: map[string]any{"member": "m1"}, Changes: map[string]any{"member": "m2"}},
				{Type: "delete", PrimaryKey: map[string]any{"member": "m2"}},
			},
			wantPreviews: []string{
				`SADD myset m1`,
				`SREM myset m1; SADD myset m2`,
				`SREM/ZREM myset m2`,
			},
			wantCmds: []string{"SADD", "SREM"},
		},
		{
			name:  "zset insert update and delete",
			table: "myzset",
			changes: []driver.RowChange{
				{Type: "insert", Changes: map[string]any{"member": "z1", "score": 10}},
				{Type: "update", PrimaryKey: map[string]any{"member": "z1"}, Changes: map[string]any{"member": "z2", "score": "+inf"}},
				{Type: "delete", PrimaryKey: map[string]any{"member": "z2"}},
			},
			wantPreviews: []string{
				`ZADD myzset 10 z1`,
				`ZREM myzset z1; ZADD myzset +inf z2`,
				`SREM/ZREM myzset z2`,
			},
			wantCmds: []string{"ZADD", "ZREM"},
		},
		{
			name:  "stream insert and delete",
			table: "mystream",
			changes: []driver.RowChange{
				{Type: "insert", Changes: map[string]any{"id": "*", "fields": `{"k":"v"}`}},
				{Type: "delete", PrimaryKey: map[string]any{"id": "1-0"}},
			},
			wantPreviews: []string{
				`XADD mystream * {"k":"v"}`,
				`XDEL mystream 1-0`,
			},
			wantCmds: []string{"XADD", "XDEL"},
		},
		{
			name:  "json set and del",
			table: "myjson",
			changes: []driver.RowChange{
				{Type: "update", PrimaryKey: map[string]any{"path": "$.a"}, Changes: map[string]any{"value": "123"}},
				{Type: "delete", PrimaryKey: map[string]any{"path": "$.a"}},
			},
			wantPreviews: []string{
				`JSON.SET myjson $.a "123"`,
				`JSON.DEL myjson $.a`,
			},
			wantCmds: []string{"JSON.SET", "JSON.DEL"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv.mu.Lock()
			srv.commands = nil
			srv.mu.Unlock()

			previews, err := drv.GenerateDMLPreview("db0", "db0", tc.table, tc.changes)
			if err != nil {
				t.Fatalf("GenerateDMLPreview: %v", err)
			}
			if !reflect.DeepEqual(previews, tc.wantPreviews) {
				t.Errorf("previews = %v, want %v", previews, tc.wantPreviews)
			}

			if _, err := drv.ApplyChanges(ctx, "db0", "db0", tc.table, tc.changes); err != nil {
				t.Fatalf("ApplyChanges: %v", err)
			}
			seen := make(map[string]bool)
			for _, cmd := range srv.recorded() {
				seen[strings.ToUpper(cmd[0])] = true
			}
			for _, wantCmd := range tc.wantCmds {
				if !seen[wantCmd] {
					t.Errorf("expected command %s to be sent, recorded=%v", wantCmd, srv.recorded())
				}
			}
		})
	}
}

