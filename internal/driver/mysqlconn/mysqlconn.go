// Package mysqlconn opens database/sql pools for the MySQL and MariaDB drivers.
package mysqlconn

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"regexp"
	"strings"

	mysqldriver "github.com/go-sql-driver/mysql"
)

var collationNamePattern = regexp.MustCompile(`^[a-zA-Z0-9_]+$`)

// buildCollationInitSQL validates a MySQL/MariaDB collation identifier and returns
// a SET NAMES '<charset>' COLLATE '<collation>' statement. Using SET NAMES avoids
// go-sql-driver/mysql's 1-byte handshake map (IDs 1..255), which otherwise ignores
// or rejects modern collations such as utf8mb4_0900_as_cs and utf8mb4_uca1400_ai_ci.
func buildCollationInitSQL(collation string) (string, error) {
	collation = strings.TrimSpace(collation)
	if collation == "" {
		return "", nil
	}
	if !collationNamePattern.MatchString(collation) {
		return "", fmt.Errorf("invalid collation %q: must match ^[a-zA-Z0-9_]+$", collation)
	}
	charset, _, ok := strings.Cut(collation, "_")
	if !ok || charset == "" {
		return "", fmt.Errorf("invalid collation %q: missing charset prefix", collation)
	}
	return fmt.Sprintf("SET NAMES '%s' COLLATE '%s'", charset, collation), nil
}

// Open returns a pool for dsn. When readOnly is set, every new connection first runs
// SET SESSION TRANSACTION READ ONLY so the server rejects writes even if a statement slips
// past the client-side read-only check.
func Open(dsn string, readOnly bool) (*sql.DB, error) {
	return OpenWithInitSQL(dsn, readOnly, "")
}

// OpenWithInitSQL opens a pool for dsn, enforcing read-only mode (when readOnly is true),
// applying any DSN collation (including ID > 255) via SET NAMES, and running initSQL on every
// newly opened connection.
func OpenWithInitSQL(dsn string, readOnly bool, initSQL string) (*sql.DB, error) {
	initSQL = strings.TrimSpace(initSQL)
	cfg, err := mysqldriver.ParseDSN(dsn)
	if err != nil {
		return nil, err
	}
	collationSQL, err := buildCollationInitSQL(cfg.Collation)
	if err != nil {
		return nil, err
	}
	if !readOnly && initSQL == "" && collationSQL == "" {
		return sql.Open("mysql", dsn)
	}
	if collationSQL != "" {
		// Clear handshake collation so go-sql-driver/mysql does not error with "unknown collation"
		// or silently fall back to utf8mb4_general_ci (ID 45) for collations with ID > 255.
		cfg.Collation = ""
	}
	inner, err := mysqldriver.NewConnector(cfg)
	if err != nil {
		return nil, err
	}
	return sql.OpenDB(&initConnector{
		inner:        inner,
		readOnly:     readOnly,
		initSQL:      initSQL,
		collationSQL: collationSQL,
	}), nil
}

type initConnector struct {
	inner        driver.Connector
	readOnly     bool
	initSQL      string
	collationSQL string
}

func (c *initConnector) Driver() driver.Driver { return c.inner.Driver() }

func (c *initConnector) Connect(ctx context.Context) (driver.Conn, error) {
	conn, err := c.inner.Connect(ctx)
	if err != nil {
		return nil, err
	}
	execer, ok := conn.(driver.ExecerContext)
	if !ok {
		_ = conn.Close()
		return nil, fmt.Errorf("cannot initialize session: driver connection does not support ExecContext")
	}
	if c.collationSQL != "" {
		if _, err := execer.ExecContext(ctx, c.collationSQL, nil); err != nil {
			_ = conn.Close()
			return nil, fmt.Errorf("set collation failed: %w", err)
		}
	}
	if c.initSQL != "" {
		for _, stmt := range splitInitSQL(c.initSQL) {
			if _, err := execer.ExecContext(ctx, stmt, nil); err != nil {
				_ = conn.Close()
				return nil, fmt.Errorf("init SQL failed: %w", err)
			}
		}
	}
	if c.readOnly {
		if _, err := execer.ExecContext(ctx, "SET SESSION TRANSACTION READ ONLY", nil); err != nil {
			_ = conn.Close()
			return nil, fmt.Errorf("cannot enforce read-only session: %w", err)
		}
	}
	return conn, nil
}

func splitInitSQL(sql string) []string {
	var stmts []string
	var cur strings.Builder
	inSingle, inDouble, inBacktick, escaped := false, false, false, false
	for _, r := range sql {
		if escaped {
			cur.WriteRune(r)
			escaped = false
			continue
		}
		if (inSingle || inDouble) && r == '\\' {
			cur.WriteRune(r)
			escaped = true
			continue
		}
		if r == '\'' && !inDouble && !inBacktick {
			inSingle = !inSingle
		} else if r == '"' && !inSingle && !inBacktick {
			inDouble = !inDouble
		} else if r == '`' && !inSingle && !inDouble {
			inBacktick = !inBacktick
		} else if r == ';' && !inSingle && !inDouble && !inBacktick {
			if s := strings.TrimSpace(cur.String()); s != "" {
				stmts = append(stmts, s)
			}
			cur.Reset()
			continue
		}
		cur.WriteRune(r)
	}
	if s := strings.TrimSpace(cur.String()); s != "" {
		stmts = append(stmts, s)
	}
	return stmts
}
