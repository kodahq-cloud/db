package main

import (
	"github.com/kodahq-cloud/db/internal/manager"
	"github.com/kodahq-cloud/db/internal/platform"
	"github.com/kodahq-cloud/db/internal/services"
	"github.com/kodahq-cloud/db/internal/store"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// AppHolder breaks the construction cycle between services (which need the
// Wails app to emit events) and the Wails app (which needs the services).
type AppHolder struct {
	app *application.App
}

func (h *AppHolder) Set(app *application.App) { h.app = app }

// Getter returns the lazy accessor passed to services as appGetter.
func (h *AppHolder) Getter() func() *application.App {
	return func() *application.App { return h.app }
}

func NewAppHolder() *AppHolder { return &AppHolder{} }

func ProvideAppGetter(h *AppHolder) func() *application.App { return h.Getter() }

// App aggregates every long-lived dependency built by Wire.
type App struct {
	Holder         *AppHolder
	PlatformClient *platform.Client
	Store          *store.LocalStore
	SessionMgr     *manager.SessionManager
	Conn           *services.ConnectionService
	Schema         *services.SchemaService
	Query          *services.QueryService
	Workspace      *services.WorkspaceService
	Export         *services.ExportService
	Update         *services.UpdateService
	Auth           *services.AuthService
}

func NewApp(
	holder *AppHolder,
	platformClient *platform.Client,
	localStore *store.LocalStore,
	sessionMgr *manager.SessionManager,
	conn *services.ConnectionService,
	schema *services.SchemaService,
	query *services.QueryService,
	workspace *services.WorkspaceService,
	export *services.ExportService,
	update *services.UpdateService,
	auth *services.AuthService,
) *App {
	conn.SetOnDisconnect(func(connectionID string) {
		query.CleanupConnectionTransactions(connectionID)
		schema.CleanupConnectionStreams(connectionID)
	})
	conn.SetPlanChecker(auth)
	conn.SetOnChange(auth.ScheduleAutoSync)
	return &App{
		Holder: holder, PlatformClient: platformClient, Store: localStore, SessionMgr: sessionMgr,
		Conn: conn, Schema: schema, Query: query,
		Workspace: workspace, Export: export, Update: update, Auth: auth,
	}
}

// Close releases resources in reverse order of creation.
func (a *App) Close() {
	a.SessionMgr.CloseAll()
	_ = a.Store.Close()
	if a.PlatformClient != nil {
		_ = a.PlatformClient.Close()
	}
}
