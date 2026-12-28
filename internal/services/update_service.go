package services

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/kodahq-cloud/core/mobile"
	"github.com/kodahq-cloud/core/updater"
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

func (u *UpdateService) CheckForUpdate() (*UpdateInfo, error) {
	if u.platformClient == nil {
		return nil, fmt.Errorf("platform gRPC client is not initialized")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	targetPlatform, targetArch, pkgType := updater.DetectRuntimeTarget()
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

func (u *UpdateService) resolveVerifiedUpdate(ctx context.Context, requestedVersion string) (*UpdateInfo, error) {
	u.mu.Lock()
	cached := u.verifiedUpdate
	u.mu.Unlock()
	if cached != nil && cached.HasUpdate && (requestedVersion == "" || cached.LatestVersion == requestedVersion) {
		copied := *cached
		return &copied, nil
	}

	if u.platformClient == nil {
		return nil, errors.New("platform gRPC client is not initialized")
	}

	targetPlatform, targetArch, pkgType := updater.DetectRuntimeTarget()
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

func (u *UpdateService) OpenURL(targetURL string) error {
	return mobile.OpenURL(targetURL)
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

// DownloadAndStage verifies update metadata, downloads the asset into a private temp directory,
// validates its SHA-256 checksum, and emits progress events.
// On mobile platforms it opens the download URL in the system browser.
func (u *UpdateService) DownloadAndStage(info UpdateInfo) (string, error) {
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

	defer func() {
		cancel()
		u.mu.Lock()
		u.isDownloading = false
		u.cancelDownload = nil
		u.mu.Unlock()
	}()

	verified, err := u.resolveVerifiedUpdate(ctx, strings.TrimSpace(info.LatestVersion))
	if err != nil {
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

	if mobile.IsMobile() {
		if err := mobile.OpenURL(verified.DownloadURL); err != nil {
			u.emitProgress("error", 0, 0, 0, err.Error())
			return "", err
		}
		u.emitProgress("completed", 0, 0, 100, "")
		return verified.DownloadURL, nil
	}

	destPath, err := updater.DownloadAndStage(ctx, httpClient, updater.StageRequest{
		AppDirName:     "koda-db",
		LatestVersion:  verified.LatestVersion,
		DownloadURL:    verified.DownloadURL,
		AssetFileName:  verified.AssetFileName,
		ExpectedSize:   verified.AssetSize,
		ExpectedSHA256: verified.ChecksumSHA256,
		UserAgent:      "Koda-DB-Desktop/" + version.CurrentVersion,
	}, func(p updater.Progress) {
		u.emitProgress(p.Status, p.Downloaded, p.Total, p.Percent, p.Error)
	})
	if err != nil {
		return "", err
	}

	u.mu.Lock()
	u.downloadedTarget = destPath
	u.mu.Unlock()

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
	if mobile.IsMobile() {
		return nil
	}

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

	if err := updater.InstallUpdateFile(targetPath, "", "koda-db"); err != nil {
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

// DownloadAndInstallUpdate runs the standardized 2-step flow (DownloadAndStage + ApplyUpdate).
func (u *UpdateService) DownloadAndInstallUpdate(info UpdateInfo) error {
	destPath, err := u.DownloadAndStage(info)
	if err != nil {
		return err
	}
	if mobile.IsMobile() {
		return nil
	}
	return u.ApplyUpdate(destPath)
}

// RecordDesktopHeartbeat reports desktop presence for admin active/online analytics.
func (u *UpdateService) RecordDesktopHeartbeat(ctx context.Context) error {
	if u.platformClient == nil {
		return nil
	}
	return u.platformClient.RecordDesktopHeartbeat(ctx, u.getOrCreateClientID(), version.CurrentVersion, runtime.GOOS)
}

func (u *UpdateService) getOrCreateClientID() string {
	u.clientIDOnce.Do(func() {
		u.clientID = updater.GetOrCreateClientID("koda-db")
	})
	return u.clientID
}
