//go:build wireinject
// +build wireinject

package main

import (
	"github.com/kodahq-cloud/db/internal/config"
	"github.com/kodahq-cloud/db/internal/manager"
	"github.com/kodahq-cloud/db/internal/platform"
	"github.com/kodahq-cloud/db/internal/security"
	"github.com/kodahq-cloud/db/internal/services"
	"github.com/kodahq-cloud/db/internal/store"

	"github.com/google/wire"
)

// InitializeApp constructs the application dependency graph using Google Wire.
// Run `make wire` after changing providers.
func InitializeApp(envCfg *config.EnvConfig) (*App, error) {
	wire.Build(
		platform.NewClient,
		security.NewKeyManager,
		security.NewSessionStore,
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
		services.NewAuthService,
		NewApp,
	)
	return &App{}, nil
}
