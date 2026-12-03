package config

import (
	"os"
	"path/filepath"
)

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

func GetDBPath() (string, error) {
	dir, err := GetConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "koda_db_meta.db"), nil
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


