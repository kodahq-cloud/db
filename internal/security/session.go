package security

import (
	"encoding/json"
	"errors"
	"fmt"

	"github.com/kodahq-cloud/db/internal/platform"

	"github.com/rs/zerolog/log"
	"github.com/zalando/go-keyring"
)

// ServiceName is shared across Koda desktop apps for E2E keypair & recovery code storage.
const ServiceName = "koda"

// SessionServiceName isolates Koda DB session tokens in the OS keyring from other Koda apps.
const SessionServiceName = "koda-db"
const CurrentUserKey = "session:current_user"

var ErrNoSession = errors.New("no active session found in keychain")

type SessionStore interface {
	SaveSession(user *platform.User, accessToken, refreshToken string) error
	GetSession() (*platform.User, string, string, error)
	ClearSession() error
}

type keyringSessionStore struct {
	serviceName string
}

func NewSessionStore() SessionStore {
	return &keyringSessionStore{
		serviceName: SessionServiceName,
	}
}

type sessionProfile struct {
	ID                string  `json:"id"`
	Email             string  `json:"email"`
	Name              string  `json:"name"`
	Timezone          string  `json:"timezone,omitempty"`
	Language          string  `json:"language,omitempty"`
	Theme             string  `json:"theme,omitempty"`
	PublicKey         string  `json:"public_key,omitempty"`
	Plan                string  `json:"plan,omitempty"`
	SubscriptionEndAt   *string `json:"subscription_end_at,omitempty"`
	DBPlan              string  `json:"db_plan,omitempty"`
	DBSubscriptionEndAt *string `json:"db_subscription_end_at,omitempty"`
	CreatedAt           string  `json:"created_at,omitempty"`
}

func (s *keyringSessionStore) SaveSession(user *platform.User, accessToken, refreshToken string) error {
	if user == nil || user.Email == "" {
		return errors.New("cannot save session for nil user")
	}

	profile := sessionProfile{
		ID:                user.ID,
		Email:             user.Email,
		Name:              user.Name,
		Timezone:          user.Timezone,
		Language:          user.Language,
		Theme:             user.Theme,
		PublicKey:         user.PublicKey,
		Plan:                user.Plan,
		SubscriptionEndAt:   user.SubscriptionEndAt,
		DBPlan:              user.DBPlan,
		DBSubscriptionEndAt: user.DBSubscriptionEndAt,
		CreatedAt:           user.CreatedAt,
	}

	userBytes, err := json.Marshal(profile)
	if err != nil {
		return fmt.Errorf("failed to marshal user session: %w", err)
	}

	if err := keyring.Set(s.serviceName, CurrentUserKey, user.Email); err != nil {
		log.Warn().Err(err).Msg("Failed to write current_user to OS keychain")
		return err
	}

	if accessToken != "" {
		if err := keyring.Set(s.serviceName, user.Email+":access_token", accessToken); err != nil {
			log.Warn().Err(err).Str("email", user.Email).Msg("Failed to write access_token to OS keychain")
			return fmt.Errorf("failed to persist access token: %w", err)
		}
	}
	if refreshToken != "" {
		if err := keyring.Set(s.serviceName, user.Email+":refresh_token", refreshToken); err != nil {
			log.Warn().Err(err).Str("email", user.Email).Msg("Failed to write refresh_token to OS keychain")
			return fmt.Errorf("failed to persist refresh token: %w", err)
		}
	}
	if err := keyring.Set(s.serviceName, user.Email+":user_data", string(userBytes)); err != nil {
		log.Warn().Err(err).Str("email", user.Email).Msg("Failed to write user_data to OS keychain")
		return fmt.Errorf("failed to persist user profile: %w", err)
	}

	return nil
}

func (s *keyringSessionStore) GetSession() (*platform.User, string, string, error) {
	email, err := keyring.Get(s.serviceName, CurrentUserKey)
	if err != nil || email == "" {
		return nil, "", "", ErrNoSession
	}

	accessToken, _ := keyring.Get(s.serviceName, email+":access_token")
	refreshToken, _ := keyring.Get(s.serviceName, email+":refresh_token")
	userJSON, _ := keyring.Get(s.serviceName, email+":user_data")

	var user platform.User
	if userJSON != "" {
		var profile sessionProfile
		if err := json.Unmarshal([]byte(userJSON), &profile); err == nil {
			user = platform.User{
				ID:                profile.ID,
				Email:             profile.Email,
				Name:              profile.Name,
				Timezone:          profile.Timezone,
				Language:          profile.Language,
				Theme:             profile.Theme,
				PublicKey:         profile.PublicKey,
				Plan:                profile.Plan,
				SubscriptionEndAt:   profile.SubscriptionEndAt,
				DBPlan:              profile.DBPlan,
				DBSubscriptionEndAt: profile.DBSubscriptionEndAt,
				CreatedAt:           profile.CreatedAt,
			}
		}
	}
	if user.Email == "" {
		user.Email = email
	}

	return &user, accessToken, refreshToken, nil
}

func (s *keyringSessionStore) ClearSession() error {
	email, err := keyring.Get(s.serviceName, CurrentUserKey)
	if err == nil && email != "" {
		_ = keyring.Delete(s.serviceName, email+":access_token")
		_ = keyring.Delete(s.serviceName, email+":refresh_token")
		_ = keyring.Delete(s.serviceName, email+":user_data")
	}
	_ = keyring.Delete(s.serviceName, CurrentUserKey)
	return nil
}
