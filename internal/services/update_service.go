package services

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/kodahq-cloud/db/internal/app"
	"github.com/kodahq-cloud/db/internal/platform"
	"github.com/kodahq-cloud/db/internal/version"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type UpdateInfo struct {
	HasUpdate      bool   `json:"hasUpdate"`
	CurrentVersion string `json:"currentVersion"`
	LatestVersion  string `json:"latestVersion"`
	ReleaseTitle   string `json:"releaseTitle"`
	ReleaseNotes   string `json:"releaseNotes"`
	DownloadID     string `json:"downloadId"`
	DownloadURL    string `json:"downloadUrl"`
	AssetFileName  string `json:"assetFileName"`
	AssetSize      int64  `json:"assetSize"`
	ChecksumSHA256 string `json:"checksumSha256"`
	PublishedAt    string `json:"publishedAt"`
	PlatformOS     string `json:"platformOS"`
	PlatformArch   string `json:"platformArch"`
}

type UpdateService struct {
	appGetter      func() *application.App
	platformClient *platform.Client

	mu               sync.Mutex
	clientIDOnce     sync.Once
	clientID         string
	httpClient       *http.Client
	isDownloading    bool
	cancelDownload   context.CancelFunc
	downloadedTarget string
	lastDownloadID   string
	assetChecksums   map[string]string
	verifiedUpdate   *UpdateInfo
}

func NewUpdateService(appGetter func() *application.App, platformClient *platform.Client) *UpdateService {
	return &UpdateService{
		appGetter:      appGetter,
		platformClient: platformClient,
		httpClient: &http.Client{
			Timeout: 15 * time.Minute,
		},
		assetChecksums: make(map[string]string),
	}
}

func detectRuntimeTarget() (platformName, arch, pkgType string) {
	switch runtime.GOOS {
	case "windows":
		platformName = "windows"
		pkgType = "exe"
	case "darwin":
		platformName = "macos"
		pkgType = "dmg"
	default:
		platformName = "linux"
		if os.Getenv("APPIMAGE") != "" {
			pkgType = "appimage"
		} else if _, err := os.Stat("/etc/debian_version"); err == nil {
			pkgType = "deb"
		} else {
			pkgType = "appimage"
		}
	}

	switch runtime.GOARCH {
	case "amd64":
		arch = "x64"
	case "arm64":
		arch = "arm64"
	default:
		arch = runtime.GOARCH
	}

	return platformName, arch, pkgType
}

func (u *UpdateService) CheckForUpdate() (*UpdateInfo, error) {
	if u.platformClient == nil {
		return nil, fmt.Errorf("platform gRPC client is not initialized")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	targetPlatform, targetArch, pkgType := detectRuntimeTarget()
	res, err := u.platformClient.CheckUpdate(ctx, "db", version.CurrentVersion, targetPlatform, targetArch, pkgType)
	if err != nil {
		return nil, fmt.Errorf("failed to check for updates: %w", err)
	}

	info := &UpdateInfo{
		HasUpdate:      res.GetUpdateAvailable(),
		CurrentVersion: version.CurrentVersion,
		LatestVersion:  res.GetLatestVersion(),
		ReleaseTitle:   res.GetTitle(),
		ReleaseNotes:   res.GetChangelog(),
		PublishedAt:    res.GetReleasedAt(),
		PlatformOS:     targetPlatform,
		PlatformArch:   targetArch,
	}

	if dl := res.GetDownload(); dl != nil {
		info.DownloadID = dl.GetId()
		info.DownloadURL = dl.GetDownloadUrl()
		info.AssetFileName = dl.GetFileName()
		info.AssetSize = dl.GetFileSizeBytes()
		info.ChecksumSHA256 = dl.GetChecksumSha256()

		u.mu.Lock()
		u.lastDownloadID = dl.GetId()
		if cleanName := filepath.Base(strings.TrimSpace(dl.GetFileName())); cleanName != "" && dl.GetChecksumSha256() != "" {
			if u.assetChecksums == nil {
				u.assetChecksums = make(map[string]string)
			}
			u.assetChecksums[cleanName] = strings.ToLower(strings.TrimSpace(dl.GetChecksumSha256()))
		}
		if info.HasUpdate {
			copied := *info
			u.verifiedUpdate = &copied
		}
		u.mu.Unlock()
	}

	return info, nil
}

func (u *UpdateService) resolveVerifiedUpdate(ctx context.Context) (*UpdateInfo, error) {
	u.mu.Lock()
	cached := u.verifiedUpdate
	u.mu.Unlock()
	if cached != nil && cached.HasUpdate {
		copied := *cached
		return &copied, nil
	}

	if u.platformClient == nil {
		return nil, errors.New("platform gRPC client is not initialized")
	}

	targetPlatform, targetArch, pkgType := detectRuntimeTarget()
	res, err := u.platformClient.CheckUpdate(ctx, "db", version.CurrentVersion, targetPlatform, targetArch, pkgType)
	if err != nil {
		return nil, fmt.Errorf("failed to verify update metadata with release server: %w", err)
	}
	if res == nil || !res.GetUpdateAvailable() || res.GetDownload() == nil {
		return nil, errors.New("no verified update is available from release server")
	}

	dl := res.GetDownload()
	verified := &UpdateInfo{
		HasUpdate:      true,
		CurrentVersion: version.CurrentVersion,
		LatestVersion:  res.GetLatestVersion(),
		ReleaseTitle:   res.GetTitle(),
		ReleaseNotes:   res.GetChangelog(),
		DownloadID:     dl.GetId(),
		DownloadURL:    dl.GetDownloadUrl(),
		AssetFileName:  dl.GetFileName(),
		AssetSize:      dl.GetFileSizeBytes(),
		ChecksumSHA256: dl.GetChecksumSha256(),
		PublishedAt:    res.GetReleasedAt(),
		PlatformOS:     targetPlatform,
		PlatformArch:   targetArch,
	}

	u.mu.Lock()
	copied := *verified
	u.verifiedUpdate = &copied
	u.lastDownloadID = verified.DownloadID
	u.mu.Unlock()
	return verified, nil
}

func validateDownloadURL(rawURL string) error {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Host == "" {
		return errors.New("invalid update download URL")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme == "https" {
		return nil
	}
	if scheme == "http" {
		host := parsed.Hostname()
		if host == "localhost" {
			return nil
		}
		if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
			return nil
		}
	}
	return errors.New("update download URL must use https")
}

func isValidSHA256Hex(s string) bool {
	if len(s) != 64 {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

func sanitizeFilePart(s string) string {
	s = strings.ReplaceAll(s, "/", "_")
	s = strings.ReplaceAll(s, "\\", "_")
	s = strings.ReplaceAll(s, "..", "_")
	return s
}

func (u *UpdateService) OpenURL(targetURL string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", targetURL)
	case "darwin":
		cmd = exec.Command("open", targetURL)
	default:
		cmd = exec.Command("xdg-open", targetURL)
	}
	return cmd.Start()
}

func (u *UpdateService) emitProgress(status string, downloaded, total int64, percent float64, errMsg string) {
	if a := u.appGetter(); a != nil {
		a.Event.Emit("update:progress", app.UpdateProgressEvent{
			Status:     status,
			Downloaded: downloaded,
			Total:      total,
			Percent:    percent,
			Error:      errMsg,
		})
	}
}

type progressTrackingWriter struct {
	total          int64
	downloaded     int64
	lastEmitTime   time.Time
	onEmitProgress func(downloaded, total int64, percent float64)
}

func (pw *progressTrackingWriter) Write(p []byte) (int, error) {
	n := len(p)
	pw.downloaded += int64(n)
	now := time.Now()
	// Throttle event emission to every 100ms or 100% completion to avoid flooding the event loop
	if pw.onEmitProgress != nil && (now.Sub(pw.lastEmitTime) > 100*time.Millisecond || (pw.total > 0 && pw.downloaded >= pw.total)) {
		pw.lastEmitTime = now
		var pct float64
		if pw.total > 0 {
			pct = float64(pw.downloaded) / float64(pw.total) * 100
			if pct > 100 {
				pct = 100
			}
		}
		pw.onEmitProgress(pw.downloaded, pw.total, pct)
	}
	return n, nil
}

// DownloadAndStage verifies update metadata, downloads the asset into a private temp directory,
// validates its SHA-256 checksum, and emits progress events.
func (u *UpdateService) DownloadAndStage(downloadURL, assetFileName string) (string, error) {
	u.mu.Lock()
	if u.isDownloading {
		u.mu.Unlock()
		return "", fmt.Errorf("download already in progress")
	}
	ctx, cancel := context.WithCancel(context.Background())
	u.cancelDownload = cancel
	u.isDownloading = true
	u.downloadedTarget = ""
	platformClient := u.platformClient
	httpClient := u.httpClient
	u.mu.Unlock()

	if httpClient == nil {
		httpClient = &http.Client{Timeout: 15 * time.Minute}
	}

	defer func() {
		u.mu.Lock()
		u.isDownloading = false
		u.mu.Unlock()
	}()

	verified, err := u.resolveVerifiedUpdate(ctx)
	if err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", err
	}

	downloadURL = strings.TrimSpace(verified.DownloadURL)
	if downloadURL == "" {
		err := errors.New("download URL is empty")
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", err
	}
	if err := validateDownloadURL(downloadURL); err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", err
	}

	expectedHash := strings.ToLower(strings.TrimSpace(verified.ChecksumSHA256))
	if !isValidSHA256Hex(expectedHash) {
		err := errors.New("update checksum (SHA-256) is required and must be a valid 64-character hex string")
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", err
	}

	if platformClient != nil && verified.DownloadID != "" {
		go func(id string) {
			trackCtx, trackCancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer trackCancel()
			_ = platformClient.TrackReleaseDownload(trackCtx, id)
		}(verified.DownloadID)
	}

	u.emitProgress("downloading", 0, verified.AssetSize, 0, "")

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, downloadURL, nil)
	if err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed to create request: %w", err)
	}
	req.Header.Set("User-Agent", "Koda-DB-Desktop/"+version.CurrentVersion)
	req.Header.Set("Accept", "application/octet-stream")

	resp, err := httpClient.Do(req)
	if err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed to download update: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		err := fmt.Errorf("download returned HTTP status %d", resp.StatusCode)
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", err
	}

	totalSize := resp.ContentLength
	if totalSize <= 0 && verified.AssetSize > 0 {
		totalSize = verified.AssetSize
	}
	cleanName := filepath.Base(strings.TrimSpace(verified.AssetFileName))
	if cleanName == "" || cleanName == "." || cleanName == "/" {
		cleanName = "koda-db-update"
	}
	tmpDir, err := os.MkdirTemp("", "koda-db-update-*")
	if err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed to create private update directory: %w", err)
	}
	destPath := filepath.Join(tmpDir, fmt.Sprintf("koda-db-update-%s-%s", sanitizeFilePart(verified.LatestVersion), sanitizeFilePart(cleanName)))

	file, err := os.OpenFile(destPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		_ = os.RemoveAll(tmpDir)
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed to create file on disk: %w", err)
	}

	pw := &progressTrackingWriter{
		total:        totalSize,
		lastEmitTime: time.Now(),
		onEmitProgress: func(downloaded, total int64, pct float64) {
			u.emitProgress("downloading", downloaded, total, pct, "")
		},
	}

	hasher := sha256.New()
	_, err = io.Copy(io.MultiWriter(file, hasher), io.TeeReader(resp.Body, pw))
	closeErr := file.Close()
	if err != nil {
		_ = os.RemoveAll(tmpDir)
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed writing downloaded asset: %w", err)
	}
	if closeErr != nil {
		_ = os.RemoveAll(tmpDir)
		u.emitProgress("error", 0, 0, 0, closeErr.Error())
		return "", fmt.Errorf("failed closing downloaded asset: %w", closeErr)
	}

	actualHash := strings.ToLower(hex.EncodeToString(hasher.Sum(nil)))
	if !strings.EqualFold(actualHash, expectedHash) {
		_ = os.RemoveAll(tmpDir)
		verifyErr := fmt.Errorf("SHA256 checksum mismatch for %s (expected %s, got %s)", cleanName, expectedHash, actualHash)
		u.emitProgress("error", 0, 0, 0, verifyErr.Error())
		return "", verifyErr
	}

	u.mu.Lock()
	u.downloadedTarget = destPath
	u.mu.Unlock()

	u.emitProgress("completed", pw.downloaded, totalSize, 100, "")
	return destPath, nil
}

// CancelDownload cancels an in-progress download.
func (u *UpdateService) CancelDownload() {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.cancelDownload != nil {
		u.cancelDownload()
	}
	u.isDownloading = false
}

// ApplyUpdate launches the installer/package and terminates the current Koda DB process.
func (u *UpdateService) ApplyUpdate(filePath string) error {
	u.mu.Lock()
	targetPath := filePath
	if targetPath == "" {
		targetPath = u.downloadedTarget
	}
	u.mu.Unlock()

	if targetPath == "" {
		return fmt.Errorf("no downloaded update found to apply")
	}

	if _, err := os.Stat(targetPath); err != nil {
		return fmt.Errorf("update file not found at %s: %w", targetPath, err)
	}

	u.emitProgress("installing", 0, 0, 100, "")

	if err := installUpdateFile(targetPath); err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return fmt.Errorf("failed to launch installer: %w", err)
	}

	// Quit the current app instance smoothly so the installer can replace files without file locks
	go func() {
		time.Sleep(500 * time.Millisecond)
		if a := u.appGetter(); a != nil {
			a.Quit()
		} else {
			os.Exit(0)
		}
	}()

	return nil
}

// RecordDesktopHeartbeat reports desktop presence for admin active/online analytics (matches koda-api).
func (u *UpdateService) RecordDesktopHeartbeat(ctx context.Context) error {
	if u.platformClient == nil {
		return nil
	}
	return u.platformClient.RecordDesktopHeartbeat(ctx, u.getOrCreateClientID(), version.CurrentVersion, runtime.GOOS)
}

func (u *UpdateService) getOrCreateClientID() string {
	u.clientIDOnce.Do(func() {
		if configDir, err := os.UserConfigDir(); err == nil && configDir != "" {
			idPath := filepath.Join(configDir, "koda-db", "client_id")
			if data, err := os.ReadFile(idPath); err == nil {
				if existing := strings.TrimSpace(string(data)); existing != "" {
					u.clientID = existing
					return
				}
			}
			newID := generateRandomHexID()
			if err := os.MkdirAll(filepath.Dir(idPath), 0o755); err == nil {
				_ = os.WriteFile(idPath, []byte(newID), 0o600)
			}
			u.clientID = newID
			return
		}
		u.clientID = generateRandomHexID()
	})
	return u.clientID
}

func generateRandomHexID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("desktop-%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func installUpdateFile(filePath string) error {
	ext := strings.ToLower(filepath.Ext(filePath))
	pkgType := strings.TrimPrefix(ext, ".")

	switch runtime.GOOS {
	case "windows":
		if pkgType == "msi" {
			return exec.Command("msiexec", "/i", filePath).Start()
		}
		return exec.Command(filePath).Start()
	case "darwin":
		if pkgType == "dmg" {
			return installMacOSDMG(filePath)
		}
		return exec.Command("open", filePath).Start()
	case "linux":
		if appImagePath := os.Getenv("APPIMAGE"); appImagePath != "" && (pkgType == "appimage" || strings.HasSuffix(strings.ToLower(filePath), ".appimage")) {
			return replaceAndRestartAppImage(filePath, appImagePath)
		}
		if pkgType == "deb" {
			if _, err := exec.LookPath("pkexec"); err == nil {
				return exec.Command("pkexec", "dpkg", "-i", filePath).Start()
			}
		}
		return exec.Command("xdg-open", filePath).Start()
	default:
		return fmt.Errorf("unsupported operating system: %s", runtime.GOOS)
	}
}

func installMacOSDMG(dmgPath string) error {
	mountDir, err := os.MkdirTemp("", "koda-db-dmg-*")
	if err != nil {
		return exec.Command("open", dmgPath).Start()
	}
	defer os.RemoveAll(mountDir)

	if err := exec.Command("hdiutil", "attach", "-nobrowse", "-quiet", "-mountpoint", mountDir, dmgPath).Run(); err != nil {
		return exec.Command("open", dmgPath).Start()
	}
	defer func() {
		_ = exec.Command("hdiutil", "detach", "-quiet", mountDir).Run()
	}()

	entries, err := os.ReadDir(mountDir)
	if err != nil {
		return exec.Command("open", dmgPath).Start()
	}

	var appBundleName string
	for _, e := range entries {
		if e.IsDir() && strings.HasSuffix(e.Name(), ".app") {
			appBundleName = e.Name()
			break
		}
	}
	if appBundleName == "" {
		return exec.Command("open", dmgPath).Start()
	}

	srcApp := filepath.Join(mountDir, appBundleName)
	dstApp := filepath.Join("/Applications", appBundleName)
	_ = os.RemoveAll(dstApp)
	if err := exec.Command("cp", "-R", srcApp, dstApp).Run(); err != nil {
		return exec.Command("open", dmgPath).Start()
	}

	return exec.Command("open", "-n", dstApp).Start()
}

func replaceAndRestartAppImage(downloadedPath, targetAppImage string) error {
	if err := os.Chmod(downloadedPath, 0o755); err != nil {
		return fmt.Errorf("failed to mark AppImage executable: %w", err)
	}

	tmpTarget := targetAppImage + ".new"
	src, err := os.Open(downloadedPath)
	if err != nil {
		return err
	}
	dst, err := os.OpenFile(tmpTarget, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		src.Close()
		return err
	}
	_, copyErr := io.Copy(dst, src)
	src.Close()
	dst.Close()
	if copyErr != nil {
		_ = os.Remove(tmpTarget)
		return copyErr
	}

	if err := os.Rename(tmpTarget, targetAppImage); err != nil {
		_ = os.Remove(tmpTarget)
		return err
	}

	return exec.Command(targetAppImage).Start()
}
