package live

import (
	"context"
	"io"
	"log/slog"
	"os"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"

	arenav1 "arena/apps/api/gen/arena/v1"
)

func TestMemory(t *testing.T) { contract(t, NewMemory()) }

// Runs against Valkey when ARENA_TEST_VALKEY_URL is set, e.g.
// redis://localhost:6379/15.
func TestValkey(t *testing.T) {
	url := os.Getenv("ARENA_TEST_VALKEY_URL")
	if url == "" {
		t.Skip("ARENA_TEST_VALKEY_URL not set")
	}
	v, err := NewValkey(url, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(v.Close)
	contract(t, v)
}

func contract(t *testing.T, b Bus) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	id := "test-" + time.Now().Format("150405.000000000")
	sub, stop := context.WithCancel(ctx)
	events, err := b.Subscribe(sub, id)
	if err != nil {
		t.Fatal(err)
	}
	other, err := b.Subscribe(ctx, id+"-other")
	if err != nil {
		t.Fatal(err)
	}
	sent := &arenav1.ShowdownEvent{Kind: arenav1.ShowdownEvent_KIND_HACKED, ShowdownId: id, HackId: "hck_1",
		Target: &arenav1.PlayerRef{PlayerId: "ana"}, Scenario: 2}
	// A Valkey subscription starts asynchronously; publish until it hears.
	for got := false; !got; {
		if err := b.Publish(ctx, sent); err != nil {
			t.Fatal(err)
		}
		select {
		case ev := <-events:
			if !proto.Equal(ev, sent) {
				t.Fatalf("got %v, want %v", ev, sent)
			}
			got = true
		case <-time.After(50 * time.Millisecond):
		case <-ctx.Done():
			t.Fatal("no event")
		}
	}
	select {
	case ev := <-other:
		t.Fatalf("another showdown's follower heard %v", ev)
	default:
	}
	stop()
	for range events { // drains, then closes once the subscription ends
	}
}
