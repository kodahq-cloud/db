package main

import (
	"context"
	"embed"
	"log"
	"os"
	"runtime/debug"
	"time"

	"github.com/kodahq-cloud/db/internal/app"
	"github.com/kodahq-cloud/db/internal/config"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed frontend/public/app-icon.png
var appIcon []byte

//go:embed .env
var envFS embed.FS

func getEmbeddedEnv() []byte {
	if data, err := envFS.ReadFile(".env"); err == nil {
		return data
	}
	return nil
}

func init() {
	// Register custom events for typed JS bindings
	application.RegisterEvent[app.QueryStatusEvent]("query:status")
	application.RegisterEvent[app.SchemaSyncEvent]("schema:sync")
	application.RegisterEvent[app.ConnectionStateEvent]("connection:state")
	application.RegisterEvent[app.UpdateProgressEvent]("update:progress")
	application.RegisterEvent[app.BackupProgressEvent]("backup:progress")
	application.RegisterEvent[app.BackupProgressEvent]("restore:progress")
	application.RegisterEvent[app.ToolDownloadProgressEvent]("backup:tool-download")
	application.RegisterEvent[app.ExportProgressEvent]("export:progress")
	application.RegisterEvent[any]("mongo:changestream")
	application.RegisterEvent[any]("redis:pubsub:message")
}

func main() {
	// Tune Go runtime for desktop environments unless overridden by env vars.
	// GOMEMLIMIT enforces the soft cap so GOGC=80 avoids excessive CPU churn under load.
	if os.Getenv("GOGC") == "" {
		debug.SetGCPercent(80)
	}
	if os.Getenv("GOMEMLIMIT") == "" {
		debug.SetMemoryLimit(512 << 20) // 512 MiB soft limit
	}

	envCfg, err := config.LoadEnvConfig(".", getEmbeddedEnv())
	if err != nil {
		log.Fatalf("failed to load environment config: %v", err)
	}

	deps, err := InitializeApp(envCfg)
	if err != nil {
		log.Fatalf("failed to initialize application: %v", err)
	}
	defer deps.Close()

	var wailsApp *application.App

	wailsApp = application.New(application.Options{
		Name:        "Koda DB",
		Description: "Unified Database Studio for Cloud & Local Clusters",
		Icon:        appIcon,
		Linux: application.LinuxOptions{
			ProgramName:   "koda-db",
			ApplicationID: "cloud.kodahq.db",
		},
		Services: []application.Service{
			application.NewService(deps.Conn),
			application.NewService(deps.Schema),
			application.NewService(deps.Query),
			application.NewService(deps.Workspace),
			application.NewService(deps.Export),
			application.NewService(deps.Update),
			application.NewService(deps.Auth),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	deps.Holder.Set(wailsApp)

	syncCtx, stopSync := context.WithCancel(context.Background())
	defer stopSync()
	deps.Auth.StartAutoSync(syncCtx)
	defer deps.Auth.StopAutoSync()

	// Periodically report desktop presence for admin active/online analytics (matches koda-api & koda-term).
	go func() {
		send := func() {
			ctx, cancel := context.WithTimeout(syncCtx, 10*time.Second)
			defer cancel()
			_ = deps.Update.RecordDesktopHeartbeat(ctx)
		}
		send()
		ticker := time.NewTicker(2 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-syncCtx.Done():
				return
			case <-ticker.C:
				send()
			}
		}
	}()

	wailsApp.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Koda DB",
		Width:            1440,
		Height:           900,
		MinWidth:         1024,
		MinHeight:        640,
		StartState:       application.WindowStateMaximised,
		Frameless:        true,
		BackgroundColour: application.NewRGB(10, 15, 29), // Koda DB Dark Canvas (#0A0F1D)
		URL:              "/",
		Linux: application.LinuxWindow{
			Icon: appIcon,
		},
	})

	if err := wailsApp.Run(); err != nil {
		log.Fatal(err)
	}
}
