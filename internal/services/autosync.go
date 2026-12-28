package services

import (
	"context"

	"github.com/kodahq-cloud/core/autosync"
	kodaapiv1 "github.com/kodahq-cloud/proto/gen/go/koda-api/v1"
)

func (s *AuthService) emitSyncUpdated(workspaceID string) {
	if s.appGetter == nil {
		return
	}
	if app := s.appGetter(); app != nil && app.Event != nil {
		app.Event.Emit("sync:updated", map[string]string{"workspaceId": workspaceID})
	}
}

func (s *AuthService) triggerAutoPull(workspaceID string) {
	if !s.IsProActive() {
		return
	}
	if err := s.PullConfig(); err == nil {
		s.emitSyncUpdated(workspaceID)
	}
}

// StartAutoSync uses the shared core/autosync worker:
//  1. Initial catch-up PullConfig on startup/login (Pro only — no guest tier)
//  2. 5-minute heartbeat safety net
//  3. Live EventService.StreamEvents subscription with targeted per-event handling
func (s *AuthService) StartAutoSync(ctx context.Context) {
	s.syncMu.Lock()
	if s.syncWorker != nil {
		s.syncMu.Unlock()
		return
	}
	worker := autosync.NewWorker(autosync.Config{
		GetToken: func() string {
			s.mu.RLock()
			defer s.mu.RUnlock()
			return s.accessToken
		},
		IsProActive: func() bool {
			return s.IsProActive()
		},
		OpenStream: func(streamCtx context.Context, token string) (autosync.EventStream, func(), error) {
			if s.client == nil {
				return nil, nil, context.Canceled
			}
			stream, err := s.client.StreamEvents(streamCtx, token)
			return stream, nil, err
		},
		OnCatchUp: func(_ context.Context) {
			s.triggerAutoPull("")
		},
		OnHeartbeat: func(_ context.Context) {
			s.triggerAutoPull("")
		},
		OnEvent: func(_ context.Context, event *kodaapiv1.WorkspaceEvent) {
			switch event.GetType() {
			case kodaapiv1.EventType_EVENT_TYPE_SUBSCRIPTION_CHANGED,
				kodaapiv1.EventType_EVENT_TYPE_WORKSPACE_UPDATED:
				_, _ = s.GetCurrentUser()
			}
			s.triggerAutoPull(event.GetWorkspaceId())
		},
	})
	s.syncWorker = worker
	s.syncMu.Unlock()

	worker.Start(ctx)
}

// StopAutoSync stops the background auto-sync worker and any pending push debounce timer.
func (s *AuthService) StopAutoSync() {
	s.syncMu.Lock()
	if s.syncTimer != nil {
		s.syncTimer.Stop()
		s.syncTimer = nil
	}
	worker := s.syncWorker
	s.syncWorker = nil
	s.syncMu.Unlock()
	if worker != nil {
		worker.Stop()
	}
}
