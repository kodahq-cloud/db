package services

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/kodahq-cloud/core/autosync"
	"github.com/kodahq-cloud/core/mobile"
	"github.com/kodahq-cloud/db/internal/platform"
	"github.com/kodahq-cloud/db/internal/security"
	"github.com/kodahq-cloud/db/internal/store"

	kodadbv1 "github.com/kodahq-cloud/proto/gen/go/koda-db/v1"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// AuthService manages unified Koda authentication, E2E encryption keys, and subscription plans.
type AuthService struct {
	client       *platform.Client
	keyManager   security.KeyManager
	sessionStore security.SessionStore
	store        *store.LocalStore
	appGetter    func() *application.App

	mu             sync.RWMutex
	refreshMu      sync.Mutex
	syncMu         sync.Mutex
	syncTimer      *time.Timer
	syncWorker     *autosync.Worker
	isPulling      atomic.Bool
	syncRevision   int64
	currentUser    *platform.User
	accessToken    string
	refreshToken   string
	pendingPrivKey string
}

// NewAuthService creates a new AuthService and restores any existing shared Koda session from OS Keychain.
func NewAuthService(
	client *platform.Client,
	keyManager security.KeyManager,
	sessionStore security.SessionStore,
	localStore *store.LocalStore,
	appGetter func() *application.App,
) *AuthService {
	s := &AuthService{
		client:       client,
		keyManager:   keyManager,
		sessionStore: sessionStore,
		store:        localStore,
		appGetter:    appGetter,
	}

	if sessionStore != nil {
		if user, accessToken, refreshToken, err := sessionStore.GetSession(); err == nil && user != nil {
			s.currentUser = user
			s.accessToken = accessToken
			s.refreshToken = refreshToken
		}
	}

	if localStore != nil {
		localStore.SetOnMutation(func() {
			if !s.isPulling.Load() && s.IsProActive() {
				s.ScheduleAutoSync()
			}
		})
	}

	return s
}

func (s *AuthService) IsProActive() bool {
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil || u.IsGuest {
		return false
	}
	if !strings.EqualFold(strings.TrimSpace(u.DBPlan), "pro") {
		return false
	}
	if u.DBSubscriptionEndAt != nil && strings.TrimSpace(*u.DBSubscriptionEndAt) != "" {
		raw := strings.TrimSpace(*u.DBSubscriptionEndAt)
		normalized := raw
		if len(raw) > 10 && raw[10] == ' ' {
			normalized = strings.Replace(raw, " ", "T", 1)
		}
		if t, err := time.Parse(time.RFC3339, normalized); err == nil {
			if time.Now().After(t) {
				return false
			}
		}
	}
	return true
}

func (s *AuthService) getDeviceName() string {
	host, err := os.Hostname()
	if err != nil || host == "" {
		host = runtime.GOOS
	}
	return fmt.Sprintf("Koda DB (%s)", host)
}

func (s *AuthService) computeKeyStatus(email, serverPubKey string) string {
	if email == "" {
		return "unlocked"
	}
	if serverPubKey == "" {
		return "needs_setup"
	}
	pub, priv, err := s.keyManager.GetKeyPair(email)
	if err != nil || priv == "" {
		return "needs_unlock"
	}
	if pub != "" && strings.TrimSpace(pub) != strings.TrimSpace(serverPubKey) {
		return "needs_unlock"
	}
	return "unlocked"
}

func (s *AuthService) emitAuthExpired(reason string) {
	if s.appGetter == nil {
		return
	}
	if a := s.appGetter(); a != nil && a.Event != nil {
		a.Event.Emit("auth:expired", map[string]string{"reason": reason})
	}
}

func (s *AuthService) forceLogoutExpired(reason string) {
	_ = s.Logout()
	s.emitAuthExpired(reason)
}

func isNetworkErr(err error) bool {
	if err == nil {
		return false
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "unable to connect") ||
		strings.Contains(lower, "connection refused") ||
		strings.Contains(lower, "actively refused") ||
		strings.Contains(lower, "dial tcp") ||
		strings.Contains(lower, "no such host") ||
		strings.Contains(lower, "error while dialing") ||
		strings.Contains(lower, "deadline exceeded") ||
		strings.Contains(lower, "context canceled") ||
		strings.Contains(lower, "unavailable") ||
		strings.Contains(lower, "timeout")
}

func (s *AuthService) GetCurrentUser() (*platform.User, error) {
	s.mu.RLock()
	u := s.currentUser
	token := s.accessToken
	s.mu.RUnlock()

	if u == nil {
		return nil, errors.New("not authenticated")
	}

	if !u.IsGuest && token != "" && s.client != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		fresh, err := s.client.GetCurrentUser(ctx, token)
		if err == nil && fresh != nil {
			s.mu.Lock()
			s.currentUser = fresh
			rt := s.refreshToken
			s.mu.Unlock()
			if s.sessionStore != nil {
				_ = s.sessionStore.SaveSession(fresh, token, rt)
			}
			copyUser := *fresh
			return &copyUser, nil
		}
		if err != nil && isAuthExpiredErr(err) {
			tokens, rErr := s.RefreshToken()
			if rErr != nil {
				if !isNetworkErr(rErr) {
					return nil, errors.New("session expired")
				}
			} else if tokens != nil && tokens.AccessToken != "" {
				retryCtx, retryCancel := context.WithTimeout(context.Background(), 5*time.Second)
				defer retryCancel()
				fresh2, err2 := s.client.GetCurrentUser(retryCtx, tokens.AccessToken)
				if err2 == nil && fresh2 != nil {
					s.mu.Lock()
					s.currentUser = fresh2
					rt := s.refreshToken
					s.mu.Unlock()
					if s.sessionStore != nil {
						_ = s.sessionStore.SaveSession(fresh2, tokens.AccessToken, rt)
					}
					copyUser := *fresh2
					return &copyUser, nil
				}
				if err2 != nil && isAuthExpiredErr(err2) {
					s.forceLogoutExpired(err2.Error())
					return nil, errors.New("session expired")
				}
			}
		}
	}

	copyUser := *u
	return &copyUser, nil
}

func (s *AuthService) Login(email, password string) (*platform.AuthResponse, error) {
	if s.client == nil {
		return nil, errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	var localPub string
	if pub, _, err := s.keyManager.GetKeyPair(email); err == nil {
		localPub = pub
	}

	resp, err := s.client.Login(ctx, email, password, localPub, s.getDeviceName())
	if err != nil {
		return nil, err
	}

	// If server has encrypted private key and local key is missing, try password decrypt.
	if resp.User.PublicKey != "" {
		if _, _, err := s.keyManager.GetKeyPair(resp.User.Email); err != nil && resp.User.EncryptedPrivateKey != "" {
			if decPriv, decErr := s.keyManager.DecryptPrivateKey(resp.User.EncryptedPrivateKey, password); decErr == nil {
				_ = s.keyManager.SaveKeyPair(resp.User.Email, resp.User.PublicKey, decPriv)
			}
		}
	}

	resp.KeyStatus = s.computeKeyStatus(resp.User.Email, resp.User.PublicKey)

	s.mu.Lock()
	s.currentUser = &resp.User
	s.accessToken = resp.Tokens.AccessToken
	s.refreshToken = resp.Tokens.RefreshToken
	s.mu.Unlock()

	if s.sessionStore != nil {
		_ = s.sessionStore.SaveSession(&resp.User, resp.Tokens.AccessToken, resp.Tokens.RefreshToken)
	}

	if resp.KeyStatus == "needs_setup" && resp.Tokens.AccessToken != "" {
		if rc, kErr := s.SetupEncryptionKeys(); kErr == nil && rc != "" {
			resp.RecoveryCode = rc
			resp.KeyStatus = "unlocked"
			s.mu.RLock()
			if s.currentUser != nil {
				resp.User = *s.currentUser
			}
			s.mu.RUnlock()
		}
	}

	return resp, nil
}

func (s *AuthService) Register(name, email, password string) (*platform.AuthResponse, error) {
	if s.client == nil {
		return nil, errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	pubKey, privKey, err := s.keyManager.GenerateRSAKeyPair()
	if err != nil {
		return nil, fmt.Errorf("failed to generate encryption keys: %w", err)
	}
	recoveryCode, err := s.keyManager.GenerateRecoveryCode()
	if err != nil {
		return nil, fmt.Errorf("failed to generate recovery code: %w", err)
	}
	encPriv, err := s.keyManager.EncryptPrivateKeyWithRecoveryCode(privKey, recoveryCode)
	if err != nil {
		return nil, fmt.Errorf("failed to encrypt private key: %w", err)
	}

	resp, err := s.client.Register(ctx, name, email, password, pubKey, encPriv)
	if err != nil {
		return nil, err
	}

	_ = s.keyManager.SaveKeyPair(email, pubKey, privKey)
	_ = s.keyManager.SaveRecoveryCode(email, recoveryCode)
	resp.RecoveryCode = recoveryCode
	resp.KeyStatus = "unlocked"

	return resp, nil
}

func (s *AuthService) VerifyOTP(email, otp string) error {
	if s.client == nil {
		return errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.VerifyOTP(ctx, email, otp)
}

func (s *AuthService) ResendOTP(email string) error {
	if s.client == nil {
		return errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.ResendOTP(ctx, email)
}

func (s *AuthService) ForgotPassword(email string) error {
	if s.client == nil {
		return errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.ForgotPassword(ctx, email)
}

func (s *AuthService) ResetPassword(email, otp, newPassword string) error {
	if s.client == nil {
		return errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.ResetPassword(ctx, email, otp, newPassword, "", "")
}

func (s *AuthService) Logout() error {
	s.mu.Lock()
	token := s.accessToken
	isGuest := s.currentUser != nil && s.currentUser.IsGuest
	s.currentUser = nil
	s.accessToken = ""
	s.refreshToken = ""
	s.pendingPrivKey = ""
	s.mu.Unlock()

	if !isGuest && token != "" && s.client != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.client.Logout(ctx, token)
	}

	if !isGuest && s.sessionStore != nil {
		_ = s.sessionStore.ClearSession()
	}
	return nil
}

func (s *AuthService) RefreshToken() (*platform.AuthTokens, error) {
	s.refreshMu.Lock()
	defer s.refreshMu.Unlock()

	s.mu.RLock()
	rt := s.refreshToken
	u := s.currentUser
	s.mu.RUnlock()

	if s.client == nil {
		return nil, errors.New("server client unavailable")
	}
	if rt == "" {
		if u != nil && !u.IsGuest {
			s.forceLogoutExpired("missing refresh token")
		}
		return nil, errors.New("no refresh token available")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	tokens, err := s.client.RefreshToken(ctx, rt)
	if err != nil {
		if !isNetworkErr(err) {
			s.forceLogoutExpired(err.Error())
		}
		return nil, err
	}
	if tokens == nil || tokens.AccessToken == "" {
		s.forceLogoutExpired("empty access token")
		return nil, errors.New("invalid refresh token response")
	}

	s.mu.Lock()
	s.accessToken = tokens.AccessToken
	if tokens.RefreshToken != "" {
		s.refreshToken = tokens.RefreshToken
	}
	curUser := s.currentUser
	curRT := s.refreshToken
	s.mu.Unlock()

	if s.sessionStore != nil && curUser != nil {
		_ = s.sessionStore.SaveSession(curUser, tokens.AccessToken, curRT)
	}
	return tokens, nil
}

// refreshTokenIfStale prevents duplicate refresh calls when concurrent requests
// fail with the same expired access token (matching Koda API / Koda Term).
func (s *AuthService) refreshTokenIfStale(staleAccessToken string) (*platform.AuthTokens, error) {
	s.refreshMu.Lock()
	defer s.refreshMu.Unlock()

	s.mu.RLock()
	curAT := s.accessToken
	curRT := s.refreshToken
	u := s.currentUser
	s.mu.RUnlock()

	if curAT != "" && curAT != staleAccessToken {
		return &platform.AuthTokens{AccessToken: curAT, RefreshToken: curRT}, nil
	}
	if s.client == nil {
		return nil, errors.New("server client unavailable")
	}
	if curRT == "" {
		if u != nil && !u.IsGuest {
			s.forceLogoutExpired("missing refresh token")
		}
		return nil, errors.New("no refresh token available")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	tokens, err := s.client.RefreshToken(ctx, curRT)
	if err != nil {
		if !isNetworkErr(err) {
			s.forceLogoutExpired(err.Error())
		}
		return nil, err
	}
	if tokens == nil || tokens.AccessToken == "" {
		s.forceLogoutExpired("empty access token")
		return nil, errors.New("invalid refresh token response")
	}

	s.mu.Lock()
	s.accessToken = tokens.AccessToken
	if tokens.RefreshToken != "" {
		s.refreshToken = tokens.RefreshToken
	}
	curUser := s.currentUser
	newRT := s.refreshToken
	s.mu.Unlock()

	if s.sessionStore != nil && curUser != nil {
		_ = s.sessionStore.SaveSession(curUser, tokens.AccessToken, newRT)
	}
	return tokens, nil
}

func (s *AuthService) finishOAuthLogin(resp *platform.AuthResponse) (*platform.AuthResponse, error) {
	resp.KeyStatus = s.computeKeyStatus(resp.User.Email, resp.User.PublicKey)

	s.mu.Lock()
	s.currentUser = &resp.User
	s.accessToken = resp.Tokens.AccessToken
	s.refreshToken = resp.Tokens.RefreshToken
	s.mu.Unlock()

	if s.sessionStore != nil {
		_ = s.sessionStore.SaveSession(&resp.User, resp.Tokens.AccessToken, resp.Tokens.RefreshToken)
	}

	if resp.KeyStatus == "needs_setup" && resp.Tokens.AccessToken != "" {
		if rc, kErr := s.SetupEncryptionKeys(); kErr == nil && rc != "" {
			resp.RecoveryCode = rc
			resp.KeyStatus = "unlocked"
			s.mu.RLock()
			if s.currentUser != nil {
				resp.User = *s.currentUser
			}
			s.mu.RUnlock()
		}
	}

	return resp, nil
}

func (s *AuthService) GetGoogleWebClientID() (string, error) {
	if v := strings.TrimSpace(os.Getenv("GOOGLE_WEB_CLIENT_ID")); v != "" {
		return v, nil
	}
	if s.client == nil {
		return "", errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cfg, err := s.client.GetOAuthConfig(ctx, "google")
	if err != nil {
		return "", err
	}
	id := strings.TrimSpace(cfg.ClientID)
	if id == "" {
		return "", errors.New("Google OAuth client ID is not configured on the server")
	}
	return id, nil
}

func (s *AuthService) OAuthLoginWithIDToken(provider, idToken string) (*platform.AuthResponse, error) {
	if s.client == nil {
		return nil, errors.New("server client unavailable")
	}
	provider = strings.ToLower(strings.TrimSpace(provider))
	idToken = strings.TrimSpace(idToken)
	if idToken == "" {
		return nil, errors.New("missing OAuth ID token")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	resp, err := s.client.OAuthLoginWithIDToken(ctx, provider, idToken, s.getDeviceName())
	if err != nil {
		return nil, err
	}
	return s.finishOAuthLogin(resp)
}

func (s *AuthService) OAuthLogin(provider string) (*platform.AuthResponse, error) {
	if s.client == nil {
		return nil, errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	cfg, err := s.client.GetOAuthConfig(ctx, provider)
	if err != nil {
		return nil, err
	}

	code, verifier, redirectURI, err := s.runOAuthBrowserFlow(ctx, cfg)
	if err != nil {
		return nil, err
	}

	resp, err := s.client.OAuthLogin(ctx, provider, code, verifier, redirectURI, s.getDeviceName())
	if err != nil {
		return nil, err
	}

	return s.finishOAuthLogin(resp)
}

func (s *AuthService) runOAuthBrowserFlow(ctx context.Context, cfg *platform.OAuthProviderConfig) (string, string, string, error) {
	verifierBytes := make([]byte, 32)
	if _, err := rand.Read(verifierBytes); err != nil {
		return "", "", "", err
	}
	verifier := base64.RawURLEncoding.EncodeToString(verifierBytes)
	h := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(h[:])

	stateBytes := make([]byte, 16)
	_, _ = rand.Read(stateBytes)
	state := base64.RawURLEncoding.EncodeToString(stateBytes)

	stopKeepAlive := mobile.StartOAuthKeepAlive("Koda DB")
	defer stopKeepAlive()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", "", "", fmt.Errorf("failed to start OAuth callback listener: %w", err)
	}
	defer ln.Close()

	port := ln.Addr().(*net.TCPAddr).Port
	redirectURI := fmt.Sprintf("http://127.0.0.1:%d/callback", port)

	type cbResult struct {
		code string
		err  error
	}
	resCh := make(chan cbResult, 1)

	mux := http.NewServeMux()
	mux.HandleFunc("/callback", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if errParam := q.Get("error"); errParam != "" {
			desc := q.Get("error_description")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprintf(w, "<html><body><h2>Sign-in failed</h2><p>%s</p></body></html>", html.EscapeString(desc))
			resCh <- cbResult{err: fmt.Errorf("oauth error: %s (%s)", errParam, desc)}
			return
		}
		if q.Get("state") != state {
			http.Error(w, "Invalid OAuth state", http.StatusBadRequest)
			resCh <- cbResult{err: errors.New("invalid OAuth state")}
			return
		}
		code := q.Get("code")
		if code == "" {
			http.Error(w, "Missing authorization code", http.StatusBadRequest)
			resCh <- cbResult{err: errors.New("missing authorization code")}
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		actionHTML := `<button type="button" class="btn" onclick="closeAndOpen()">Close &amp; Open Koda DB</button><div id="fallback" class="fallback">You can close this tab manually and return to the Koda DB app.</div>`
		if runtime.GOOS == "android" {
			actionHTML = `<a class="btn" href="intent://callback#Intent;package=cloud.kodahq.db;end" onclick="setTimeout(function(){window.close();},300)">Close &amp; Open Koda DB</a>`
		}
		fmt.Fprintf(w, `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Login successful! - Koda DB</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0b1120; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .card { max-width: 420px; width: 90%%; background: #111827; border: 1px solid #1e293b; border-radius: 16px; padding: 32px 28px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
  .badge { width: 52px; height: 52px; margin: 0 auto 18px; border-radius: 9999px; background: rgba(16,185,129,0.14); border: 1px solid rgba(16,185,129,0.35); color: #34d399; display: flex; align-items: center; justify-content: center; font-size: 26px; font-weight: 700; }
  h1 { margin: 0 0 10px; font-size: 20px; font-weight: 700; color: #f8fafc; }
  p { margin: 0; font-size: 14px; line-height: 1.6; color: #94a3b8; }
  .hint { margin-top: 14px; padding: 10px 14px; border-radius: 10px; background: rgba(16,185,129,0.1); border: 1px solid rgba(16,185,129,0.25); color: #6ee7b7; font-size: 13px; font-weight: 500; }
  .btn { display: inline-block; margin-top: 18px; padding: 11px 22px; border: 0; border-radius: 10px; background: #10B981; color: #0b1120; text-decoration: none; font-size: 13px; font-weight: 700; cursor: pointer; transition: background 0.15s ease; }
  .btn:hover { background: #059669; }
  .fallback { display: none; margin-top: 12px; font-size: 12px; color: #94a3b8; }
</style>
</head>
<body>
  <div class="card">
    <div class="badge">&#10003;</div>
    <h1>Login successful!</h1>
    <p>Your account has been authenticated. You can close this tab and return to Koda DB.</p>
    %s
  </div>
  <script>
    function closeAndOpen() {
      window.open('', '_self');
      window.close();
      setTimeout(function () {
        var el = document.getElementById('fallback');
        if (el) el.style.display = 'block';
      }, 250);
    }
  </script>
</body>
</html>`, actionHTML)
		resCh <- cbResult{code: code}
	})

	srv := &http.Server{
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		_ = srv.Serve(ln)
	}()
	defer func() {
		shutCtx, shutCancel := context.WithTimeout(context.Background(), time.Second)
		defer shutCancel()
		_ = srv.Shutdown(shutCtx)
	}()

	u, err := url.Parse(cfg.AuthURL)
	if err != nil {
		return "", "", "", err
	}
	q := u.Query()
	q.Set("client_id", cfg.ClientID)
	q.Set("redirect_uri", redirectURI)
	q.Set("response_type", "code")
	q.Set("scope", cfg.Scopes)
	q.Set("state", state)
	q.Set("code_challenge", challenge)
	q.Set("code_challenge_method", "S256")
	u.RawQuery = q.Encode()

	if err := s.openBrowserURL(u.String()); err != nil {
		return "", "", "", fmt.Errorf("failed to open browser: %w", err)
	}

	select {
	case res := <-resCh:
		if res.err != nil {
			return "", "", "", res.err
		}
		return res.code, verifier, redirectURI, nil
	case <-ctx.Done():
		return "", "", "", errors.New("OAuth sign-in timed out")
	}
}

func (s *AuthService) openBrowserURL(targetURL string) error {
	if runtime.GOOS == "android" || runtime.GOOS == "ios" {
		application.Mobile.OpenURL(targetURL)
		return nil
	}
	if s.appGetter != nil {
		if app := s.appGetter(); app != nil && app.Browser != nil {
			if err := app.Browser.OpenURL(targetURL); err == nil {
				return nil
			}
		}
	}
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", targetURL).Start()
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", targetURL).Start()
	default:
		return exec.Command("xdg-open", targetURL).Start()
	}
}

// --- E2EE Key Management ---

func (s *AuthService) GetKeyStatus() string {
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil || u.IsGuest {
		return "unlocked"
	}
	return s.computeKeyStatus(u.Email, u.PublicKey)
}

func (s *AuthService) SetupEncryptionKeys() (string, error) {
	s.mu.RLock()
	u := s.currentUser
	token := s.accessToken
	s.mu.RUnlock()
	if u == nil || u.IsGuest || token == "" {
		return "", errors.New("must be signed in to set up encryption keys")
	}

	pubKey, privKey, err := s.keyManager.GenerateRSAKeyPair()
	if err != nil {
		return "", err
	}
	recoveryCode, err := s.keyManager.GenerateRecoveryCode()
	if err != nil {
		return "", err
	}
	encPriv, err := s.keyManager.EncryptPrivateKeyWithRecoveryCode(privKey, recoveryCode)
	if err != nil {
		return "", err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	updatedUser, err := s.client.SetupEncryptionKeys(ctx, token, pubKey, encPriv)
	if err != nil {
		return "", err
	}

	if err := s.keyManager.SaveKeyPair(u.Email, pubKey, privKey); err != nil {
		return "", err
	}
	_ = s.keyManager.SaveRecoveryCode(u.Email, recoveryCode)

	s.mu.Lock()
	s.currentUser = updatedUser
	rt := s.refreshToken
	s.mu.Unlock()
	if s.sessionStore != nil {
		_ = s.sessionStore.SaveSession(updatedUser, token, rt)
	}

	return recoveryCode, nil
}

func (s *AuthService) UnlockWithPassword(password string) error {
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil || u.IsGuest {
		return errors.New("not signed in")
	}
	if u.EncryptedPrivateKey == "" {
		return errors.New("no encrypted private key on account")
	}
	privKey, err := s.keyManager.DecryptPrivateKey(u.EncryptedPrivateKey, password)
	if err != nil {
		return errors.New("incorrect password or unable to decrypt key")
	}
	return s.keyManager.SaveKeyPair(u.Email, u.PublicKey, privKey)
}

func (s *AuthService) UnlockWithRecoveryCode(recoveryCode string) error {
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil || u.IsGuest {
		return errors.New("not signed in")
	}
	if u.EncryptedPrivateKey == "" {
		return errors.New("no encrypted private key on account")
	}
	privKey, err := s.keyManager.DecryptPrivateKeyWithRecoveryCode(u.EncryptedPrivateKey, recoveryCode)
	if err != nil {
		return errors.New("invalid recovery code")
	}
	if err := s.keyManager.SaveKeyPair(u.Email, u.PublicKey, privKey); err != nil {
		return err
	}
	_ = s.keyManager.SaveRecoveryCode(u.Email, recoveryCode)
	return nil
}

func (s *AuthService) StartDeviceApproval() (*platform.DeviceApprovalInfo, error) {
	return s.RequestDeviceApproval()
}

func (s *AuthService) RequestDeviceApproval() (*platform.DeviceApprovalInfo, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, errors.New("not authenticated")
	}
	tempPub, tempPriv, err := s.keyManager.GenerateRSAKeyPair()
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	s.pendingPrivKey = tempPriv
	s.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.CreateDeviceApproval(ctx, token, tempPub, s.getDeviceName())
}

func (s *AuthService) PollDeviceApproval(requestID string) (*platform.DeviceApprovalInfo, error) {
	s.mu.RLock()
	token := s.accessToken
	u := s.currentUser
	tempPriv := s.pendingPrivKey
	s.mu.RUnlock()
	if token == "" || s.client == nil || u == nil {
		return nil, errors.New("not authenticated")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	info, err := s.client.GetDeviceApprovalStatus(ctx, token, requestID)
	if err != nil {
		return nil, err
	}
	if strings.EqualFold(info.Status, "approved") && info.EncryptedPayload != "" && tempPriv != "" {
		plain, decErr := security.DecryptHybridPayload(info.EncryptedPayload, tempPriv)
		if decErr != nil {
			return nil, fmt.Errorf("failed to decrypt transferred key: %w", decErr)
		}
		privPEM := string(plain)
		pubPEM, pubErr := s.keyManager.ExtractPublicKeyFromPrivateKey(privPEM)
		if pubErr != nil {
			pubPEM = u.PublicKey
		}
		if err := s.keyManager.SaveKeyPair(u.Email, pubPEM, privPEM); err != nil {
			return nil, err
		}
		s.mu.Lock()
		s.pendingPrivKey = ""
		s.mu.Unlock()
	}
	return info, nil
}

func (s *AuthService) ListPendingDeviceApprovals() ([]*platform.DeviceApprovalInfo, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.ListPendingDeviceApprovals(ctx, token)
}

func (s *AuthService) ApproveDeviceRequest(requestID string) error {
	s.mu.RLock()
	token := s.accessToken
	u := s.currentUser
	s.mu.RUnlock()
	if token == "" || s.client == nil || u == nil {
		return errors.New("not authenticated")
	}
	_, privKey, err := s.keyManager.GetKeyPair(u.Email)
	if err != nil || privKey == "" {
		return errors.New("local private key is not unlocked")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	info, err := s.client.GetDeviceApprovalStatus(ctx, token, requestID)
	if err != nil {
		return err
	}
	payload, err := security.EncryptHybridPayload([]byte(privKey), info.TempPublicKey)
	if err != nil {
		return err
	}
	return s.client.ApproveDevice(ctx, token, requestID, payload)
}

func (s *AuthService) RejectDeviceApproval(requestID string) error {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return errors.New("not authenticated")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.RejectDeviceApproval(ctx, token, requestID)
}

func (s *AuthService) GetRecoveryCode() (string, error) {
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil || u.IsGuest {
		return "", errors.New("not signed in")
	}
	return s.keyManager.GetRecoveryCode(u.Email)
}

func (s *AuthService) ImportPrivateKey(pemContent string) error {
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil || u.IsGuest {
		return errors.New("not signed in")
	}
	pubPEM, err := s.keyManager.ExtractPublicKeyFromPrivateKey(pemContent)
	if err != nil {
		return err
	}
	return s.keyManager.SaveKeyPair(u.Email, pubPEM, strings.TrimSpace(pemContent))
}

func (s *AuthService) ExportPrivateKey() (string, error) {
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil || u.IsGuest {
		return "", errors.New("not signed in")
	}
	_, privPEM, err := s.keyManager.GetKeyPair(u.Email)
	return privPEM, err
}

// --- Subscription & Billing ---

func (s *AuthService) GetSubscriptionPlans() ([]*platform.Plan, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if s.client == nil {
		return nil, errors.New("server client unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.GetPlans(ctx, token)
}

func (s *AuthService) ValidateVoucher(code, planID, planPricingID string, seats int) (*platform.VoucherValidation, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, errors.New("must be signed in")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.ValidateVoucher(ctx, token, code, planID, planPricingID, seats)
}

func (s *AuthService) CreateInvoice(planID, planPricingID string, seats int, voucherCode string) (*platform.Invoice, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, errors.New("must be signed in")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return s.client.CreateInvoice(ctx, token, "", planID, planPricingID, seats, voucherCode)
}

func (s *AuthService) ListInvoices(page, limit int, statuses []string, search string) (*platform.InvoiceListResponse, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, errors.New("must be signed in")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return s.client.ListInvoices(ctx, token, "", page, limit, statuses, search)
}

func (s *AuthService) CancelInvoice(invoiceID string) (*platform.Invoice, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, errors.New("must be signed in")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return s.client.CancelInvoice(ctx, token, invoiceID)
}

func (s *AuthService) GetPaymentMethods(amount int64) ([]*platform.PaymentFeeItem, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, errors.New("must be signed in")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.client.GetPaymentMethods(ctx, token, amount)
}

func (s *AuthService) CreatePaymentTransaction(invoiceID, paymentMethod string) (*platform.PaymentTransactionResponse, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, errors.New("must be signed in")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	return s.client.CreatePaymentTransaction(ctx, token, invoiceID, paymentMethod)
}

func (s *AuthService) CheckPaymentStatus(invoiceID string) (*platform.PaymentStatusResponse, error) {
	s.mu.RLock()
	token := s.accessToken
	s.mu.RUnlock()
	if token == "" || s.client == nil {
		return nil, errors.New("must be signed in")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	res, err := s.client.CheckPaymentStatus(ctx, token, invoiceID)
	if err == nil && res != nil && res.IsPaid {
		// Refresh current user so Plan/SubscriptionEndAt reflects Pro immediately.
		_, _ = s.GetCurrentUser()
	}
	return res, err
}

// --- E2E Config Auto-Sync ---

const syncPasswordsSettingKey = "sync_passwords"

const syncRevisionSettingKey = "koda_db_sync_revision"

type syncSettingPayload struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

func formatTimeRFC3339(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

func encryptSyncJSON(v any, pubKey string) (string, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return "", err
	}
	return security.EncryptHybridPayload(raw, pubKey)
}

func (s *AuthService) loadSyncRevision() int64 {
	s.mu.RLock()
	rev := s.syncRevision
	s.mu.RUnlock()
	if rev > 0 {
		return rev
	}
	if s.store == nil {
		return 0
	}
	settings, err := s.store.GetSettings()
	if err != nil {
		return 0
	}
	if raw := strings.TrimSpace(settings[syncRevisionSettingKey]); raw != "" {
		if parsed, err := strconv.ParseInt(raw, 10, 64); err == nil && parsed > 0 {
			s.mu.Lock()
			s.syncRevision = parsed
			s.mu.Unlock()
			return parsed
		}
	}
	return 0
}

func (s *AuthService) saveSyncRevision(rev int64) {
	s.mu.Lock()
	s.syncRevision = rev
	s.mu.Unlock()
	if s.store != nil && rev > 0 {
		_ = s.store.SaveSetting(syncRevisionSettingKey, strconv.FormatInt(rev, 10))
	}
}

func (s *AuthService) GetSyncPasswords() bool {
	return true
}

func (s *AuthService) SetSyncPasswords(enabled bool) error {
	if s.store == nil {
		return errors.New("store unavailable")
	}
	val := "false"
	if enabled {
		val = "true"
	}
	if err := s.store.SaveSetting(syncPasswordsSettingKey, val); err != nil {
		return err
	}
	s.ScheduleAutoSync()
	return nil
}

func (s *AuthService) ScheduleAutoSync() {
	s.mu.RLock()
	u := s.currentUser
	token := s.accessToken
	s.mu.RUnlock()
	if u == nil || u.IsGuest || token == "" || s.client == nil || s.store == nil {
		return
	}

	s.syncMu.Lock()
	if s.syncTimer != nil {
		s.syncTimer.Stop()
	}
	s.syncTimer = time.AfterFunc(2*time.Second, func() {
		_ = s.PushConfig()
	})
	s.syncMu.Unlock()
}

func ensureSyncUUID(userID, raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if parsed, err := uuid.Parse(trimmed); err == nil {
		return parsed.String()
	}
	scope := strings.TrimSpace(userID)
	if scope != "" {
		return uuid.NewSHA1(uuid.NameSpaceOID, []byte("koda-db:"+scope+":"+trimmed)).String()
	}
	return uuid.NewSHA1(uuid.NameSpaceOID, []byte("koda-db:"+trimmed)).String()
}

func (s *AuthService) PushConfig() error {
	s.mu.RLock()
	u := s.currentUser
	token := s.accessToken
	s.mu.RUnlock()

	if u == nil || u.IsGuest || token == "" || s.client == nil || s.store == nil {
		return nil
	}

	pubKey := strings.TrimSpace(u.PublicKey)
	if pubKey == "" {
		if pub, _, err := s.keyManager.GetKeyPair(u.Email); err == nil {
			pubKey = strings.TrimSpace(pub)
		}
	}
	if pubKey == "" {
		return errors.New("E2E public key not initialized")
	}

	ctx := context.Background()
	folders, _ := s.store.ListFolders(ctx)
	conns, _ := s.store.ListConnections(ctx)
	worksheets, _ := s.store.ListWorksheets(ctx, "")
	snippets, _ := s.store.ListSnippets(ctx)
	workspaces, _ := s.store.ListWorkspaces(ctx)
	settings, _ := s.store.GetSettings()

	syncPasswords := s.GetSyncPasswords()
	req := &kodadbv1.PushSyncRequest{
		BaseRevision: s.loadSyncRevision(),
	}

	ensureUUID := func(raw string) string {
		return ensureSyncUUID(u.ID, raw)
	}

	for _, f := range folders {
		f.ID = ensureUUID(f.ID)
		parentID := ""
		if f.ParentID != nil && strings.TrimSpace(*f.ParentID) != "" {
			normParent := ensureUUID(*f.ParentID)
			f.ParentID = &normParent
			parentID = normParent
		}
		enc, err := encryptSyncJSON(f, pubKey)
		if err != nil {
			return err
		}
		req.ConnectionFolders = append(req.ConnectionFolders, &kodadbv1.SyncConnectionFolder{
			Id:               f.ID,
			ParentId:         parentID,
			EncryptedPayload: enc,
			CreatedAt:        formatTimeRFC3339(f.CreatedAt),
		})
	}

	for _, c := range conns {
		c.ID = ensureUUID(c.ID)
		if !syncPasswords {
			c.Password = ""
			c.SSHPassword = ""
		}
		folderID := ""
		if c.FolderID != nil && strings.TrimSpace(*c.FolderID) != "" {
			normFolder := ensureUUID(*c.FolderID)
			c.FolderID = &normFolder
			folderID = normFolder
		}
		enc, err := encryptSyncJSON(c, pubKey)
		if err != nil {
			return err
		}
		req.Connections = append(req.Connections, &kodadbv1.SyncConnection{
			Id:               c.ID,
			FolderId:         folderID,
			EncryptedPayload: enc,
			CreatedAt:        formatTimeRFC3339(c.CreatedAt),
			UpdatedAt:        formatTimeRFC3339(c.UpdatedAt),
		})
	}

	for _, w := range worksheets {
		w.ID = ensureUUID(w.ID)
		w.ConnectionID = ensureUUID(w.ConnectionID)
		enc, err := encryptSyncJSON(w, pubKey)
		if err != nil {
			return err
		}
		req.Worksheets = append(req.Worksheets, &kodadbv1.SyncWorksheet{
			Id:               w.ID,
			ConnectionId:     w.ConnectionID,
			EncryptedPayload: enc,
			UpdatedAt:        formatTimeRFC3339(w.UpdatedAt),
		})
	}

	for _, ws := range workspaces {
		ws.ID = ensureUUID(ws.ID)
		enc, err := encryptSyncJSON(ws, pubKey)
		if err != nil {
			return err
		}
		req.Workspaces = append(req.Workspaces, &kodadbv1.SyncWorkspace{
			Id:               ws.ID,
			EncryptedPayload: enc,
			CreatedAt:        formatTimeRFC3339(ws.CreatedAt),
			UpdatedAt:        formatTimeRFC3339(ws.UpdatedAt),
		})
	}

	for _, sn := range snippets {
		sn.ID = ensureUUID(sn.ID)
		enc, err := encryptSyncJSON(sn, pubKey)
		if err != nil {
			return err
		}
		req.QuerySnippets = append(req.QuerySnippets, &kodadbv1.SyncQuerySnippet{
			Id:               sn.ID,
			EncryptedPayload: enc,
			CreatedAt:        sn.CreatedAt,
			UpdatedAt:        sn.UpdatedAt,
		})
	}

	for k, v := range settings {
		if k == syncPasswordsSettingKey || k == syncRevisionSettingKey {
			continue // keep local device preferences and sync cursor local-only
		}
		enc, err := encryptSyncJSON(syncSettingPayload{Key: k, Value: v}, pubKey)
		if err != nil {
			return err
		}
		req.Settings = append(req.Settings, &kodadbv1.SyncSetting{
			Key:              k,
			EncryptedPayload: enc,
		})
	}

	// Dedicated per-entity E2E encrypted vault sync (db.vault_tables & db.vault_entries).
	if vaultTables, vtErr := s.store.ListAllVaultTablesForSync(ctx); vtErr == nil {
		for _, vt := range vaultTables {
			vt.ID = ensureUUID(vt.ID)
			vt.ConnectionID = ensureUUID(vt.ConnectionID)
			enc, err := encryptSyncJSON(vt, pubKey)
			if err != nil {
				return err
			}
			req.VaultTables = append(req.VaultTables, &kodadbv1.SyncVaultTable{
				Id:               vt.ID,
				ConnectionId:     vt.ConnectionID,
				EncryptedPayload: enc,
				CreatedAt:        formatTimeRFC3339(vt.CreatedAt),
				UpdatedAt:        formatTimeRFC3339(vt.UpdatedAt),
			})
		}
	}
	if vaultEntries, veErr := s.store.ListAllVaultEntriesForSync(ctx); veErr == nil {
		for _, ve := range vaultEntries {
			ve.ID = ensureUUID(ve.ID)
			ve.ConnectionID = ensureUUID(ve.ConnectionID)
			ve.TableID = ensureUUID(ve.TableID)
			enc, err := encryptSyncJSON(ve, pubKey)
			if err != nil {
				return err
			}
			req.VaultEntries = append(req.VaultEntries, &kodadbv1.SyncVaultEntry{
				Id:               ve.ID,
				ConnectionId:     ve.ConnectionID,
				TableId:          ve.TableID,
				EncryptedPayload: enc,
				CreatedAt:        formatTimeRFC3339(ve.CreatedAt),
				UpdatedAt:        formatTimeRFC3339(ve.UpdatedAt),
			})
		}
	}

	rpcCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	res, err := s.client.PushDBSync(rpcCtx, token, req)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			res, err = s.client.PushDBSync(rpcCtx, tokens.AccessToken, req)
		}
	}
	if err != nil {
		return err
	}

	s.saveSyncRevision(res.GetRevision())
	return nil
}

func (s *AuthService) PullConfig() error {
	s.mu.RLock()
	u := s.currentUser
	token := s.accessToken
	s.mu.RUnlock()

	if u == nil || u.IsGuest || token == "" || s.client == nil || s.store == nil {
		return nil
	}

	_, privKey, err := s.keyManager.GetKeyPair(u.Email)
	if err != nil || privKey == "" {
		return errors.New("E2E private key is locked")
	}

	sinceRev := s.loadSyncRevision()
	ctx := context.Background()
	rpcCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	res, err := s.client.PullDBSync(rpcCtx, token, sinceRev)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			res, err = s.client.PullDBSync(rpcCtx, tokens.AccessToken, sinceRev)
		}
	}
	if err != nil {
		return err
	}
	if res == nil {
		return nil
	}

	s.isPulling.Store(true)
	defer s.isPulling.Store(false)

	for _, item := range res.GetConnectionFolders() {
		if item.GetDeletedAt() != "" {
			_ = s.store.DeleteFolder(ctx, item.GetId())
			continue
		}
		if strings.TrimSpace(item.GetEncryptedPayload()) == "" {
			continue
		}
		plain, decErr := security.DecryptHybridPayload(item.GetEncryptedPayload(), privKey)
		if decErr != nil {
			continue
		}
		var f store.ConnectionFolder
		if json.Unmarshal(plain, &f) == nil {
			if f.ID == "" {
				f.ID = item.GetId()
			}
			_, _ = s.store.SaveFolder(ctx, f)
		}
	}

	for _, item := range res.GetConnections() {
		if item.GetDeletedAt() != "" {
			_ = s.store.DeleteConnection(ctx, item.GetId())
			continue
		}
		if strings.TrimSpace(item.GetEncryptedPayload()) == "" {
			continue
		}
		plain, decErr := security.DecryptHybridPayload(item.GetEncryptedPayload(), privKey)
		if decErr != nil {
			continue
		}
		var c store.ConnectionConfig
		if json.Unmarshal(plain, &c) == nil {
			if c.ID == "" {
				c.ID = item.GetId()
			}
			if c.Password == "" || c.SSHPassword == "" {
				if existing, getErr := s.store.GetConnection(ctx, c.ID); getErr == nil && existing != nil {
					if c.Password == "" {
						c.Password = existing.Password
					}
					if c.SSHPassword == "" {
						c.SSHPassword = existing.SSHPassword
					}
				}
			}
			_, _ = s.store.SaveConnection(ctx, c)
		}
	}

	for _, item := range res.GetWorksheets() {
		if item.GetDeletedAt() != "" {
			_ = s.store.DeleteWorksheet(ctx, item.GetId())
			continue
		}
		if strings.TrimSpace(item.GetEncryptedPayload()) == "" {
			continue
		}
		plain, decErr := security.DecryptHybridPayload(item.GetEncryptedPayload(), privKey)
		if decErr != nil {
			continue
		}
		var w store.Worksheet
		if json.Unmarshal(plain, &w) == nil {
			if w.ID == "" {
				w.ID = item.GetId()
			}
			_, _ = s.store.SaveWorksheet(ctx, w)
		}
	}

	for _, item := range res.GetQuerySnippets() {
		if item.GetDeletedAt() != "" {
			_ = s.store.DeleteSnippet(ctx, item.GetId())
			continue
		}
		if strings.TrimSpace(item.GetEncryptedPayload()) == "" {
			continue
		}
		plain, decErr := security.DecryptHybridPayload(item.GetEncryptedPayload(), privKey)
		if decErr != nil {
			continue
		}
		var sn store.QuerySnippet
		if json.Unmarshal(plain, &sn) == nil {
			if sn.ID == "" {
				sn.ID = item.GetId()
			}
			_, _ = s.store.SaveSnippet(ctx, sn)
		}
	}

	for _, item := range res.GetWorkspaces() {
		if item.GetDeletedAt() != "" {
			_ = s.store.DeleteWorkspace(ctx, item.GetId())
			continue
		}
		if strings.TrimSpace(item.GetEncryptedPayload()) == "" {
			continue
		}
		plain, decErr := security.DecryptHybridPayload(item.GetEncryptedPayload(), privKey)
		if decErr != nil {
			continue
		}
		var ws store.WorkspaceSnapshot
		if json.Unmarshal(plain, &ws) == nil {
			if ws.ID == "" {
				ws.ID = item.GetId()
			}
			_, _ = s.store.SaveWorkspace(ctx, ws)
		}
	}

	for _, item := range res.GetSettings() {
		key := item.GetKey()
		if key == syncPasswordsSettingKey || key == syncRevisionSettingKey {
			continue // keep local device preferences and sync cursor local-only
		}
		if item.GetDeletedAt() != "" || strings.TrimSpace(item.GetEncryptedPayload()) == "" {
			continue
		}
		plain, decErr := security.DecryptHybridPayload(item.GetEncryptedPayload(), privKey)
		if decErr != nil {
			continue
		}
		var st syncSettingPayload
		if json.Unmarshal(plain, &st) == nil {
			if st.Key != "" {
				key = st.Key
			}
			if key == syncPasswordsSettingKey || key == syncRevisionSettingKey {
				continue
			}
			_ = s.store.SaveSetting(key, st.Value)
		}
	}

	for _, item := range res.GetVaultTables() {
		if item.GetDeletedAt() != "" {
			_ = s.store.DeleteVaultTableByID(ctx, item.GetId())
			continue
		}
		if strings.TrimSpace(item.GetEncryptedPayload()) == "" {
			continue
		}
		plain, decErr := security.DecryptHybridPayload(item.GetEncryptedPayload(), privKey)
		if decErr != nil {
			continue
		}
		var vt store.VaultTable
		if json.Unmarshal(plain, &vt) == nil {
			if vt.ID == "" {
				vt.ID = item.GetId()
			}
			if vt.ConnectionID == "" {
				vt.ConnectionID = item.GetConnectionId()
			}
			_ = s.store.UpsertVaultTableFromSync(ctx, vt)
		}
	}

	for _, item := range res.GetVaultEntries() {
		if item.GetDeletedAt() != "" {
			_ = s.store.DeleteVaultEntryByID(ctx, item.GetId())
			continue
		}
		if strings.TrimSpace(item.GetEncryptedPayload()) == "" {
			continue
		}
		plain, decErr := security.DecryptHybridPayload(item.GetEncryptedPayload(), privKey)
		if decErr != nil {
			continue
		}
		var ve store.VaultEntry
		if json.Unmarshal(plain, &ve) == nil && ve.ConnectionID != "" && ve.Key != "" {
			if ve.ID == "" {
				ve.ID = item.GetId()
			}
			_ = s.store.SetVaultEntry(ctx, ve)
		}
	}

	s.saveSyncRevision(res.GetRevision())
	return nil
}

func (s *AuthService) authenticatedToken() (string, error) {
	s.mu.RLock()
	u := s.currentUser
	token := s.accessToken
	s.mu.RUnlock()

	if u == nil || u.IsGuest || token == "" {
		return "", errors.New("must be signed in")
	}
	if s.client == nil {
		return "", errors.New("server client unavailable")
	}
	return token, nil
}

func isAuthExpiredErr(err error) bool {
	if err == nil {
		return false
	}
	lower := strings.ToLower(err.Error())
	return strings.Contains(lower, "unauthenticated") ||
		strings.Contains(lower, "expired") ||
		strings.Contains(lower, "invalid token")
}

// UpdateProfile updates the current user's profile (e.g. language, theme, name, timezone) on the platform server.
func (s *AuthService) UpdateProfile(name, timezone, language, theme string) (*platform.User, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}

	s.mu.RLock()
	cur := s.currentUser
	s.mu.RUnlock()
	if cur != nil {
		if strings.TrimSpace(name) == "" {
			name = cur.Name
		}
		if strings.TrimSpace(timezone) == "" {
			timezone = cur.Timezone
		}
		if strings.TrimSpace(language) == "" {
			language = cur.Language
		}
		if strings.TrimSpace(theme) == "" {
			theme = cur.Theme
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	updated, err := s.client.UpdateProfile(ctx, token, name, timezone, language, theme)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			updated, err = s.client.UpdateProfile(ctx, tokens.AccessToken, name, timezone, language, theme)
		}
	}
	if err != nil {
		return nil, err
	}

	if updated != nil {
		s.mu.Lock()
		s.currentUser = updated
		tok := s.accessToken
		rt := s.refreshToken
		s.mu.Unlock()
		if s.sessionStore != nil {
			_ = s.sessionStore.SaveSession(updated, tok, rt)
		}
	}
	return updated, nil
}

// ListSessions lists all active sessions for the current user (max 3 per account).
func (s *AuthService) ListSessions() ([]*platform.UserSession, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	sessions, err := s.client.ListSessions(ctx, token)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			sessions, err = s.client.ListSessions(ctx, tokens.AccessToken)
		}
	}
	return sessions, err
}

// RevokeSession revokes a specific user session by ID.
func (s *AuthService) RevokeSession(sessionID string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	err = s.client.RevokeSession(ctx, token, sessionID)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.RevokeSession(ctx, tokens.AccessToken, sessionID)
		}
	}
	return err
}

// CheckServerStatus checks if the backend platform server is reachable.
func (s *AuthService) CheckServerStatus() bool {
	if s.client == nil {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	return s.client.Ping(ctx)
}

// RevokeAllOtherSessions revokes all active sessions except the current one.
func (s *AuthService) RevokeAllOtherSessions() error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	err = s.client.RevokeAllOtherSessions(ctx, token)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.RevokeAllOtherSessions(ctx, tokens.AccessToken)
		}
	}
	return err
}

// RequestChangeEmail sends a 6-digit OTP to the new email address to initiate an email change.
func (s *AuthService) RequestChangeEmail(newEmail string) error {
	newEmail = strings.TrimSpace(strings.ToLower(newEmail))
	if newEmail == "" {
		return errors.New("email address is required")
	}
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.RequestChangeEmail(ctx, token, newEmail)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.RequestChangeEmail(ctx, tokens.AccessToken, newEmail)
		}
	}
	return err
}

// VerifyChangeEmail verifies the OTP and updates the user's email address.
func (s *AuthService) VerifyChangeEmail(newEmail, otp string) (*platform.User, error) {
	newEmail = strings.TrimSpace(strings.ToLower(newEmail))
	otp = strings.TrimSpace(otp)
	if newEmail == "" || otp == "" {
		return nil, errors.New("email and OTP are required")
	}
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	user, err := s.client.VerifyChangeEmail(ctx, token, newEmail, otp)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			user, err = s.client.VerifyChangeEmail(ctx, tokens.AccessToken, newEmail, otp)
		}
	}
	if err != nil {
		return nil, err
	}
	if user != nil {
		s.mu.Lock()
		s.currentUser = user
		tok := s.accessToken
		rt := s.refreshToken
		s.mu.Unlock()
		if s.sessionStore != nil {
			_ = s.sessionStore.SaveSession(user, tok, rt)
		}
	}
	return user, nil
}

// ChangePassword updates the authenticated user's password.
func (s *AuthService) ChangePassword(oldPassword, newPassword string) error {
	if oldPassword == "" || newPassword == "" {
		return errors.New("old and new passwords are required")
	}
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.ChangePassword(ctx, token, oldPassword, newPassword)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.ChangePassword(ctx, tokens.AccessToken, oldPassword, newPassword)
		}
	}
	return err
}

// SetPassword sets a password for an OAuth-only account.
func (s *AuthService) SetPassword(newPassword string) error {
	if len(newPassword) < 6 {
		return errors.New("password must be at least 6 characters")
	}
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	err = s.client.SetPassword(ctx, token, newPassword)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.SetPassword(ctx, tokens.AccessToken, newPassword)
		}
	}
	if err != nil {
		return err
	}
	s.mu.Lock()
	if s.currentUser != nil {
		s.currentUser.HasPassword = true
		if s.sessionStore != nil {
			_ = s.sessionStore.SaveSession(s.currentUser, s.accessToken, s.refreshToken)
		}
	}
	s.mu.Unlock()
	return nil
}

// ListLinkedIdentities returns the linked OAuth providers (Google, GitHub) and password status.
func (s *AuthService) ListLinkedIdentities() (*platform.LinkedIdentitiesResult, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	res, err := s.client.ListLinkedIdentities(ctx, token)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			res, err = s.client.ListLinkedIdentities(ctx, tokens.AccessToken)
		}
	}
	return res, err
}

// LinkOAuthIdentity links a Google or GitHub OAuth account to the current user.
func (s *AuthService) LinkOAuthIdentity(provider string) (*platform.OAuthIdentity, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	cfg, err := s.client.GetOAuthConfig(ctx, provider)
	if err != nil {
		return nil, err
	}
	code, verifier, redirectURI, err := s.runOAuthBrowserFlow(ctx, cfg)
	if err != nil {
		return nil, err
	}

	res, err := s.client.LinkOAuthIdentity(ctx, token, provider, code, verifier, redirectURI)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			res, err = s.client.LinkOAuthIdentity(ctx, tokens.AccessToken, provider, code, verifier, redirectURI)
		}
	}
	return res, err
}

// UnlinkOAuthIdentity disconnects a linked OAuth provider from the current user.
func (s *AuthService) UnlinkOAuthIdentity(provider string) error {
	token, err := s.authenticatedToken()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	err = s.client.UnlinkOAuthIdentity(ctx, token, provider)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			err = s.client.UnlinkOAuthIdentity(ctx, tokens.AccessToken, provider)
		}
	}
	return err
}

// ViewRecoveryCode verifies the user's password and returns the local E2EE recovery code.
func (s *AuthService) ViewRecoveryCode(password string) (string, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return "", err
	}
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil {
		return "", errors.New("must be signed in")
	}
	if !u.HasPassword {
		return "", errors.New("no password is set on this account; please verify via OAuth or set a password first")
	}
	if strings.TrimSpace(password) == "" {
		return "", errors.New("password is required to view recovery code")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	valid, err := s.client.VerifyPassword(ctx, token, password)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			valid, err = s.client.VerifyPassword(ctx, tokens.AccessToken, password)
		}
	}
	if err != nil {
		return "", err
	}
	if !valid {
		return "", errors.New("invalid password")
	}

	code, err := s.keyManager.GetRecoveryCode(u.Email)
	if err != nil || strings.TrimSpace(code) == "" {
		return "", errors.New("recovery code is not stored on this device; you can rotate to generate a new recovery code")
	}
	return code, nil
}

// ViewRecoveryCodeViaOAuth verifies the user via a connected OAuth provider and returns the local recovery code.
func (s *AuthService) ViewRecoveryCodeViaOAuth(provider string) (string, error) {
	_, err := s.authenticatedToken()
	if err != nil {
		return "", err
	}
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil {
		return "", errors.New("must be signed in")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	cfg, err := s.client.GetOAuthConfig(ctx, provider)
	if err != nil {
		return "", err
	}
	code, verifier, redirectURI, err := s.runOAuthBrowserFlow(ctx, cfg)
	if err != nil {
		return "", err
	}
	resp, err := s.client.OAuthLogin(ctx, provider, code, verifier, redirectURI, "")
	if err != nil {
		return "", err
	}
	if resp.User.ID != u.ID {
		return "", errors.New("OAuth account does not match the currently signed-in user")
	}
	rc, err := s.keyManager.GetRecoveryCode(u.Email)
	if err != nil || strings.TrimSpace(rc) == "" {
		return "", errors.New("recovery code is not stored on this device; you can rotate to generate a new recovery code")
	}
	return rc, nil
}

// RotateRecoveryCode generates a new E2EE recovery code and updates the encrypted private key on the server.
func (s *AuthService) RotateRecoveryCode() (string, error) {
	token, err := s.authenticatedToken()
	if err != nil {
		return "", err
	}
	s.mu.RLock()
	u := s.currentUser
	s.mu.RUnlock()
	if u == nil {
		return "", errors.New("must be signed in")
	}

	pubPEM, privPEM, err := s.keyManager.GetKeyPair(u.Email)
	if err != nil || strings.TrimSpace(privPEM) == "" {
		return "", errors.New("local private key is not unlocked on this device")
	}
	if pubPEM == "" {
		pubPEM, _ = s.keyManager.ExtractPublicKeyFromPrivateKey(privPEM)
	}

	newCode, err := s.keyManager.GenerateRecoveryCode()
	if err != nil {
		return "", err
	}
	encryptedPrivKey, err := s.keyManager.EncryptPrivateKeyWithRecoveryCode(privPEM, newCode)
	if err != nil {
		return "", err
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	updatedUser, err := s.client.SetupEncryptionKeys(ctx, token, pubPEM, encryptedPrivKey)
	if err != nil && isAuthExpiredErr(err) {
		if tokens, rErr := s.RefreshToken(); rErr == nil && tokens != nil && tokens.AccessToken != "" {
			updatedUser, err = s.client.SetupEncryptionKeys(ctx, tokens.AccessToken, pubPEM, encryptedPrivKey)
		}
	}
	if err != nil {
		return "", err
	}

	_ = s.keyManager.SaveRecoveryCode(u.Email, newCode)

	s.mu.Lock()
	if s.currentUser != nil && updatedUser != nil {
		s.currentUser.EncryptedPrivateKey = updatedUser.EncryptedPrivateKey
	}
	s.mu.Unlock()

	return newCode, nil
}
