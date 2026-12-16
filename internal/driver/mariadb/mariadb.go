package mariadb

import (
	"github.com/kodahq-cloud/db/internal/driver"
	"github.com/kodahq-cloud/db/internal/driver/mysqlbase"
)

type MariaDBDriver struct {
	*mysqlbase.BaseDriver
}

var (
	_ driver.TabSessionDriver   = (*MariaDBDriver)(nil)
	_ driver.QueryCanceller     = (*MariaDBDriver)(nil)
	_ driver.ServerInfoProvider = (*MariaDBDriver)(nil)
	_ driver.RowStreamer        = (*MariaDBDriver)(nil)
)

func NewMariaDBDriver(dsn string) (*MariaDBDriver, error) {
	return NewMariaDBDriverWithOptions(dsn, false)
}

// NewMariaDBDriverWithOptions opens the driver. With readOnly set, the server itself rejects writes on every
// pooled connection, as a second line of defence behind the client-side read-only check.
func NewMariaDBDriverWithOptions(dsn string, readOnly bool) (*MariaDBDriver, error) {
	return NewMariaDBDriverWithInitSQL(dsn, readOnly, "")
}

// NewMariaDBDriverWithInitSQL opens the driver with read-only enforcement and an optional init SQL statement.
func NewMariaDBDriverWithInitSQL(dsn string, readOnly bool, initSQL string) (*MariaDBDriver, error) {
	base, err := mysqlbase.New(dsn, "mariadb", readOnly, initSQL)
	if err != nil {
		return nil, err
	}
	return &MariaDBDriver{BaseDriver: base}, nil
}
