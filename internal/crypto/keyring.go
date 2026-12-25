package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/kodahq-cloud/db/internal/config"
	"github.com/zalando/go-keyring"
)

const serviceName = "koda-db"

var (
	masterKeyMu    sync.Mutex
	cachedVaultKey []byte
)

const vaultMasterKeyringKey = "vault_master_key"

func SaveSecret(key, secret string) error {
	// Try OS Keyring first
	err := keyring.Set(serviceName, key, secret)
	if err == nil {
		return nil
	}
	// Fallback to local encrypted file
	return saveFallbackSecret(key, secret)
}

func GetSecret(key string) (string, error) {
	secret, err := keyring.Get(serviceName, key)
	if err == nil {
		return secret, nil
	}
	return getFallbackSecret(key)
}

func DeleteSecret(key string) error {
	_ = keyring.Delete(serviceName, key)
	return deleteFallbackSecret(key)
}

// getMasterKey returns the 32-byte AES-256 master key for internal vault encryption.
// Resolution order:
// 1. In-memory cache (avoids repeated keyring/disk hits during bulk scans)
// 2. OS Keychain (when available)
// 3. Existing local `.vault.key` file (backward compatibility with pre-existing vaults)
// 4. Newly generated CSPRNG 32-byte key saved to OS Keychain (or `.vault.key` 0600 fallback)
func getMasterKey() ([]byte, error) {
	masterKeyMu.Lock()
	defer masterKeyMu.Unlock()

	if len(cachedVaultKey) == 32 {
		out := make([]byte, 32)
		copy(out, cachedVaultKey)
		return out, nil
	}

	// Check OS Keychain first.
	if encoded, err := keyring.Get(serviceName, vaultMasterKeyringKey); err == nil && strings.TrimSpace(encoded) != "" {
		if decoded, decErr := base64.StdEncoding.DecodeString(strings.TrimSpace(encoded)); decErr == nil && len(decoded) == 32 {
			cachedVaultKey = decoded
			out := make([]byte, 32)
			copy(out, cachedVaultKey)
			return out, nil
		}
	}

	dir, err := config.GetConfigDir()
	if err != nil {
		return nil, err
	}
	keyPath := filepath.Join(dir, ".vault.key")
	if data, err := os.ReadFile(keyPath); err == nil && len(data) == 32 {
		cachedVaultKey = data
		out := make([]byte, 32)
		copy(out, cachedVaultKey)
		return out, nil
	}

	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}
	if err := keyring.Set(serviceName, vaultMasterKeyringKey, base64.StdEncoding.EncodeToString(key)); err != nil {
		if wErr := os.WriteFile(keyPath, key, 0600); wErr != nil {
			return nil, wErr
		}
	}
	cachedVaultKey = key
	out := make([]byte, 32)
	copy(out, cachedVaultKey)
	return out, nil
}

// ResetMasterKeyCache clears the in-memory vault master key cache (useful for tests).
func ResetMasterKeyCache() {
	masterKeyMu.Lock()
	cachedVaultKey = nil
	masterKeyMu.Unlock()
}

const vaultEncPrefix = "v1:"

// EncryptVaultValue encrypts a vault entry value with AES-256-GCM using the local master key.
// The optional aad binds the ciphertext to its logical key path (e.g. connectionID:db:key).
func EncryptVaultValue(plaintext, aad string) (string, error) {
	masterKey, err := getMasterKey()
	if err != nil {
		return "", err
	}
	return EncryptVaultValueWithKey(masterKey, plaintext, aad)
}

// DecryptVaultValue decrypts a vault entry value encrypted by EncryptVaultValue.
func DecryptVaultValue(encoded, aad string) (string, error) {
	masterKey, err := getMasterKey()
	if err != nil {
		return "", err
	}
	return DecryptVaultValueWithKey(masterKey, encoded, aad)
}

// EncryptVaultValueWithKey encrypts plaintext with AES-256-GCM using the provided 32-byte key and AAD.
func EncryptVaultValueWithKey(key []byte, plaintext, aad string) (string, error) {
	if len(key) != 32 {
		return "", errors.New("vault encryption key must be 32 bytes")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	var aadBytes []byte
	if aad != "" {
		aadBytes = []byte(aad)
	}
	ct := gcm.Seal(nonce, nonce, []byte(plaintext), aadBytes)
	return vaultEncPrefix + base64.StdEncoding.EncodeToString(ct), nil
}

// DecryptVaultValueWithKey decrypts a versioned AES-256-GCM vault ciphertext using the provided 32-byte key and AAD.
func DecryptVaultValueWithKey(key []byte, encoded, aad string) (string, error) {
	if len(key) != 32 {
		return "", errors.New("vault encryption key must be 32 bytes")
	}
	raw := strings.TrimPrefix(encoded, vaultEncPrefix)
	ct, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonceSize := gcm.NonceSize()
	if len(ct) < nonceSize {
		return "", errors.New("ciphertext too short")
	}
	var aadBytes []byte
	if aad != "" {
		aadBytes = []byte(aad)
	}
	nonce, ciphertext := ct[:nonceSize], ct[nonceSize:]
	pt, err := gcm.Open(nil, nonce, ciphertext, aadBytes)
	if err != nil {
		return "", err
	}
	return string(pt), nil
}

func saveFallbackSecret(key, secret string) error {
	masterKey, err := getMasterKey()
	if err != nil {
		return err
	}
	block, err := aes.NewCipher(masterKey)
	if err != nil {
		return err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return err
	}
	cipherText := gcm.Seal(nonce, nonce, []byte(secret), nil)
	encoded := base64.StdEncoding.EncodeToString(cipherText)

	dir, err := config.GetConfigDir()
	if err != nil {
		return err
	}
	vaultDir := filepath.Join(dir, "vault")
	_ = os.MkdirAll(vaultDir, 0700)
	return os.WriteFile(filepath.Join(vaultDir, safeVaultFilename(key)), []byte(encoded), 0600)
}

func safeVaultFilename(key string) string {
	r := strings.NewReplacer(":", "_", "/", "_", "\\", "_", "*", "_", "?", "_", "\"", "_", "<", "_", ">", "_", "|", "_")
	return r.Replace(key) + ".enc"
}

func getFallbackSecret(key string) (string, error) {
	dir, err := config.GetConfigDir()
	if err != nil {
		return "", err
	}
	path := filepath.Join(dir, "vault", safeVaultFilename(key))
	data, err := os.ReadFile(path)
	if err != nil {
		// Backward compatibility with legacy unescaped vault filenames on POSIX systems.
		data, err = os.ReadFile(filepath.Join(dir, "vault", key+".enc"))
		if err != nil {
			return "", err
		}
	}
	cipherText, err := base64.StdEncoding.DecodeString(string(data))
	if err != nil {
		return "", err
	}
	masterKey, err := getMasterKey()
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(masterKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonceSize := gcm.NonceSize()
	if len(cipherText) < nonceSize {
		return "", errors.New("ciphertext too short")
	}
	nonce, cipherText := cipherText[:nonceSize], cipherText[nonceSize:]
	plainText, err := gcm.Open(nil, nonce, cipherText, nil)
	if err != nil {
		return "", err
	}
	return string(plainText), nil
}

func deleteFallbackSecret(key string) error {
	dir, err := config.GetConfigDir()
	if err != nil {
		return err
	}
	err1 := os.Remove(filepath.Join(dir, "vault", safeVaultFilename(key)))
	err2 := os.Remove(filepath.Join(dir, "vault", key+".enc"))
	if err1 != nil && !os.IsNotExist(err1) {
		return err1
	}
	if err2 != nil && !os.IsNotExist(err2) {
		return err2
	}
	return nil
}

