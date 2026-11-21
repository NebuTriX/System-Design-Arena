// Package auth signs players in with Firebase Authentication (buildathon).
//
// The browser sends a Firebase ID token as "Authorization: Bearer <token>"
// next to its guest X-Player-Id. Middleware verifies the token, finds or
// creates the account's player ID (a first sign-in keeps the guest's ID, and
// with it the rating, handle and history) and rewrites X-Player-Id, so every
// handler keeps reading the player from that one header. A player ID that
// belongs to an account is refused without its token.
//
// Configuration: FIREBASE_PROJECT_ID (falls back to GOOGLE_CLOUD_PROJECT).
// Unset, sign-in is off and the API runs on guest IDs alone, as on main.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"arena/apps/api/pkg/store"
)

// PlayerHeader carries the player ID: from the client as its guest ID, and
// back to it (on the response) as the ID the request was played as.
const PlayerHeader = "X-Player-Id"

// certsURL publishes the keys Firebase signs ID tokens with.
const certsURL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com"

// Claims is what the API keeps from a verified token.
type Claims struct {
	UID   string
	Email string
}

// Verifier checks an ID token.
type Verifier interface {
	Verify(ctx context.Context, token string) (Claims, error)
}

// Firebase verifies Firebase ID tokens for one project.
type Firebase struct {
	Project  string
	CertsURL string
	Client   *http.Client
	Now      func() time.Time

	mu      sync.Mutex
	keys    map[string]*rsa.PublicKey
	expires time.Time
}

// NewFirebase returns a verifier for project.
func NewFirebase(project string) *Firebase {
	return &Firebase{Project: project, CertsURL: certsURL, Client: &http.Client{Timeout: 10 * time.Second}, Now: time.Now}
}

type firebaseClaims struct {
	Email string `json:"email"`
	jwt.RegisteredClaims
}

func (f *Firebase) Verify(ctx context.Context, token string) (Claims, error) {
	var c firebaseClaims
	_, err := jwt.ParseWithClaims(token, &c, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		return f.key(ctx, kid)
	},
		jwt.WithValidMethods([]string{"RS256"}),
		jwt.WithAudience(f.Project),
		jwt.WithIssuer("https://securetoken.google.com/"+f.Project),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithLeeway(30*time.Second),
		jwt.WithTimeFunc(f.Now),
	)
	if err != nil {
		return Claims{}, err
	}
	if c.Subject == "" || len(c.Subject) > 128 {
		return Claims{}, errors.New("token has no valid subject")
	}
	return Claims{UID: c.Subject, Email: c.Email}, nil
}

// key returns the signing key kid, refreshing the published keys when they
// expire or an unknown kid shows up (Google rotates them every few hours).
func (f *Firebase) key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if k, ok := f.keys[kid]; ok && f.Now().Before(f.expires) {
		return k, nil
	}
	if err := f.refresh(ctx); err != nil {
		return nil, err
	}
	if k, ok := f.keys[kid]; ok {
		return k, nil
	}
	return nil, fmt.Errorf("unknown signing key %q", kid)
}

func (f *Firebase) refresh(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, f.CertsURL, nil)
	if err != nil {
		return err
	}
	res, err := f.Client.Do(req)
	if err != nil {
		return fmt.Errorf("fetch firebase keys: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("fetch firebase keys: %s", res.Status)
	}
	var certs map[string]string
	if err := json.NewDecoder(res.Body).Decode(&certs); err != nil {
		return err
	}
	keys := make(map[string]*rsa.PublicKey, len(certs))
	for kid, p := range certs {
		block, _ := pem.Decode([]byte(p))
		if block == nil {
			continue
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			continue
		}
		if k, ok := cert.PublicKey.(*rsa.PublicKey); ok {
			keys[kid] = k
		}
	}
	f.keys, f.expires = keys, f.Now().Add(maxAge(res.Header.Get("Cache-Control")))
	return nil
}

func maxAge(cacheControl string) time.Duration {
	for _, part := range strings.Split(cacheControl, ",") {
		if v, ok := strings.CutPrefix(strings.TrimSpace(part), "max-age="); ok {
			if n, err := strconv.Atoi(v); err == nil && n > 0 {
				return time.Duration(n) * time.Second
			}
		}
	}
	return time.Hour
}

var guestID = regexp.MustCompile(`^[A-Za-z0-9_-]{3,64}$`)

// Middleware resolves the player for every request. With v nil sign-in is off
// and requests pass through untouched.
func Middleware(v Verifier, accounts store.Accounts, log *slog.Logger, next http.Handler) http.Handler {
	if v == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		guest := r.Header.Get(PlayerHeader)
		if !guestID.MatchString(guest) {
			guest = ""
		}
		token, hasToken := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		switch {
		case hasToken && token != "":
			c, err := v.Verify(r.Context(), token)
			if err != nil {
				log.Info("sign-in refused", "err", err)
				deny(w, "Your sign-in has expired. Sign in again.")
				return
			}
			id, err := accounts.Resolve(r.Context(), c.UID, c.Email, guest, freshID())
			if err != nil {
				log.Error("resolve account", "err", err)
				http.Error(w, "account lookup failed", http.StatusServiceUnavailable)
				return
			}
			r.Header.Set(PlayerHeader, id)
			w.Header().Set(PlayerHeader, id)
		case guest != "":
			claimed, err := accounts.Claimed(r.Context(), guest)
			if err != nil {
				log.Error("check account", "err", err)
				http.Error(w, "account lookup failed", http.StatusServiceUnavailable)
				return
			}
			if claimed {
				// The guest became an account: only its token plays as it now.
				w.Header().Set("X-Arena-Signed-Out", "1")
				deny(w, "This player is signed in on an account. Sign in again to keep playing as it.")
				return
			}
			w.Header().Set(PlayerHeader, guest)
		}
		next.ServeHTTP(w, r)
	})
}

// deny answers as a Connect unauthenticated error, which the clients read.
func deny(w http.ResponseWriter, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusUnauthorized)
	_ = json.NewEncoder(w).Encode(map[string]string{"code": "unauthenticated", "message": message})
}

func freshID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return "u-" + hex.EncodeToString(b)
}
