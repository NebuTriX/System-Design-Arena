// Package web serves the built game app (apps/play) from the API process, so a
// single container can host both. It is only used when STATIC_DIR is set.
package web

import (
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// Base is the path the game app is built for (vite.config.ts `base`, router `basepath`).
const Base = "/play/"

// Static serves the app in fsys (the Vite build output) under Base. It is meant
// as the mux's catch-all, so API routes registered on more specific patterns win.
//
//   - "/" and "/play" redirect to "/play/".
//   - Files that exist are served; hashed files under assets/ are cached for a year,
//     everything else (index.html, sw.js) is revalidated on every load.
//   - Other paths under /play/ get index.html, so client routes such as
//     /play/blitz/<id> survive a reload, except paths that look like files
//     (a dot in the last segment), which get a plain 404.
//   - Everything else is a 404.
func Static(fsys fs.FS) http.Handler {
	files := http.FileServerFS(fsys)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.NotFound(w, r)
			return
		}
		if r.URL.Path == "/" || r.URL.Path == strings.TrimSuffix(Base, "/") {
			http.Redirect(w, r, Base, http.StatusFound)
			return
		}
		clean := path.Clean(r.URL.Path)
		if !strings.HasPrefix(r.URL.Path, Base) || !strings.HasPrefix(clean+"/", Base) {
			http.NotFound(w, r)
			return
		}
		name := strings.TrimPrefix(strings.TrimPrefix(clean, strings.TrimSuffix(Base, "/")), "/")
		if name != "" && fs.ValidPath(name) {
			if info, err := fs.Stat(fsys, name); err == nil && !info.IsDir() {
				if strings.HasPrefix(name, "assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				} else {
					w.Header().Set("Cache-Control", "no-cache")
				}
				r2 := r.Clone(r.Context())
				r2.URL.Path = "/" + name
				files.ServeHTTP(w, r2)
				return
			}
			if strings.Contains(path.Base(name), ".") {
				http.NotFound(w, r)
				return
			}
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFileFS(w, r, fsys, "index.html")
	})
}
