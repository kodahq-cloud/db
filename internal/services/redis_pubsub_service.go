package services

import (
	"context"
	"fmt"
	"strings"

	redisdriver "github.com/kodahq-cloud/db/internal/driver/redis"
)

type redisPubSubEntry struct {
	connectionID string
	stop         func() error
}

func (s *SchemaService) getRedisDriver(ctx context.Context, connectionID string) (*redisdriver.RedisDriver, error) {
	if s.sessions == nil {
		return nil, fmt.Errorf("session manager is not initialized")
	}
	drv, err := s.sessions.GetOrConnect(ctx, connectionID)
	if err != nil {
		return nil, err
	}
	rDrv, ok := drv.(*redisdriver.RedisDriver)
	if !ok || rDrv == nil {
		return nil, fmt.Errorf("connection %q is not an active Redis connection", connectionID)
	}
	return rDrv, nil
}

func (s *SchemaService) registerRedisPubSub(connectionID, streamID string, stop func() error) *redisPubSubEntry {
	s.mu.Lock()
	if s.redisPubSubs == nil {
		s.redisPubSubs = make(map[string]*redisPubSubEntry)
	}
	var oldStop func() error
	if old, exists := s.redisPubSubs[streamID]; exists && old != nil {
		oldStop = old.stop
	}
	entry := &redisPubSubEntry{
		connectionID: connectionID,
		stop:         stop,
	}
	s.redisPubSubs[streamID] = entry
	s.mu.Unlock()

	if oldStop != nil {
		_ = oldStop()
	}
	return entry
}

func (s *SchemaService) unregisterRedisPubSub(streamID string, entry *redisPubSubEntry) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if cur, ok := s.redisPubSubs[streamID]; ok && cur == entry {
		delete(s.redisPubSubs, streamID)
	}
}

// StartRedisPubSub opens a dedicated Redis Pub/Sub subscription for the given channels
// and/or glob patterns and emits "redis:pubsub:message" Wails events for each message.
// Allowed on read-only connections because subscribing is passive.
func (s *SchemaService) StartRedisPubSub(ctx context.Context, connectionID string, channels []string, patterns []string, streamID string) error {
	id := strings.TrimSpace(streamID)
	if id == "" {
		return fmt.Errorf("streamID is required")
	}

	rDrv, err := s.getRedisDriver(ctx, connectionID)
	if err != nil {
		return err
	}

	// Stop any existing subscription with the same streamID before starting a new one.
	s.StopRedisPubSub(id)

	sub, err := rDrv.SubscribePubSub(context.Background(), channels, patterns, func(msg redisdriver.PubSubMessage) {
		if s.appGetter != nil {
			if appInst := s.appGetter(); appInst != nil {
				appInst.Event.Emit("redis:pubsub:message", map[string]any{
					"streamId":  id,
					"channel":   msg.Channel,
					"pattern":   msg.Pattern,
					"payload":   msg.Payload,
					"timestamp": msg.Timestamp,
				})
			}
		}
	})
	if err != nil {
		return err
	}

	entry := s.registerRedisPubSub(connectionID, id, sub.Close)
	go func() {
		<-sub.Done()
		s.unregisterRedisPubSub(id, entry)
	}()

	return nil
}

// StopRedisPubSub cancels and closes an active Redis Pub/Sub subscription by streamID.
func (s *SchemaService) StopRedisPubSub(streamID string) {
	id := strings.TrimSpace(streamID)
	if id == "" {
		return
	}
	s.mu.Lock()
	entry, ok := s.redisPubSubs[id]
	if ok {
		delete(s.redisPubSubs, id)
	}
	s.mu.Unlock()
	if ok && entry != nil && entry.stop != nil {
		_ = entry.stop()
	}
}

// PublishRedisMessage publishes a message to a Redis Pub/Sub channel.
// Blocked when the connection is configured as read-only.
func (s *SchemaService) PublishRedisMessage(ctx context.Context, connectionID, channel, payload string) (int64, error) {
	if s.store != nil {
		cfg, cfgErr := s.store.GetConnection(ctx, connectionID)
		if cfgErr != nil {
			return 0, fmt.Errorf("publish blocked: failed to verify connection permissions: %w", cfgErr)
		}
		if cfg != nil && cfg.IsReadOnly {
			return 0, fmt.Errorf("publish blocked: connection %q is configured as read-only", cfg.Name)
		}
	}

	rDrv, err := s.getRedisDriver(ctx, connectionID)
	if err != nil {
		return 0, err
	}
	return rDrv.Publish(ctx, channel, payload)
}
