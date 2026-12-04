package redis

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
)

// PubSubMessage represents a single message received from a Redis Pub/Sub channel or pattern.
type PubSubMessage struct {
	Channel   string `json:"channel"`
	Pattern   string `json:"pattern,omitempty"`
	Payload   string `json:"payload"`
	Timestamp string `json:"timestamp"`
}

// PubSubSubscription manages the lifecycle of a dedicated go-redis PubSub connection.
type PubSubSubscription struct {
	cancel    context.CancelFunc
	ps        *redis.PubSub
	done      chan struct{}
	closeOnce sync.Once
	closeErr  error
}

// Close stops the subscription goroutine, closes the dedicated Pub/Sub connection,
// and waits for the reader goroutine to exit.
func (s *PubSubSubscription) Close() error {
	if s == nil {
		return nil
	}
	s.closeOnce.Do(func() {
		if s.cancel != nil {
			s.cancel()
		}
		if s.ps != nil {
			s.closeErr = s.ps.Close()
		}
		if s.done != nil {
			<-s.done
		}
	})
	return s.closeErr
}

// Done returns a channel that is closed when the subscription reader goroutine exits.
func (s *PubSubSubscription) Done() <-chan struct{} {
	if s == nil {
		ch := make(chan struct{})
		close(ch)
		return ch
	}
	return s.done
}

func normalizePubSubTargets(targets []string) []string {
	seen := make(map[string]struct{}, len(targets))
	out := make([]string, 0, len(targets))
	for _, t := range targets {
		trimmed := strings.TrimSpace(t)
		if trimmed == "" {
			continue
		}
		if _, ok := seen[trimmed]; ok {
			continue
		}
		seen[trimmed] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

// SubscribePubSub opens a dedicated go-redis Pub/Sub connection (isolated from the
// regular command pool), subscribes to the given exact channels and/or glob patterns,
// and invokes onMessage for every received message until Close is called or ctx is cancelled.
func (r *RedisDriver) SubscribePubSub(
	ctx context.Context,
	channels []string,
	patterns []string,
	onMessage func(PubSubMessage),
) (*PubSubSubscription, error) {
	if r == nil || r.client == nil {
		return nil, fmt.Errorf("redis client is not initialized")
	}

	cleanChannels := normalizePubSubTargets(channels)
	cleanPatterns := normalizePubSubTargets(patterns)
	if len(cleanChannels) == 0 && len(cleanPatterns) == 0 {
		return nil, fmt.Errorf("at least one channel or pattern is required")
	}

	subCtx, cancel := context.WithCancel(ctx)
	var ps *redis.PubSub
	if len(cleanChannels) > 0 {
		ps = r.client.Subscribe(subCtx, cleanChannels...)
		if len(cleanPatterns) > 0 {
			if err := ps.PSubscribe(subCtx, cleanPatterns...); err != nil {
				_ = ps.Close()
				cancel()
				return nil, fmt.Errorf("failed to psubscribe patterns: %w", err)
			}
		}
	} else {
		ps = r.client.PSubscribe(subCtx, cleanPatterns...)
	}

	// Wait for subscription acknowledgements so callers know the server is ready
	// and connection errors surface immediately.
	expectedAcks := len(cleanChannels) + len(cleanPatterns)
	acks := 0
	for acks < expectedAcks {
		msg, err := ps.ReceiveTimeout(subCtx, 5*time.Second)
		if err != nil {
			_ = ps.Close()
			cancel()
			return nil, fmt.Errorf("failed to confirm pub/sub subscription: %w", err)
		}
		switch m := msg.(type) {
		case *redis.Subscription:
			acks++
		case *redis.Message:
			if onMessage != nil {
				onMessage(PubSubMessage{
					Channel:   m.Channel,
					Pattern:   m.Pattern,
					Payload:   m.Payload,
					Timestamp: time.Now().Format("15:04:05.000"),
				})
			}
		}
	}

	done := make(chan struct{})
	ch := ps.Channel()
	go func() {
		defer close(done)
		defer cancel()
		defer func() { _ = ps.Close() }()

		for {
			select {
			case <-subCtx.Done():
				return
			case msg, ok := <-ch:
				if !ok {
					return
				}
				if msg == nil {
					continue
				}
				if onMessage != nil {
					onMessage(PubSubMessage{
						Channel:   msg.Channel,
						Pattern:   msg.Pattern,
						Payload:   msg.Payload,
						Timestamp: time.Now().Format("15:04:05.000"),
					})
				}
			}
		}
	}()

	return &PubSubSubscription{
		cancel: cancel,
		ps:     ps,
		done:   done,
	}, nil
}

// Publish sends a message to a Redis Pub/Sub channel and returns the number of
// subscribers that received it. Blocked when the driver is configured as read-only.
func (r *RedisDriver) Publish(ctx context.Context, channel, payload string) (int64, error) {
	if r == nil || r.client == nil {
		return 0, fmt.Errorf("redis client is not initialized")
	}
	if r.readOnly {
		return 0, fmt.Errorf("publish blocked: connection is configured as read-only")
	}
	ch := strings.TrimSpace(channel)
	if ch == "" {
		return 0, fmt.Errorf("channel name cannot be empty")
	}
	return r.client.Publish(ctx, ch, payload).Result()
}
