package oracle

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	go_ora "github.com/sijms/go-ora/v2"
)

type oracleExecEntry struct {
	tabID     string
	sid       int
	serial    int
	cancel    context.CancelFunc
	cancelled bool
	done      chan struct{}
}

type OracleDriver struct {
	db        *sql.DB
	tabDB     *sql.DB
	connStr   string
	defaultDB string
	readOnly  bool

	execMu      sync.Mutex
	activeExecs map[string]*oracleExecEntry

	tabSessOnce sync.Once
	tabSess     *driver.TabSessionManager

	serverMajorMu   sync.Mutex
	serverMajorDone bool
	serverMajor     int
}

func (o *OracleDriver) tabSessionMgr() *driver.TabSessionManager {
	o.tabSessOnce.Do(func() {
		o.tabSess = driver.NewTabSessionManager(func(string) (*sql.DB, error) {
			if o.tabDB != nil {
				return o.tabDB, nil
			}
			return o.db, nil
		})
		o.tabSess.SetCleanup(func(ctx context.Context, conn *sql.Conn) {
			_, _ = conn.ExecContext(ctx, `BEGIN DBMS_SESSION.RESET_PACKAGE; END;`)
		})
	})
	return o.tabSess
}

func NewOracleDriver(connStr, defaultDB string) (*OracleDriver, error) {
	return NewOracleDriverWithOptions(connStr, defaultDB, false)
}

func NewOracleDriverWithOptions(connStr, defaultDB string, readOnly bool) (*OracleDriver, error) {
	db, err := sql.Open("oracle", connStr)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(4)
	db.SetConnMaxIdleTime(2 * time.Minute)
	db.SetConnMaxLifetime(30 * time.Minute)

	tabDB, err := sql.Open("oracle", connStr)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	tabDB.SetMaxOpenConns(32)
	tabDB.SetMaxIdleConns(4)
	tabDB.SetConnMaxIdleTime(2 * time.Minute)
	tabDB.SetConnMaxLifetime(30 * time.Minute)

	if strings.TrimSpace(defaultDB) == "" {
		defaultDB = "ORCL"
	}

	return &OracleDriver{
		db:        db,
		tabDB:     tabDB,
		connStr:   connStr,
		defaultDB: strings.TrimSpace(defaultDB),
		readOnly:  readOnly,
	}, nil
}

func (o *OracleDriver) Ping(ctx context.Context) error {
	return o.db.PingContext(ctx)
}

func (o *OracleDriver) Close() error {
	if o.tabSess != nil {
		o.tabSess.CloseAll()
	}
	var firstErr error
	if o.tabDB != nil {
		if err := o.tabDB.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	if o.db != nil {
		if err := o.db.Close(); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

func quoteIdent(s string) string {
	return `"` + strings.ReplaceAll(s, `"`, `""`) + `"`
}

func qualifiedName(schema, table string) string {
	if schema == "" {
		return quoteIdent(table)
	}
	return quoteIdent(schema) + "." + quoteIdent(table)
}

func (o *OracleDriver) currentSchema(ctx context.Context) string {
	var schema string
	if err := o.db.QueryRowContext(ctx, `SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') FROM DUAL`).Scan(&schema); err == nil && schema != "" {
		return schema
	}
	return ""
}

func (o *OracleDriver) ListDatabases(ctx context.Context) ([]string, error) {
	var conName sql.NullString
	if err := o.db.QueryRowContext(ctx, `SELECT SYS_CONTEXT('USERENV', 'CON_NAME') FROM DUAL`).Scan(&conName); err == nil && conName.Valid {
		active := strings.TrimSpace(conName.String)
		if active != "" {
			if !strings.EqualFold(active, "CDB$ROOT") {
				return []string{active}, nil
			}
			// Connected to CDB$ROOT: best-effort discover open PDBs from V$PDBS.
			pdbs := o.listOpenPDBs(ctx)
			if len(pdbs) > 0 {
				return append([]string{active}, pdbs...), nil
			}
			return []string{active}, nil
		}
	}

	var dbName sql.NullString
	err := o.db.QueryRowContext(ctx, `SELECT SYS_CONTEXT('USERENV', 'DB_NAME') FROM DUAL`).Scan(&dbName)
	if err == nil && dbName.Valid && strings.TrimSpace(dbName.String) != "" {
		return []string{strings.TrimSpace(dbName.String)}, nil
	}
	return []string{o.defaultDB}, nil
}

func (o *OracleDriver) listOpenPDBs(ctx context.Context) []string {
	rows, err := o.db.QueryContext(ctx, `SELECT NAME FROM V$PDBS WHERE OPEN_MODE = 'READ WRITE' ORDER BY NAME`)
	if err != nil {
		return nil
	}
	defer rows.Close()

	var pdbs []string
	for rows.Next() {
		var name sql.NullString
		if scanErr := rows.Scan(&name); scanErr == nil && name.Valid {
			if trimmed := strings.TrimSpace(name.String); trimmed != "" {
				pdbs = append(pdbs, trimmed)
			}
		}
	}
	return pdbs
}

func (o *OracleDriver) ListSchemas(ctx context.Context, database string) ([]string, error) {
	// Oracle 12c+ supports ORACLE_MAINTAINED = 'N'; fall back to an explicit exclusion list for 11g.
	query12c := `SELECT USERNAME FROM ALL_USERS WHERE ORACLE_MAINTAINED = 'N' ORDER BY USERNAME`
	rows, err := o.db.QueryContext(ctx, query12c)
	if err != nil {
		query11g := `
			SELECT USERNAME FROM ALL_USERS
			WHERE USERNAME NOT IN (
				'SYS', 'SYSTEM', 'OUTLN', 'DBSNMP', 'WMSYS', 'XDB', 'CTXSYS',
				'MDSYS', 'ORDSYS', 'ORDDATA', 'OLAPSYS', 'ANONYMOUS',
				'APEX_PUBLIC_USER', 'FLOWS_FILES', 'SI_INFORMTN_SCHEMA', 'DIP', 'MDDATA'
			)
			ORDER BY USERNAME`
		rows, err = o.db.QueryContext(ctx, query11g)
		if err != nil {
			return nil, err
		}
	}
	defer rows.Close()

	var schemas []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err == nil {
			schemas = append(schemas, name)
		}
	}
	if len(schemas) == 0 {
		if cur := o.currentSchema(ctx); cur != "" {
			schemas = []string{cur}
		}
	}
	return schemas, nil
}

func (o *OracleDriver) ListObjects(ctx context.Context, database, schema string) ([]driver.ObjectSummary, error) {
	targetSchema := strings.TrimSpace(schema)
	if targetSchema == "" {
		targetSchema = o.currentSchema(ctx)
	}

	var objects []driver.ObjectSummary

	// Tables
	tblQuery := `
		SELECT OWNER, TABLE_NAME, NVL(NUM_ROWS, 0)
		FROM ALL_TABLES
		WHERE (:1 IS NULL OR OWNER = :2)
		  AND DROPPED = 'NO'
		ORDER BY OWNER, TABLE_NAME`
	rows, err := o.db.QueryContext(ctx, tblQuery, targetSchema, targetSchema)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var oSum driver.ObjectSummary
		if err := rows.Scan(&oSum.Schema, &oSum.Name, &oSum.RowEstimate); err != nil {
			return nil, err
		}
		oSum.Type = "table"
		objects = append(objects, oSum)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Views
	viewQuery := `
		SELECT OWNER, VIEW_NAME
		FROM ALL_VIEWS
		WHERE (:1 IS NULL OR OWNER = :2)
		ORDER BY OWNER, VIEW_NAME`
	vRows, vErr := o.db.QueryContext(ctx, viewQuery, targetSchema, targetSchema)
	if vErr != nil {
		return nil, vErr
	}
	defer vRows.Close()
	for vRows.Next() {
		var vSchema, vName string
		if err := vRows.Scan(&vSchema, &vName); err != nil {
			return nil, err
		}
		objects = append(objects, driver.ObjectSummary{
			Schema: vSchema,
			Name:   vName,
			Type:   "view",
		})
	}
	if err := vRows.Err(); err != nil {
		return nil, err
	}

	// Materialized Views
	mvQuery := `
		SELECT OWNER, MVIEW_NAME
		FROM ALL_MVIEWS
		WHERE (:1 IS NULL OR OWNER = :2)
		ORDER BY OWNER, MVIEW_NAME`
	mvRows, mvErr := o.db.QueryContext(ctx, mvQuery, targetSchema, targetSchema)
	if mvErr != nil {
		return nil, mvErr
	}
	defer mvRows.Close()
	for mvRows.Next() {
		var mvSchema, mvName string
		if err := mvRows.Scan(&mvSchema, &mvName); err != nil {
			return nil, err
		}
		objects = append(objects, driver.ObjectSummary{
			Schema: mvSchema,
			Name:   mvName,
			Type:   "materialized_view",
		})
	}
	if err := mvRows.Err(); err != nil {
		return nil, err
	}

	// Routines (Procedures, Functions, Packages, Package Bodies)
	routineQuery := `
		SELECT OWNER, OBJECT_NAME, OBJECT_TYPE
		FROM ALL_OBJECTS
		WHERE (:1 IS NULL OR OWNER = :2)
		  AND OBJECT_TYPE IN ('PROCEDURE', 'FUNCTION', 'PACKAGE', 'PACKAGE BODY')
		ORDER BY OWNER, OBJECT_NAME, OBJECT_TYPE`
	rRows, rErr := o.db.QueryContext(ctx, routineQuery, targetSchema, targetSchema)
	if rErr != nil {
		return nil, rErr
	}
	defer rRows.Close()
	for rRows.Next() {
		var rSchema, rName, rType string
		if err := rRows.Scan(&rSchema, &rName, &rType); err != nil {
			return nil, err
		}
		objects = append(objects, driver.ObjectSummary{
			Schema:      rSchema,
			Name:        rName,
			Type:        "routine",
			RoutineType: rType,
		})
	}
	if err := rRows.Err(); err != nil {
		return nil, err
	}

	// Synonyms
	synQuery := `
		SELECT OWNER, SYNONYM_NAME, NVL(TABLE_OWNER, ''), TABLE_NAME, NVL(DB_LINK, '')
		FROM ALL_SYNONYMS
		WHERE (:1 IS NULL OR OWNER = :2)
		ORDER BY OWNER, SYNONYM_NAME`
	synRows, synErr := o.db.QueryContext(ctx, synQuery, targetSchema, targetSchema)
	if synErr != nil {
		return nil, synErr
	}
	defer synRows.Close()
	for synRows.Next() {
		var sOwner, sName, tOwner, tName, dbLink string
		if err := synRows.Scan(&sOwner, &sName, &tOwner, &tName, &dbLink); err != nil {
			return nil, err
		}
		target := tName
		if tOwner != "" && tName != "" {
			target = tOwner + "." + tName
		}
		if dbLink != "" {
			target += "@" + dbLink
		}
		objects = append(objects, driver.ObjectSummary{
			Schema:      sOwner,
			Name:        sName,
			Type:        "synonym",
			TargetTable: target,
		})
	}
	if err := synRows.Err(); err != nil {
		return nil, err
	}

	// Database Links
	dbLinkQuery := `
		SELECT OWNER, DB_LINK, NVL(HOST, '')
		FROM ALL_DB_LINKS
		WHERE (:1 IS NULL OR OWNER = :2)
		ORDER BY OWNER, DB_LINK`
	dlRows, dlErr := o.db.QueryContext(ctx, dbLinkQuery, targetSchema, targetSchema)
	if dlErr != nil {
		return nil, dlErr
	}
	defer dlRows.Close()
	for dlRows.Next() {
		var dlOwner, dlName, dlHost string
		if err := dlRows.Scan(&dlOwner, &dlName, &dlHost); err != nil {
			return nil, err
		}
		objects = append(objects, driver.ObjectSummary{
			Schema:  dlOwner,
			Name:    dlName,
			Type:    "db_link",
			Comment: dlHost,
		})
	}
	if err := dlRows.Err(); err != nil {
		return nil, err
	}

	// Sequences
	seqQuery := `
		SELECT SEQUENCE_OWNER, SEQUENCE_NAME
		FROM ALL_SEQUENCES
		WHERE (:1 IS NULL OR SEQUENCE_OWNER = :2)
		ORDER BY SEQUENCE_OWNER, SEQUENCE_NAME`
	sRows, sErr := o.db.QueryContext(ctx, seqQuery, targetSchema, targetSchema)
	if sErr != nil {
		return nil, sErr
	}
	defer sRows.Close()
	for sRows.Next() {
		var sSchema, sName string
		if err := sRows.Scan(&sSchema, &sName); err != nil {
			return nil, err
		}
		objects = append(objects, driver.ObjectSummary{
			Schema: sSchema,
			Name:   sName,
			Type:   "sequence",
		})
	}
	if err := sRows.Err(); err != nil {
		return nil, err
	}

	// Triggers
	trigQuery := `
		SELECT OWNER, TRIGGER_NAME, TABLE_NAME
		FROM ALL_TRIGGERS
		WHERE (:1 IS NULL OR OWNER = :2)
		ORDER BY OWNER, TRIGGER_NAME`
	tRows, tErr := o.db.QueryContext(ctx, trigQuery, targetSchema, targetSchema)
	if tErr != nil {
		return nil, tErr
	}
	defer tRows.Close()
	for tRows.Next() {
		var tSchema, tName, tTable string
		if err := tRows.Scan(&tSchema, &tName, &tTable); err != nil {
			return nil, err
		}
		objects = append(objects, driver.ObjectSummary{
			Schema:      tSchema,
			Name:        tName,
			Type:        "trigger",
			ParentTable: tTable,
		})
	}
	if err := tRows.Err(); err != nil {
		return nil, err
	}

	return objects, nil
}

func (o *OracleDriver) GetTableStructure(ctx context.Context, database, schema, table string) (*driver.TableStructure, error) {
	targetSchema := strings.TrimSpace(schema)
	if targetSchema == "" {
		targetSchema = o.currentSchema(ctx)
	}

	structure := &driver.TableStructure{
		Schema:      targetSchema,
		Name:        table,
		Columns:     []driver.ColumnMeta{},
		PrimaryKeys: []string{},
		ForeignKeys: []driver.ForeignKeyMeta{},
		Indexes:     []driver.IndexMeta{},
	}

	// 1. Columns (try 12c+ IDENTITY_COLUMN first, fall back for 11g)
	colQuery12c := `
		SELECT
			c.COLUMN_NAME,
			c.DATA_TYPE,
			c.DATA_LENGTH,
			c.CHAR_LENGTH,
			c.CHAR_USED,
			c.DATA_PRECISION,
			c.DATA_SCALE,
			c.NULLABLE,
			c.DATA_DEFAULT,
			c.IDENTITY_COLUMN,
			cm.COMMENTS
		FROM ALL_TAB_COLUMNS c
		LEFT JOIN ALL_COL_COMMENTS cm
			ON c.OWNER = cm.OWNER AND c.TABLE_NAME = cm.TABLE_NAME AND c.COLUMN_NAME = cm.COLUMN_NAME
		WHERE c.OWNER = :1 AND c.TABLE_NAME = :2
		ORDER BY c.COLUMN_ID`

	hasIdentityCol := true
	rows, err := o.db.QueryContext(ctx, colQuery12c, targetSchema, table)
	if err != nil {
		hasIdentityCol = false
		colQuery11g := `
			SELECT
				c.COLUMN_NAME,
				c.DATA_TYPE,
				c.DATA_LENGTH,
				c.CHAR_LENGTH,
				c.CHAR_USED,
				c.DATA_PRECISION,
				c.DATA_SCALE,
				c.NULLABLE,
				c.DATA_DEFAULT,
				cm.COMMENTS
			FROM ALL_TAB_COLUMNS c
			LEFT JOIN ALL_COL_COMMENTS cm
				ON c.OWNER = cm.OWNER AND c.TABLE_NAME = cm.TABLE_NAME AND c.COLUMN_NAME = cm.COLUMN_NAME
			WHERE c.OWNER = :1 AND c.TABLE_NAME = :2
			ORDER BY c.COLUMN_ID`
		rows, err = o.db.QueryContext(ctx, colQuery11g, targetSchema, table)
		if err != nil {
			return nil, err
		}
	}
	defer rows.Close()

	for rows.Next() {
		var colName, dataType, nullableStr string
		var dataLen, charLen, numPrec, numScale sql.NullInt64
		var charUsed, colDef, identityStr, comment sql.NullString

		if hasIdentityCol {
			if err := rows.Scan(&colName, &dataType, &dataLen, &charLen, &charUsed, &numPrec, &numScale, &nullableStr, &colDef, &identityStr, &comment); err != nil {
				return nil, err
			}
		} else {
			if err := rows.Scan(&colName, &dataType, &dataLen, &charLen, &charUsed, &numPrec, &numScale, &nullableStr, &colDef, &comment); err != nil {
				return nil, err
			}
		}

		rawType := strings.ToLower(dataType)
		fullType := formatOracleTypeWithCharUsed(dataType, dataLen, charLen, charUsed, numPrec, numScale)

		isNullable := strings.EqualFold(nullableStr, "Y")
		isAutoIncr := identityStr.Valid && strings.EqualFold(identityStr.String, "YES")

		defaultValue := ""
		if colDef.Valid {
			defaultValue = strings.TrimSpace(colDef.String)
		}

		commentVal := ""
		if comment.Valid {
			commentVal = comment.String
		}

		structure.Columns = append(structure.Columns, driver.ColumnMeta{
			Name:         colName,
			DataType:     fullType,
			RawType:      rawType,
			IsNullable:   isNullable,
			IsAutoIncr:   isAutoIncr,
			DefaultValue: defaultValue,
			Comment:      commentVal,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(structure.Columns) == 0 {
		return nil, fmt.Errorf("table %s.%s not found or no columns visible", targetSchema, table)
	}

	// 2. Primary Keys
	pkQuery := `
		SELECT cols.COLUMN_NAME
		FROM ALL_CONSTRAINTS cons
		JOIN ALL_CONS_COLUMNS cols
			ON cons.OWNER = cols.OWNER AND cons.CONSTRAINT_NAME = cols.CONSTRAINT_NAME
		WHERE cons.CONSTRAINT_TYPE = 'P'
		  AND cons.OWNER = :1
		  AND cons.TABLE_NAME = :2
		ORDER BY cols.POSITION`
	pkRows, pkErr := o.db.QueryContext(ctx, pkQuery, targetSchema, table)
	if pkErr != nil {
		return nil, pkErr
	}
	defer pkRows.Close()
	pkMap := make(map[string]bool)
	for pkRows.Next() {
		var pkCol string
		if err := pkRows.Scan(&pkCol); err != nil {
			return nil, err
		}
		structure.PrimaryKeys = append(structure.PrimaryKeys, pkCol)
		pkMap[pkCol] = true
	}
	if err := pkRows.Err(); err != nil {
		return nil, err
	}
	for i := range structure.Columns {
		if pkMap[structure.Columns[i].Name] {
			structure.Columns[i].IsPrimaryKey = true
		}
	}

	// 3. Foreign Keys
	fkQuery := `
		SELECT
			cons.CONSTRAINT_NAME,
			cols.COLUMN_NAME,
			r_cons.OWNER AS REF_SCHEMA,
			r_cols.TABLE_NAME AS REF_TABLE,
			r_cols.COLUMN_NAME AS REF_COLUMN,
			NVL(cons.DELETE_RULE, 'NO ACTION') AS DELETE_RULE
		FROM ALL_CONSTRAINTS cons
		JOIN ALL_CONS_COLUMNS cols
			ON cons.OWNER = cols.OWNER AND cons.CONSTRAINT_NAME = cols.CONSTRAINT_NAME
		JOIN ALL_CONSTRAINTS r_cons
			ON cons.R_OWNER = r_cons.OWNER AND cons.R_CONSTRAINT_NAME = r_cons.CONSTRAINT_NAME
		JOIN ALL_CONS_COLUMNS r_cols
			ON r_cons.OWNER = r_cols.OWNER AND r_cons.CONSTRAINT_NAME = r_cols.CONSTRAINT_NAME AND cols.POSITION = r_cols.POSITION
		WHERE cons.CONSTRAINT_TYPE = 'R'
		  AND cons.OWNER = :1
		  AND cons.TABLE_NAME = :2
		ORDER BY cons.CONSTRAINT_NAME, cols.POSITION`
	fkRows, fkErr := o.db.QueryContext(ctx, fkQuery, targetSchema, table)
	if fkErr != nil {
		return nil, fkErr
	}
	defer fkRows.Close()
	for fkRows.Next() {
		var cName, colName, refSch, refTbl, refCol, onDel string
		if err := fkRows.Scan(&cName, &colName, &refSch, &refTbl, &refCol, &onDel); err != nil {
			return nil, err
		}
		structure.ForeignKeys = append(structure.ForeignKeys, driver.ForeignKeyMeta{
			ConstraintName: cName,
			ColumnName:     colName,
			RefSchema:      refSch,
			RefTable:       refTbl,
			RefColumn:      refCol,
			OnUpdate:       "NO ACTION",
			OnDelete:       onDel,
		})
	}
	if err := fkRows.Err(); err != nil {
		return nil, err
	}

	// 4. Indexes
	idxQuery := `
		SELECT
			idx.INDEX_NAME,
			icol.COLUMN_NAME,
			idx.UNIQUENESS,
			idx.INDEX_TYPE
		FROM ALL_INDEXES idx
		JOIN ALL_IND_COLUMNS icol
			ON idx.OWNER = icol.INDEX_OWNER AND idx.INDEX_NAME = icol.INDEX_NAME
		WHERE idx.TABLE_OWNER = :1 AND idx.TABLE_NAME = :2
		  AND idx.INDEX_NAME NOT LIKE 'BIN$%'
		ORDER BY idx.INDEX_NAME, icol.COLUMN_POSITION`
	idxRows, idxErr := o.db.QueryContext(ctx, idxQuery, targetSchema, table)
	if idxErr != nil {
		return nil, idxErr
	}
	defer idxRows.Close()
	idxPos := make(map[string]int)
	for idxRows.Next() {
		var idxName, colName, uniqueness, idxType string
		if err := idxRows.Scan(&idxName, &colName, &uniqueness, &idxType); err != nil {
			return nil, err
		}
		pos, exists := idxPos[idxName]
		if !exists {
			pos = len(structure.Indexes)
			idxPos[idxName] = pos
			structure.Indexes = append(structure.Indexes, driver.IndexMeta{
				Name:     idxName,
				Columns:  []string{},
				IsUnique: strings.EqualFold(uniqueness, "UNIQUE"),
				Type:     idxType,
			})
		}
		structure.Indexes[pos].Columns = append(structure.Indexes[pos].Columns, colName)
	}
	if err := idxRows.Err(); err != nil {
		return nil, err
	}

	// 5. Check Constraints
	chkQuery := `
		SELECT CONSTRAINT_NAME, SEARCH_CONDITION
		FROM ALL_CONSTRAINTS
		WHERE CONSTRAINT_TYPE = 'C'
		  AND OWNER = :1
		  AND TABLE_NAME = :2
		  AND GENERATED = 'USER NAME'
		ORDER BY CONSTRAINT_NAME`
	chkRows, chkErr := o.db.QueryContext(ctx, chkQuery, targetSchema, table)
	if chkErr != nil {
		return nil, chkErr
	}
	defer chkRows.Close()
	for chkRows.Next() {
		var name string
		var cond sql.NullString
		if err := chkRows.Scan(&name, &cond); err != nil {
			return nil, err
		}
		if cond.Valid {
			structure.CheckConstraints = append(structure.CheckConstraints, driver.CheckConstraintMeta{
				Name:   name,
				Clause: strings.TrimSpace(cond.String),
			})
		}
	}
	if err := chkRows.Err(); err != nil {
		return nil, err
	}

	// 6. Generate DDL (check views / materialized views first)
	var viewDef sql.NullString
	viewErr := o.db.QueryRowContext(ctx, `SELECT TEXT FROM ALL_VIEWS WHERE OWNER = :1 AND VIEW_NAME = :2`, targetSchema, table).Scan(&viewDef)
	if viewErr != nil && !errors.Is(viewErr, sql.ErrNoRows) {
		return nil, viewErr
	}
	if viewErr == nil && strings.TrimSpace(viewDef.String) != "" {
		structure.DDL = fmt.Sprintf("CREATE OR REPLACE VIEW %s AS\n%s", qualifiedName(targetSchema, table), strings.TrimSpace(viewDef.String))
	} else {
		mviewErr := o.db.QueryRowContext(ctx, `SELECT QUERY FROM ALL_MVIEWS WHERE OWNER = :1 AND MVIEW_NAME = :2`, targetSchema, table).Scan(&viewDef)
		if mviewErr != nil && !errors.Is(mviewErr, sql.ErrNoRows) {
			return nil, mviewErr
		}
		if mviewErr == nil && strings.TrimSpace(viewDef.String) != "" {
			structure.DDL = fmt.Sprintf("CREATE MATERIALIZED VIEW %s AS\n%s", qualifiedName(targetSchema, table), strings.TrimSpace(viewDef.String))
		} else {
			structure.DDL = generateOracleDDL(targetSchema, table, structure)
		}
	}

	return structure, nil
}

func formatOracleType(dataType string, dataLen, charLen, numPrec, numScale sql.NullInt64) string {
	return formatOracleTypeWithCharUsed(dataType, dataLen, charLen, sql.NullString{}, numPrec, numScale)
}

func formatOracleTypeWithCharUsed(dataType string, dataLen, charLen sql.NullInt64, charUsed sql.NullString, numPrec, numScale sql.NullInt64) string {
	upper := strings.ToUpper(dataType)
	switch upper {
	case "VARCHAR2", "NVARCHAR2", "CHAR", "NCHAR":
		if charUsed.Valid && strings.EqualFold(strings.TrimSpace(charUsed.String), "C") {
			if charLen.Valid && charLen.Int64 > 0 {
				return fmt.Sprintf("%s(%d CHAR)", upper, charLen.Int64)
			}
		}
		if dataLen.Valid && dataLen.Int64 > 0 {
			return fmt.Sprintf("%s(%d)", upper, dataLen.Int64)
		}
		if charLen.Valid && charLen.Int64 > 0 {
			return fmt.Sprintf("%s(%d)", upper, charLen.Int64)
		}
	case "RAW":
		if dataLen.Valid && dataLen.Int64 > 0 {
			return fmt.Sprintf("%s(%d)", upper, dataLen.Int64)
		}
	case "NUMBER":
		if numPrec.Valid {
			if numScale.Valid && numScale.Int64 != 0 {
				return fmt.Sprintf("NUMBER(%d,%d)", numPrec.Int64, numScale.Int64)
			}
			return fmt.Sprintf("NUMBER(%d)", numPrec.Int64)
		}
		if numScale.Valid && numScale.Int64 != 0 {
			return fmt.Sprintf("NUMBER(*,%d)", numScale.Int64)
		}
	case "FLOAT":
		if numPrec.Valid && numPrec.Int64 != 126 {
			return fmt.Sprintf("FLOAT(%d)", numPrec.Int64)
		}
	case "JSON":
		return "JSON"
	case "VECTOR":
		return "VECTOR"
	}
	if strings.HasPrefix(upper, "VECTOR(") {
		return upper
	}
	return dataType
}

func generateOracleDDL(schema, table string, s *driver.TableStructure) string {
	var sb strings.Builder
	prefix := qualifiedName(schema, table)
	sb.WriteString(fmt.Sprintf("CREATE TABLE %s (\n", prefix))

	var defs []string
	for _, c := range s.Columns {
		def := fmt.Sprintf("  %s %s", quoteIdent(c.Name), c.DataType)
		if c.IsAutoIncr {
			def += " GENERATED ALWAYS AS IDENTITY"
		}
		if c.DefaultValue != "" && !c.IsAutoIncr {
			def += " DEFAULT " + c.DefaultValue
		}
		if !c.IsNullable {
			def += " NOT NULL"
		}
		defs = append(defs, def)
	}

	if len(s.PrimaryKeys) > 0 {
		var pkCols []string
		for _, pk := range s.PrimaryKeys {
			pkCols = append(pkCols, quoteIdent(pk))
		}
		defs = append(defs, fmt.Sprintf("  CONSTRAINT %s PRIMARY KEY (%s)", quoteIdent("PK_"+table), strings.Join(pkCols, ", ")))
	}

	type fkGroup struct {
		name      string
		cols      []string
		refCols   []string
		refSchema string
		refTable  string
		onDelete  string
	}
	var fkOrder []string
	fkMap := make(map[string]*fkGroup)
	for _, fk := range s.ForeignKeys {
		cName := fk.ConstraintName
		if cName == "" {
			cName = fmt.Sprintf("FK_%s_%s", table, fk.ColumnName)
		}
		g, exists := fkMap[cName]
		if !exists {
			g = &fkGroup{
				name:      cName,
				refSchema: fk.RefSchema,
				refTable:  fk.RefTable,
				onDelete:  fk.OnDelete,
			}
			fkMap[cName] = g
			fkOrder = append(fkOrder, cName)
		}
		if len(fk.Columns) > 0 {
			g.cols = append(g.cols, fk.Columns...)
		} else if fk.ColumnName != "" {
			g.cols = append(g.cols, fk.ColumnName)
		}
		if len(fk.RefColumns) > 0 {
			g.refCols = append(g.refCols, fk.RefColumns...)
		} else if fk.RefColumn != "" {
			g.refCols = append(g.refCols, fk.RefColumn)
		}
	}
	for _, cName := range fkOrder {
		g := fkMap[cName]
		var qCols, qRefCols []string
		for _, c := range g.cols {
			qCols = append(qCols, quoteIdent(c))
		}
		for _, c := range g.refCols {
			qRefCols = append(qRefCols, quoteIdent(c))
		}
		def := fmt.Sprintf("  CONSTRAINT %s FOREIGN KEY (%s) REFERENCES %s (%s)",
			quoteIdent(g.name), strings.Join(qCols, ", "), qualifiedName(g.refSchema, g.refTable), strings.Join(qRefCols, ", "))
		if g.onDelete != "" && !strings.EqualFold(g.onDelete, "NO ACTION") {
			def += " ON DELETE " + g.onDelete
		}
		defs = append(defs, def)
	}

	for _, chk := range s.CheckConstraints {
		defs = append(defs, fmt.Sprintf("  CONSTRAINT %s CHECK (%s)", quoteIdent(chk.Name), chk.Clause))
	}

	sb.WriteString(strings.Join(defs, ",\n"))
	sb.WriteString("\n);")

	for _, idx := range s.Indexes {
		if idx.IsPrimary {
			continue
		}
		var cols []string
		for _, c := range idx.Columns {
			cols = append(cols, quoteIdent(c))
		}
		unique := ""
		if idx.IsUnique {
			unique = "UNIQUE "
		}
		sb.WriteString(fmt.Sprintf("\n\nCREATE %sINDEX %s ON %s (%s);", unique, quoteIdent(idx.Name), prefix, strings.Join(cols, ", ")))
	}

	return sb.String()
}

func setConnSchema(ctx context.Context, conn *sql.Conn, schema string, restore bool) (func(), error) {
	if schema == "" || schema == "main" {
		return nil, nil
	}
	var prevSchema string
	if restore {
		_ = conn.QueryRowContext(ctx, `SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') FROM DUAL`).Scan(&prevSchema)
	}
	if _, err := conn.ExecContext(ctx, fmt.Sprintf(`ALTER SESSION SET CURRENT_SCHEMA = %s`, quoteIdent(schema))); err != nil {
		return nil, fmt.Errorf("failed to set CURRENT_SCHEMA to %q: %w", schema, err)
	}
	if restore && prevSchema != "" && !strings.EqualFold(prevSchema, schema) {
		return func() {
			rctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			_, _ = conn.ExecContext(rctx, fmt.Sprintf(`ALTER SESSION SET CURRENT_SCHEMA = %s`, quoteIdent(prevSchema)))
		}, nil
	}
	return nil, nil
}

var oracleFetchOffsetSuffixRe = regexp.MustCompile(`(?is)(?:\s+OFFSET\s+(\d+)\s+ROWS?)?\s+FETCH\s+(?:NEXT|FIRST)\s+(\d+)\s+ROWS?\s+ONLY\s*;?\s*$`)

// wrapOracle11gPaging wraps inner in Oracle 11g-compatible ROWNUM pagination.
func wrapOracle11gPaging(inner string, offset, maxRows int) string {
	if offset < 0 {
		offset = 0
	}
	return fmt.Sprintf(
		"SELECT * FROM (SELECT koda_db_q.*, ROWNUM AS koda_db_rn FROM (%s) koda_db_q WHERE ROWNUM <= %d) WHERE koda_db_rn > %d",
		inner, offset+maxRows, offset,
	)
}

// rewriteOracle11gPaging rewrites Oracle 12c+ OFFSET/FETCH queries (including koda_db_page wrappers)
// into Oracle 11g ROWNUM pagination so 11g servers do not fail with ORA-00933.
func rewriteOracle11gPaging(query string) (string, bool) {
	trimmed := strings.TrimSpace(query)
	loc := oracleFetchOffsetSuffixRe.FindStringSubmatchIndex(trimmed)
	if loc == nil {
		return query, false
	}
	offset := 0
	if loc[2] >= 0 && loc[3] > loc[2] {
		n, err := strconv.Atoi(trimmed[loc[2]:loc[3]])
		if err != nil {
			return query, false
		}
		offset = n
	}
	maxRows, err := strconv.Atoi(trimmed[loc[4]:loc[5]])
	if err != nil || maxRows <= 0 {
		return query, false
	}

	base := strings.TrimSpace(trimmed[:loc[0]])
	inner := base
	upperBase := strings.ToUpper(base)
	const prefix = "SELECT * FROM ("
	const suffix = ") KODA_DB_PAGE"
	if strings.HasPrefix(upperBase, prefix) && strings.HasSuffix(upperBase, suffix) {
		inner = strings.TrimSpace(base[len(prefix) : len(base)-len(suffix)])
	}
	if inner == "" {
		return query, false
	}
	return wrapOracle11gPaging(inner, offset, maxRows), true
}

type oracle11gExecer struct {
	conn driver.QueryExecer
}

func (e *oracle11gExecer) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	if rewritten, ok := rewriteOracle11gPaging(query); ok {
		query = rewritten
	}
	return e.conn.QueryContext(ctx, query, args...)
}

func (e *oracle11gExecer) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return e.conn.ExecContext(ctx, query, args...)
}

func (o *OracleDriver) oracleMajorVersion(ctx context.Context) int {
	o.serverMajorMu.Lock()
	maj := o.serverMajor
	done := o.serverMajorDone
	o.serverMajorMu.Unlock()
	if maj > 0 || done {
		return maj
	}
	if o.db == nil {
		return 0
	}
	info, err := o.ServerInfo(ctx)
	if err != nil || info == nil {
		return 0
	}
	o.serverMajorMu.Lock()
	o.serverMajor = info.Major
	o.serverMajorDone = true
	o.serverMajorMu.Unlock()
	return info.Major
}

func (o *OracleDriver) execerForConn(ctx context.Context, conn driver.QueryExecer) driver.QueryExecer {
	if maj := o.oracleMajorVersion(ctx); maj > 0 && maj < 12 {
		return &oracle11gExecer{conn: conn}
	}
	return conn
}

func (o *OracleDriver) Execute(ctx context.Context, req driver.QueryRequest) (*driver.QueryResult, error) {
	var conn *sql.Conn
	var sessionReset bool
	if req.TabID != "" {
		var release func()
		var err error
		conn, release, sessionReset, err = o.tabSessionMgr().Acquire(ctx, req.TabID, req.Database)
		if err != nil {
			return nil, err
		}
		defer release()
	} else {
		var err error
		conn, err = o.db.Conn(ctx)
		if err != nil {
			return nil, err
		}
		defer conn.Close()
	}

	if restoreSchema, sErr := setConnSchema(ctx, conn, req.Schema, req.TabID == ""); sErr != nil {
		return nil, sErr
	} else if restoreSchema != nil {
		defer restoreSchema()
	}

	execCtx, execCancel := context.WithCancel(ctx)
	defer execCancel()

	if req.ExecutionID != "" {
		var sid, serial int
		// SYS_CONTEXT('USERENV', 'SID') is unique per session (including SYSDBA where AUDSID=0).
		// V$SESSION lookup is best-effort for optional 18c+ ALTER SYSTEM CANCEL SQL fallback.
		_ = conn.QueryRowContext(execCtx, `SELECT s.SID, s.SERIAL# FROM V$SESSION s WHERE s.SID = TO_NUMBER(SYS_CONTEXT('USERENV', 'SID')) AND ROWNUM = 1`).Scan(&sid, &serial)
		untrack := o.registerExecution(req.ExecutionID, req.TabID, sid, serial, execCancel)
		defer untrack()
	}

	if o.readOnly {
		if _, roErr := conn.ExecContext(execCtx, "SET TRANSACTION READ ONLY"); roErr != nil {
			return nil, fmt.Errorf("failed to enforce read-only transaction: %w", roErr)
		}
		defer func() {
			_, _ = conn.ExecContext(context.Background(), "ROLLBACK")
		}()
	}

	cleanExplain := strings.TrimSpace(driver.StripLeadingComments(req.SQL))
	trimmedUpper := strings.ToUpper(cleanExplain)
	var explainInner string
	if strings.HasPrefix(trimmedUpper, "EXPLAIN PLAN FOR ") || strings.HasPrefix(trimmedUpper, "EXPLAIN PLAN FOR\t") || strings.HasPrefix(trimmedUpper, "EXPLAIN PLAN FOR\n") {
		explainInner = strings.TrimRight(strings.TrimSpace(cleanExplain[len("EXPLAIN PLAN FOR"):]), ";")
	} else if (strings.HasPrefix(trimmedUpper, "EXPLAIN ") || strings.HasPrefix(trimmedUpper, "EXPLAIN\t") || strings.HasPrefix(trimmedUpper, "EXPLAIN\n")) && !strings.HasPrefix(trimmedUpper, "EXPLAIN PLAN") {
		explainInner = strings.TrimRight(strings.TrimSpace(cleanExplain[len("EXPLAIN"):]), ";")
	}
	execer := o.execerForConn(execCtx, conn)
	if explainInner != "" {
		if _, eErr := conn.ExecContext(execCtx, "EXPLAIN PLAN FOR "+explainInner); eErr != nil {
			return nil, fmt.Errorf("EXPLAIN PLAN failed: %w", eErr)
		}
		explainReq := req
		explainReq.SQL = "SELECT PLAN_TABLE_OUTPUT FROM TABLE(DBMS_XPLAN.DISPLAY())"
		explainReq.Offset = 0
		res, err := driver.ExecuteStatementsWithDialect(execCtx, execer, explainReq, "oracle")
		if res != nil && sessionReset {
			res.SessionReset = true
		}
		return res, err
	}

	useDBMSOutput := hasOraclePLSQLOrCall(req.SQL)
	if useDBMSOutput {
		enableOracleDBMSOutput(execCtx, conn)
	}

	res, err := driver.ExecuteStatementsWithDialect(execCtx, execer, req, "oracle")
	fetchCtx := execCtx
	if fetchCtx.Err() != nil && ctx.Err() == nil {
		fetchCtx = ctx
	}
	if useDBMSOutput && res != nil && len(res.Results) > 0 {
		if lines := fetchOracleDBMSOutput(fetchCtx, conn); len(lines) > 0 {
			attachDBMSOutputWarnings(res, lines)
		}
	}
	if res != nil && len(res.Results) > 0 {
		attachOracleCompilationErrors(fetchCtx, conn, req.Schema, res)
	} else if err != nil && strings.Contains(err.Error(), "ORA-24344") {
		if objType, owner, name, ok := parseOracleCreatePLSQLObject(req.SQL); ok {
			if compErrs := fetchOracleCompilationErrors(fetchCtx, conn, req.Schema, objType, owner, name); len(compErrs) > 0 {
				err = fmt.Errorf("%w\n%s", err, strings.Join(compErrs, "\n"))
			}
		}
	}
	if res != nil && sessionReset {
		res.SessionReset = true
	}
	return res, err
}

const maxOracleDBMSOutputLines = 10000

func isOraclePLSQLOrCallStmt(stmt string) bool {
	clean := strings.TrimSpace(driver.StripLeadingComments(stmt))
	if clean == "" {
		return false
	}
	upper := strings.ToUpper(clean)
	for _, kw := range []string{"BEGIN", "DECLARE", "CALL", "EXEC", "EXECUTE"} {
		if strings.HasPrefix(upper, kw) {
			if len(upper) == len(kw) {
				return true
			}
			next := upper[len(kw)]
			if next == ' ' || next == '\t' || next == '\n' || next == '\r' || next == ';' || next == '(' || next == '/' {
				return true
			}
		}
	}
	return false
}

func hasOraclePLSQLOrCall(sqlText string) bool {
	for _, stmt := range driver.SplitStatementsForDialect(sqlText, "oracle") {
		if isOraclePLSQLOrCallStmt(stmt) {
			return true
		}
	}
	return false
}

func enableOracleDBMSOutput(ctx context.Context, conn *sql.Conn) {
	if conn == nil {
		return
	}
	_, _ = conn.ExecContext(ctx, `BEGIN DBMS_OUTPUT.ENABLE(NULL); END;`)
}

func fetchOracleDBMSOutput(ctx context.Context, conn *sql.Conn) []string {
	if conn == nil {
		return nil
	}
	var lines []string
	for range maxOracleDBMSOutputLines {
		var line sql.NullString
		var status int64 = 1
		if _, err := conn.ExecContext(ctx, `BEGIN DBMS_OUTPUT.GET_LINE(:1, :2); END;`, sql.Out{Dest: &line}, sql.Out{Dest: &status}); err != nil {
			break
		}
		if status != 0 {
			break
		}
		lines = append(lines, line.String)
	}
	return lines
}

func attachDBMSOutputWarnings(res *driver.QueryResult, lines []string) {
	if res == nil || len(res.Results) == 0 || len(lines) == 0 {
		return
	}
	targetIdx := len(res.Results) - 1
	for i := len(res.Results) - 1; i >= 0; i-- {
		if isOraclePLSQLOrCallStmt(res.Results[i].SQL) {
			targetIdx = i
			break
		}
	}
	res.Results[targetIdx].Warnings = append(res.Results[targetIdx].Warnings, lines...)
}

func skipOracleSpaces(s string, i int) int {
	for i < len(s) && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r') {
		i++
	}
	return i
}

func readOracleWord(s string, i int) (string, int) {
	start := i
	for i < len(s) {
		c := s[i]
		if (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '$' || c == '#' {
			i++
		} else {
			break
		}
	}
	return s[start:i], i
}

func readOracleIdentPart(s string, i int) (string, int, bool) {
	if i >= len(s) {
		return "", i, false
	}
	if s[i] == '"' {
		i++
		var b strings.Builder
		for i < len(s) {
			if s[i] == '"' {
				if i+1 < len(s) && s[i+1] == '"' {
					b.WriteByte('"')
					i += 2
					continue
				}
				return b.String(), i + 1, b.Len() > 0
			}
			b.WriteByte(s[i])
			i++
		}
		return "", i, false
	}
	word, next := readOracleWord(s, i)
	if word == "" {
		return "", i, false
	}
	return strings.ToUpper(word), next, true
}

// parseOracleCreatePLSQLObject extracts (objectType, owner, name) from a
// CREATE [OR REPLACE] [EDITIONABLE|NONEDITIONABLE] PROCEDURE|FUNCTION|PACKAGE [BODY]|TRIGGER|TYPE [BODY] statement.
func parseOracleCreatePLSQLObject(stmt string) (objType, owner, name string, ok bool) {
	clean := strings.TrimSpace(driver.StripLeadingComments(stmt))
	if clean == "" {
		return "", "", "", false
	}
	i := 0
	kw, next := readOracleWord(clean, i)
	if !strings.EqualFold(kw, "CREATE") || next == len(clean) {
		return "", "", "", false
	}
	i = skipOracleSpaces(clean, next)
	if i == next {
		return "", "", "", false
	}

	kw, next = readOracleWord(clean, i)
	if strings.EqualFold(kw, "OR") {
		i = skipOracleSpaces(clean, next)
		if i == next {
			return "", "", "", false
		}
		kw, next = readOracleWord(clean, i)
		if !strings.EqualFold(kw, "REPLACE") {
			return "", "", "", false
		}
		i = skipOracleSpaces(clean, next)
		if i == next {
			return "", "", "", false
		}
		kw, next = readOracleWord(clean, i)
	}

	if strings.EqualFold(kw, "EDITIONABLE") || strings.EqualFold(kw, "NONEDITIONABLE") {
		i = skipOracleSpaces(clean, next)
		if i == next {
			return "", "", "", false
		}
		kw, next = readOracleWord(clean, i)
	}

	upperKW := strings.ToUpper(kw)
	switch upperKW {
	case "PROCEDURE", "FUNCTION", "TRIGGER":
		objType = upperKW
		i = skipOracleSpaces(clean, next)
	case "PACKAGE", "TYPE":
		objType = upperKW
		i = skipOracleSpaces(clean, next)
		if i > next {
			maybeBody, bodyNext := readOracleWord(clean, i)
			if strings.EqualFold(maybeBody, "BODY") {
				objType = upperKW + " BODY"
				i = skipOracleSpaces(clean, bodyNext)
			}
		}
	default:
		return "", "", "", false
	}

	if i == next {
		return "", "", "", false
	}

	first, next, valid := readOracleIdentPart(clean, i)
	if !valid {
		return "", "", "", false
	}
	i = skipOracleSpaces(clean, next)
	if i < len(clean) && clean[i] == '.' {
		i = skipOracleSpaces(clean, i+1)
		second, _, validSecond := readOracleIdentPart(clean, i)
		if !validSecond {
			return "", "", "", false
		}
		return objType, first, second, true
	}
	return objType, "", first, true
}

func fetchOracleCompilationErrors(ctx context.Context, conn *sql.Conn, defaultSchema, objType, owner, name string) []string {
	if conn == nil || objType == "" || name == "" {
		return nil
	}
	targetOwner := strings.TrimSpace(owner)
	if targetOwner == "" {
		targetOwner = strings.ToUpper(strings.TrimSpace(defaultSchema))
	}

	var rows *sql.Rows
	var err error
	if targetOwner != "" {
		rows, err = conn.QueryContext(ctx, `
			SELECT LINE, POSITION, TEXT
			FROM ALL_ERRORS
			WHERE OWNER = :1 AND NAME = :2 AND TYPE = :3
			ORDER BY SEQUENCE`, targetOwner, name, objType)
	} else {
		rows, err = conn.QueryContext(ctx, `
			SELECT LINE, POSITION, TEXT
			FROM USER_ERRORS
			WHERE NAME = :1 AND TYPE = :2
			ORDER BY SEQUENCE`, name, objType)
	}
	if err != nil {
		return nil
	}
	defer rows.Close()

	var errs []string
	for rows.Next() {
		var line, pos int64
		var text sql.NullString
		if scanErr := rows.Scan(&line, &pos, &text); scanErr != nil {
			break
		}
		errs = append(errs, fmt.Sprintf("%s %s (%d/%d): %s", objType, name, line, pos, strings.TrimSpace(text.String)))
	}
	return errs
}

func attachOracleCompilationErrors(ctx context.Context, conn *sql.Conn, defaultSchema string, res *driver.QueryResult) {
	if conn == nil || res == nil {
		return
	}
	for i := range res.Results {
		if res.Results[i].Error != "" && !strings.Contains(res.Results[i].Error, "ORA-24344") {
			continue
		}
		objType, owner, name, ok := parseOracleCreatePLSQLObject(res.Results[i].SQL)
		if !ok {
			continue
		}
		if compErrs := fetchOracleCompilationErrors(ctx, conn, defaultSchema, objType, owner, name); len(compErrs) > 0 {
			res.Results[i].Warnings = append(res.Results[i].Warnings, compErrs...)
		}
	}
}

func (o *OracleDriver) registerExecution(executionID, tabID string, sid, serial int, cancel context.CancelFunc) func() {
	if executionID == "" {
		return func() {}
	}
	done := make(chan struct{})
	entry := &oracleExecEntry{
		tabID:  tabID,
		sid:    sid,
		serial: serial,
		cancel: cancel,
		done:   done,
	}
	o.execMu.Lock()
	if o.activeExecs == nil {
		o.activeExecs = make(map[string]*oracleExecEntry)
	}
	o.activeExecs[executionID] = entry
	o.execMu.Unlock()

	var once sync.Once
	return func() {
		once.Do(func() {
			o.execMu.Lock()
			if cur, ok := o.activeExecs[executionID]; ok && cur == entry {
				delete(o.activeExecs, executionID)
			}
			o.execMu.Unlock()
			close(done)
		})
	}
}

func (o *OracleDriver) TrackExecution(executionID, tabID string) func() {
	return o.registerExecution(executionID, tabID, 0, 0, nil)
}

func (o *OracleDriver) CancelExecution(executionID string) (bool, error) {
	o.execMu.Lock()
	entry, ok := o.activeExecs[executionID]
	if !ok {
		o.execMu.Unlock()
		return false, nil
	}
	alreadyCancelled := entry.cancelled
	entry.cancelled = true
	cancelFn := entry.cancel
	sid, serial := entry.sid, entry.serial
	done := entry.done
	o.execMu.Unlock()

	if cancelFn != nil {
		if !alreadyCancelled {
			cancelFn()
			// Optional fallback for Oracle 18c+ if TNS BreakConnection has not unwound within 2s.
			if sid > 0 && serial > 0 && o.db != nil && done != nil {
				select {
				case <-done:
				case <-time.After(2 * time.Second):
					cctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
					if o.oracleMajorVersion(cctx) >= 18 {
						_, _ = o.db.ExecContext(cctx, fmt.Sprintf(`ALTER SYSTEM CANCEL SQL '%d, %d'`, sid, serial))
					}
					cancel()
				}
			}
		}
		return true, nil
	}

	if sid > 0 && serial > 0 && o.db != nil {
		cctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if o.oracleMajorVersion(cctx) >= 18 {
			if _, err := o.db.ExecContext(cctx, fmt.Sprintf(`ALTER SYSTEM CANCEL SQL '%d, %d'`, sid, serial)); err == nil {
				return true, nil
			}
		}
	}
	return false, nil
}

func (o *OracleDriver) BeginTxForTab(ctx context.Context, tabID, database string) (*sql.Tx, error) {
	if o.readOnly {
		return nil, fmt.Errorf("connection is in read-only mode")
	}
	return o.tabSessionMgr().BeginTxForTab(ctx, tabID, database)
}

func (o *OracleDriver) TxEnded(tabID string) {
	o.tabSessionMgr().TxEnded(tabID)
}

func (o *OracleDriver) CloseSession(tabID string) {
	o.tabSessionMgr().CloseSession(tabID)
}

var (
	_ driver.RowStreamer        = (*OracleDriver)(nil)
	_ driver.ServerInfoProvider = (*OracleDriver)(nil)
	_ driver.TabSessionDriver   = (*OracleDriver)(nil)
	_ driver.QueryCanceller     = (*OracleDriver)(nil)
)

func (o *OracleDriver) ServerInfo(ctx context.Context) (*driver.ServerInfo, error) {
	var ver string
	if err := o.db.QueryRowContext(ctx, `SELECT VERSION FROM PRODUCT_COMPONENT_VERSION WHERE ROWNUM = 1`).Scan(&ver); err != nil {
		if err2 := o.db.QueryRowContext(ctx, `SELECT BANNER FROM V$VERSION WHERE ROWNUM = 1`).Scan(&ver); err2 != nil {
			return nil, err2
		}
	}
	ver = strings.TrimSpace(ver)
	maj, min, pat := driver.ParseVersionTriplet(ver)
	o.serverMajorMu.Lock()
	if maj > 0 {
		o.serverMajor = maj
		o.serverMajorDone = true
	}
	o.serverMajorMu.Unlock()

	var versionComment string
	var conName sql.NullString
	if cErr := o.db.QueryRowContext(ctx, `SELECT SYS_CONTEXT('USERENV', 'CON_NAME') FROM DUAL`).Scan(&conName); cErr == nil && conName.Valid {
		if trimmed := strings.TrimSpace(conName.String); trimmed != "" {
			if strings.EqualFold(trimmed, "CDB$ROOT") {
				versionComment = "CDB: " + trimmed
			} else {
				versionComment = "PDB: " + trimmed
			}
		}
	}

	return &driver.ServerInfo{
		Flavor:                   "oracle",
		Version:                  ver,
		Major:                    maj,
		Minor:                    min,
		Patch:                    pat,
		VersionComment:           versionComment,
		SupportsCheckConstraints: true,
		SupportsSequences:        true,
		SupportsReturning:        true,
	}, nil
}

func (o *OracleDriver) StreamQuery(ctx context.Context, req driver.QueryRequest, onRow func(cols []driver.ColumnMeta, row []any) error) error {
	conn, err := o.db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()

	if restoreSchema, sErr := setConnSchema(ctx, conn, req.Schema, true); sErr != nil {
		return sErr
	} else if restoreSchema != nil {
		defer restoreSchema()
	}

	if o.readOnly {
		if _, roErr := conn.ExecContext(ctx, "SET TRANSACTION READ ONLY"); roErr != nil {
			return fmt.Errorf("failed to enforce read-only transaction: %w", roErr)
		}
		defer func() {
			_, _ = conn.ExecContext(context.Background(), "ROLLBACK")
		}()
	}

	return driver.StreamQueryWithDialect(ctx, o.execerForConn(ctx, conn), req, "oracle", onRow)
}

func (o *OracleDriver) BeginTx(ctx context.Context, database string) (*sql.Tx, error) {
	if o.readOnly {
		return nil, fmt.Errorf("connection is in read-only mode")
	}
	return o.db.BeginTx(ctx, nil)
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func formatSQLVal(v any) string {
	if v == nil {
		return "NULL"
	}
	switch val := v.(type) {
	case string:
		return "'" + strings.ReplaceAll(val, "'", "''") + "'"
	case bool:
		if val {
			return "1"
		}
		return "0"
	default:
		return fmt.Sprintf("%v", val)
	}
}

func (o *OracleDriver) GenerateDMLPreview(database, schema, table string, changes []driver.RowChange) ([]string, error) {
	var statements []string
	prefix := qualifiedName(schema, table)

	for _, c := range changes {
		switch c.Type {
		case "insert":
			if len(c.Changes) == 0 {
				return nil, fmt.Errorf("insert has no column values")
			}
			cols := []string{}
			vals := []string{}
			for _, k := range sortedKeys(c.Changes) {
				cols = append(cols, quoteIdent(k))
				vals = append(vals, formatSQLVal(c.Changes[k]))
			}
			stmt := fmt.Sprintf(`INSERT INTO %s (%s) VALUES (%s);`, prefix, strings.Join(cols, ", "), strings.Join(vals, ", "))
			statements = append(statements, stmt)
		case "update":
			sets := []string{}
			for _, k := range sortedKeys(c.Changes) {
				sets = append(sets, fmt.Sprintf(`%s = %s`, quoteIdent(k), formatSQLVal(c.Changes[k])))
			}
			where := []string{}
			for _, k := range sortedKeys(c.PrimaryKey) {
				if c.PrimaryKey[k] == nil {
					where = append(where, fmt.Sprintf(`%s IS NULL`, quoteIdent(k)))
				} else {
					where = append(where, fmt.Sprintf(`%s = %s`, quoteIdent(k), formatSQLVal(c.PrimaryKey[k])))
				}
			}
			statements = append(statements, fmt.Sprintf(`UPDATE %s SET %s WHERE %s;`, prefix, strings.Join(sets, ", "), strings.Join(where, " AND ")))
		case "delete":
			where := []string{}
			for _, k := range sortedKeys(c.PrimaryKey) {
				if c.PrimaryKey[k] == nil {
					where = append(where, fmt.Sprintf(`%s IS NULL`, quoteIdent(k)))
				} else {
					where = append(where, fmt.Sprintf(`%s = %s`, quoteIdent(k), formatSQLVal(c.PrimaryKey[k])))
				}
			}
			statements = append(statements, fmt.Sprintf(`DELETE FROM %s WHERE %s;`, prefix, strings.Join(where, " AND ")))
		}
	}
	return statements, nil
}

func (o *OracleDriver) ApplyChanges(ctx context.Context, database, schema, table string, changes []driver.RowChange) (int64, error) {
	if o.readOnly {
		return 0, fmt.Errorf("connection is in read-only mode")
	}
	tx, err := o.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	prefix := qualifiedName(schema, table)

	// Best-effort column type lookup for hex BLOB/RAW, DATE/TIMESTAMP, VECTOR/JSON coercion,
	// and identity-column detection for safe INSERT ALL batching.
	colTypes := make(map[string]string)
	hasIdentityCol := false
	if st, stErr := o.GetTableStructure(ctx, database, schema, table); stErr == nil && st != nil {
		for _, col := range st.Columns {
			colTypes[strings.ToUpper(col.Name)] = strings.ToUpper(col.DataType)
			if col.IsAutoIncr {
				hasIdentityCol = true
			}
		}
	}

	var totalAffected int64
	for i := 0; i < len(changes); {
		c := changes[i]
		switch c.Type {
		case "insert":
			// Collect consecutive inserts with identical column sets to batch roundtrips.
			if len(c.Changes) == 0 {
				return 0, fmt.Errorf("insert has no column values")
			}
			colsKey := sortedKeys(c.Changes)
			j := i + 1
			for j < len(changes) && changes[j].Type == "insert" {
				if len(changes[j].Changes) == 0 {
					return 0, fmt.Errorf("insert has no column values")
				}
				if !equalStringSlices(colsKey, sortedKeys(changes[j].Changes)) {
					break
				}
				j++
			}

			affected, bErr := o.execOracleInsertBatch(ctx, tx, prefix, colsKey, changes[i:j], colTypes, hasIdentityCol)
			if bErr != nil {
				return 0, bErr
			}
			totalAffected += affected
			i = j
			continue
		case "update":
			if len(c.PrimaryKey) == 0 {
				return 0, fmt.Errorf("cannot update row without primary key")
			}
			if len(c.Changes) == 0 {
				return 0, fmt.Errorf("update has no column changes")
			}
			sets := []string{}
			vals := []any{}
			idx := 1
			for _, k := range sortedKeys(c.Changes) {
				coerced, cErr := coerceOracleBindValue(colTypes[strings.ToUpper(k)], c.Changes[k])
				if cErr != nil {
					return 0, fmt.Errorf("column %q: %w", k, cErr)
				}
				sets = append(sets, fmt.Sprintf(`%s = :%d`, quoteIdent(k), idx))
				vals = append(vals, coerced)
				idx++
			}
			where := []string{}
			for _, k := range sortedKeys(c.PrimaryKey) {
				if c.PrimaryKey[k] == nil {
					where = append(where, fmt.Sprintf(`%s IS NULL`, quoteIdent(k)))
				} else {
					coercedPK, cErr := coerceOracleBindValue(colTypes[strings.ToUpper(k)], c.PrimaryKey[k])
					if cErr != nil {
						return 0, fmt.Errorf("primary key %q: %w", k, cErr)
					}
					where = append(where, fmt.Sprintf(`%s = :%d`, quoteIdent(k), idx))
					vals = append(vals, coercedPK)
					idx++
				}
			}
			stmt := fmt.Sprintf(`UPDATE %s SET %s WHERE %s`, prefix, strings.Join(sets, ", "), strings.Join(where, " AND "))
			res, err := tx.ExecContext(ctx, stmt, vals...)
			if err != nil {
				return 0, err
			}
			ra, _ := res.RowsAffected()
			if ra != 1 {
				return 0, fmt.Errorf("update affected %d rows (expected 1); row may have changed or been deleted", ra)
			}
			totalAffected += ra
		case "delete":
			if len(c.PrimaryKey) == 0 {
				return 0, fmt.Errorf("cannot delete row without primary key")
			}
			where := []string{}
			vals := []any{}
			idx := 1
			for _, k := range sortedKeys(c.PrimaryKey) {
				if c.PrimaryKey[k] == nil {
					where = append(where, fmt.Sprintf(`%s IS NULL`, quoteIdent(k)))
				} else {
					where = append(where, fmt.Sprintf(`%s = :%d`, quoteIdent(k), idx))
					vals = append(vals, c.PrimaryKey[k])
					idx++
				}
			}
			stmt := fmt.Sprintf(`DELETE FROM %s WHERE %s`, prefix, strings.Join(where, " AND "))
			res, err := tx.ExecContext(ctx, stmt, vals...)
			if err != nil {
				return 0, err
			}
			ra, _ := res.RowsAffected()
			if ra != 1 {
				return 0, fmt.Errorf("delete affected %d rows (expected 1); row may have changed or been deleted", ra)
			}
			totalAffected += ra
		}
		i++
	}

	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return totalAffected, nil
}

func equalStringSlices(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func isSafeOracleInsertAllValue(v any) bool {
	switch val := v.(type) {
	case []byte, go_ora.Vector, *go_ora.Vector:
		return false
	case string:
		return len(val) <= 4000
	default:
		return true
	}
}

func (o *OracleDriver) execOracleInsertBatch(
	ctx context.Context,
	tx *sql.Tx,
	prefix string,
	colsKey []string,
	batch []driver.RowChange,
	colTypes map[string]string,
	hasIdentityCol bool,
) (int64, error) {
	quotedCols := make([]string, len(colsKey))
	for idx, k := range colsKey {
		quotedCols[idx] = quoteIdent(k)
	}
	colList := strings.Join(quotedCols, ", ")

	// Coerce all values up front and check whether INSERT ALL is safe for this batch.
	coercedRows := make([][]any, len(batch))
	canInsertAll := !hasIdentityCol && len(batch) >= 2 && len(colsKey) > 0
	for rIdx, c := range batch {
		rowVals := make([]any, len(colsKey))
		for cIdx, k := range colsKey {
			coerced, cErr := coerceOracleBindValue(colTypes[strings.ToUpper(k)], c.Changes[k])
			if cErr != nil {
				return 0, fmt.Errorf("column %q: %w", k, cErr)
			}
			rowVals[cIdx] = coerced
			if canInsertAll && !isSafeOracleInsertAllValue(coerced) {
				canInsertAll = false
			}
		}
		coercedRows[rIdx] = rowVals
	}

	if canInsertAll {
		// Chunk INSERT ALL to stay well below Oracle bind-variable and SQL length limits.
		maxRowsPerChunk := 50
		if maxByBinds := 500 / len(colsKey); maxByBinds < maxRowsPerChunk {
			maxRowsPerChunk = maxByBinds
		}
		if maxRowsPerChunk >= 2 {
			var total int64
			for start := 0; start < len(coercedRows); start += maxRowsPerChunk {
				end := start + maxRowsPerChunk
				if end > len(coercedRows) {
					end = len(coercedRows)
				}
				chunk := coercedRows[start:end]
				if len(chunk) == 1 {
					placeholders := make([]string, len(colsKey))
					for p := range colsKey {
						placeholders[p] = fmt.Sprintf(":%d", p+1)
					}
					stmt := fmt.Sprintf(`INSERT INTO %s (%s) VALUES (%s)`, prefix, colList, strings.Join(placeholders, ", "))
					res, err := tx.ExecContext(ctx, stmt, chunk[0]...)
					if err != nil {
						return 0, err
					}
					ra, _ := res.RowsAffected()
					total += ra
					continue
				}

				var sb strings.Builder
				sb.WriteString("INSERT ALL\n")
				args := make([]any, 0, len(chunk)*len(colsKey))
				bindIdx := 1
				for _, rowVals := range chunk {
					placeholders := make([]string, len(colsKey))
					for cIdx := range colsKey {
						placeholders[cIdx] = fmt.Sprintf(":%d", bindIdx)
						args = append(args, rowVals[cIdx])
						bindIdx++
					}
					sb.WriteString(fmt.Sprintf("  INTO %s (%s) VALUES (%s)\n", prefix, colList, strings.Join(placeholders, ", ")))
				}
				sb.WriteString("SELECT 1 FROM DUAL")

				res, err := tx.ExecContext(ctx, sb.String(), args...)
				if err != nil {
					return 0, err
				}
				ra, _ := res.RowsAffected()
				total += ra
			}
			return total, nil
		}
	}

	// Single row or unsafe for INSERT ALL (IDENTITY, LOB/RAW, VECTOR, >4000-byte strings):
	// reuse a single prepared statement across the batch when len > 1.
	placeholders := make([]string, len(colsKey))
	for p := range colsKey {
		placeholders[p] = fmt.Sprintf(":%d", p+1)
	}
	stmtSQL := fmt.Sprintf(`INSERT INTO %s (%s) VALUES (%s)`, prefix, colList, strings.Join(placeholders, ", "))

	if len(coercedRows) == 1 {
		res, err := tx.ExecContext(ctx, stmtSQL, coercedRows[0]...)
		if err != nil {
			return 0, err
		}
		ra, _ := res.RowsAffected()
		return ra, nil
	}

	prep, err := tx.PrepareContext(ctx, stmtSQL)
	if err != nil {
		return 0, err
	}
	defer prep.Close()

	var total int64
	for _, rowVals := range coercedRows {
		res, execErr := prep.ExecContext(ctx, rowVals...)
		if execErr != nil {
			return 0, execErr
		}
		ra, _ := res.RowsAffected()
		total += ra
	}
	return total, nil
}

func coerceOracleBindValue(colType string, val any) (any, error) {
	if val == nil {
		return nil, nil
	}
	if colType == "VECTOR" || strings.HasPrefix(colType, "VECTOR(") {
		return coerceOracleVectorBindValue(val)
	}
	if colType == "JSON" {
		return coerceOracleJSONBindValue(val)
	}
	s, ok := val.(string)
	if !ok {
		return val, nil
	}
	trimmed := strings.TrimSpace(s)
	if colType == "BLOB" || colType == "RAW" || colType == "LONG RAW" {
		if strings.HasPrefix(trimmed, "0x") || strings.HasPrefix(trimmed, "0X") {
			b, err := hex.DecodeString(trimmed[2:])
			if err != nil {
				return nil, fmt.Errorf("invalid hex literal: %w", err)
			}
			return b, nil
		}
		return val, nil
	}
	if colType == "DATE" || strings.HasPrefix(colType, "TIMESTAMP") {
		if trimmed == "" {
			return nil, nil
		}
		for _, layout := range []string{
			time.RFC3339Nano,
			time.RFC3339,
			"2006-01-02 15:04:05.999999999Z07:00",
			"2006-01-02 15:04:05Z07:00",
			"2006-01-02 15:04:05.999999999",
			"2006-01-02 15:04:05",
			"2006-01-02T15:04:05",
			"2006-01-02",
		} {
			if t, err := time.Parse(layout, trimmed); err == nil {
				return t, nil
			}
		}
	}
	return val, nil
}

// RecycleBinObject represents a dropped object in the Oracle Recycle Bin (USER_RECYCLEBIN).
type RecycleBinObject struct {
	ObjectName   string `json:"objectName"`
	OriginalName string `json:"originalName"`
	Operation    string `json:"operation"`
	Type         string `json:"type"`
	DropTime     string `json:"dropTime"`
	CanUndrop    bool   `json:"canUndrop"`
	CanPurge     bool   `json:"canPurge"`
}

// RefreshMaterializedView refreshes an Oracle materialized view using DBMS_MVIEW.REFRESH.
func (o *OracleDriver) RefreshMaterializedView(ctx context.Context, schema, name, method string) error {
	mviewName := strings.TrimSpace(name)
	if mviewName == "" {
		return fmt.Errorf("materialized view name is required")
	}
	targetSchema := strings.TrimSpace(schema)
	if targetSchema == "" {
		targetSchema = o.currentSchema(ctx)
	}
	qualified := qualifiedName(targetSchema, mviewName)
	refreshMethod := strings.ToUpper(strings.TrimSpace(method))
	if refreshMethod == "" {
		_, err := o.db.ExecContext(ctx, `BEGIN DBMS_MVIEW.REFRESH(:1); END;`, qualified)
		return err
	}
	switch refreshMethod {
	case "C", "F", "?", "P", "A":
		_, err := o.db.ExecContext(ctx, `BEGIN DBMS_MVIEW.REFRESH(:1, :2); END;`, qualified, refreshMethod)
		return err
	default:
		return fmt.Errorf("unsupported materialized view refresh method %q (expected C, F, ?, P, or A)", method)
	}
}

// ListRecycleBin returns dropped objects currently in USER_RECYCLEBIN.
func (o *OracleDriver) ListRecycleBin(ctx context.Context) ([]RecycleBinObject, error) {
	rows, err := o.db.QueryContext(ctx, `
		SELECT OBJECT_NAME, ORIGINAL_NAME, NVL(OPERATION, ''), NVL(TYPE, ''), NVL(DROPTIME, ''), NVL(CAN_UNDROP, 'NO'), NVL(CAN_PURGE, 'NO')
		FROM USER_RECYCLEBIN
		ORDER BY DROPTIME DESC, ORIGINAL_NAME`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var items []RecycleBinObject
	for rows.Next() {
		var item RecycleBinObject
		var canUndrop, canPurge string
		if err := rows.Scan(&item.ObjectName, &item.OriginalName, &item.Operation, &item.Type, &item.DropTime, &canUndrop, &canPurge); err != nil {
			return nil, err
		}
		item.CanUndrop = strings.EqualFold(strings.TrimSpace(canUndrop), "YES")
		item.CanPurge = strings.EqualFold(strings.TrimSpace(canPurge), "YES")
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// PurgeRecycleBinObject purges a specific table/index from the Recycle Bin, or the entire
// USER_RECYCLEBIN when name is empty.
func (o *OracleDriver) PurgeRecycleBinObject(ctx context.Context, objectType, name string) error {
	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		_, err := o.db.ExecContext(ctx, "PURGE RECYCLEBIN")
		return err
	}
	objType := strings.ToUpper(strings.TrimSpace(objectType))
	if objType == "" {
		objType = "TABLE"
	}
	switch objType {
	case "TABLE", "INDEX":
		_, err := o.db.ExecContext(ctx, fmt.Sprintf("PURGE %s %s", objType, quoteIdent(trimmedName)))
		return err
	default:
		return fmt.Errorf("unsupported recycle bin purge object type %q (expected TABLE or INDEX)", objectType)
	}
}

// FlashbackTableFromRecycleBin restores a dropped table from the Recycle Bin.
func (o *OracleDriver) FlashbackTableFromRecycleBin(ctx context.Context, tableName, renameTo string) error {
	trimmedName := strings.TrimSpace(tableName)
	if trimmedName == "" {
		return fmt.Errorf("table name is required for FLASHBACK TABLE")
	}
	stmt := fmt.Sprintf("FLASHBACK TABLE %s TO BEFORE DROP", quoteIdent(trimmedName))
	if trimmedRename := strings.TrimSpace(renameTo); trimmedRename != "" {
		stmt += fmt.Sprintf(" RENAME TO %s", quoteIdent(trimmedRename))
	}
	_, err := o.db.ExecContext(ctx, stmt)
	return err
}

// DropTableSQL builds an Oracle DROP TABLE statement with optional PURGE (skip Recycle Bin).
func DropTableSQL(schema, table string, purge bool) string {
	stmt := fmt.Sprintf("DROP TABLE %s", qualifiedName(schema, table))
	if purge {
		stmt += " PURGE"
	}
	return stmt
}

// TablespaceSummary describes an Oracle tablespace's allocation and free space.
type TablespaceSummary struct {
	Name          string `json:"name"`
	Status        string `json:"status"`
	Contents      string `json:"contents"`
	UsedBytes     int64  `json:"usedBytes"`
	FreeBytes     int64  `json:"freeBytes"`
	TotalBytes    int64  `json:"totalBytes"`
	ContainerName string `json:"containerName,omitempty"`
}

// ListTablespaces returns tablespace space usage for the active PDB/database.
// It prefers DBA_TABLESPACES/DBA_DATA_FILES/DBA_FREE_SPACE and falls back to
// USER_TABLESPACES/USER_FREE_SPACE when the user lacks DBA dictionary privileges.
func (o *OracleDriver) ListTablespaces(ctx context.Context) ([]TablespaceSummary, error) {
	var containerName string
	var conName sql.NullString
	if err := o.db.QueryRowContext(ctx, `SELECT SYS_CONTEXT('USERENV', 'CON_NAME') FROM DUAL`).Scan(&conName); err == nil && conName.Valid {
		containerName = strings.TrimSpace(conName.String)
	}

	dbaQuery := `
		SELECT
			t.TABLESPACE_NAME,
			NVL(t.STATUS, ''),
			NVL(t.CONTENTS, ''),
			NVL(d.TOTAL_BYTES, 0) - NVL(f.FREE_BYTES, 0) AS USED_BYTES,
			NVL(f.FREE_BYTES, 0) AS FREE_BYTES,
			NVL(d.TOTAL_BYTES, 0) AS TOTAL_BYTES
		FROM DBA_TABLESPACES t
		LEFT JOIN (
			SELECT TABLESPACE_NAME, SUM(BYTES) AS TOTAL_BYTES
			FROM DBA_DATA_FILES
			GROUP BY TABLESPACE_NAME
		) d ON d.TABLESPACE_NAME = t.TABLESPACE_NAME
		LEFT JOIN (
			SELECT TABLESPACE_NAME, SUM(BYTES) AS FREE_BYTES
			FROM DBA_FREE_SPACE
			GROUP BY TABLESPACE_NAME
		) f ON f.TABLESPACE_NAME = t.TABLESPACE_NAME
		ORDER BY t.TABLESPACE_NAME`

	rows, err := o.db.QueryContext(ctx, dbaQuery)
	if err != nil {
		userQuery := `
			SELECT
				t.TABLESPACE_NAME,
				NVL(t.STATUS, ''),
				NVL(t.CONTENTS, ''),
				0 AS USED_BYTES,
				NVL(f.FREE_BYTES, 0) AS FREE_BYTES,
				NVL(f.FREE_BYTES, 0) AS TOTAL_BYTES
			FROM USER_TABLESPACES t
			LEFT JOIN (
				SELECT TABLESPACE_NAME, SUM(BYTES) AS FREE_BYTES
				FROM USER_FREE_SPACE
				GROUP BY TABLESPACE_NAME
			) f ON f.TABLESPACE_NAME = t.TABLESPACE_NAME
			ORDER BY t.TABLESPACE_NAME`
		rows, err = o.db.QueryContext(ctx, userQuery)
		if err != nil {
			return nil, err
		}
	}
	defer rows.Close()

	var items []TablespaceSummary
	for rows.Next() {
		var ts TablespaceSummary
		if err := rows.Scan(&ts.Name, &ts.Status, &ts.Contents, &ts.UsedBytes, &ts.FreeBytes, &ts.TotalBytes); err != nil {
			return nil, err
		}
		if ts.UsedBytes < 0 {
			ts.UsedBytes = 0
		}
		ts.ContainerName = containerName
		items = append(items, ts)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func coerceOracleVectorBindValue(val any) (any, error) {
	switch v := val.(type) {
	case *go_ora.Vector:
		return v, nil
	case go_ora.Vector:
		return v, nil
	case []float32:
		return go_ora.NewVector(v)
	case []float64:
		return go_ora.NewVector(v)
	case []uint8:
		return go_ora.NewVector(v)
	case []any:
		floats := make([]float32, len(v))
		for i, elem := range v {
			f, err := toFloat32(elem)
			if err != nil {
				return nil, fmt.Errorf("invalid vector element at index %d: %w", i, err)
			}
			floats[i] = f
		}
		return go_ora.NewVector(floats)
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return nil, nil
		}
		var floats []float32
		if err := json.Unmarshal([]byte(trimmed), &floats); err != nil {
			return nil, fmt.Errorf("invalid vector literal %q: %w", trimmed, err)
		}
		return go_ora.NewVector(floats)
	default:
		return nil, fmt.Errorf("unsupported vector value type %T", val)
	}
}

func toFloat32(v any) (float32, error) {
	switch n := v.(type) {
	case float64:
		return float32(n), nil
	case float32:
		return n, nil
	case int:
		return float32(n), nil
	case int64:
		return float32(n), nil
	case json.Number:
		f, err := n.Float64()
		return float32(f), err
	default:
		return 0, fmt.Errorf("expected numeric value, got %T", v)
	}
}

func coerceOracleJSONBindValue(val any) (any, error) {
	switch v := val.(type) {
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" {
			return nil, nil
		}
		if !json.Valid([]byte(trimmed)) {
			return nil, fmt.Errorf("invalid JSON value")
		}
		return trimmed, nil
	case json.RawMessage:
		trimmed := bytes.TrimSpace(v)
		if len(trimmed) == 0 {
			return nil, nil
		}
		if !json.Valid(trimmed) {
			return nil, fmt.Errorf("invalid JSON value")
		}
		return string(trimmed), nil
	case []byte:
		trimmed := bytes.TrimSpace(v)
		if len(trimmed) == 0 {
			return nil, nil
		}
		if !json.Valid(trimmed) {
			return nil, fmt.Errorf("invalid JSON value")
		}
		return string(trimmed), nil
	default:
		b, err := json.Marshal(v)
		if err != nil {
			return nil, fmt.Errorf("failed to marshal JSON value: %w", err)
		}
		return string(b), nil
	}
}
