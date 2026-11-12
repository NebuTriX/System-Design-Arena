package server

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCORS(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) })
	from := func(method, origin string) *http.Request {
		r := httptest.NewRequest(method, "/x", nil)
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		return r
	}

	t.Run("disabled when origin is empty", func(t *testing.T) {
		rec := httptest.NewRecorder()
		CORS("", next).ServeHTTP(rec, from(http.MethodPost, "http://localhost:8081"))
		if rec.Code != http.StatusTeapot || rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("code %d, headers %v", rec.Code, rec.Header())
		}
	})

	t.Run("answers preflight", func(t *testing.T) {
		rec := httptest.NewRecorder()
		CORS("http://localhost:8081", next).ServeHTTP(rec, from(http.MethodOptions, "http://localhost:8081"))
		if rec.Code != http.StatusNoContent {
			t.Fatalf("code %d", rec.Code)
		}
		if rec.Header().Get("Access-Control-Allow-Origin") != "http://localhost:8081" {
			t.Fatalf("origin header %q", rec.Header().Get("Access-Control-Allow-Origin"))
		}
		if rec.Header().Get("Access-Control-Allow-Headers") == "" {
			t.Fatal("missing allowed headers")
		}
	})

	t.Run("adds the header to real responses", func(t *testing.T) {
		rec := httptest.NewRecorder()
		CORS("http://localhost:8081", next).ServeHTTP(rec, from(http.MethodPost, "http://localhost:8081"))
		if rec.Code != http.StatusTeapot || rec.Header().Get("Access-Control-Allow-Origin") != "http://localhost:8081" {
			t.Fatalf("code %d, headers %v", rec.Code, rec.Header())
		}
	})

	t.Run("allows each origin on a list and no other", func(t *testing.T) {
		h := CORS("http://localhost:8081, http://localhost:5173", next)
		for _, o := range []string{"http://localhost:8081", "http://localhost:5173"} {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, from(http.MethodPost, o))
			if got := rec.Header().Get("Access-Control-Allow-Origin"); got != o {
				t.Fatalf("origin %s: header %q", o, got)
			}
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, from(http.MethodPost, "http://evil.example"))
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("unlisted origin allowed: %q", got)
		}
	})
}
