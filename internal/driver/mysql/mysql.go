package mysql

import (
	"github.com/kodahq-cloud/db/internal/driver"
	"github.com/kodahq-cloud/db/internal/driver/mysqlbase"
)

type MySQLDriver struct {
	*mysqlbase.BaseDriver
}

var (
	_ driver.TabSessionDriver   = (*MySQLDriver)(nil)
	_ driver.QueryCanceller     = (*MySQLDriver)(nil)
	_ driver.ServerInfoProvider = (*MySQLDriver)(nil)
	_ driver.RowStreamer        = (*MySQLDriver)(nil)
)

func NewMySQLDriver(dsn string) (*MySQLDriver, error) {
	return NewMySQLDriverWithOptions(dsn, false)
}

// NewMySQLDriverWithOptions opens the driver. With readOnly set, the server itself rejects writes on every
// pooled connection, as a second line of defence behind the client-side read-only check.
func NewMySQLDriverWithOptions(dsn string, readOnly bool) (*MySQLDriver, error) {
	return NewMySQLDriverWithInitSQL(dsn, readOnly, "")
}

// NewMySQLDriverWithInitSQL opens the driver with read-only enforcement and an optional init SQL statement.
func NewMySQLDriverWithInitSQL(dsn string, readOnly bool, initSQL string) (*MySQLDriver, error) {
	base, err := mysqlbase.New(dsn, "mysql", readOnly, initSQL)
	if err != nil {
		return nil, err
	}
	return &MySQLDriver{BaseDriver: base}, nil
}
