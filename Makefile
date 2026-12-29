.PHONY: help dev dev-app app desktop build build-app \
	build\:all build-all build\:windows build-windows build\:macos build-macos build\:mac build-mac build\:mac\:dmg build-mac-dmg build\:deb build-deb build\:rpm build-rpm build\:appimage build-appimage build\:android build-android build\:android\:apk build-android-apk build\:android\:aab build-android-aab build\:ios build-ios \
	migrate\:up migrate\:down migrate\:reset migrate\:force \
	migrate-up migrate-down migrate-reset migrate-force reset\:migration reset-migration \
	app\:migrate\:up app\:migrate\:down app\:migrate\:reset app\:migrate\:force \
	app-migrate-up app-migrate-down app-migrate-reset app-migrate-force \
	wire tidy bindings update-assets update-asset sync-version release\:r2 release-r2 reset\:sqlite reset-sqlite db\:reset reset-db env\:update env-update clean

STEPS ?= 1
WAILS ?= wails3
WIRE ?= go run github.com/google/wire/cmd/wire
APP_NAME ?= koda-db
BIN_DIR ?= bin
INSTALL_SCOPE ?= user
ANDROID_ARCH ?= arm64
ANDROID_FAT ?= 0
ENV_FILE ?= .env
GH_SECRET_NAME ?= ENV_FILE
GH_REPO ?=

# Default target
all: help

help:
	@echo "Available commands:"
	@echo "  make dev                 - Run desktop app with live reload (wails3 dev)"
	@echo "  make build               - Build desktop application (wails3 build)"
	@echo "  make build:all           - Build desktop app for all OS (Windows, macOS, Linux deb/rpm)"
	@echo "  make build:windows       - Build desktop app for Windows (per-user NSIS installer)"
	@echo "  make build:macos         - Build desktop app for macOS (universal binary)"
	@echo "  make build:mac:dmg       - Build desktop app for macOS (DMG installer)"
	@echo "  make build:deb           - Build desktop app for Linux (.deb package)"
	@echo "  make build:rpm           - Build desktop app for Linux (.rpm package)"
	@echo "  make build:appimage      - Build desktop app for Linux (AppImage)"
	@echo "  make build:android       - Build mobile app for Android (APK & AAB)"
	@echo "  make build:android:apk   - Build mobile app for Android (APK, set ANDROID_FAT=1 for universal)"
	@echo "  make build:android:aab   - Build mobile app for Android (AAB, set ANDROID_FAT=1 for universal)"
	@echo "  make build:ios           - Build mobile app for iOS (.app bundle)"
	@echo "  make wire                - Generate dependency injection (Google Wire)"
	@echo "  make tidy                - Run go mod tidy"
	@echo "  make bindings            - Generate Go-TypeScript bindings (wails3 task common:generate:bindings)"
	@echo "  make update-assets       - Update build assets & sync version everywhere"
	@echo "  make sync-version        - Sync version from build/config.yml across project"
	@echo "  make release:r2          - Upload built artifacts to R2 and publish release API"
	@echo "  make reset:sqlite        - Reset local SQLite metadata database (koda_db_meta.db)"
	@echo "  make env:update          - Update GitHub secret $(GH_SECRET_NAME) from $(ENV_FILE) via gh CLI"
	@echo "  make clean               - Remove temporary build files"
	@echo "  make migrate:up          - Run SQLite migrations up"
	@echo "  make migrate:down        - Rollback SQLite migrations (default: STEPS=1, e.g. STEPS=2)"
	@echo "  make migrate:reset       - Reset SQLite migrations (rollback all and re-run up)"
	@echo "  make migrate:force       - Force SQLite migration version (e.g. VERSION=1)"

## Development
dev-app:
	@echo "Starting desktop application with Wails..."
	@WEBKIT_DISABLE_DMABUF_RENDERER=1 GDK_BACKEND=x11 XCURSOR_THEME=Adwaita XCURSOR_SIZE=24 $(WAILS) dev

dev: dev-app
app: dev-app
desktop: dev-app

## Build
build-app:
	@echo "Building desktop app with Wails..."
	@$(WAILS) build

build: build-app

build-all: build\:all
build\:all:
	@echo "Building desktop app for all platforms..."
	@$(MAKE) build:windows
	@$(MAKE) build:macos
	@$(MAKE) build:deb
	@$(MAKE) build:rpm
	@echo "All builds completed! Artifacts saved in builds/"

build-windows: build\:windows
build\:windows:
	@echo "Building desktop app for Windows (per-user NSIS installer)..."
	@mkdir -p builds/windows
	@$(WAILS) task windows:package GOOS=windows ARCH=amd64 INSTALL_SCOPE=$(INSTALL_SCOPE)
	@cp -r $(BIN_DIR)/* builds/windows/ 2>/dev/null || true
	@echo "Windows build saved to builds/windows/"

build-macos: build\:macos
build\:macos:
	@echo "Building desktop app for macOS (universal)..."
	@mkdir -p builds/macos
	@$(WAILS) task darwin:package:universal
	@cp -r $(BIN_DIR)/* builds/macos/ 2>/dev/null || true
	@echo "macOS build saved to builds/macos/"

build-mac: build\:macos
build\:mac: build\:macos

build-mac-dmg: build\:mac\:dmg
build\:mac\:dmg:
	@echo "Building macOS DMG package..."
	@$(WAILS) task darwin:package:dmg

build-deb: build\:deb
build\:deb:
	@echo "Building desktop app for Linux (deb package)..."
	@mkdir -p builds/linux
	@if [ "$$(uname -s)" = "Linux" ]; then \
		$(WAILS) task linux:create:deb && \
		cp -f $(BIN_DIR)/*.deb builds/linux/ && \
		echo "Linux .deb package created in builds/linux/"; \
	else \
		echo "ℹ️  Catatan: Wails memerlukan OS Linux / CGO Linux untuk meng-compile binary Linux."; \
	fi

build-rpm: build\:rpm
build\:rpm:
	@echo "Building desktop app for Linux (rpm package)..."
	@mkdir -p builds/linux
	@if [ "$$(uname -s)" = "Linux" ]; then \
		$(WAILS) task linux:create:rpm && \
		cp -f $(BIN_DIR)/*.rpm builds/linux/ && \
		echo "Linux .rpm package created in builds/linux/"; \
	else \
		echo "ℹ️  Catatan: Wails memerlukan OS Linux / CGO Linux untuk meng-compile binary Linux."; \
	fi

build-appimage: build\:appimage
build\:appimage:
	@echo "Building desktop app for Linux (AppImage)..."
	@mkdir -p builds/linux
	@if [ "$$(uname -s)" = "Linux" ]; then \
		$(WAILS) task linux:create:appimage && \
		cp -f $(BIN_DIR)/*.AppImage builds/linux/ 2>/dev/null || true; \
		echo "Linux AppImage created in builds/linux/"; \
	else \
		echo "ℹ️  Catatan: Wails memerlukan OS Linux / CGO Linux untuk meng-compile binary Linux."; \
	fi

build-android: build\:android
build\:android:
	@echo "Building mobile app for Android (APK & AAB)..."
	@$(MAKE) build:android:apk ANDROID_ARCH=$(ANDROID_ARCH) ANDROID_FAT=$(ANDROID_FAT)
	@$(MAKE) build:android:aab ANDROID_ARCH=$(ANDROID_ARCH) ANDROID_FAT=$(ANDROID_FAT)
	@echo "Android APK & AAB builds saved to builds/android/"

build-android-apk: build\:android\:apk
build\:android\:apk:
	@echo "Building mobile app for Android (APK)..."
	@mkdir -p builds/android
	@if [ -f build/android/Taskfile.yml ]; then \
		if [ "$(ANDROID_FAT)" = "1" ]; then \
			$(WAILS) task android:package:fat; \
		else \
			$(WAILS) task android:package ARCH=$(ANDROID_ARCH); \
		fi && \
		cp -f $(BIN_DIR)/*.apk builds/android/ 2>/dev/null || true; \
		echo "Android APK build saved to builds/android/"; \
	else \
		echo "ℹ️  Catatan: Android build scaffolding (build/android/Taskfile.yml) belum tersedia."; \
		exit 1; \
	fi

build-android-aab: build\:android\:aab
build\:android\:aab:
	@echo "Building mobile app for Android (AAB)..."
	@mkdir -p builds/android
	@if [ -f build/android/Taskfile.yml ]; then \
		if [ "$(ANDROID_FAT)" = "1" ]; then \
			$(WAILS) task android:bundle:fat; \
		else \
			$(WAILS) task android:bundle ARCH=$(ANDROID_ARCH); \
		fi && \
		cp -f $(BIN_DIR)/*.aab builds/android/ 2>/dev/null || true; \
		echo "Android AAB build saved to builds/android/"; \
	else \
		echo "ℹ️  Catatan: Android build scaffolding (build/android/Taskfile.yml) belum tersedia."; \
		exit 1; \
	fi

build-ios: build\:ios
build\:ios:
	@echo "Building mobile app for iOS (.app bundle)..."
	@mkdir -p builds/ios
	@if [ "$$(uname -s)" != "Darwin" ]; then \
		echo "ℹ️  Catatan: Wails memerlukan OS macOS dengan Xcode untuk build iOS."; \
	elif [ -f build/ios/Taskfile.yml ]; then \
		$(WAILS) task ios:package && \
		cp -r $(BIN_DIR)/*.app $(BIN_DIR)/*.ipa builds/ios/ 2>/dev/null || true; \
		echo "iOS build saved to builds/ios/"; \
	else \
		echo "ℹ️  Catatan: iOS build scaffolding (build/ios/Taskfile.yml) belum tersedia."; \
		exit 1; \
	fi

## Database Migrations
migrate\:up:
	@echo "Running SQLite migrations (up)..."
	@go run ./cmd/migrate up

migrate\:down:
	@echo "Running SQLite migrations (down, steps=$(STEPS))..."
	@go run ./cmd/migrate -steps=$(STEPS) down

migrate\:reset:
	@echo "Resetting SQLite migrations (down all -> up)..."
	@go run ./cmd/migrate reset

migrate\:force:
	@echo "Forcing SQLite migration version to $(VERSION)..."
	@go run ./cmd/migrate -version=$(VERSION) force

# Aliases with hyphens & app: prefix
migrate-up: migrate\:up
migrate-down: migrate\:down
migrate-reset: migrate\:reset
reset-migration: migrate\:reset
reset\:migration: migrate\:reset
migrate-force: migrate\:force

app\:migrate\:up: migrate\:up
app\:migrate\:down: migrate\:down
app\:migrate\:reset: migrate\:reset
app\:migrate\:force: migrate\:force

app-migrate-up: migrate\:up
app-migrate-down: migrate\:down
app-migrate-reset: migrate\:reset
app-migrate-force: migrate\:force

## Code Generation & Tooling
wire:
	@echo "Running wire..."
	@$(WIRE)

tidy:
	@echo "Tidying Go dependencies..."
	@go mod tidy

bindings:
	@echo "==> Generating Wails bindings..."
	@$(WAILS) task common:generate:bindings

update-assets:
	@echo "==> Updating build assets from build/config.yml..."
	@$(WAILS) task common:update:build-assets
	@echo "==> Syncing version across frontend and packaging manifests..."
	@./scripts/sync-version.sh

update-asset: update-assets

sync-version:
	@./scripts/sync-version.sh

release-r2: release\:r2
release\:r2:
	@echo "==> Uploading Koda DB release to R2 and publishing to API..."
	@./scripts/release-r2.sh

## Utilities
reset\:sqlite:
	@echo "==> Resetting local SQLite database..."
	@rm -f "$$HOME/.koda-db/koda_db_meta.db" \
	       "$$HOME/.koda-db/koda_db_meta.db-wal" \
	       "$$HOME/.koda-db/koda_db_meta.db-shm"
	@echo "==> SQLite database reset complete."

reset-sqlite: reset\:sqlite
db\:reset: reset\:sqlite
reset-db: reset\:sqlite

env-update: env\:update
env\:update:
	@command -v gh >/dev/null 2>&1 || { echo "Error: gh CLI is not installed."; exit 1; }
	@if [ ! -f "$(ENV_FILE)" ]; then \
		echo "Error: $(ENV_FILE) not found."; \
		exit 1; \
	fi
	@if [ ! -s "$(ENV_FILE)" ]; then \
		echo "Error: $(ENV_FILE) is empty."; \
		exit 1; \
	fi
	@echo "==> Updating GitHub secret $(GH_SECRET_NAME) from $(ENV_FILE)..."
	@if [ -n "$(GH_REPO)" ]; then \
		gh secret set "$(GH_SECRET_NAME)" --repo "$(GH_REPO)" < "$(ENV_FILE)"; \
	else \
		gh secret set "$(GH_SECRET_NAME)" < "$(ENV_FILE)"; \
	fi
	@echo "==> Done."

## Cleanup
clean:
	@echo "Cleaning temporary files..."
	@rm -rf $(BIN_DIR) builds *.syso frontend/dist build/linux/appimage/build
