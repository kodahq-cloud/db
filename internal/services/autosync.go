package services

import (
	"context"
	"math/rand/v2"
	"time"
)

const (
	autoSyncHeartbeatInterval = 5 * time.Minute
	autoSyncRetryOnErrDelay   = 3 * time.Second
	autoSyncReconnectBackoff  = 1 * time.Second
	autoSyncIdleTokenPoll     = 2 * time.Second
)

func (s *AuthService) emitSyncUpdated(workspaceID string) {
	if s.appGetter == nil {
		return
	}
	if app := s.appGetter(); app != nil && app.Event != nil {
		app.Event.Emit("sync:updated", map[string]string{"workspaceId": workspaceID})
	}
}

func (s *AuthService) triggerAutoPull() {
	if !s.IsProActive() {
		return
	}
	if err := s.PullConfig(); err == nil {
		s.emitSyncUpdated("")
	}
}

// StartAutoSync mirrors koda-api's live gRPC event streaming sync worker:
//  1. Initial catch-up PullConfig on startup/login
//  2. 5-minute heartbeat safety net in a dedicated goroutine
//  3. Live EventService.StreamEvents subscription with reconnect & 100-500ms jitter
func (s *AuthService) StartAutoSync(ctx context.Context) {
	s.syncMu.Lock()
	if s.syncStopCh != nil {
		s.syncMu.Unlock()
		return
	}
	stopCh := make(chan struct{})
	s.syncStopCh = stopCh
	s.syncMu.Unlock()

	go func() {
		// 1. Initial catch-up sync on startup
		s.triggerAutoPull()

		// 2. Heartbeat safety net (5 minutes)
		go func() {
			heartbeat := time.NewTicker(autoSyncHeartbeatInterval)
			defer heartbeat.Stop()
			for {
				select {
				case <-stopCh:
					return
				case <-ctx.Done():
					return
				case <-heartbeat.C:
					s.triggerAutoPull()
				}
			}
		}()

		// 3. Live gRPC event stream loop
		for {
			select {
			case <-stopCh:
				return
			case <-ctx.Done():
				return
			default:
			}

			s.mu.RLock()
			token := s.accessToken
			s.mu.RUnlock()

			if token == "" || s.client == nil || !s.IsProActive() {
				select {
				case <-stopCh:
					return
				case <-ctx.Done():
					return
				case <-time.After(autoSyncIdleTokenPoll):
					continue
				}
			}

			streamCtx, streamCancel := context.WithCancel(ctx)
			stopWatcherDone := make(chan struct{})
			go func() {
				defer close(stopWatcherDone)
				select {
				case <-stopCh:
					streamCancel()
				case <-ctx.Done():
					streamCancel()
				case <-streamCtx.Done():
				}
			}()

			stream, err := s.client.StreamEvents(streamCtx, token)
			if err != nil {
				streamCancel()
				<-stopWatcherDone
				select {
				case <-stopCh:
					return
				case <-ctx.Done():
					return
				case <-time.After(autoSyncRetryOnErrDelay):
					continue
				}
			}

			// Catch-up sync on stream connect/reconnect
			s.triggerAutoPull()

			for {
				select {
				case <-stopCh:
					streamCancel()
					<-stopWatcherDone
					return
				case <-ctx.Done():
					streamCancel()
					<-stopWatcherDone
					return
				default:
				}

				event, recvErr := stream.Recv()
				if recvErr != nil {
					break
				}
				if event == nil {
					continue
				}

				// Small jitter (100-500ms) avoids thundering-herd pulls across clients.
				jitter := time.Duration(100+rand.IntN(400)) * time.Millisecond
				select {
				case <-stopCh:
					streamCancel()
					<-stopWatcherDone
					return
				case <-ctx.Done():
					streamCancel()
					<-stopWatcherDone
					return
				case <-time.After(jitter):
				}

				s.triggerAutoPull()
			}

			streamCancel()
			<-stopWatcherDone

			select {
			case <-stopCh:
				return
			case <-ctx.Done():
				return
			case <-time.After(autoSyncReconnectBackoff):
			}
		}
	}()
}

// StopAutoSync stops the background auto-sync worker and any pending push debounce timer.
func (s *AuthService) StopAutoSync() {
	s.syncMu.Lock()
	if s.syncTimer != nil {
		s.syncTimer.Stop()
		s.syncTimer = nil
	}
	if s.syncStopCh != nil {
		close(s.syncStopCh)
		s.syncStopCh = nil
	}
	s.syncMu.Unlock()
}
