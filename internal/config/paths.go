package config

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
)

func sanitizeUserKey(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return ""
	}
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' || r == '.' {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	return b.String()
}

func GetConfigDir() (string, error) {
	if env := os.Getenv("KODA_DB_CONFIG_DIR"); env != "" {
		if err := os.MkdirAll(env, 0755); err != nil {
			return "", err
		}
		return env, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(home, ".koda-db")
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	return dir, nil
}

// GetUsersDir returns ~/.koda-db/users (matching koda-api layout).
func GetUsersDir() (string, error) {
	dir, err := GetConfigDir()
	if err != nil {
		return "", err
	}
	usersDir := filepath.Join(dir, "users")
	if err := os.MkdirAll(usersDir, 0755); err != nil {
		return "", err
	}
	return usersDir, nil
}

// GetUserDBPath returns ~/.koda-db/users/<user>/app.db.
// Returns an error when userKey is empty because login is required.
func GetUserDBPath(userKey string) (string, error) {
	key := sanitizeUserKey(userKey)
	if key == "" {
		return "", errors.New("user key is required (login required)")
	}
	usersDir, err := GetUsersDir()
	if err != nil {
		return "", err
	}
	userDir := filepath.Join(usersDir, key)
	if err := os.MkdirAll(userDir, 0755); err != nil {
		return "", err
	}
	return filepath.Join(userDir, "app.db"), nil
}

// GetDBPath returns ~/.koda-db/users/default/app.db (consistent with koda-api).
func GetDBPath() (string, error) {
	return GetUserDBPath("default")
}

func GetToolsDir() (string, error) {
	dir, err := GetConfigDir()
	if err != nil {
		return "", err
	}
	toolsDir := filepath.Join(dir, "tools")
	if err := os.MkdirAll(toolsDir, 0755); err != nil {
		return "", err
	}
	return toolsDir, nil
}
