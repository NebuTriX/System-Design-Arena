package server

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCORS(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTeapot) })

	t.Run("disabled when origin is empty", func(t *testing.T) {
		rec := httptest.NewRecorder()
		CORS("", next).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/x", nil))
		if rec.Code != http.StatusTeapot || rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("code %d, headers %v", rec.Code, rec.Header())
		}
	})

	t.Run("answers preflight", func(t *testing.T) {
		rec := httptest.NewRecorder()
		CORS("http://localhost:8081", next).ServeHTTP(rec, httptest.NewRequest(http.MethodOptions, "/x", nil))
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
		CORS("http://localhost:8081", next).ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/x", nil))
		if rec.Code != http.StatusTeapot || rec.Header().Get("Access-Control-Allow-Origin") != "http://localhost:8081" {
			t.Fatalf("code %d, headers %v", rec.Code, rec.Header())
		}
	})
}
