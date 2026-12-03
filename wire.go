//go:build wireinject
// +build wireinject

package main

import (
	"koda-db/internal/manager"
	"koda-db/internal/services"
	"koda-db/internal/store"

	"github.com/google/wire"
)

// InitializeApp constructs the application dependency graph using Google Wire.
// Run `make wire` after changing providers.
func InitializeApp() (*App, error) {
	wire.Build(
		store.NewLocalStore,
		manager.NewSessionManager,
		NewAppHolder,
		ProvideAppGetter,
		services.NewConnectionService,
		services.NewSchemaService,
		services.NewQueryService,
		services.NewWorkspaceService,
		services.NewExportService,
		services.NewUpdateService,
		NewApp,
	)
	return &App{}, nil
}
