package services

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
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
	isDownloading    bool
	cancelDownload   context.CancelFunc
	downloadedTarget string
	lastDownloadID   string
	assetChecksums   map[string]string
}

func NewUpdateService(appGetter func() *application.App, platformClient *platform.Client) *UpdateService {
	return &UpdateService{
		appGetter:      appGetter,
		platformClient: platformClient,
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
		u.mu.Unlock()
	}

	return info, nil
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

// DownloadAndStage downloads the update asset directly in-app, emitting progress events.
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
	downloadID := u.lastDownloadID
	platformClient := u.platformClient
	u.mu.Unlock()

	if platformClient != nil && downloadID != "" {
		go func(id string) {
			trackCtx, trackCancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer trackCancel()
			_ = platformClient.TrackReleaseDownload(trackCtx, id)
		}(downloadID)
	}

	defer func() {
		u.mu.Lock()
		u.isDownloading = false
		u.mu.Unlock()
	}()

	u.emitProgress("downloading", 0, 0, 0, "")

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, downloadURL, nil)
	if err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed to create request: %w", err)
	}
	req.Header.Set("User-Agent", "Koda-DB-Desktop/"+version.CurrentVersion)
	req.Header.Set("Accept", "application/octet-stream")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed to download update: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		err := fmt.Errorf("download returned HTTP status %d", resp.StatusCode)
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", err
	}

	totalSize := resp.ContentLength
	tempDir := os.TempDir()
	cleanName := filepath.Base(assetFileName)
	if cleanName == "" || cleanName == "." || cleanName == "/" {
		cleanName = "koda-db-update"
	}
	destPath := filepath.Join(tempDir, cleanName)

	file, err := os.OpenFile(destPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0755)
	if err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed to create file on disk: %w", err)
	}
	defer file.Close()

	pw := &progressTrackingWriter{
		total:        totalSize,
		lastEmitTime: time.Now(),
		onEmitProgress: func(downloaded, total int64, pct float64) {
			u.emitProgress("downloading", downloaded, total, pct, "")
		},
	}

	hasher := sha256.New()
	_, err = io.Copy(io.MultiWriter(file, hasher), io.TeeReader(resp.Body, pw))
	if err != nil {
		_ = os.Remove(destPath)
		u.emitProgress("error", 0, 0, 0, err.Error())
		return "", fmt.Errorf("failed writing downloaded asset: %w", err)
	}

	u.mu.Lock()
	expectedHash := u.assetChecksums[cleanName]
	u.mu.Unlock()
	if expectedHash != "" {
		actualHash := strings.ToLower(hex.EncodeToString(hasher.Sum(nil)))
		if actualHash != expectedHash {
			_ = file.Close()
			_ = os.Remove(destPath)
			verifyErr := fmt.Errorf("SHA256 checksum mismatch for %s (expected %s, got %s)", cleanName, expectedHash, actualHash)
			u.emitProgress("error", 0, 0, 0, verifyErr.Error())
			return "", verifyErr
		}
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

	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		// Windows: Launch NSIS installer in the background
		// We launch without waiting so Koda DB can quit cleanly
		cmd = exec.Command(targetPath)
	case "darwin":
		if strings.HasSuffix(strings.ToLower(targetPath), ".dmg") {
			cmd = exec.Command("open", targetPath)
		} else {
			cmd = exec.Command("open", "-R", targetPath)
		}
	default:
		// Linux: Open with default installer (e.g. software center, gdebi, or xdg-open)
		cmd = exec.Command("xdg-open", targetPath)
	}

	if err := cmd.Start(); err != nil {
		u.emitProgress("error", 0, 0, 0, err.Error())
		return fmt.Errorf("failed to launch installer: %w", err)
	}

	// Quit the current app instance smoothly on Windows so the installer can replace files without file locks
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
