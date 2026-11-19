package live

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/valkey-io/valkey-go"

	arenav1 "arena/apps/api/gen/arena/v1"
)

// Valkey publishes on Valkey channels, so every API instance hears every
// worker. Each instance subscribes once per followed showdown and fans events
// out to its own sockets through a local Memory bus.
type Valkey struct {
	c      valkey.Client
	log    *slog.Logger
	local  *Memory
	mu     sync.Mutex
	relays map[string]*relay
}

type relay struct {
	followers int
	stop      context.CancelFunc
}

// NewValkey connects to a Valkey URL such as redis://localhost:6379/0.
func NewValkey(url string, log *slog.Logger) (*Valkey, error) {
	opt, err := valkey.ParseURL(url)
	if err != nil {
		return nil, err
	}
	c, err := valkey.NewClient(opt)
	if err != nil {
		return nil, err
	}
	return &Valkey{c: c, log: log, local: NewMemory(), relays: map[string]*relay{}}, nil
}

func (v *Valkey) Close() { v.c.Close() }

func (v *Valkey) Publish(ctx context.Context, ev *arenav1.ShowdownEvent) error {
	b, err := encode(ev)
	if err != nil {
		return err
	}
	return v.c.Do(ctx, v.c.B().Publish().Channel(channel(ev.GetShowdownId())).Message(string(b)).Build()).Error()
}

func (v *Valkey) Subscribe(ctx context.Context, showdownID string) (<-chan *arenav1.ShowdownEvent, error) {
	ch, err := v.local.Subscribe(ctx, showdownID)
	if err != nil {
		return nil, err
	}
	v.mu.Lock()
	r := v.relays[showdownID]
	if r == nil {
		rctx, stop := context.WithCancel(context.Background())
		r = &relay{stop: stop}
		v.relays[showdownID] = r
		go v.relay(rctx, showdownID)
	}
	r.followers++
	v.mu.Unlock()
	go func() {
		<-ctx.Done()
		v.mu.Lock()
		defer v.mu.Unlock()
		if r.followers--; r.followers == 0 {
			r.stop()
			delete(v.relays, showdownID)
		}
	}()
	return ch, nil
}

// relay forwards a showdown's Valkey channel to local subscribers until ctx
// is done, resubscribing after a dropped connection.
func (v *Valkey) relay(ctx context.Context, showdownID string) {
	for ctx.Err() == nil {
		err := v.c.Receive(ctx, v.c.B().Subscribe().Channel(channel(showdownID)).Build(), func(m valkey.PubSubMessage) {
			ev, err := decode([]byte(m.Message))
			if err != nil {
				v.log.Warn("bad live event", "showdown", showdownID, "err", err)
				return
			}
			_ = v.local.Publish(ctx, ev)
		})
		if ctx.Err() != nil {
			return
		}
		v.log.Warn("live subscription dropped, retrying", "showdown", showdownID, "err", err)
		select {
		case <-time.After(time.Second):
		case <-ctx.Done():
		}
	}
}
