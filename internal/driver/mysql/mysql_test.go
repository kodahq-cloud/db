package mysql

import (
	"testing"

	"github.com/kodahq-cloud/db/internal/driver"
)

func TestGenerateDMLPreview(t *testing.T) {
	d := &MySQLDriver{}
	changes := []driver.RowChange{
		{
			Type: "insert",
			Changes: map[string]any{
				"name": "Alice",
				"age":  30,
			},
		},
		{
			Type: "update",
			PrimaryKey: map[string]any{
				"id": 1,
			},
			Changes: map[string]any{
				"name": "Bob",
			},
		},
		{
			Type: "delete",
			PrimaryKey: map[string]any{
				"id": 2,
			},
		},
	}

	stmts, err := d.GenerateDMLPreview("mydb", "", "users", changes)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if len(stmts) != 3 {
		t.Fatalf("expected 3 statements, got %d", len(stmts))
	}

	if len(stmts[0]) == 0 || stmts[0][:11] != "INSERT INTO" {
		t.Errorf("unexpected insert statement: %s", stmts[0])
	}

	if len(stmts[1]) == 0 || stmts[1][:11] != "UPDATE `myd" {
		t.Errorf("unexpected update statement: %s", stmts[1])
	}

	expectedDelete := "DELETE FROM `mydb`.`users` WHERE `id` = 2;"
	if stmts[2] != expectedDelete {
		t.Errorf("expected delete statement %q, got %q", expectedDelete, stmts[2])
	}
}

func TestGenerateDMLPreview_NullTextPrimaryKey(t *testing.T) {
	d := &MySQLDriver{}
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
