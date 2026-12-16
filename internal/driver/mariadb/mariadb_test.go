package mariadb

import (
	"testing"

	"github.com/kodahq-cloud/db/internal/driver"
)

func TestGenerateDMLPreview_NullTextPrimaryKey(t *testing.T) {
	d := &MariaDBDriver{}
	stmts, err := d.GenerateDMLPreview("db", "", "t", []driver.RowChange{
		{Type: "delete", PrimaryKey: map[string]any{"code": "null"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(stmts) != 1 || stmts[0] != "DELETE FROM `db`.`t` WHERE `code` = 'null';" {
		t.Fatalf("got %v, want WHERE `code` = 'null'", stmts)
	}
}
