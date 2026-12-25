package services

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/kodahq-cloud/db/internal/app"
	"github.com/kodahq-cloud/db/internal/crypto"
	"github.com/kodahq-cloud/db/internal/manager"
	"github.com/kodahq-cloud/db/internal/store"
	"github.com/kodahq-cloud/db/internal/tunnel"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const connectionOpTimeout = 10 * time.Second

type PlanChecker interface {
	IsProActive() bool
}

type ConnectionService struct {
	store        *store.LocalStore
	sessions     *manager.SessionManager
	appGetter    func() *application.App
	onDisconnect func(connectionID string)
	onChange     func()
	planChecker  PlanChecker
}

func NewConnectionService(s *store.LocalStore, sm *manager.SessionManager, appGetter func() *application.App) *ConnectionService {
	return &ConnectionService{
		store:     s,
		sessions:  sm,
		appGetter: appGetter,
	}
}

//wails:ignore
func (s *ConnectionService) SetOnDisconnect(fn func(connectionID string)) {
	s.onDisconnect = fn
}

//wails:ignore
func (s *ConnectionService) SetPlanChecker(pc PlanChecker) {
	s.planChecker = pc
}

//wails:ignore
func (s *ConnectionService) SetOnChange(fn func()) {
	s.onChange = fn
	if s.sessions != nil {
		s.sessions.SetOnChange(fn)
	}
}

func (s *ConnectionService) notifyChange() {
	if s.onChange != nil {
		s.onChange()
	}
}

// IsFreeDriver returns true if the database driver is available on the Free tier.
func IsFreeDriver(driver string) bool {
	switch strings.ToLower(strings.TrimSpace(driver)) {
	case "mysql", "mariadb", "sqlite":
		return true
	default:
		return false
	}
}

func (s *ConnectionService) ensureDriverAllowed(driver string) error {
	if IsFreeDriver(driver) {
		return nil
	}
	if s.planChecker != nil && !s.planChecker.IsProActive() {
		return fmt.Errorf("%s connections require Koda Pro. Free tier supports MySQL, MariaDB, and SQLite", strings.ToUpper(strings.TrimSpace(driver)))
	}
	return nil
}

func (s *ConnectionService) ListConnections() ([]store.ConnectionConfig, error) {
	return s.store.ListConnections(context.Background())
}

func (s *ConnectionService) ListFolders() ([]store.ConnectionFolder, error) {
	return s.store.ListFolders(context.Background())
}

func (s *ConnectionService) SaveFolder(folder store.ConnectionFolder) (string, error) {
	id, err := s.store.SaveFolder(context.Background(), folder)
	if err == nil {
		s.notifyChange()
	}
	return id, err
}

func (s *ConnectionService) DeleteFolder(id string) error {
	err := s.store.DeleteFolder(context.Background(), id)
	if err == nil {
		s.notifyChange()
	}
	return err
}

func (s *ConnectionService) MoveConnectionToFolder(connectionID string, folderID *string) error {
	err := s.store.MoveConnectionToFolder(context.Background(), connectionID, folderID)
	if err == nil {
		s.notifyChange()
	}
	return err
}

func (s *ConnectionService) UpdateConnectionsLayout(items []store.ConnectionLayoutUpdate) error {
	err := s.store.UpdateConnectionsLayout(context.Background(), items)
	if err == nil {
		s.notifyChange()
	}
	return err
}

func (s *ConnectionService) UpdateFoldersOrder(folderIDs []string) error {
	err := s.store.UpdateFoldersOrder(context.Background(), folderIDs)
	if err == nil {
		s.notifyChange()
	}
	return err
}

func (s *ConnectionService) GetConnection(id string) (*store.ConnectionConfig, error) {
	return s.store.GetConnection(context.Background(), id)
}

func embedAndEncryptSSHKey(cfg *store.ConnectionConfig) error {
	raw := strings.TrimSpace(cfg.SSHKeyPath)
	if raw == "" || strings.HasPrefix(raw, "enc:") {
		cfg.SSHKeyPath = raw
		return nil
	}
	var keyContent string
	if strings.Contains(raw, "-----BEGIN ") {
		keyContent = raw
	} else {
		path := raw
		if strings.HasPrefix(path, "~/") {
			if home, err := os.UserHomeDir(); err == nil {
				path = filepath.Join(home, path[2:])
			}
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return fmt.Errorf("failed to read ssh private key file: %w", err)
		}
		keyContent = string(data)
	}
	if strings.TrimSpace(keyContent) == "" {
		return errors.New("ssh private key file is empty")
	}
	enc, err := crypto.EncryptVaultValue(keyContent, "ssh-key")
	if err != nil {
		return fmt.Errorf("failed to encrypt ssh private key: %w", err)
	}
	cfg.SSHKeyPath = "enc:" + enc
	return nil
}

func (s *ConnectionService) ImportSSHKey(rawPath string) (string, error) {
	tmp := store.ConnectionConfig{SSHKeyPath: rawPath}
	if err := embedAndEncryptSSHKey(&tmp); err != nil {
		return "", err
	}
	if tmp.SSHKeyPath == "" {
		return "", errors.New("ssh private key path is required")
	}
	return tmp.SSHKeyPath, nil
}

func (s *ConnectionService) SaveConnection(cfg store.ConnectionConfig) (string, error) {
	if err := s.ensureDriverAllowed(cfg.Driver); err != nil {
		return "", err
	}
	if cfg.SSHEnabled && strings.EqualFold(strings.TrimSpace(cfg.SSHAuthType), "key") && strings.TrimSpace(cfg.SSHKeyPath) != "" {
		if err := embedAndEncryptSSHKey(&cfg); err != nil {
			return "", err
		}
	}
	if cfg.ID != "" {
		if s.onDisconnect != nil {
			s.onDisconnect(cfg.ID)
		}
		s.sessions.Disconnect(cfg.ID)
	}
	id, err := s.store.SaveConnection(context.Background(), cfg)
	if err != nil {
		return "", err
	}
	s.notifyChange()
	return id, nil
}

func (s *ConnectionService) DeleteConnection(id string) error {
	if s.onDisconnect != nil {
		s.onDisconnect(id)
	}
	s.sessions.Disconnect(id)
	err := s.store.DeleteConnection(context.Background(), id)
	if err == nil {
		s.notifyChange()
	}
	return err
}

func (s *ConnectionService) TestConnection(cfg store.ConnectionConfig) (string, error) {
	if err := s.ensureDriverAllowed(cfg.Driver); err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), connectionOpTimeout)
	defer cancel()

	ver, err := s.sessions.TestConnectionInfo(ctx, cfg)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return "", fmt.Errorf("connection timed out after %s: %w", connectionOpTimeout, err)
		}
		return "", err
	}
	if ver != "" {
		return fmt.Sprintf("Connection successful! (%s v%s)", strings.ToUpper(cfg.Driver), ver), nil
	}
	return "Connection successful!", nil
}

func (s *ConnectionService) ResetSSHHostKey(host string, port int) error {
	return tunnel.RemoveKnownHost(host, port)
}

func (s *ConnectionService) Connect(id string) (string, error) {
	if cfg, err := s.store.GetConnection(context.Background(), id); err == nil && cfg != nil {
		if err := s.ensureDriverAllowed(cfg.Driver); err != nil {
			s.emitState(id, "error", err.Error())
			return "", err
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), connectionOpTimeout)
	defer cancel()

	_, err := s.sessions.GetOrConnect(ctx, id)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
			err = fmt.Errorf("connection timed out after %s: %w", connectionOpTimeout, err)
		}
		s.emitState(id, "error", err.Error())
		return "", err
	}
	s.emitState(id, "connected", "")
	return "Connected", nil
}

func (s *ConnectionService) Disconnect(id string) error {
	if s.onDisconnect != nil {
		s.onDisconnect(id)
	}
	s.sessions.Disconnect(id)
	s.emitState(id, "disconnected", "")
	return nil
}

func (s *ConnectionService) emitState(id, status, errMsg string) {
	if a := s.appGetter(); a != nil {
		a.Event.Emit("connection:state", app.ConnectionStateEvent{
			ConnectionID: id,
			Status:       status,
			Error:        errMsg,
		})
	}
}
