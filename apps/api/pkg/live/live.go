// Package live carries Weekly Showdown events from whoever changes the
// standings (workers) to the API instances holding players' sockets. Valkey
// pub/sub is the real bus; Memory serves a single process and tests.
package live

import (
	"context"
	"sync"

	"google.golang.org/protobuf/encoding/protojson"

	arenav1 "arena/apps/api/gen/arena/v1"
)

// Bus publishes events per showdown and lets subscribers follow one.
// Delivery is best effort: a slow subscriber misses events rather than
// holding up publishers, and clients refetch on reconnect.
type Bus interface {
	Publish(ctx context.Context, ev *arenav1.ShowdownEvent) error
	// Subscribe follows a showdown's events until ctx is done, when the
	// channel is closed.
	Subscribe(ctx context.Context, showdownID string) (<-chan *arenav1.ShowdownEvent, error)
}

// buffer is how many events a subscriber may fall behind before missing some.
const buffer = 32

func channel(showdownID string) string { return "arena:live:showdown:" + showdownID }

func encode(ev *arenav1.ShowdownEvent) ([]byte, error) { return protojson.Marshal(ev) }

func decode(b []byte) (*arenav1.ShowdownEvent, error) {
	ev := &arenav1.ShowdownEvent{}
	return ev, protojson.Unmarshal(b, ev)
}

// Memory is an in-process Bus.
type Memory struct {
	mu   sync.Mutex
	subs map[string]map[chan *arenav1.ShowdownEvent]struct{}
}

func NewMemory() *Memory { return &Memory{subs: map[string]map[chan *arenav1.ShowdownEvent]struct{}{}} }

func (m *Memory) Publish(_ context.Context, ev *arenav1.ShowdownEvent) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for ch := range m.subs[ev.GetShowdownId()] {
		select {
		case ch <- ev:
		default: // a slow subscriber misses it
		}
	}
	return nil
}

func (m *Memory) Subscribe(ctx context.Context, showdownID string) (<-chan *arenav1.ShowdownEvent, error) {
	ch := make(chan *arenav1.ShowdownEvent, buffer)
	m.mu.Lock()
	if m.subs[showdownID] == nil {
		m.subs[showdownID] = map[chan *arenav1.ShowdownEvent]struct{}{}
	}
	m.subs[showdownID][ch] = struct{}{}
	m.mu.Unlock()
	go func() {
		<-ctx.Done()
		m.mu.Lock()
		delete(m.subs[showdownID], ch)
		if len(m.subs[showdownID]) == 0 {
			delete(m.subs, showdownID)
		}
		close(ch)
		m.mu.Unlock()
	}()
	return ch, nil
}
