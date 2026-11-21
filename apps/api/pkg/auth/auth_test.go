package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"arena/apps/api/pkg/store"
)

const project = "arena-test"

var now = time.Date(2026, 11, 21, 12, 0, 0, 0, time.UTC)

// keyServer publishes one signing key the way Google does.
func keyServer(t *testing.T) (*rsa.PrivateKey, *httptest.Server) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "test"}, NotBefore: now.Add(-time.Hour), NotAfter: now.Add(time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]string{"k1": string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=3600")
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	return key, srv
}

func sign(t *testing.T, key *rsa.PrivateKey, kid string, edit func(jwt.MapClaims)) string {
	t.Helper()
	c := jwt.MapClaims{
		"iss": "https://securetoken.google.com/" + project, "aud": project, "sub": "uid-1", "email": "a@example.com",
		"iat": now.Add(-time.Minute).Unix(), "exp": now.Add(time.Hour).Unix(),
	}
	if edit != nil {
		edit(c)
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, c)
	tok.Header["kid"] = kid
	s, err := tok.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func verifier(srv *httptest.Server) *Firebase {
	f := NewFirebase(project)
	f.CertsURL, f.Now = srv.URL, func() time.Time { return now }
	return f
}

func TestVerify(t *testing.T) {
	key, srv := keyServer(t)
	f := verifier(srv)
	c, err := f.Verify(context.Background(), sign(t, key, "k1", nil))
	if err != nil || c.UID != "uid-1" || c.Email != "a@example.com" {
		t.Fatalf("valid token: %+v, %v", c, err)
	}

	other, _ := rsa.GenerateKey(rand.Reader, 2048)
	bad := map[string]string{
		"wrong audience": sign(t, key, "k1", func(c jwt.MapClaims) { c["aud"] = "someone-else" }),
		"wrong issuer":   sign(t, key, "k1", func(c jwt.MapClaims) { c["iss"] = "https://evil.example" }),
		"expired":        sign(t, key, "k1", func(c jwt.MapClaims) { c["exp"] = now.Add(-time.Hour).Unix() }),
		"no subject":     sign(t, key, "k1", func(c jwt.MapClaims) { c["sub"] = "" }),
		"unknown key":    sign(t, key, "k2", nil),
		"wrong key":      sign(t, other, "k1", nil),
		"not a token":    "nope",
	}
	for name, tok := range bad {
		if _, err := f.Verify(context.Background(), tok); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

// echo answers with the player ID the handlers would see.
var echo = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, r.Header.Get(PlayerHeader)) })

func call(h http.Handler, guest, token string) (int, string) {
	r := httptest.NewRequest(http.MethodPost, "/arena.v1.MatchService/GetRatings", strings.NewReader("{}"))
	if guest != "" {
		r.Header.Set(PlayerHeader, guest)
	}
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w.Code, w.Body.String()
}

func TestMiddlewareLinksGuestThenGuardsIt(t *testing.T) {
	key, srv := keyServer(t)
	h := Middleware(verifier(srv), store.NewMemoryAccounts(), slog.New(slog.NewTextHandler(io.Discard, nil)), echo)

	if code, id := call(h, "web-guest1", ""); code != 200 || id != "web-guest1" {
		t.Fatalf("guest: %d %q", code, id)
	}
	// First sign-in keeps the guest's ID, so its progress carries over.
	tok := sign(t, key, "k1", nil)
	if code, id := call(h, "web-guest1", tok); code != 200 || id != "web-guest1" {
		t.Fatalf("first sign-in: %d %q", code, id)
	}
	// Another device signs in to the same account: it plays as the account.
	if code, id := call(h, "web-other", tok); code != 200 || id != "web-guest1" {
		t.Fatalf("second device: %d %q", code, id)
	}
	// The linked ID can no longer be used without the token.
	if code, _ := call(h, "web-guest1", ""); code != http.StatusUnauthorized {
		t.Fatalf("claimed guest without token: %d", code)
	}
	// A second account cannot take an ID that is already claimed.
	tok2 := sign(t, key, "k1", func(c jwt.MapClaims) { c["sub"] = "uid-2" })
	if code, id := call(h, "web-guest1", tok2); code != 200 || id == "web-guest1" || !strings.HasPrefix(id, "u-") {
		t.Fatalf("second account on a claimed guest: %d %q", code, id)
	}
	// A bad token is refused rather than quietly played as a guest.
	if code, _ := call(h, "web-new", "garbage"); code != http.StatusUnauthorized {
		t.Fatalf("bad token: %d", code)
	}
}

func TestMiddlewareOffPassesThrough(t *testing.T) {
	h := Middleware(nil, store.NewMemoryAccounts(), slog.Default(), echo)
	if code, id := call(h, "web-guest1", "anything"); code != 200 || id != "web-guest1" {
		t.Fatalf("auth off: %d %q", code, id)
	}
}
