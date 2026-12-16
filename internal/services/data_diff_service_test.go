package services

import (
	"reflect"
	"testing"

	"github.com/kodahq-cloud/db/internal/driver"
)

func TestDataDiffOracle_CaseSensitiveQuotedIdentifiers(t *testing.T) {
	srcRes := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "ID"},
			{Name: "id"},
			{Name: "Name"},
			{Name: "NAME"},
		},
		Rows: [][]any{
			{1, "lower-1", "Alice", "ALICE"},
			{2, "lower-2-new", "Bob", "BOB"},
			{3, "lower-3", "Carol", "CAROL"},
		},
	}
	dstRes := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "ID"},
			{Name: "id"},
			{Name: "Name"},
			{Name: "NAME"},
		},
		Rows: [][]any{
			{1, "lower-1", "Alice", "ALICE"},
			{2, "lower-2-old", "Bob", "BOB"},
			{4, "lower-4", "Dave", "DAVE"},
		},
	}

	res := computeDataDiff(srcRes, dstRes, "oracle", "oracle", []string{"ID"}, false, nil)

	wantCols := []string{"ID", "id", "Name", "NAME"}
	if !reflect.DeepEqual(res.Columns, wantCols) {
		t.Fatalf("Columns = %v, want %v", res.Columns, wantCols)
	}
	if res.Identical != 1 || res.Modified != 1 || res.Added != 1 || res.Removed != 1 {
		t.Fatalf("unexpected counts: identical=%d modified=%d added=%d removed=%d", res.Identical, res.Modified, res.Added, res.Removed)
	}

	if len(res.RowDiffs) != 3 {
		t.Fatalf("expected 3 row diffs, got %d", len(res.RowDiffs))
	}

	// Key "2": modified only in quoted "id" column, not "ID"
	modDiff := res.RowDiffs[0]
	if modDiff.Status != "modified" || modDiff.Key != "2" {
		t.Fatalf("unexpected first diff: %+v", modDiff)
	}
	if !reflect.DeepEqual(modDiff.DiffFields, []string{"id"}) {
		t.Fatalf("DiffFields = %v, want [id]", modDiff.DiffFields)
	}
	modChange := res.SyncChanges[0]
	if modChange.Type != "update" || modChange.PrimaryKey["ID"] != 2 || modChange.Changes["id"] != "lower-2-new" {
		t.Fatalf("unexpected update SyncChange: %+v", modChange)
	}
	if _, hasUpper := modChange.Changes["ID"]; hasUpper {
		t.Fatalf("unexpected ID in update Changes: %+v", modChange.Changes)
	}

	// Key "3": added row must keep both "ID" and "id" distinct
	addChange := res.SyncChanges[1]
	if addChange.Type != "insert" {
		t.Fatalf("expected insert change, got %+v", addChange)
	}
	if addChange.Changes["ID"] != 3 || addChange.Changes["id"] != "lower-3" || addChange.Changes["Name"] != "Carol" || addChange.Changes["NAME"] != "CAROL" {
		t.Fatalf("added row lost case-distinct values: %+v", addChange.Changes)
	}

	// Key "4": removed row must preserve "ID" primary key
	delChange := res.SyncChanges[2]
	if delChange.Type != "delete" || delChange.PrimaryKey["ID"] != 4 {
		t.Fatalf("unexpected delete SyncChange: %+v", delChange)
	}
}

func TestDataDiffOracle_SourceCaseCollisionPreservedCrossEngine(t *testing.T) {
	// Source (Oracle) has both "id" and "ID"; Target (MySQL) has "id".
	// "ID" must not overwrite "id" in source column lookup.
	srcRes := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "id"},
			{Name: "ID"},
			{Name: "name"},
		},
		Rows: [][]any{
			{1, 999, "alice"},
		},
	}
	dstRes := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "id"},
			{Name: "name"},
		},
		Rows: [][]any{
			{1, "bob"},
		},
	}

	res := computeDataDiff(srcRes, dstRes, "oracle", "mysql", []string{"id"}, false, nil)
	if res.Modified != 1 {
		t.Fatalf("expected 1 modified row, got %d", res.Modified)
	}
	if !reflect.DeepEqual(res.RowDiffs[0].DiffFields, []string{"name"}) {
		t.Fatalf("DiffFields = %v, want [name]", res.RowDiffs[0].DiffFields)
	}
	if res.SyncChanges[0].PrimaryKey["id"] != 1 {
		t.Fatalf("expected PrimaryKey[id]=1, got %+v", res.SyncChanges[0].PrimaryKey)
	}
}

func TestDataDiffCaseInsensitiveEnginesStillFoldCase(t *testing.T) {
	srcRes := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "id"},
			{Name: "name"},
		},
		Rows: [][]any{
			{1, "alice"},
		},
	}
	dstRes := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "ID"},
			{Name: "NAME"},
		},
		Rows: [][]any{
			{1, "bob"},
		},
	}

	// Note: keyCols uses target column name "ID" while buildRowKey reads from rowMap;
	// verify common column matching folds "name" -> "NAME" when neither side has case collision.
	res := computeDataDiff(srcRes, dstRes, "mysql", "mysql", []string{"ID"}, false, nil)
	if !reflect.DeepEqual(res.Columns, []string{"ID", "NAME"}) {
		t.Fatalf("Columns = %v, want [ID NAME]", res.Columns)
	}
}

func TestDataDiffOracle_EmptyStringEqualsNull(t *testing.T) {
	srcRes := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "ID"},
			{Name: "NOTE"},
		},
		Rows: [][]any{
			{1, ""},
		},
	}
	dstRes := &driver.QueryResult{
		Columns: []driver.ColumnMeta{
			{Name: "ID"},
			{Name: "NOTE"},
		},
		Rows: [][]any{
			{1, nil},
		},
	}

	res := computeDataDiff(srcRes, dstRes, "oracle", "oracle", []string{"ID"}, false, nil)
	if res.Identical != 1 || res.Modified != 0 {
		t.Fatalf("expected empty string and nil to match for Oracle, got identical=%d modified=%d", res.Identical, res.Modified)
	}
}
