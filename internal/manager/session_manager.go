package manager

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/kodahq-cloud/db/internal/driver"
	"github.com/kodahq-cloud/db/internal/driver/clickhouse"
	"github.com/kodahq-cloud/db/internal/driver/elasticsearch"
	"github.com/kodahq-cloud/db/internal/driver/mariadb"
	"github.com/kodahq-cloud/db/internal/driver/mongodb"
	"github.com/kodahq-cloud/db/internal/driver/mssql"
	"github.com/kodahq-cloud/db/internal/driver/mysql"
	"github.com/kodahq-cloud/db/internal/driver/oracle"
	"github.com/kodahq-cloud/db/internal/driver/postgres"
	"github.com/kodahq-cloud/db/internal/driver/qdrant"
	redisdriver "github.com/kodahq-cloud/db/internal/driver/redis"
	"github.com/kodahq-cloud/db/internal/driver/sqlite"
	"github.com/kodahq-cloud/db/internal/driver/vault"
	"github.com/kodahq-cloud/db/internal/store"
	"github.com/kodahq-cloud/db/internal/tunnel"

	goredis "github.com/redis/go-redis/v9"
	go_ora "github.com/sijms/go-ora/v2"
	mongoopts "go.mongodb.org/mongo-driver/v2/mongo/options"
	"go.mongodb.org/mongo-driver/v2/mongo/readpref"
	"go.mongodb.org/mongo-driver/v2/x/mongo/driver/connstring"
)

type Session struct {
	Config         store.ConnectionConfig
	Driver         driver.DatabaseDriver
	Tunnel         *tunnel.Tunnel
	lastPingUnixMs atomic.Int64
}

const sessionPingIntervalMs = 15_000

type SessionManager struct {
	store    *store.LocalStore
	mu       sync.RWMutex
	sessions map[string]*Session
	onChange func()
}

// SetOnChange registers a callback invoked when internal store-backed drivers (e.g. vault) mutate data.
func (m *SessionManager) SetOnChange(fn func()) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onChange = fn
}

func NewSessionManager(s *store.LocalStore) *SessionManager {
	return &SessionManager{
		store:    s,
		sessions: make(map[string]*Session),
	}
}

func (m *SessionManager) GetOrConnect(ctx context.Context, connectionID string) (driver.DatabaseDriver, error) {
	m.mu.RLock()
	s, exists := m.sessions[connectionID]
	m.mu.RUnlock()

	if exists {
		nowMs := time.Now().UnixMilli()
		if nowMs-s.lastPingUnixMs.Load() <= sessionPingIntervalMs {
			return s.Driver, nil
		}
		if err := s.Driver.Ping(ctx); err == nil {
			s.lastPingUnixMs.Store(nowMs)
			return s.Driver, nil
		}
		// Stale session, close and reconnect only if it's still the same instance
		m.disconnectIfSame(connectionID, s)
	}

	cfg, err := m.store.GetConnection(ctx, connectionID)
	if err != nil {
		return nil, fmt.Errorf("failed to get connection config: %w", err)
	}

	return m.connect(ctx, *cfg)
}

// GetExisting returns the active driver for connectionID without opening a new connection.
func (m *SessionManager) GetExisting(connectionID string) driver.DatabaseDriver {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if s, ok := m.sessions[connectionID]; ok && s != nil {
		return s.Driver
	}
	return nil
}

func (m *SessionManager) TestConnection(ctx context.Context, cfg store.ConnectionConfig) error {
	tun, targetHost, targetPort, err := openSSHTunnelIfEnabled(cfg)
	if err != nil {
		return fmt.Errorf("ssh tunnel connection failed: %w", err)
	}
	if tun != nil {
		defer tun.Close()
	}

	drv, err := m.createDriver(cfg, targetHost, targetPort)
	if err != nil {
		return err
	}
	defer drv.Close()

	return wrapTunnelError(cfg, tun, drv.Ping(ctx))
}

// TestConnectionInfo tests the connection and returns an optional server version string.
func (m *SessionManager) TestConnectionInfo(ctx context.Context, cfg store.ConnectionConfig) (string, error) {
	tun, targetHost, targetPort, err := openSSHTunnelIfEnabled(cfg)
	if err != nil {
		return "", fmt.Errorf("ssh tunnel connection failed: %w", err)
	}
	if tun != nil {
		defer tun.Close()
	}

	drv, err := m.createDriver(cfg, targetHost, targetPort)
	if err != nil {
		return "", wrapTunnelError(cfg, tun, err)
	}
	defer drv.Close()

	if err := drv.Ping(ctx); err != nil {
		return "", wrapTunnelError(cfg, tun, err)
	}
	if vp, ok := drv.(interface {
		ServerVersion(context.Context) (string, error)
	}); ok {
		if ver, vErr := vp.ServerVersion(ctx); vErr == nil && ver != "" {
			return ver, nil
		}
	}
	if sip, ok := drv.(driver.ServerInfoProvider); ok {
		if info, iErr := sip.ServerInfo(ctx); iErr == nil && info != nil && info.Version != "" {
			if info.Flavor != "" {
				return info.Flavor + " " + info.Version, nil
			}
			return info.Version, nil
		}
	}
	return "", nil
}

func (m *SessionManager) disconnectIfSame(connectionID string, target *Session) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if s, ok := m.sessions[connectionID]; ok && s == target {
		_ = s.Driver.Close()
		if s.Tunnel != nil {
			_ = s.Tunnel.Close()
		}
		delete(m.sessions, connectionID)
	}
}

func (m *SessionManager) Disconnect(connectionID string) {
	m.mu.Lock()
	s, ok := m.sessions[connectionID]
	if ok {
		delete(m.sessions, connectionID)
	}
	m.mu.Unlock()

	if ok && s != nil {
		go func(sess *Session) {
			if sess.Driver != nil {
				_ = sess.Driver.Close()
			}
			if sess.Tunnel != nil {
				_ = sess.Tunnel.Close()
			}
		}(s)
	}
}

func (m *SessionManager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()

	for id, s := range m.sessions {
		_ = s.Driver.Close()
		if s.Tunnel != nil {
			_ = s.Tunnel.Close()
		}
		delete(m.sessions, id)
	}
}

func (m *SessionManager) connect(ctx context.Context, cfg store.ConnectionConfig) (driver.DatabaseDriver, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	// Double-check in case another goroutine already established this session while waiting for the lock.
	if existing, exists := m.sessions[cfg.ID]; exists {
		nowMs := time.Now().UnixMilli()
		if nowMs-existing.lastPingUnixMs.Load() <= sessionPingIntervalMs {
			return existing.Driver, nil
		}
		if err := existing.Driver.Ping(ctx); err == nil {
			existing.lastPingUnixMs.Store(nowMs)
			return existing.Driver, nil
		}
		_ = existing.Driver.Close()
		if existing.Tunnel != nil {
			_ = existing.Tunnel.Close()
		}
		delete(m.sessions, cfg.ID)
	}

	tun, targetHost, targetPort, err := openSSHTunnelIfEnabled(cfg)
	if err != nil {
		return nil, fmt.Errorf("ssh tunnel failed: %w", err)
	}

	drv, err := m.createDriver(cfg, targetHost, targetPort)
	if err != nil {
		if tun != nil {
			_ = tun.Close()
		}
		return nil, wrapTunnelError(cfg, tun, err)
	}

	if err := drv.Ping(ctx); err != nil {
		_ = drv.Close()
		if tun != nil {
			_ = tun.Close()
		}
		return nil, fmt.Errorf("ping failed: %w", wrapTunnelError(cfg, tun, err))
	}

	sess := &Session{
		Config: cfg,
		Driver: drv,
		Tunnel: tun,
	}
	sess.lastPingUnixMs.Store(time.Now().UnixMilli())
	m.sessions[cfg.ID] = sess

	return drv, nil
}

func (m *SessionManager) createDriver(cfg store.ConnectionConfig, host string, port int) (driver.DatabaseDriver, error) {
	switch cfg.Driver {
	case "vault":
		connID := cfg.ID
		if strings.TrimSpace(connID) == "" {
			connID = "__vault_test__"
		}
		return vault.NewVaultDriver(m.store, connID, cfg.DatabaseName, cfg.IsReadOnly, func() {
			if m.onChange != nil {
				m.onChange()
			}
		})
	case "sqlite":
		targetPath := cfg.FilePath
		if targetPath == "" {
			targetPath = cfg.Host
		}
		if targetPath == "" {
			targetPath = cfg.DatabaseName
		}
		return sqlite.NewSQLiteDriverWithOptions(targetPath, cfg.IsReadOnly)
	case "postgres":
		sslMode := strings.TrimSpace(cfg.SSLMode)
		if sslMode == "" {
			sslMode = "disable"
		}
		rawHost := strings.TrimSpace(cfg.Host)
		var u url.URL
		if strings.HasPrefix(rawHost, "postgres://") || strings.HasPrefix(rawHost, "postgresql://") {
			parsed, perr := url.Parse(rawHost)
			if perr != nil {
				return nil, fmt.Errorf("invalid PostgreSQL URI: %w", perr)
			}
			u = *parsed
			u.Scheme = "postgres"
			if cfg.SSHEnabled && host != "" && port > 0 {
				u.Host = net.JoinHostPort(host, strconv.Itoa(port))
			}
			if u.User == nil && (cfg.Username != "" || cfg.Password != "") {
				u.User = url.UserPassword(cfg.Username, cfg.Password)
			}
			if (u.Path == "" || u.Path == "/") && strings.TrimSpace(cfg.DatabaseName) != "" {
				u.Path = "/" + strings.TrimSpace(cfg.DatabaseName)
			}
			if u.Path == "" || u.Path == "/" {
				u.Path = "/postgres"
			}
		} else {
			if port <= 0 {
				port = 5432
			}
			if host == "" {
				host = "127.0.0.1"
			}
			dbName := strings.TrimSpace(cfg.DatabaseName)
			if dbName == "" {
				dbName = "postgres"
			}
			if !strings.HasPrefix(dbName, "/") {
				dbName = "/" + dbName
			}
			u = url.URL{
				Scheme: "postgres",
				User:   url.UserPassword(cfg.Username, cfg.Password),
				Host:   net.JoinHostPort(host, strconv.Itoa(port)),
				Path:   dbName,
			}
		}
		q := u.Query()
		if q.Get("sslmode") == "" || cfg.SSLMode != "" {
			q.Set("sslmode", sslMode)
		}
		if q.Get("connect_timeout") == "" {
			q.Set("connect_timeout", "10")
		}
		if q.Get("application_name") == "" {
			q.Set("application_name", "Koda DB")
		}
		if cfg.SSLCAPath != "" {
			q.Set("sslrootcert", cfg.SSLCAPath)
		}
		if cfg.SSLCertPath != "" {
			q.Set("sslcert", cfg.SSLCertPath)
		}
		if cfg.SSLKeyPath != "" {
			q.Set("sslkey", cfg.SSLKeyPath)
		}
		if cfg.IsReadOnly {
			q.Set("default_transaction_read_only", "on")
		}
		if strings.TrimSpace(cfg.OptionsJSON) != "" {
			var pgOpts struct {
				ApplicationName string `json:"applicationName"`
				SearchPath      string `json:"searchPath"`
				StatementTimout string `json:"statementTimeout"`
				ExecMode        string `json:"defaultQueryExecMode"`
			}
			if json.Unmarshal([]byte(cfg.OptionsJSON), &pgOpts) == nil {
				if strings.TrimSpace(pgOpts.ApplicationName) != "" {
					q.Set("application_name", strings.TrimSpace(pgOpts.ApplicationName))
				}
				if strings.TrimSpace(pgOpts.SearchPath) != "" {
					q.Set("search_path", strings.TrimSpace(pgOpts.SearchPath))
				}
				if strings.TrimSpace(pgOpts.StatementTimout) != "" {
					q.Set("statement_timeout", strings.TrimSpace(pgOpts.StatementTimout))
				}
				if strings.TrimSpace(pgOpts.ExecMode) != "" {
					q.Set("default_query_exec_mode", strings.TrimSpace(pgOpts.ExecMode))
				}
			}
		}
		u.RawQuery = q.Encode()
		return postgres.NewPostgresDriver(u.String())
	case "mysql", "mariadb":
		mc, err := newMySQLConfig(cfg, host, port)
		if err != nil {
			return nil, err
		}
		initSQL := extractMySQLInitSQL(cfg)
		if cfg.Driver == "mariadb" {
			return mariadb.NewMariaDBDriverWithInitSQL(mc.FormatDSN(), cfg.IsReadOnly, initSQL)
		}
		return mysql.NewMySQLDriverWithInitSQL(mc.FormatDSN(), cfg.IsReadOnly, initSQL)
	case "redis":
		uniOpts, simpleOpts, err := buildRedisConnectionSpec(cfg, host, port)
		if err != nil {
			return nil, err
		}
		if simpleOpts != nil {
			return redisdriver.NewRedisDriverWithOptions(simpleOpts, cfg.IsReadOnly)
		}
		return redisdriver.NewRedisDriverWithUniversalOptions(uniOpts, cfg.IsReadOnly)
	case "mssql", "sqlserver":
		dsn, err := buildMSSQLDSN(cfg, host, port)
		if err != nil {
			return nil, err
		}
		return mssql.NewMSSQLDriver(dsn)
	case "mongodb", "mongo":
		return buildMongoDriver(cfg, host, port)
	case "qdrant":
		baseURL, origHostname := resolveHTTPBaseURL(cfg, host, port, 6333)
		tlsCfg, tlsErr := buildHTTPDriverTLSConfig(cfg, baseURL, origHostname)
		if tlsErr != nil {
			return nil, tlsErr
		}
		drv, err := qdrant.NewQdrantDriver(baseURL, cfg.Password, tlsCfg)
		if err != nil {
			return nil, err
		}
		if cfg.SSHEnabled && origHostname != "" {
			drv.SetHostHeader(origHostname)
		}
		drv.SetReadOnly(cfg.IsReadOnly)
		return drv, nil
	case "elasticsearch", "es":
		baseURL, origHostname := resolveHTTPBaseURL(cfg, host, port, 9200)
		tlsCfg, tlsErr := buildHTTPDriverTLSConfig(cfg, baseURL, origHostname)
		if tlsErr != nil {
			return nil, tlsErr
		}
		drv, err := elasticsearch.NewElasticsearchDriver(baseURL, cfg.Username, cfg.Password, tlsCfg)
		if err != nil {
			return nil, err
		}
		if cfg.SSHEnabled && origHostname != "" {
			drv.SetHostHeader(origHostname)
		}
		drv.SetReadOnly(cfg.IsReadOnly)
		return drv, nil
	case "clickhouse":
		connStr := strings.TrimSpace(cfg.Host)
		if strings.HasPrefix(connStr, "clickhouse://") || strings.HasPrefix(connStr, "http://") || strings.HasPrefix(connStr, "https://") {
			if u, err := url.Parse(connStr); err == nil {
				origHost := u.Hostname()
				if cfg.SSHEnabled && host != "" && port > 0 {
					u.Host = net.JoinHostPort(host, strconv.Itoa(port))
				}
				if u.Path == "" || u.Path == "/" {
					if dbName := strings.TrimSpace(cfg.DatabaseName); dbName != "" {
						u.Path = "/" + dbName
					}
				}
				if cfg.IsReadOnly {
					q := u.Query()
					q.Set("readonly", "2")
					u.RawQuery = q.Encode()
				}
				tlsCfg, tlsErr := buildHTTPDriverTLSConfig(cfg, u.String(), origHost)
				if tlsErr != nil {
					return nil, tlsErr
				}
				return clickhouse.NewClickHouseDriverWithOptions(u.String(), tlsCfg, cfg.IsReadOnly)
			}
			tlsCfg, tlsErr := buildHTTPDriverTLSConfig(cfg, connStr, "")
			if tlsErr != nil {
				return nil, tlsErr
			}
			return clickhouse.NewClickHouseDriverWithOptions(connStr, tlsCfg, cfg.IsReadOnly)
		}
		if port <= 0 {
			if strings.EqualFold(strings.TrimSpace(cfg.Protocol), "http") {
				if cfg.SSLMode != "" && cfg.SSLMode != "disable" {
					port = 8443
				} else {
					port = 8123
				}
			} else {
				port = 9000
			}
		}
		if host == "" {
			host = "127.0.0.1"
		}
		dbName := strings.TrimSpace(cfg.DatabaseName)
		if dbName == "" {
			dbName = "default"
		}
		username := strings.TrimSpace(cfg.Username)
		if username == "" {
			username = "default"
		}

		// Use original cfg.Port (not tunneled local port) and explicit Protocol for scheme detection.
		origPort := cfg.Port
		scheme := "clickhouse"
		if strings.EqualFold(strings.TrimSpace(cfg.Protocol), "http") {
			if cfg.SSLMode != "" && cfg.SSLMode != "disable" {
				scheme = "https"
			} else {
				scheme = "http"
			}
		} else if origPort == 8123 {
			scheme = "http"
		} else if origPort == 8443 {
			scheme = "https"
		}

		u := &url.URL{
			Scheme: scheme,
			Host:   fmt.Sprintf("%s:%d", host, port),
			Path:   "/" + dbName,
		}
		if username != "" || cfg.Password != "" {
			u.User = url.UserPassword(username, cfg.Password)
		}
		q := u.Query()
		q.Set("dial_timeout", "10s")
		if cfg.IsReadOnly {
			q.Set("readonly", "2")
		}

		var tlsCfg *tls.Config
		chSSL := strings.ToLower(strings.TrimSpace(cfg.SSLMode))
		if chSSL != "" && chSSL != "disable" && chSSL != "disabled" {
			q.Set("secure", "true")
			if chSSL == "require" || chSSL == "required" {
				q.Set("skip_verify", "true")
			}
			origHost := strings.TrimSpace(cfg.Host)
			var tlsErr error
			tlsCfg, tlsErr = buildHTTPDriverTLSConfig(cfg, u.String(), origHost)
			if tlsErr != nil {
				return nil, tlsErr
			}
		}

		u.RawQuery = q.Encode()
		return clickhouse.NewClickHouseDriverWithOptions(u.String(), tlsCfg, cfg.IsReadOnly)
	case "oracle":
		dsn, dbName := buildOracleDSN(cfg, host, port)
		return oracle.NewOracleDriverWithOptions(dsn, dbName, cfg.IsReadOnly)
	default:
		return nil, fmt.Errorf("unsupported driver: %s", cfg.Driver)
	}
}

func isSQLiteDriver(driverName string) bool {
	switch strings.ToLower(strings.TrimSpace(driverName)) {
	case "sqlite", "sqlite3":
		return true
	default:
		return false
	}
}

func isVaultDriver(driverName string) bool {
	return strings.EqualFold(strings.TrimSpace(driverName), "vault")
}

func shouldUseSSHTunnel(cfg store.ConnectionConfig) bool {
	return cfg.SSHEnabled && !isSQLiteDriver(cfg.Driver) && !isVaultDriver(cfg.Driver)
}

func wrapTunnelError(cfg store.ConnectionConfig, tun *tunnel.Tunnel, err error) error {
	if err == nil || tun == nil {
		return err
	}
	remoteHost, remotePort := resolveSSHRemoteTarget(cfg)
	return fmt.Errorf("%w (via SSH tunnel to %s:%d)", err, remoteHost, remotePort)
}

func openSSHTunnelIfEnabled(cfg store.ConnectionConfig) (*tunnel.Tunnel, string, int, error) {
	if !shouldUseSSHTunnel(cfg) {
		return nil, cfg.Host, cfg.Port, nil
	}
	remoteHost, remotePort := resolveSSHRemoteTarget(cfg)
	tun, err := tunnel.OpenSSHTunnel(tunnel.SSHTunnelConfig{
		Host:       cfg.SSHHost,
		Port:       cfg.SSHPort,
		User:       cfg.SSHUser,
		AuthType:   cfg.SSHAuthType,
		Password:   cfg.SSHPassword,
		KeyPath:    cfg.SSHKeyPath,
		RemoteHost: remoteHost,
		RemotePort: remotePort,
	})
	if err != nil {
		return nil, "", 0, err
	}
	return tun, "127.0.0.1", tun.LocalPort, nil
}

// ResolveSSHRemoteTarget determines the remote host and port for an SSH tunnel target.
func ResolveSSHRemoteTarget(cfg store.ConnectionConfig) (string, int) {
	return resolveSSHRemoteTarget(cfg)
}

func resolveSSHRemoteTarget(cfg store.ConnectionConfig) (string, int) {
	if isSQLiteDriver(cfg.Driver) {
		return "", 0
	}
	rawHost := strings.TrimSpace(cfg.Host)
	if decodedURL, ok := decodeElasticCloudID(rawHost); ok {
		rawHost = decodedURL
	}
	remoteHost := rawHost
	remotePort := cfg.Port
	if strings.HasPrefix(rawHost, "mongodb://") || strings.HasPrefix(rawHost, "mongodb+srv://") {
		cs, err := connstring.ParseAndValidate(rawHost)
		if err != nil {
			cs, err = connstring.Parse(rawHost)
		}
		if err == nil && len(cs.Hosts) > 0 {
			if h, p := parseMongoFirstHostPort(cs.Hosts); h != "" {
				remoteHost = h
				if p > 0 {
					remotePort = p
				} else if remotePort <= 0 {
					remotePort = 27017
				}
				return remoteHost, remotePort
			}
		}
	}
	if strings.HasPrefix(rawHost, "http://") || strings.HasPrefix(rawHost, "https://") ||
		strings.HasPrefix(rawHost, "clickhouse://") || strings.HasPrefix(rawHost, "mongodb://") ||
		strings.HasPrefix(rawHost, "mongodb+srv://") || strings.HasPrefix(rawHost, "postgres://") ||
		strings.HasPrefix(rawHost, "postgresql://") || strings.HasPrefix(rawHost, "mysql://") ||
		strings.HasPrefix(rawHost, "mariadb://") || strings.HasPrefix(rawHost, "oracle://") ||
		strings.HasPrefix(rawHost, "redis://") || strings.HasPrefix(rawHost, "rediss://") {
		if u, err := url.Parse(rawHost); err == nil && u.Hostname() != "" {
			remoteHost = u.Hostname()
			if pStr := u.Port(); pStr != "" {
				if p, pErr := strconv.Atoi(pStr); pErr == nil && p > 0 {
					remotePort = p
				}
			} else if remotePort <= 0 {
				switch strings.ToLower(u.Scheme) {
				case "https":
					remotePort = 443
				case "http":
					remotePort = 80
				case "clickhouse":
					remotePort = 9000
				case "mongodb", "mongodb+srv":
					remotePort = 27017
				case "postgres", "postgresql":
					remotePort = 5432
				case "mysql", "mariadb":
					remotePort = 3306
				case "oracle":
					remotePort = 1521
				case "redis", "rediss":
					remotePort = 6379
				}
			}
		}
	}
	if remotePort <= 0 {
		switch strings.ToLower(strings.TrimSpace(cfg.Driver)) {
		case "postgres":
			remotePort = 5432
		case "mysql", "mariadb":
			remotePort = 3306
		case "mssql", "sqlserver":
			if i := strings.IndexByte(remoteHost, '\\'); i >= 0 {
				remoteHost = strings.TrimSpace(remoteHost[:i])
			}
			remotePort = 1433
		case "oracle":
			remotePort = 1521
		case "qdrant":
			remotePort = 6333
		case "clickhouse":
			remotePort = 9000
		case "elasticsearch", "es":
			remotePort = 9200
		case "mongodb", "mongo":
			remotePort = 27017
		case "redis":
			remotePort = 6379
		}
	}
	return remoteHost, remotePort
}

var mongoURISecretPattern = regexp.MustCompile(`(?i)((?:mongodb(?:\+srv)?|https?)://[^:@/\s]*:)([^@/\s]+)(@)`)

func redactMongoURI(s string) string {
	return mongoURISecretPattern.ReplaceAllString(s, `${1}***${3}`)
}

func parseMongoFirstHostPort(hosts []string) (string, int) {
	if len(hosts) == 0 {
		return "", 0
	}
	first := strings.TrimSpace(hosts[0])
	if h, pStr, err := net.SplitHostPort(first); err == nil {
		p, _ := strconv.Atoi(pStr)
		return h, p
	}
	return strings.Trim(first, "[]"), 0
}

type mongoConnectionOptions struct {
	AuthSource           string `json:"authSource"`
	AuthMechanism        string `json:"authMechanism"`
	ReplicaSet           string `json:"replicaSet"`
	DirectConnection     *bool  `json:"directConnection"`
	ReadPreference       string `json:"readPreference"`
	LegacyAuthSource     string `json:"mongoAuthSource"`
	LegacyAuthMechanism  string `json:"mongoAuthMechanism"`
	LegacyReplicaSet     string `json:"mongoReplicaSet"`
	LegacyDirect         *bool  `json:"mongoDirectConnection"`
	LegacyReadPreference string `json:"mongoReadPreference"`
}

type redisConnectionOptions struct {
	Mode             string   `json:"mode"`
	Addrs            []string `json:"addrs"`
	MasterName       string   `json:"masterName"`
	SentinelUsername string   `json:"sentinelUsername"`
	SentinelPassword string   `json:"sentinelPassword"`
}

func buildRedisTLSConfig(cfg store.ConnectionConfig, base *tls.Config, origHostname string) (*tls.Config, error) {
	sslModeLower := strings.ToLower(strings.TrimSpace(cfg.SSLMode))
	if sslModeLower == "" || sslModeLower == "disable" || sslModeLower == "disabled" {
		if base != nil && cfg.SSHEnabled && origHostname != "" && base.ServerName == "" {
			cp := base.Clone()
			cp.ServerName = origHostname
			return cp, nil
		}
		return base, nil
	}

	var tlsCfg *tls.Config
	if base != nil {
		tlsCfg = base.Clone()
		if tlsCfg.MinVersion == 0 {
			tlsCfg.MinVersion = tls.VersionTLS12
		}
	} else {
		tlsCfg = &tls.Config{MinVersion: tls.VersionTLS12}
	}
	if cfg.SSHEnabled && origHostname != "" {
		tlsCfg.ServerName = origHostname
	}
	if strings.TrimSpace(cfg.SSLCAPath) != "" {
		rootCertPool := x509.NewCertPool()
		pem, err := os.ReadFile(cfg.SSLCAPath)
		if err != nil {
			return nil, fmt.Errorf("failed to read Redis SSL CA file %q: %w", cfg.SSLCAPath, err)
		}
		if !rootCertPool.AppendCertsFromPEM(pem) {
			return nil, fmt.Errorf("failed to parse Redis SSL CA certificates from %q", cfg.SSLCAPath)
		}
		tlsCfg.RootCAs = rootCertPool
	}
	certPath, keyPath := strings.TrimSpace(cfg.SSLCertPath), strings.TrimSpace(cfg.SSLKeyPath)
	if (certPath == "") != (keyPath == "") {
		return nil, fmt.Errorf("Redis SSL client certificate and key must both be set")
	}
	if certPath != "" {
		cert, err := tls.LoadX509KeyPair(certPath, keyPath)
		if err != nil {
			return nil, fmt.Errorf("failed to load Redis SSL client certificate/key: %w", err)
		}
		tlsCfg.Certificates = []tls.Certificate{cert}
	}
	switch sslModeLower {
	case "require", "required":
		tlsCfg.InsecureSkipVerify = true
	case "verify-ca":
		tlsCfg.InsecureSkipVerify = true
		roots := tlsCfg.RootCAs
		tlsCfg.VerifyConnection = func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return fmt.Errorf("server presented no TLS certificates")
			}
			opts := x509.VerifyOptions{
				Roots:         roots,
				Intermediates: x509.NewCertPool(),
			}
			for _, cert := range cs.PeerCertificates[1:] {
				opts.Intermediates.AddCert(cert)
			}
			_, err := cs.PeerCertificates[0].Verify(opts)
			return err
		}
	}
	return tlsCfg, nil
}

func buildRedisConnectionSpec(cfg store.ConnectionConfig, host string, port int) (*goredis.UniversalOptions, *goredis.Options, error) {
	rawHost := strings.TrimSpace(cfg.Host)
	lowerHost := strings.ToLower(rawHost)
	isURI := strings.HasPrefix(lowerHost, "redis://") ||
		strings.HasPrefix(lowerHost, "rediss://") ||
		strings.HasPrefix(lowerHost, "unix://")

	var rOpts redisConnectionOptions
	if strings.TrimSpace(cfg.OptionsJSON) != "" {
		_ = json.Unmarshal([]byte(cfg.OptionsJSON), &rOpts)
	}
	var addrs []string
	for _, a := range rOpts.Addrs {
		if trimmed := strings.TrimSpace(a); trimmed != "" {
			addrs = append(addrs, trimmed)
		}
	}
	mode := strings.ToLower(strings.TrimSpace(rOpts.Mode))

	if isURI {
		parsed, err := goredis.ParseURL(rawHost)
		if err != nil {
			return nil, nil, fmt.Errorf("invalid Redis URI: %w", err)
		}
		origHostname := ""
		if u, uErr := url.Parse(rawHost); uErr == nil && u.Hostname() != "" {
			origHostname = u.Hostname()
		}
		if parsed.Username == "" && cfg.Username != "" {
			parsed.Username = cfg.Username
		}
		if parsed.Password == "" && cfg.Password != "" {
			parsed.Password = cfg.Password
		}
		if parsed.DB == 0 && strings.TrimSpace(cfg.DatabaseName) != "" {
			parsed.DB = redisdriver.ParseDB(cfg.DatabaseName)
		}
		if parsed.DialTimeout == 0 {
			parsed.DialTimeout = 10 * time.Second
		}
		if parsed.PoolSize == 0 {
			parsed.PoolSize = 4
		}
		if parsed.ConnMaxIdleTime == 0 {
			parsed.ConnMaxIdleTime = 2 * time.Minute
		}
		if cfg.SSHEnabled && host != "" && port > 0 && parsed.Network != "unix" {
			parsed.Addr = net.JoinHostPort(host, strconv.Itoa(port))
		}
		tlsCfg, err := buildRedisTLSConfig(cfg, parsed.TLSConfig, origHostname)
		if err != nil {
			return nil, nil, err
		}
		parsed.TLSConfig = tlsCfg

		if parsed.Network == "unix" && mode != "cluster" && mode != "sentinel" {
			return nil, parsed, nil
		}

		uniOpts := &goredis.UniversalOptions{
			Addrs:            []string{parsed.Addr},
			DB:               parsed.DB,
			Username:         parsed.Username,
			Password:         parsed.Password,
			DialTimeout:      parsed.DialTimeout,
			ReadTimeout:      parsed.ReadTimeout,
			WriteTimeout:     parsed.WriteTimeout,
			PoolSize:         parsed.PoolSize,
			MinIdleConns:     parsed.MinIdleConns,
			ConnMaxIdleTime:  parsed.ConnMaxIdleTime,
			TLSConfig:        parsed.TLSConfig,
			IsClusterMode:    mode == "cluster",
			MasterName:       strings.TrimSpace(rOpts.MasterName),
			SentinelUsername: rOpts.SentinelUsername,
			SentinelPassword: rOpts.SentinelPassword,
		}
		if mode == "cluster" {
			uniOpts.DB = 0
			if len(addrs) > 0 {
				uniOpts.Addrs = addrs
			}
		} else if mode == "sentinel" && len(addrs) > 0 {
			uniOpts.Addrs = addrs
		}
		return uniOpts, nil, nil
	}

	if port <= 0 {
		port = 6379
	}
	if host == "" {
		host = "127.0.0.1"
	}
	origHostname := rawHost
	if origHostname == "" {
		origHostname = host
	}
	tlsCfg, err := buildRedisTLSConfig(cfg, nil, origHostname)
	if err != nil {
		return nil, nil, err
	}
	uniAddrs := []string{net.JoinHostPort(host, strconv.Itoa(port))}
	if len(addrs) > 0 {
		uniAddrs = addrs
	}
	db := redisdriver.ParseDB(cfg.DatabaseName)
	if mode == "cluster" {
		db = 0
	}
	uniOpts := &goredis.UniversalOptions{
		Addrs:            uniAddrs,
		DB:               db,
		Username:         cfg.Username,
		Password:         cfg.Password,
		DialTimeout:      10 * time.Second,
		PoolSize:         4,
		MinIdleConns:     0,
		ConnMaxIdleTime:  2 * time.Minute,
		TLSConfig:        tlsCfg,
		IsClusterMode:    mode == "cluster",
		MasterName:       strings.TrimSpace(rOpts.MasterName),
		SentinelUsername: rOpts.SentinelUsername,
		SentinelPassword: rOpts.SentinelPassword,
	}
	return uniOpts, nil, nil
}

func hasQueryParamCI(q url.Values, key string) bool {
	for k := range q {
		if strings.EqualFold(k, key) {
			return true
		}
	}
	return false
}

type oracleConnectionOptions struct {
	ConnectType string `json:"oracleConnectType"`
	Role        string `json:"oracleRole"`
}

func buildOracleDSN(cfg store.ConnectionConfig, host string, port int) (string, string) {
	connStr := strings.TrimSpace(cfg.Host)
	dbName := strings.TrimSpace(cfg.DatabaseName)
	if dbName == "" {
		dbName = "ORCL"
	}
	var oraOpts oracleConnectionOptions
	if strings.TrimSpace(cfg.OptionsJSON) != "" {
		_ = json.Unmarshal([]byte(cfg.OptionsJSON), &oraOpts)
	}
	connectType := strings.ToLower(strings.TrimSpace(oraOpts.ConnectType))
	role := strings.ToUpper(strings.TrimSpace(oraOpts.Role))
	if role != "SYSDBA" && role != "SYSOPER" {
		role = ""
	}

	oraSSL := strings.ToLower(strings.TrimSpace(cfg.SSLMode))
	sslEnabled := oraSSL != "" && oraSSL != "disable" && oraSSL != "disabled"
	sslVerify := "true"
	if oraSSL == "require" || oraSSL == "required" {
		sslVerify = "false"
	}
	walletPath := strings.TrimSpace(cfg.SSLCAPath)

	if strings.HasPrefix(strings.ToLower(connStr), "oracle://") {
		if u, perr := url.Parse(connStr); perr == nil {
			if cfg.SSHEnabled && host != "" && port > 0 {
				bareHost := strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(host), "["), "]")
				u.Host = net.JoinHostPort(bareHost, strconv.Itoa(port))
			}
			q := u.Query()
			changed := false
			if sslEnabled {
				if !hasQueryParamCI(q, "SSL") {
					q.Set("SSL", "true")
					changed = true
				}
				if !hasQueryParamCI(q, "SSL Verify") {
					q.Set("SSL Verify", sslVerify)
					changed = true
				}
				if walletPath != "" && !hasQueryParamCI(q, "WALLET") {
					q.Set("WALLET", walletPath)
					changed = true
				}
			}
			if role != "" && !hasQueryParamCI(q, "DBA PRIVILEGE") {
				q.Set("DBA PRIVILEGE", role)
				changed = true
			}
			if changed {
				u.RawQuery = q.Encode()
			}
			connStr = u.String()
		}
		return connStr, dbName
	}

	urlOptions := map[string]string{
		"CONNECTION TIMEOUT": "10",
	}
	if sslEnabled {
		urlOptions["SSL"] = "true"
		urlOptions["SSL Verify"] = sslVerify
		if walletPath != "" {
			urlOptions["WALLET"] = walletPath
		}
	}
	if role != "" {
		urlOptions["DBA PRIVILEGE"] = role
	}

	if connectType == "tns" || strings.HasPrefix(strings.ToUpper(connStr), "(DESCRIPTION=") {
		urlOptions["connStr"] = connStr
		dsn := go_ora.BuildUrl("", 0, "", cfg.Username, cfg.Password, urlOptions)
		return dsn, dbName
	}

	if port <= 0 {
		port = 1521
	}
	host = strings.TrimSpace(host)
	if host == "" {
		host = "127.0.0.1"
	}
	if connectType == "sid" {
		urlOptions["SID"] = dbName
		dsn := go_ora.BuildUrl(host, port, "", cfg.Username, cfg.Password, urlOptions)
		return dsn, dbName
	}
	dsn := go_ora.BuildUrl(host, port, dbName, cfg.Username, cfg.Password, urlOptions)
	return dsn, dbName
}

type mssqlConnectionOptions struct {
	AuthMethod        string `json:"authMethod"`
	FedAuth           string `json:"fedauth"`
	AppName           string `json:"appName"`
	DialTimeout       int    `json:"dialTimeout"`
	ConnectionTimeout int    `json:"connectionTimeout"`
}

func buildMSSQLDSN(cfg store.ConnectionConfig, host string, port int) (string, error) {
	if cfg.SSHEnabled && strings.Contains(cfg.Host, "\\") && cfg.Port <= 0 {
		return "", fmt.Errorf("named instance via SSH requires an explicit port")
	}
	var msOpts mssqlConnectionOptions
	if strings.TrimSpace(cfg.OptionsJSON) != "" {
		_ = json.Unmarshal([]byte(cfg.OptionsJSON), &msOpts)
	}

	host = strings.TrimSpace(host)
	if host == "" {
		host = "127.0.0.1"
	}
	var instance string
	if i := strings.IndexByte(host, '\\'); i >= 0 {
		instance = strings.TrimSpace(host[i+1:])
		host = strings.TrimSpace(host[:i])
		if host == "" {
			host = "127.0.0.1"
		}
	}
	bareHost := strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")

	dbName := strings.TrimSpace(cfg.DatabaseName)
	if dbName == "" {
		dbName = "master"
	}

	u := &url.URL{
		Scheme: "sqlserver",
	}
	if instance != "" && port <= 0 {
		if strings.Contains(bareHost, ":") {
			u.Host = "[" + bareHost + "]"
		} else {
			u.Host = bareHost
		}
		u.Path = "/" + instance
	} else {
		if port <= 0 {
			port = 1433
		}
		u.Host = net.JoinHostPort(bareHost, strconv.Itoa(port))
	}

	authMethod := strings.ToLower(strings.TrimSpace(msOpts.AuthMethod))
	// For Windows/Integrated auth without explicit DOMAIN\user, omit User so go-mssqldb uses SSPI.
	if authMethod == "windows" {
		if strings.TrimSpace(cfg.Username) != "" {
			u.User = url.UserPassword(cfg.Username, cfg.Password)
		}
	} else if cfg.Username != "" || cfg.Password != "" {
		u.User = url.UserPassword(cfg.Username, cfg.Password)
	}

	q := u.Query()
	q.Set("database", dbName)
	if cfg.IsReadOnly {
		q.Set("ApplicationIntent", "ReadOnly")
	}

	appName := strings.TrimSpace(msOpts.AppName)
	if appName == "" {
		appName = "DHub"
	}
	q.Set("app name", appName)

	dialTimeout := msOpts.DialTimeout
	if dialTimeout <= 0 {
		dialTimeout = 15
	}
	q.Set("dial timeout", strconv.Itoa(dialTimeout))
	if msOpts.ConnectionTimeout > 0 {
		q.Set("connection timeout", strconv.Itoa(msOpts.ConnectionTimeout))
	}

	fedAuth := strings.TrimSpace(msOpts.FedAuth)
	if fedAuth == "" {
		switch authMethod {
		case "azure-ad-password":
			fedAuth = "ActiveDirectoryPassword"
		case "azure-ad-interactive":
			fedAuth = "ActiveDirectoryInteractive"
		case "azure-ad-default":
			fedAuth = "ActiveDirectoryDefault"
		case "azure-ad-msi", "azure-ad-managed-identity":
			fedAuth = "ActiveDirectoryManagedIdentity"
		case "azure-ad-service-principal":
			fedAuth = "ActiveDirectoryServicePrincipal"
		}
	}
	if fedAuth != "" {
		q.Set("fedauth", fedAuth)
	}

	switch strings.ToLower(strings.TrimSpace(cfg.SSLMode)) {
	case "require", "required", "prefer", "preferred":
		q.Set("encrypt", "true")
		q.Set("trustservercertificate", "true")
	case "verify-ca":
		q.Set("encrypt", "true")
		q.Set("trustservercertificate", "false")
		if cfg.SSLCAPath != "" {
			q.Set("certificate", cfg.SSLCAPath)
		}
		// go-mssqldb always verifies the hostname when trustservercertificate=false,
		// so over SSH (host is 127.0.0.1) validate against the real host.
		if cfg.SSHEnabled && strings.TrimSpace(cfg.Host) != "" {
			q.Set("hostNameInCertificate", strings.TrimSpace(cfg.Host))
		}
	case "verify-full", "verify-identity":
		q.Set("encrypt", "true")
		q.Set("trustservercertificate", "false")
		if cfg.SSLCAPath != "" {
			q.Set("certificate", cfg.SSLCAPath)
		}
		if cfg.SSHEnabled && strings.TrimSpace(cfg.Host) != "" {
			q.Set("hostNameInCertificate", strings.TrimSpace(cfg.Host))
		}
	case "strict":
		q.Set("encrypt", "strict")
		q.Set("trustservercertificate", "false")
	default:
		q.Set("encrypt", "false")
	}

	u.RawQuery = q.Encode()
	return u.String(), nil
}

func buildMongoDriver(cfg store.ConnectionConfig, host string, port int) (driver.DatabaseDriver, error) {
	finalURI, clientOpts, err := buildMongoConnectionSpec(cfg, host, port)
	if err != nil {
		return nil, err
	}

	drv, err := mongodb.NewMongoDBDriverWithOptions(finalURI, clientOpts)
	if err != nil {
		return nil, fmt.Errorf("%s", redactMongoURI(err.Error()))
	}
	drv.SetReadOnly(cfg.IsReadOnly)
	return drv, nil
}

func buildMongoConnectionSpec(cfg store.ConnectionConfig, host string, port int) (string, *mongoopts.ClientOptions, error) {
	var mOpts mongoConnectionOptions
	if strings.TrimSpace(cfg.OptionsJSON) != "" {
		_ = json.Unmarshal([]byte(cfg.OptionsJSON), &mOpts)
		if mOpts.AuthSource == "" {
			mOpts.AuthSource = mOpts.LegacyAuthSource
		}
		if mOpts.AuthMechanism == "" {
			mOpts.AuthMechanism = mOpts.LegacyAuthMechanism
		}
		if mOpts.ReplicaSet == "" {
			mOpts.ReplicaSet = mOpts.LegacyReplicaSet
		}
		if mOpts.DirectConnection == nil {
			mOpts.DirectConnection = mOpts.LegacyDirect
		}
		if mOpts.ReadPreference == "" {
			mOpts.ReadPreference = mOpts.LegacyReadPreference
		}
	}

	rawConn := strings.TrimSpace(cfg.Host)
	clientOpts := mongoopts.Client()
	var cs *connstring.ConnString
	origHostname := ""
	var finalURI string
	var effectiveAuthMech string

	if strings.HasPrefix(rawConn, "mongodb://") || strings.HasPrefix(rawConn, "mongodb+srv://") {
		parsedCS, err := connstring.ParseAndValidate(rawConn)
		if err != nil {
			return "", nil, fmt.Errorf("invalid MongoDB URI: %s", redactMongoURI(err.Error()))
		}
		cs = parsedCS
		origHostname, _ = parseMongoFirstHostPort(cs.Hosts)

		// Extract the authority host segment so multi-host URIs (host1:27017,host2:27018)
		// don't trip net/url.Parse's single-host port check.
		schemeEnd := strings.Index(rawConn, "://") + 3
		authEnd := len(rawConn)
		if slashIdx := strings.IndexAny(rawConn[schemeEnd:], "/?"); slashIdx >= 0 {
			authEnd = schemeEnd + slashIdx
		}
		hostStart := schemeEnd
		if atIdx := strings.LastIndexByte(rawConn[schemeEnd:authEnd], '@'); atIdx >= 0 {
			hostStart = schemeEnd + atIdx + 1
		}
		origHostsSegment := rawConn[hostStart:authEnd]
		targetHostsSegment := origHostsSegment

		if cfg.SSHEnabled {
			if strings.HasPrefix(rawConn, "mongodb+srv://") {
				return "", nil, errors.New("SSH tunnel cannot be used with mongodb+srv:// SRV URIs; use a direct mongodb:// host:port")
			}
			if port <= 0 {
				port = 27017
			}
			if host == "" {
				host = "127.0.0.1"
			}
			targetHostsSegment = net.JoinHostPort(host, strconv.Itoa(port))
		}

		const placeholderHost = "placeholder.local:27017"
		parseableURI := rawConn[:hostStart] + placeholderHost + rawConn[authEnd:]
		u, err := url.Parse(parseableURI)
		if err != nil {
			return "", nil, fmt.Errorf("invalid MongoDB URI: %s", redactMongoURI(err.Error()))
		}

		effectiveAuthMech = strings.ToUpper(strings.TrimSpace(cs.AuthMechanism))
		if effectiveAuthMech == "" {
			effectiveAuthMech = strings.ToUpper(strings.TrimSpace(mOpts.AuthMechanism))
		}

		if effectiveAuthMech == "MONGODB-X509" {
			if u.User != nil {
				if uname := u.User.Username(); uname != "" {
					u.User = url.User(uname)
				} else {
					u.User = nil
				}
			} else if cfg.Username != "" {
				u.User = url.User(cfg.Username)
			}
		} else if u.User == nil && (cfg.Username != "" || cfg.Password != "") {
			u.User = url.UserPassword(cfg.Username, cfg.Password)
		}

		q := u.Query()
		if cs.AuthMechanism == "" && strings.TrimSpace(mOpts.AuthMechanism) != "" {
			q.Set("authMechanism", strings.TrimSpace(mOpts.AuthMechanism))
		}
		if effectiveAuthMech == "MONGODB-X509" {
			q.Set("authSource", "$external")
		} else if !cs.AuthSourceSet {
			authSrc := strings.TrimSpace(mOpts.AuthSource)
			if authSrc == "" && (effectiveAuthMech == "PLAIN" || effectiveAuthMech == "MONGODB-AWS" || effectiveAuthMech == "GSSAPI" || effectiveAuthMech == "MONGODB-OIDC") {
				authSrc = "$external"
			}
			if authSrc != "" {
				q.Set("authSource", authSrc)
			}
		}
		if cs.ReplicaSet == "" && strings.TrimSpace(mOpts.ReplicaSet) != "" {
			q.Set("replicaSet", strings.TrimSpace(mOpts.ReplicaSet))
		}
		directDisabled := (cs.DirectConnectionSet && !cs.DirectConnection) || (mOpts.DirectConnection != nil && !*mOpts.DirectConnection)
		if cfg.SSHEnabled && !directDisabled {
			q.Set("directConnection", "true")
			clientOpts.SetDirect(true)
		} else if !cs.DirectConnectionSet && mOpts.DirectConnection != nil {
			q.Set("directConnection", strconv.FormatBool(*mOpts.DirectConnection))
			clientOpts.SetDirect(*mOpts.DirectConnection)
		}
		u.RawQuery = q.Encode()
		finalURI = strings.Replace(u.String(), placeholderHost, targetHostsSegment, 1)
	} else {
		if port <= 0 {
			port = 27017
		}
		if host == "" {
			host = "127.0.0.1"
		}
		origHostname = rawConn
		dbName := strings.TrimSpace(cfg.DatabaseName)
		if dbName == "" {
			dbName = "admin"
		}

		u := &url.URL{
			Scheme: "mongodb",
			Host:   net.JoinHostPort(host, strconv.Itoa(port)),
			Path:   "/" + dbName,
		}
		effectiveAuthMech = strings.ToUpper(strings.TrimSpace(mOpts.AuthMechanism))
		if effectiveAuthMech == "MONGODB-X509" {
			if cfg.Username != "" {
				u.User = url.User(cfg.Username)
			}
		} else if cfg.Username != "" || cfg.Password != "" {
			u.User = url.UserPassword(cfg.Username, cfg.Password)
		}

		q := u.Query()
		if strings.TrimSpace(mOpts.AuthMechanism) != "" {
			q.Set("authMechanism", strings.TrimSpace(mOpts.AuthMechanism))
		}
		authSrc := strings.TrimSpace(mOpts.AuthSource)
		switch effectiveAuthMech {
		case "MONGODB-X509":
			q.Set("authSource", "$external")
		case "PLAIN", "MONGODB-AWS", "GSSAPI", "MONGODB-OIDC":
			if authSrc == "" {
				authSrc = "$external"
			}
			q.Set("authSource", authSrc)
		default:
			if cfg.Username != "" {
				if authSrc == "" {
					authSrc = "admin"
				}
				q.Set("authSource", authSrc)
			} else if authSrc != "" {
				q.Set("authSource", authSrc)
			}
		}
		if strings.TrimSpace(mOpts.ReplicaSet) != "" {
			q.Set("replicaSet", strings.TrimSpace(mOpts.ReplicaSet))
		}
		directDisabled := mOpts.DirectConnection != nil && !*mOpts.DirectConnection
		if (cfg.SSHEnabled && !directDisabled) || (mOpts.DirectConnection != nil && *mOpts.DirectConnection) {
			q.Set("directConnection", "true")
			clientOpts.SetDirect(true)
		} else if mOpts.DirectConnection != nil && !*mOpts.DirectConnection {
			q.Set("directConnection", "false")
			clientOpts.SetDirect(false)
		}
		u.RawQuery = q.Encode()
		finalURI = u.String()
	}

	if effectiveAuthMech == "MONGODB-X509" {
		x509User := cfg.Username
		if cs != nil && cs.UsernameSet {
			x509User = cs.Username
		}
		clientOpts.SetAuth(mongoopts.Credential{
			AuthMechanism: "MONGODB-X509",
			AuthSource:    "$external",
			Username:      x509User,
		})
	}

	if cfg.SSLMode != "" && cfg.SSLMode != "disable" {
		tlsCfg, tlsErr := buildHTTPDriverTLSConfig(cfg, "https://"+origHostname, origHostname)
		if tlsErr != nil {
			return "", nil, fmt.Errorf("%s", redactMongoURI(tlsErr.Error()))
		}
		if tlsCfg != nil {
			clientOpts.SetTLSConfig(tlsCfg)
		}
	}

	if cs == nil || strings.TrimSpace(cs.ReadPreference) == "" {
		switch strings.ToLower(strings.TrimSpace(mOpts.ReadPreference)) {
		case "primary":
			clientOpts.SetReadPreference(readpref.Primary())
		case "primarypreferred":
			clientOpts.SetReadPreference(readpref.PrimaryPreferred())
		case "secondary":
			clientOpts.SetReadPreference(readpref.Secondary())
		case "secondarypreferred":
			clientOpts.SetReadPreference(readpref.SecondaryPreferred())
		case "nearest":
			clientOpts.SetReadPreference(readpref.Nearest())
		}
	}

	return finalURI, clientOpts, nil
}

func decodeElasticCloudID(raw string) (string, bool) {
	trimmed := strings.TrimSpace(raw)
	colonIdx := strings.IndexByte(trimmed, ':')
	if colonIdx <= 0 || strings.Contains(trimmed, "://") {
		return "", false
	}
	b64Part := trimmed[colonIdx+1:]
	decoded, err := base64.StdEncoding.DecodeString(b64Part)
	if err != nil {
		decoded, err = base64.RawStdEncoding.DecodeString(b64Part)
		if err != nil {
			return "", false
		}
	}
	parts := strings.Split(string(decoded), "$")
	if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
		return "", false
	}
	domain := parts[0]
	esUUID := parts[1]
	return fmt.Sprintf("https://%s.%s:443", esUUID, domain), true
}

func isHexSHA256Fingerprint(s string) (string, bool) {
	clean := strings.ToLower(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(s), ":", ""), " ", ""))
	if len(clean) != 64 {
		return "", false
	}
	for i := 0; i < len(clean); i++ {
		c := clean[i]
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f')) {
			return "", false
		}
	}
	return clean, true
}

func resolveHTTPBaseURL(cfg store.ConnectionConfig, host string, port, defaultPort int) (baseURL, origHostname string) {
	rawHost := strings.TrimSpace(cfg.Host)
	if decodedURL, ok := decodeElasticCloudID(rawHost); ok {
		rawHost = decodedURL
	}
	wantTLS := cfg.SSLMode != "" && cfg.SSLMode != "disable"
	if strings.HasPrefix(rawHost, "http://") || strings.HasPrefix(rawHost, "https://") {
		if u, err := url.Parse(rawHost); err == nil {
			origHostname = u.Hostname()
			if wantTLS && u.Scheme == "http" {
				u.Scheme = "https"
			}
			if cfg.SSHEnabled {
				if port <= 0 {
					port = defaultPort
				}
				if host == "" {
					host = "127.0.0.1"
				}
				u.Host = net.JoinHostPort(host, strconv.Itoa(port))
				return strings.TrimRight(u.String(), "/"), origHostname
			}
			return strings.TrimRight(u.String(), "/"), origHostname
		}
		return strings.TrimRight(rawHost, "/"), ""
	}
	if port <= 0 {
		port = defaultPort
	}
	if host == "" {
		host = "127.0.0.1"
	}
	scheme := "http"
	if wantTLS {
		scheme = "https"
	}
	if cfg.SSHEnabled {
		origHostname = rawHost
	}
	return fmt.Sprintf("%s://%s", scheme, net.JoinHostPort(host, strconv.Itoa(port))), origHostname
}

func buildHTTPDriverTLSConfig(cfg store.ConnectionConfig, baseURL, origHostname string) (*tls.Config, error) {
	if !strings.HasPrefix(baseURL, "https://") && (cfg.SSLMode == "" || cfg.SSLMode == "disable") {
		return nil, nil
	}
	tlsCfg := &tls.Config{}
	if cfg.SSHEnabled && origHostname != "" {
		tlsCfg.ServerName = origHostname
	}
	var pinnedCAHex string
	if cfg.SSLCAPath != "" {
		if fpHex, isFP := isHexSHA256Fingerprint(cfg.SSLCAPath); isFP {
			pinnedCAHex = fpHex
		} else {
			pem, err := os.ReadFile(cfg.SSLCAPath)
			if err != nil {
				return nil, fmt.Errorf("failed to read SSL CA file %q: %w", cfg.SSLCAPath, err)
			}
			rootCertPool := x509.NewCertPool()
			if !rootCertPool.AppendCertsFromPEM(pem) {
				return nil, fmt.Errorf("failed to parse SSL CA certificates from %q", cfg.SSLCAPath)
			}
			tlsCfg.RootCAs = rootCertPool
		}
	}
	if cfg.SSLCertPath != "" && cfg.SSLKeyPath != "" {
		cert, err := tls.LoadX509KeyPair(cfg.SSLCertPath, cfg.SSLKeyPath)
		if err != nil {
			return nil, fmt.Errorf("failed to load SSL client certificate/key: %w", err)
		}
		tlsCfg.Certificates = []tls.Certificate{cert}
	}
	if pinnedCAHex != "" {
		tlsCfg.InsecureSkipVerify = true
		tlsCfg.VerifyConnection = func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return fmt.Errorf("server presented no TLS certificates")
			}
			var matchedCA *x509.Certificate
			for _, cert := range cs.PeerCertificates {
				sum := sha256.Sum256(cert.Raw)
				if strings.EqualFold(hex.EncodeToString(sum[:]), pinnedCAHex) {
					matchedCA = cert
					break
				}
			}
			if matchedCA == nil {
				return fmt.Errorf("TLS certificate SHA-256 fingerprint mismatch (expected %s)", pinnedCAHex)
			}
			// Verify the leaf certificate chains to the pinned certificate (or is the pinned leaf itself).
			roots := x509.NewCertPool()
			roots.AddCert(matchedCA)
			inters := x509.NewCertPool()
			for _, cert := range cs.PeerCertificates[1:] {
				inters.AddCert(cert)
			}
			_, err := cs.PeerCertificates[0].Verify(x509.VerifyOptions{
				Roots:         roots,
				Intermediates: inters,
				CurrentTime:   time.Now(),
			})
			return err
		}
		return tlsCfg, nil
	}
	switch strings.ToLower(strings.TrimSpace(cfg.SSLMode)) {
	case "require", "required":
		tlsCfg.InsecureSkipVerify = true
	case "verify-ca":
		tlsCfg.InsecureSkipVerify = true
		roots := tlsCfg.RootCAs
		tlsCfg.VerifyConnection = func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return fmt.Errorf("server presented no TLS certificates")
			}
			opts := x509.VerifyOptions{
				Roots:         roots,
				Intermediates: x509.NewCertPool(),
			}
			for _, cert := range cs.PeerCertificates[1:] {
				opts.Intermediates.AddCert(cert)
			}
			_, err := cs.PeerCertificates[0].Verify(opts)
			return err
		}
	}
	return tlsCfg, nil
}
