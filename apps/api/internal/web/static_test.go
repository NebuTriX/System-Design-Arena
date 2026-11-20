package web

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestStatic(t *testing.T) {
	fsys := fstest.MapFS{
		"index.html":       {Data: []byte("<html>app</html>")},
		"sw.js":            {Data: []byte("self.x=1")},
		"assets/app-1.js":  {Data: []byte("console.log(1)")},
		"assets/app-1.css": {Data: []byte("body{}")},
	}
	h := Static(fsys)
	cases := []struct {
		method, path string
		code         int
		body         string // substring, when set
		location     string
		cache        string
	}{
		{"GET", "/", http.StatusFound, "", "/play/", ""},
		{"GET", "/play", http.StatusFound, "", "/play/", ""},
		{"GET", "/play/", http.StatusOK, "app", "", "no-cache"},
		{"GET", "/play/blitz/abc", http.StatusOK, "app", "", "no-cache"},
		{"GET", "/play/u/someone", http.StatusOK, "app", "", "no-cache"},
		{"GET", "/play/assets/app-1.js", http.StatusOK, "console.log", "", "public, max-age=31536000, immutable"},
		{"HEAD", "/play/assets/app-1.css", http.StatusOK, "", "", "public, max-age=31536000, immutable"},
		{"GET", "/play/sw.js", http.StatusOK, "self.x", "", "no-cache"},
		{"GET", "/play/assets/missing.js", http.StatusNotFound, "", "", ""},
		{"GET", "/play/../../etc/passwd", http.StatusNotFound, "", "", ""},
		{"GET", "/elsewhere", http.StatusNotFound, "", "", ""},
		{"POST", "/play/", http.StatusNotFound, "", "", ""},
	}
	for _, c := range cases {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(c.method, c.path, nil))
		if rec.Code != c.code {
			t.Errorf("%s %s: code %d, want %d", c.method, c.path, rec.Code, c.code)
			continue
		}
		if c.body != "" && !strings.Contains(rec.Body.String(), c.body) {
			t.Errorf("%s %s: body %q, want %q", c.method, c.path, rec.Body.String(), c.body)
		}
		if c.location != "" && rec.Header().Get("Location") != c.location {
			t.Errorf("%s %s: location %q, want %q", c.method, c.path, rec.Header().Get("Location"), c.location)
		}
		if c.cache != "" && rec.Header().Get("Cache-Control") != c.cache {
			t.Errorf("%s %s: cache %q, want %q", c.method, c.path, rec.Header().Get("Cache-Control"), c.cache)
		}
	}
}

// The API's routes stay in front of the catch-all.
func TestStaticIsFallback(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })
	mux.Handle("/arena.v1.MatchService/", http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) }))
	mux.HandleFunc("GET /live/showdown/{id}", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusAccepted) })
	mux.Handle("/", Static(fstest.MapFS{"index.html": {Data: []byte("app")}}))
	for path, want := range map[string]int{
		"/healthz":                            http.StatusNoContent,
		"/arena.v1.MatchService/CreateMatch": http.StatusTeapot,
		"/live/showdown/x":                    http.StatusAccepted,
		"/play/me":                            http.StatusOK,
	} {
		method := "GET"
		if strings.HasPrefix(path, "/arena") {
			method = "POST"
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
		if rec.Code != want {
			t.Errorf("%s %s: code %d, want %d", method, path, rec.Code, want)
		}
	}
}
