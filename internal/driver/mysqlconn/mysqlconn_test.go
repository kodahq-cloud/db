package mysqlconn

import (
	"context"
	"database/sql/driver"
	"reflect"
	"testing"
)

type recordingExecConn struct {
	executed []string
}

func (c *recordingExecConn) Prepare(string) (driver.Stmt, error) { return nil, nil }
func (c *recordingExecConn) Close() error                       { return nil }
func (c *recordingExecConn) Begin() (driver.Tx, error)          { return nil, nil }
func (c *recordingExecConn) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	c.executed = append(c.executed, query)
	return driver.RowsAffected(0), nil
}

type stubConnector struct {
	conn driver.Conn
}

func (s *stubConnector) Connect(context.Context) (driver.Conn, error) { return s.conn, nil }
func (s *stubConnector) Driver() driver.Driver                        { return nil }

func TestInitConnector_AppliesExtendedCollationViaSetNames(t *testing.T) {
	cases := []struct {
		name      string
		collation string
		initSQL   string
		readOnly  bool
		wantExec  []string
	}{
		{
			name:      "mysql 8.0 utf8mb4_0900_as_cs (ID > 255)",
			collation: "utf8mb4_0900_as_cs",
			initSQL:   "SET time_zone = '+00:00'",
			readOnly:  true,
			wantExec: []string{
				"SET NAMES 'utf8mb4' COLLATE 'utf8mb4_0900_as_cs'",
				"SET time_zone = '+00:00'",
				"SET SESSION TRANSACTION READ ONLY",
			},
		},
		{
			name:      "mariadb 11.4 utf8mb4_uca1400_ai_ci (ID > 255)",
			collation: "utf8mb4_uca1400_ai_ci",
			wantExec: []string{
				"SET NAMES 'utf8mb4' COLLATE 'utf8mb4_uca1400_ai_ci'",
			},
		},
		{
			name:      "mysql 8.0 utf8mb4_0900_bin (ID > 255)",
			collation: "utf8mb4_0900_bin",
			wantExec: []string{
				"SET NAMES 'utf8mb4' COLLATE 'utf8mb4_0900_bin'",
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			collSQL, err := buildCollationInitSQL(tc.collation)
			if err != nil {
				t.Fatalf("buildCollationInitSQL(%q) unexpected error: %v", tc.collation, err)
			}

			rec := &recordingExecConn{}
			connector := &initConnector{
				inner:        &stubConnector{conn: rec},
				readOnly:     tc.readOnly,
				initSQL:      tc.initSQL,
				collationSQL: collSQL,
			}

			conn, err := connector.Connect(context.Background())
			if err != nil {
				t.Fatalf("Connect() unexpected error: %v", err)
			}
			_ = conn.Close()

			if !reflect.DeepEqual(rec.executed, tc.wantExec) {
				t.Fatalf("executed = %v, want %v", rec.executed, tc.wantExec)
			}
		})
	}
}

func TestOpenWithInitSQL_CollationValidationAndDSN(t *testing.T) {
	t.Run("accepts extended collation with charset param", func(t *testing.T) {
		for _, col := range []string{"utf8mb4_0900_as_cs", "utf8mb4_uca1400_ai_ci"} {
			dsn := "user:pass@tcp(127.0.0.1:3306)/db?charset=utf8mb4&collation=" + col
			db, err := OpenWithInitSQL(dsn, false, "")
			if err != nil {
				t.Fatalf("OpenWithInitSQL(%s) unexpected error: %v", col, err)
			}
			_ = db.Close()
		}
	})

	t.Run("rejects non-identifier collation names", func(t *testing.T) {
		badCollations := []string{
			"utf8mb4_0900_as_cs'; DROP TABLE users;--",
			"utf8mb4-0900-as-cs",
			"utf8mb4 0900",
			"utf8mb4",
			"_0900_as_cs",
		}
		for _, bad := range badCollations {
			if _, err := buildCollationInitSQL(bad); err == nil {
				t.Errorf("buildCollationInitSQL(%q) = nil error, want error", bad)
			}
		}
	})
}
