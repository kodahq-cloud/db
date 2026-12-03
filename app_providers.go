package main

import (
	"koda-db/internal/manager"
	"koda-db/internal/services"
	"koda-db/internal/store"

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
	Holder     *AppHolder
	Store      *store.LocalStore
	SessionMgr *manager.SessionManager
	Conn       *services.ConnectionService
	Schema     *services.SchemaService
	Query      *services.QueryService
	Workspace  *services.WorkspaceService
	Export     *services.ExportService
	Update     *services.UpdateService
}

func NewApp(
	holder *AppHolder,
	localStore *store.LocalStore,
	sessionMgr *manager.SessionManager,
	conn *services.ConnectionService,
	schema *services.SchemaService,
	query *services.QueryService,
	workspace *services.WorkspaceService,
	export *services.ExportService,
	update *services.UpdateService,
) *App {
	conn.SetOnDisconnect(func(connectionID string) {
		query.CleanupConnectionTransactions(connectionID)
		schema.CleanupConnectionStreams(connectionID)
	})
	return &App{
		Holder: holder, Store: localStore, SessionMgr: sessionMgr,
		Conn: conn, Schema: schema, Query: query,
		Workspace: workspace, Export: export, Update: update,
	}
}

// Close releases resources in reverse order of creation.
func (a *App) Close() {
	a.SessionMgr.CloseAll()
	_ = a.Store.Close()
}
