package server

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/encoding/protojson"
)

// LivePath is where clients open a showdown's live socket:
// /live/showdown/<showdown id>.
const LivePath = "/live/showdown/"

const (
	livePing  = 30 * time.Second
	liveWrite = 5 * time.Second
)

// LiveOrigins turns the comma-separated CORS_ORIGIN list into the host
// patterns a browser socket may come from. Same-origin sockets are always
// allowed.
func LiveOrigins(cors string) []string {
	var out []string
	for _, o := range strings.Split(cors, ",") {
		if u, err := url.Parse(strings.TrimSpace(o)); err == nil && u.Host != "" {
			out = append(out, u.Host)
		}
	}
	return out
}

// LiveSocket is the WebSocket gateway: it pushes a showdown's events (protobuf
// JSON ShowdownEvent text frames) until the client goes away. Clients refetch
// what they show when an event arrives, and once after (re)connecting.
func (s *Server) LiveSocket(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, LivePath)
	if id == "" || strings.Contains(id, "/") {
		http.NotFound(w, r)
		return
	}
	if _, err := s.showdownWeek(id); err != nil {
		http.NotFound(w, r)
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.LiveOrigins})
	if err != nil {
		return // Accept has written the error response
	}
	defer conn.CloseNow() //nolint:errcheck // closing a socket that is already closed is fine

	// The client never sends anything; CloseRead ends ctx when it disconnects.
	ctx := conn.CloseRead(r.Context())
	events, err := s.Bus.Subscribe(ctx, id)
	if err != nil {
		s.Log.Error("live subscribe failed", "showdown", id, "err", err)
		_ = conn.Close(websocket.StatusInternalError, "live updates unavailable")
		return
	}
	ping := time.NewTicker(livePing)
	defer ping.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case ev, ok := <-events:
			if !ok {
				return
			}
			b, err := protojson.Marshal(ev)
			if err != nil {
				continue
			}
			if err := write(ctx, conn, b); err != nil {
				return
			}
		case <-ping.C:
			pctx, cancel := context.WithTimeout(ctx, liveWrite)
			err := conn.Ping(pctx)
			cancel()
			if err != nil {
				return
			}
		}
	}
}

func write(ctx context.Context, conn *websocket.Conn, b []byte) error {
	ctx, cancel := context.WithTimeout(ctx, liveWrite)
	defer cancel()
	return conn.Write(ctx, websocket.MessageText, b)
}
