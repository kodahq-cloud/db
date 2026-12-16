package manager

import (
	"reflect"
	"testing"

	"github.com/kodahq-cloud/db/internal/store"
)

func TestSessionManager_RedisURIAndTLS(t *testing.T) {
	cfg := store.ConnectionConfig{
		Driver:     "redis",
		Host:       "rediss://alice:secret@cache.example.com:6380/2",
		SSHEnabled: true,
	}

	remoteHost, remotePort := resolveSSHRemoteTarget(cfg)
	if remoteHost != "cache.example.com" || remotePort != 6380 {
		t.Fatalf("resolveSSHRemoteTarget = (%q, %d), want (%q, %d)", remoteHost, remotePort, "cache.example.com", 6380)
	}

	uniOpts, simpleOpts, err := buildRedisConnectionSpec(cfg, "127.0.0.1", 54321)
	if err != nil {
		t.Fatalf("buildRedisConnectionSpec: %v", err)
	}
	if simpleOpts != nil {
		t.Fatalf("expected nil simpleOpts for rediss:// URI")
	}
	if !reflect.DeepEqual(uniOpts.Addrs, []string{"127.0.0.1:54321"}) {
		t.Fatalf("Addrs = %v, want [127.0.0.1:54321]", uniOpts.Addrs)
	}
	if uniOpts.TLSConfig == nil {
		t.Fatalf("expected non-nil TLSConfig for rediss:// URI")
	}
	if uniOpts.TLSConfig.ServerName != "cache.example.com" {
		t.Fatalf("TLSConfig.ServerName = %q, want %q", uniOpts.TLSConfig.ServerName, "cache.example.com")
	}
	if uniOpts.Username != "alice" || uniOpts.Password != "secret" || uniOpts.DB != 2 {
		t.Fatalf("got Username=%q Password=%q DB=%d, want alice/secret/2", uniOpts.Username, uniOpts.Password, uniOpts.DB)
	}
}

func TestSessionManager_RedisUnixURI(t *testing.T) {
	cfg := store.ConnectionConfig{
		Driver:       "redis",
		Host:         "unix:///var/run/redis/redis.sock",
		Username:     "bob",
		Password:     "pw",
		DatabaseName: "3",
	}

	uniOpts, simpleOpts, err := buildRedisConnectionSpec(cfg, "", 0)
	if err != nil {
		t.Fatalf("buildRedisConnectionSpec: %v", err)
	}
	if uniOpts != nil {
		t.Fatalf("expected nil uniOpts for unix:// URI")
	}
	if simpleOpts == nil {
		t.Fatalf("expected non-nil simpleOpts for unix:// URI")
	}
	if simpleOpts.Network != "unix" || simpleOpts.Addr != "/var/run/redis/redis.sock" {
		t.Fatalf("got Network=%q Addr=%q, want unix /var/run/redis/redis.sock", simpleOpts.Network, simpleOpts.Addr)
	}
	if simpleOpts.Username != "bob" || simpleOpts.Password != "pw" || simpleOpts.DB != 3 {
		t.Fatalf("got Username=%q Password=%q DB=%d, want bob/pw/3", simpleOpts.Username, simpleOpts.Password, simpleOpts.DB)
	}
}

func TestSessionManager_RedisClusterAndSentinel(t *testing.T) {
	clusterCfg := store.ConnectionConfig{
		Driver:       "redis",
		Host:         "node1:6379",
		DatabaseName: "4",
		OptionsJSON:  `{"mode":"cluster","addrs":["node1:6379","node2:6379","node3:6379"]}`,
	}
	uniOpts, simpleOpts, err := buildRedisConnectionSpec(clusterCfg, "node1", 6379)
	if err != nil {
		t.Fatalf("cluster buildRedisConnectionSpec: %v", err)
	}
	if simpleOpts != nil {
		t.Fatalf("expected nil simpleOpts for cluster")
	}
	if !uniOpts.IsClusterMode {
		t.Fatalf("expected IsClusterMode=true")
	}
	if uniOpts.DB != 0 {
		t.Fatalf("expected cluster DB=0, got %d", uniOpts.DB)
	}
	if !reflect.DeepEqual(uniOpts.Addrs, []string{"node1:6379", "node2:6379", "node3:6379"}) {
		t.Fatalf("cluster Addrs = %v", uniOpts.Addrs)
	}

	sentinelCfg := store.ConnectionConfig{
		Driver:       "redis",
		Host:         "sentinel1:26379",
		Password:     "redis-pass",
		DatabaseName: "db2",
		OptionsJSON:  `{"mode":"sentinel","addrs":["sentinel1:26379","sentinel2:26379"],"masterName":"mymaster","sentinelUsername":"suser","sentinelPassword":"spass"}`,
	}
	uniOpts, simpleOpts, err = buildRedisConnectionSpec(sentinelCfg, "sentinel1", 26379)
	if err != nil {
		t.Fatalf("sentinel buildRedisConnectionSpec: %v", err)
	}
	if simpleOpts != nil || uniOpts.IsClusterMode {
		t.Fatalf("unexpected simpleOpts/IsClusterMode for sentinel")
	}
	if uniOpts.MasterName != "mymaster" || uniOpts.SentinelUsername != "suser" || uniOpts.SentinelPassword != "spass" {
		t.Fatalf("unexpected sentinel options: %+v", uniOpts)
	}
	if uniOpts.DB != 2 || uniOpts.Password != "redis-pass" {
		t.Fatalf("got DB=%d Password=%q, want 2/redis-pass", uniOpts.DB, uniOpts.Password)
	}
	if !reflect.DeepEqual(uniOpts.Addrs, []string{"sentinel1:26379", "sentinel2:26379"}) {
		t.Fatalf("sentinel Addrs = %v", uniOpts.Addrs)
	}
}
