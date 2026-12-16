package manager

import (
	"context"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/microsoft/go-mssqldb/msdsn"
	"github.com/kodahq-cloud/db/internal/store"
	_ "modernc.org/sqlite"
)

func setupTestStore(t *testing.T) (*store.LocalStore, func()) {
	t.Helper()
	tmpDir, err := os.MkdirTemp("", "koda-db-mgr-test-*")
	if err != nil {
		t.Fatalf("failed to create temp dir: %v", err)
	}

	t.Setenv("KODA_DB_CONFIG_DIR", tmpDir)

	s, err := store.NewLocalStore()
	if err != nil {
		os.RemoveAll(tmpDir)
		t.Fatalf("failed to create store: %v", err)
	}

	cleanup := func() {
		s.Close()
		os.RemoveAll(tmpDir)
	}
	return s, cleanup
}

func TestSessionManager_SQLiteLifecycle(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	tmpDir := t.TempDir()
	dbFile := filepath.Join(tmpDir, "session_test.db")

	cfg := store.ConnectionConfig{
		ID:           "test-sqlite-session",
		Name:         "Session Test DB",
		Driver:       "sqlite",
		FilePath:     dbFile,
		DatabaseName: "main",
	}

	ctx := context.Background()
	mgr := NewSessionManager(st)

	// 1. TestConnection
	if err := mgr.TestConnection(ctx, cfg); err != nil {
		t.Fatalf("TestConnection failed: %v", err)
	}

	// 2. Save connection to store
	if _, err := st.SaveConnection(ctx, cfg); err != nil {
		t.Fatalf("failed to save connection: %v", err)
	}

	// 3. GetOrConnect
	drv1, err := mgr.GetOrConnect(ctx, cfg.ID)
	if err != nil {
		t.Fatalf("GetOrConnect failed: %v", err)
	}
	if drv1 == nil {
		t.Fatal("expected driver, got nil")
	}

	// 4. Repeated GetOrConnect returns same driver instance
	drv2, err := mgr.GetOrConnect(ctx, cfg.ID)
	if err != nil {
		t.Fatalf("second GetOrConnect failed: %v", err)
	}
	if drv1 != drv2 {
		t.Error("expected same driver instance from cache")
	}

	// 5. Disconnect removes session
	mgr.Disconnect(cfg.ID)

	// 6. Verify session map is empty
	mgr.mu.RLock()
	_, exists := mgr.sessions[cfg.ID]
	mgr.mu.RUnlock()
	if exists {
		t.Error("expected session to be removed after disconnect")
	}
}

func TestSessionManager_MariaDBDriver(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	mgr := NewSessionManager(st)
	cfg := store.ConnectionConfig{
		ID:           "test-mariadb-driver",
		Driver:       "mariadb",
		Host:         "127.0.0.1",
		Port:         3306,
		Username:     "root",
		DatabaseName: "testdb",
	}

	drv, err := mgr.createDriver(cfg, cfg.Host, cfg.Port)
	if err != nil {
		t.Fatalf("unexpected error creating mariadb driver: %v", err)
	}
	if drv == nil {
		t.Fatal("expected driver to be created, got nil")
	}
}

func TestSessionManager_RedisDriver(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	mgr := NewSessionManager(st)
	cfg := store.ConnectionConfig{
		ID:           "test-redis-driver",
		Driver:       "redis",
		Host:         "127.0.0.1",
		Port:         6379,
		Password:     "secret",
		DatabaseName: "0",
	}

	drv, err := mgr.createDriver(cfg, cfg.Host, cfg.Port)
	if err != nil {
		t.Fatalf("unexpected error creating redis driver: %v", err)
	}
	if drv == nil {
		t.Fatal("expected driver to be created, got nil")
	}
}

func TestSessionManager_MSSQLDriver(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	mgr := NewSessionManager(st)
	cfg := store.ConnectionConfig{
		ID:           "test-mssql-driver",
		Driver:       "mssql",
		Host:         "127.0.0.1",
		Port:         1433,
		Username:     "sa",
		Password:     "secret",
		DatabaseName: "master",
	}

	drv, err := mgr.createDriver(cfg, cfg.Host, cfg.Port)
	if err != nil {
		t.Fatalf("unexpected error creating mssql driver: %v", err)
	}
	if drv == nil {
		t.Fatal("expected driver to be created, got nil")
	}
}

func TestSessionManager_MongoDBDriver(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	mgr := NewSessionManager(st)
	cfg := store.ConnectionConfig{
		ID:           "test-mongodb-driver",
		Driver:       "mongodb",
		Host:         "127.0.0.1",
		Port:         27017,
		Username:     "admin",
		Password:     "secret",
		DatabaseName: "admin",
	}

	drv, err := mgr.createDriver(cfg, cfg.Host, cfg.Port)
	if err != nil {
		t.Fatalf("unexpected error creating mongodb driver: %v", err)
	}
	if drv == nil {
		t.Fatal("expected driver to be created, got nil")
	}
}

func TestSessionManager_ClickHouseDriver(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	mgr := NewSessionManager(st)
	cfg := store.ConnectionConfig{
		ID:           "test-clickhouse-driver",
		Driver:       "clickhouse",
		Host:         "127.0.0.1",
		Port:         9000,
		Username:     "default",
		Password:     "secret",
		DatabaseName: "default",
	}

	drv, err := mgr.createDriver(cfg, cfg.Host, cfg.Port)
	if err != nil {
		t.Fatalf("unexpected error creating clickhouse driver: %v", err)
	}
	if drv == nil {
		t.Fatal("expected driver to be created, got nil")
	}
}

func TestSessionManager_UnsupportedDriver(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	mgr := NewSessionManager(st)
	cfg := store.ConnectionConfig{
		ID:     "invalid-driver",
		Driver: "oracle",
	}

	err := mgr.TestConnection(context.Background(), cfg)
	if err == nil {
		t.Fatal("expected error for unsupported driver, got nil")
	}
}

func TestMSSQLDSN_DefaultSSLKeepsLoginEncrypted(t *testing.T) {
	for _, sslMode := range []string{"", "disable"} {
		cfg := store.ConnectionConfig{
			Driver:       "mssql",
			Host:         "127.0.0.1",
			Port:         1433,
			Username:     "sa",
			Password:     "secret",
			DatabaseName: "master",
			SSLMode:      sslMode,
		}
		dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
		if err != nil {
			t.Fatalf("SSLMode=%q: buildMSSQLDSN failed: %v", sslMode, err)
		}
		if !strings.Contains(dsn, "encrypt=false") {
			t.Errorf("SSLMode=%q: expected DSN %q to contain encrypt=false", sslMode, dsn)
		}
		if strings.Contains(dsn, "encrypt=disable") {
			t.Errorf("SSLMode=%q: expected DSN %q not to contain encrypt=disable", sslMode, dsn)
		}
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatalf("SSLMode=%q: url.Parse(%q) failed: %v", sslMode, dsn, err)
		}
		if u.Query().Has("trustservercertificate") {
			t.Errorf("SSLMode=%q: expected trustservercertificate not to be set in DSN %q", sslMode, dsn)
		}
	}
}

func TestMSSQLDSN_Strict(t *testing.T) {
	cfg := store.ConnectionConfig{
		Driver:       "mssql",
		Host:         "127.0.0.1",
		Port:         1433,
		Username:     "sa",
		Password:     "secret",
		DatabaseName: "master",
		SSLMode:      "strict",
	}
	dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
	if err != nil {
		t.Fatalf("buildMSSQLDSN failed: %v", err)
	}
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
	}
	if got := u.Query().Get("encrypt"); got != "strict" {
		t.Errorf("encrypt = %q, want %q", got, "strict")
	}
	if got := u.Query().Get("trustservercertificate"); got != "false" {
		t.Errorf("trustservercertificate = %q, want %q", got, "false")
	}
}

func TestBuildMSSQLDSN(t *testing.T) {
	t.Run("named instance without port", func(t *testing.T) {
		cfg := store.ConnectionConfig{
			Driver:       "mssql",
			Host:         `srv\SQLEXPRESS`,
			Port:         0,
			Username:     "sa",
			Password:     "secret",
			DatabaseName: "appdb",
		}
		dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
		if err != nil {
			t.Fatalf("buildMSSQLDSN failed: %v", err)
		}
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
		}
		if u.Host != "srv" {
			t.Errorf("Host = %q, want %q", u.Host, "srv")
		}
		if u.Path != "/SQLEXPRESS" {
			t.Errorf("Path = %q, want %q", u.Path, "/SQLEXPRESS")
		}
		if _, err := msdsn.Parse(dsn); err != nil {
			t.Errorf("msdsn.Parse(%q) failed: %v", dsn, err)
		}
	})

	t.Run("ipv6 unbracketed and bracketed", func(t *testing.T) {
		for _, host := range []string{"::1", "[::1]"} {
			cfg := store.ConnectionConfig{
				Driver:       "mssql",
				Host:         host,
				Port:         1433,
				Username:     "sa",
				Password:     "secret",
				DatabaseName: "master",
			}
			dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
			if err != nil {
				t.Fatalf("host=%q: buildMSSQLDSN failed: %v", host, err)
			}
			u, err := url.Parse(dsn)
			if err != nil {
				t.Fatalf("host=%q: url.Parse(%q) failed: %v", host, dsn, err)
			}
			if u.Host != "[::1]:1433" {
				t.Errorf("host=%q: u.Host = %q, want %q", host, u.Host, "[::1]:1433")
			}
			if _, err := msdsn.Parse(dsn); err != nil {
				t.Errorf("host=%q: msdsn.Parse(%q) failed: %v", host, dsn, err)
			}
		}
	})

	t.Run("explicit port", func(t *testing.T) {
		cfg := store.ConnectionConfig{
			Driver:       "mssql",
			Host:         "db.local",
			Port:         1500,
			Username:     "sa",
			Password:     "secret",
			DatabaseName: "master",
		}
		dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
		if err != nil {
			t.Fatalf("buildMSSQLDSN failed: %v", err)
		}
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
		}
		if u.Host != "db.local:1500" {
			t.Errorf("u.Host = %q, want %q", u.Host, "db.local:1500")
		}
		if _, err := msdsn.Parse(dsn); err != nil {
			t.Errorf("msdsn.Parse(%q) failed: %v", dsn, err)
		}
	})

	t.Run("named instance via SSH without explicit port errors", func(t *testing.T) {
		cfg := store.ConnectionConfig{
			Driver:       "mssql",
			Host:         `srv\SQLEXPRESS`,
			Port:         0,
			SSHEnabled:   true,
			Username:     "sa",
			Password:     "secret",
			DatabaseName: "master",
		}
		_, err := buildMSSQLDSN(cfg, "127.0.0.1", 54321)
		if err == nil {
			t.Fatal("expected error for named instance via SSH without explicit port, got nil")
		}
	})
}

func TestResolveSSHRemoteTargetOracle(t *testing.T) {
	tests := []struct {
		name     string
		cfg      store.ConnectionConfig
		wantHost string
		wantPort int
	}{
		{
			name:     "oracle URL without port",
			cfg:      store.ConnectionConfig{Driver: "oracle", Host: "oracle://u:p@db.internal/FREEPDB1", Port: 0},
			wantHost: "db.internal",
			wantPort: 1521,
		},
		{
			name:     "oracle host without port",
			cfg:      store.ConnectionConfig{Driver: "oracle", Host: "db.internal", Port: 0},
			wantHost: "db.internal",
			wantPort: 1521,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotHost, gotPort := resolveSSHRemoteTarget(tc.cfg)
			if gotHost != tc.wantHost || gotPort != tc.wantPort {
				t.Errorf("resolveSSHRemoteTarget() = (%q, %d), want (%q, %d)", gotHost, gotPort, tc.wantHost, tc.wantPort)
			}
		})
	}
}

func TestBuildOracleDSN_URLWithSSHAndSSL(t *testing.T) {
	cfg := store.ConnectionConfig{
		Driver:       "oracle",
		Host:         "oracle://hr:secret@db.internal/FREEPDB1",
		Port:         0,
		SSHEnabled:   true,
		SSLMode:      "verify-full",
		SSLCAPath:    "/etc/oracle/wallet",
		DatabaseName: "FREEPDB1",
	}
	dsn, dbName := buildOracleDSN(cfg, "127.0.0.1", 49152)
	if dbName != "FREEPDB1" {
		t.Errorf("dbName = %q, want %q", dbName, "FREEPDB1")
	}
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
	}
	if u.Host != "127.0.0.1:49152" {
		t.Errorf("u.Host = %q, want %q", u.Host, "127.0.0.1:49152")
	}
	q := u.Query()
	if got := q.Get("SSL"); got != "true" {
		t.Errorf("SSL = %q, want %q", got, "true")
	}
	if got := q.Get("SSL Verify"); got != "true" {
		t.Errorf("SSL Verify = %q, want %q", got, "true")
	}
	if got := q.Get("WALLET"); got != "/etc/oracle/wallet" {
		t.Errorf("WALLET = %q, want %q", got, "/etc/oracle/wallet")
	}

	// Existing query params on URL must not be overwritten.
	cfgExisting := cfg
	cfgExisting.Host = "oracle://hr:secret@db.internal/FREEPDB1?ssl=true&SSL+Verify=false"
	cfgExisting.SSLMode = "verify-full"
	dsn2, _ := buildOracleDSN(cfgExisting, "127.0.0.1", 49152)
	u2, err := url.Parse(dsn2)
	if err != nil {
		t.Fatalf("url.Parse(%q) failed: %v", dsn2, err)
	}
	if got := u2.Query().Get("SSL Verify"); got != "false" {
		t.Errorf("existing SSL Verify overwritten: got %q, want %q", got, "false")
	}
	if u2.Query().Has("SSL") {
		t.Errorf("existing lowercase ssl should not be duplicated with uppercase SSL in %q", dsn2)
	}
}

func TestResolveSSHRemoteTarget_Redis(t *testing.T) {
	tests := []struct {
		name     string
		cfg      store.ConnectionConfig
		wantHost string
		wantPort int
	}{
		{
			name:     "redis host without port",
			cfg:      store.ConnectionConfig{Driver: "redis", Host: "cache.internal", Port: 0},
			wantHost: "cache.internal",
			wantPort: 6379,
		},
		{
			name:     "rediss URL without port",
			cfg:      store.ConnectionConfig{Driver: "redis", Host: "rediss://cache.internal/2", Port: 0},
			wantHost: "cache.internal",
			wantPort: 6379,
		},
		{
			name:     "redis URL with auth without port",
			cfg:      store.ConnectionConfig{Driver: "redis", Host: "redis://:secret@cache.internal/0", Port: 0},
			wantHost: "cache.internal",
			wantPort: 6379,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotHost, gotPort := resolveSSHRemoteTarget(tc.cfg)
			if gotHost != tc.wantHost || gotPort != tc.wantPort {
				t.Errorf("resolveSSHRemoteTarget() = (%q, %d), want (%q, %d)", gotHost, gotPort, tc.wantHost, tc.wantPort)
			}
		})
	}
}

func TestBuildMSSQLDSN_VerifyCAWithSSH(t *testing.T) {
	cfg := store.ConnectionConfig{
		Driver:     "mssql",
		Host:       "db.example.com",
		Username:   "sa",
		SSLMode:    "verify-ca",
		SSHEnabled: true,
	}
	dsn, err := buildMSSQLDSN(cfg, "127.0.0.1", 15433)
	if err != nil {
		t.Fatalf("buildMSSQLDSN failed: %v", err)
	}
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatalf("parse dsn: %v", err)
	}
	q := u.Query()
	if got := q.Get("hostNameInCertificate"); got != "db.example.com" {
		t.Errorf("hostNameInCertificate = %q, want db.example.com", got)
	}
	if got := q.Get("trustservercertificate"); got != "false" {
		t.Errorf("trustservercertificate = %q, want false", got)
	}

	cfg.SSHEnabled = false
	dsn, _ = buildMSSQLDSN(cfg, "db.example.com", 1433)
	if strings.Contains(strings.ToLower(dsn), "hostnameincertificate") {
		t.Errorf("hostNameInCertificate should not be set without SSH: %s", dsn)
	}
}

func TestBuildOracleDSNOptions(t *testing.T) {
	t.Run("SID and SYSDBA role", func(t *testing.T) {
		cfg := store.ConnectionConfig{
			Driver:       "oracle",
			Host:         "db.internal",
			Port:         1521,
			Username:     "sys",
			Password:     "secret",
			DatabaseName: "XE",
			OptionsJSON:  `{"oracleConnectType":"sid","oracleRole":"SYSDBA"}`,
		}
		dsn, dbName := buildOracleDSN(cfg, cfg.Host, cfg.Port)
		if dbName != "XE" {
			t.Errorf("dbName = %q, want %q", dbName, "XE")
		}
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
		}
		if u.Path != "/" {
			t.Errorf("u.Path = %q, want %q (service path should be empty for SID)", u.Path, "/")
		}
		q := u.Query()
		if got := q.Get("SID"); got != "XE" {
			t.Errorf("SID = %q, want %q", got, "XE")
		}
		if got := q.Get("DBA PRIVILEGE"); got != "SYSDBA" {
			t.Errorf("DBA PRIVILEGE = %q, want %q", got, "SYSDBA")
		}
	})

	t.Run("TNS descriptor and SYSOPER role", func(t *testing.T) {
		tns := "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=ora.internal)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=ORCLPDB1)))"
		cfg := store.ConnectionConfig{
			Driver:       "oracle",
			Host:         tns,
			Username:     "oper",
			Password:     "secret",
			DatabaseName: "ORCLPDB1",
			OptionsJSON:  `{"oracleConnectType":"tns","oracleRole":"SYSOPER"}`,
		}
		dsn, _ := buildOracleDSN(cfg, cfg.Host, cfg.Port)
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
		}
		q := u.Query()
		if got := q.Get("connStr"); got != tns {
			t.Errorf("connStr = %q, want %q", got, tns)
		}
		if got := q.Get("DBA PRIVILEGE"); got != "SYSOPER" {
			t.Errorf("DBA PRIVILEGE = %q, want %q", got, "SYSOPER")
		}
	})

	t.Run("TNS descriptor auto-detected without explicit oracleConnectType", func(t *testing.T) {
		tns := "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=ora.internal)(PORT=1521))(CONNECT_DATA=(SID=ORCL)))"
		cfg := store.ConnectionConfig{
			Driver:   "oracle",
			Host:     tns,
			Username: "hr",
			Password: "secret",
		}
		dsn, _ := buildOracleDSN(cfg, cfg.Host, cfg.Port)
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
		}
		if got := u.Query().Get("connStr"); got != tns {
			t.Errorf("connStr = %q, want %q", got, tns)
		}
	})

	t.Run("oracle URL with SYSDBA role", func(t *testing.T) {
		cfg := store.ConnectionConfig{
			Driver:      "oracle",
			Host:        "oracle://sys:secret@db.internal:1521/ORCL",
			OptionsJSON: `{"oracleRole":"SYSDBA"}`,
		}
		dsn, _ := buildOracleDSN(cfg, cfg.Host, cfg.Port)
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
		}
		if got := u.Query().Get("DBA PRIVILEGE"); got != "SYSDBA" {
			t.Errorf("DBA PRIVILEGE = %q, want %q", got, "SYSDBA")
		}
	})
}

func TestBuildMSSQLDSN_AppName(t *testing.T) {
	cfg := store.ConnectionConfig{
		Driver:       "mssql",
		Host:         "db.example.com",
		Port:         1433,
		Username:     "sa",
		Password:     "secret",
		DatabaseName: "master",
	}
	dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
	if err != nil {
		t.Fatalf("buildMSSQLDSN failed: %v", err)
	}
	if !strings.Contains(dsn, "app+name=DHub") {
		t.Errorf("expected DSN %q to contain app+name=DHub", dsn)
	}
	parsed, err := msdsn.Parse(dsn)
	if err != nil {
		t.Fatalf("msdsn.Parse(%q) failed: %v", dsn, err)
	}
	if parsed.AppName != "DHub" {
		t.Errorf("parsed.AppName = %q, want %q", parsed.AppName, "DHub")
	}
	if parsed.DialTimeout.Seconds() != 15 {
		t.Errorf("parsed.DialTimeout = %v, want 15s", parsed.DialTimeout)
	}
}

func TestBuildMSSQLDSN_Options(t *testing.T) {
	t.Run("windows integrated auth without user (SSPI)", func(t *testing.T) {
		cfg := store.ConnectionConfig{
			Driver:       "mssql",
			Host:         "sql.corp.local",
			Port:         1433,
			DatabaseName: "appdb",
			OptionsJSON:  `{"authMethod":"windows","appName":"DHub-Admin","dialTimeout":20,"connectionTimeout":45}`,
		}
		dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
		if err != nil {
			t.Fatalf("buildMSSQLDSN failed: %v", err)
		}
		u, err := url.Parse(dsn)
		if err != nil {
			t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
		}
		if u.User != nil {
			t.Errorf("expected nil User for SSPI windows auth, got %v", u.User)
		}
		parsed, err := msdsn.Parse(dsn)
		if err != nil {
			t.Fatalf("msdsn.Parse(%q) failed: %v", dsn, err)
		}
		if parsed.AppName != "DHub-Admin" {
			t.Errorf("parsed.AppName = %q, want %q", parsed.AppName, "DHub-Admin")
		}
		if parsed.DialTimeout.Seconds() != 20 {
			t.Errorf("parsed.DialTimeout = %v, want 20s", parsed.DialTimeout)
		}
		if parsed.ConnTimeout.Seconds() != 45 {
			t.Errorf("parsed.ConnTimeout = %v, want 45s", parsed.ConnTimeout)
		}
	})

	t.Run("windows NTLM auth with DOMAIN\\user", func(t *testing.T) {
		cfg := store.ConnectionConfig{
			Driver:       "mssql",
			Host:         "sql.corp.local",
			Port:         1433,
			Username:     `CORP\alice`,
			Password:     "secret",
			DatabaseName: "appdb",
			OptionsJSON:  `{"authMethod":"windows"}`,
		}
		dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
		if err != nil {
			t.Fatalf("buildMSSQLDSN failed: %v", err)
		}
		parsed, err := msdsn.Parse(dsn)
		if err != nil {
			t.Fatalf("msdsn.Parse(%q) failed: %v", dsn, err)
		}
		if parsed.User != `CORP\alice` {
			t.Errorf("parsed.User = %q, want %q", parsed.User, `CORP\alice`)
		}
	})

	t.Run("azure ad fedauth mapping and direct fedauth", func(t *testing.T) {
		cases := []struct {
			name        string
			optionsJSON string
			wantFedAuth string
		}{
			{
				name:        "azure-ad-password",
				optionsJSON: `{"authMethod":"azure-ad-password"}`,
				wantFedAuth: "ActiveDirectoryPassword",
			},
			{
				name:        "azure-ad-interactive",
				optionsJSON: `{"authMethod":"azure-ad-interactive"}`,
				wantFedAuth: "ActiveDirectoryInteractive",
			},
			{
				name:        "azure-ad-default",
				optionsJSON: `{"authMethod":"azure-ad-default"}`,
				wantFedAuth: "ActiveDirectoryDefault",
			},
			{
				name:        "direct fedauth",
				optionsJSON: `{"fedauth":"ActiveDirectoryManagedIdentity"}`,
				wantFedAuth: "ActiveDirectoryManagedIdentity",
			},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				cfg := store.ConnectionConfig{
					Driver:       "mssql",
					Host:         "myserver.database.windows.net",
					Port:         1433,
					Username:     "user@example.com",
					Password:     "secret",
					DatabaseName: "mydb",
					SSLMode:      "verify-full",
					OptionsJSON:  tc.optionsJSON,
				}
				dsn, err := buildMSSQLDSN(cfg, cfg.Host, cfg.Port)
				if err != nil {
					t.Fatalf("buildMSSQLDSN failed: %v", err)
				}
				u, err := url.Parse(dsn)
				if err != nil {
					t.Fatalf("url.Parse(%q) failed: %v", dsn, err)
				}
				if got := u.Query().Get("fedauth"); got != tc.wantFedAuth {
					t.Errorf("fedauth = %q, want %q", got, tc.wantFedAuth)
				}
				if _, err := msdsn.Parse(dsn); err != nil {
					t.Errorf("msdsn.Parse(%q) failed: %v", dsn, err)
				}
			})
		}
	})
}

func TestNewMySQLConfig_SSHIgnoresLocalUnixSocket(t *testing.T) {
	cfg := store.ConnectionConfig{
		ID:           "c1",
		Driver:       "mysql",
		Host:         "db.internal",
		Username:     "root",
		DatabaseName: "appdb",
		SSHEnabled:   true,
		OptionsJSON:  `{"unixSocket":"/var/run/mysqld/mysqld.sock"}`,
	}
	mc, err := newMySQLConfig(cfg, "127.0.0.1", 43306)
	if err != nil {
		t.Fatalf("newMySQLConfig failed: %v", err)
	}
	if mc.Net != "tcp" {
		t.Errorf("mc.Net = %q, want %q when SSHEnabled is true", mc.Net, "tcp")
	}
	if mc.Addr != "127.0.0.1:43306" {
		t.Errorf("mc.Addr = %q, want %q", mc.Addr, "127.0.0.1:43306")
	}

	cfg.SSHEnabled = false
	mcLocal, err := newMySQLConfig(cfg, "127.0.0.1", 3306)
	if err != nil {
		t.Fatalf("newMySQLConfig (local) failed: %v", err)
	}
	if mcLocal.Net != "unix" || mcLocal.Addr != "/var/run/mysqld/mysqld.sock" {
		t.Errorf("local unix socket = (%q, %q), want (%q, %q)", mcLocal.Net, mcLocal.Addr, "unix", "/var/run/mysqld/mysqld.sock")
	}
}

func TestResolveSSHRemoteTarget_MySQLDefaultPort3306(t *testing.T) {
	tests := []struct {
		name     string
		cfg      store.ConnectionConfig
		wantHost string
		wantPort int
	}{
		{
			name:     "mysql host without port",
			cfg:      store.ConnectionConfig{Driver: "mysql", Host: "db.internal", Port: 0},
			wantHost: "db.internal",
			wantPort: 3306,
		},
		{
			name:     "mariadb host without port",
			cfg:      store.ConnectionConfig{Driver: "mariadb", Host: "maria.internal", Port: 0},
			wantHost: "maria.internal",
			wantPort: 3306,
		},
		{
			name:     "mysql URL without port",
			cfg:      store.ConnectionConfig{Driver: "mysql", Host: "mysql://user:pass@db.internal/appdb", Port: 0},
			wantHost: "db.internal",
			wantPort: 3306,
		},
		{
			name:     "mariadb URL with explicit port",
			cfg:      store.ConnectionConfig{Driver: "mariadb", Host: "mariadb://user:pass@maria.internal:3307/appdb", Port: 0},
			wantHost: "maria.internal",
			wantPort: 3307,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotHost, gotPort := resolveSSHRemoteTarget(tc.cfg)
			if gotHost != tc.wantHost || gotPort != tc.wantPort {
				t.Errorf("resolveSSHRemoteTarget() = (%q, %d), want (%q, %d)", gotHost, gotPort, tc.wantHost, tc.wantPort)
			}
		})
	}
}

func TestSessionManager_SQLiteIgnoresSSHEnabled(t *testing.T) {
	st, cleanup := setupTestStore(t)
	defer cleanup()

	tmpDir := t.TempDir()
	dbFile := filepath.Join(tmpDir, "ssh_ignored.db")
	f, err := os.Create(dbFile)
	if err != nil {
		t.Fatalf("failed to create sqlite file: %v", err)
	}
	_ = f.Close()

	cfg := store.ConnectionConfig{
		ID:           "test-sqlite-ssh-ignored",
		Name:         "SQLite SSH Ignored",
		Driver:       "sqlite",
		FilePath:     dbFile,
		DatabaseName: "main",
		SSHEnabled:   true,
		SSHHost:      "127.0.0.1",
		SSHPort:      1, // unreachable port; would fail if tunnel were opened
		SSHUser:      "invalid",
	}

	if shouldUseSSHTunnel(cfg) {
		t.Fatal("expected shouldUseSSHTunnel to return false for sqlite")
	}
	if shouldUseSSHTunnel(store.ConnectionConfig{Driver: "sqlite3", SSHEnabled: true}) {
		t.Fatal("expected shouldUseSSHTunnel to return false for sqlite3")
	}
	if h, p := resolveSSHRemoteTarget(cfg); h != "" || p != 0 {
		t.Fatalf("resolveSSHRemoteTarget() = (%q, %d), want (\"\", 0) for sqlite", h, p)
	}

	ctx := context.Background()
	mgr := NewSessionManager(st)

	if err := mgr.TestConnection(ctx, cfg); err != nil {
		t.Fatalf("TestConnection failed with SSHEnabled=true: %v", err)
	}
	if _, err := mgr.TestConnectionInfo(ctx, cfg); err != nil {
		t.Fatalf("TestConnectionInfo failed with SSHEnabled=true: %v", err)
	}

	if _, err := st.SaveConnection(ctx, cfg); err != nil {
		t.Fatalf("failed to save connection: %v", err)
	}

	drv, err := mgr.GetOrConnect(ctx, cfg.ID)
	if err != nil {
		t.Fatalf("GetOrConnect failed with SSHEnabled=true: %v", err)
	}
	if drv == nil {
		t.Fatal("expected non-nil driver")
	}
	mgr.mu.RLock()
	sess := mgr.sessions[cfg.ID]
	mgr.mu.RUnlock()
	if sess == nil || sess.Tunnel != nil {
		t.Fatalf("expected nil Tunnel on sqlite session, got %+v", sess)
	}
	mgr.Disconnect(cfg.ID)
}
