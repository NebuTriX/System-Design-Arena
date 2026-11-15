package leaderboard

import (
	"context"
	"os"
	"testing"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
)

func TestMemory(t *testing.T) {
	contract(t, NewMemory())
}

// Runs the same contract against a real Valkey when one is provided. It
// rebuilds every board, so point it at a database of its own:
//
//	ARENA_TEST_VALKEY_URL=redis://localhost:6379/15 go test arena/apps/api/pkg/leaderboard
func TestValkey(t *testing.T) {
	url := os.Getenv("ARENA_TEST_VALKEY_URL")
	if url == "" {
		t.Skip("ARENA_TEST_VALKEY_URL not set")
	}
	v, err := NewValkey(url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(v.Close)
	contract(t, v)
}

const (
	blitz = arenav1.Format_FORMAT_BLITZ
	qb    = arenav1.Format_FORMAT_QUICK_BUILD
)

func ids(es []Entry) []string {
	out := make([]string, len(es))
	for i, e := range es {
		out[i] = e.PlayerID
	}
	return out
}

func same(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func contract(t *testing.T, b Boards) {
	ctx := context.Background()
	rows := []store.RatingRow{
		{PlayerID: "ana", Format: blitz, Rating: 1400, CollegeSlug: "iit-bombay"},
		{PlayerID: "bo", Format: blitz, Rating: 1250, CollegeSlug: "iit-bombay"},
		{PlayerID: "cy", Format: blitz, Rating: 1250},
		{PlayerID: "di", Format: blitz, Rating: 1100, CollegeSlug: "nit-trichy"},
		{PlayerID: "ana", Format: qb, Rating: 1180, CollegeSlug: "iit-bombay"},
	}
	if err := b.Rebuild(ctx, rows); err != nil {
		t.Fatal(err)
	}

	top, total, err := b.Top(ctx, Key{Format: blitz}, 10)
	if err != nil {
		t.Fatal(err)
	}
	// bo and cy tie at 1250: they share rank 2, the higher ID first.
	if !same(ids(top), []string{"ana", "cy", "bo", "di"}) || total != 4 {
		t.Fatalf("global top = %v (%d players)", ids(top), total)
	}
	if top[1].Rank != 2 || top[2].Rank != 2 || top[3].Rank != 4 {
		t.Fatalf("ranks = %+v, want 1, 2, 2, 4", top)
	}
	if two, total, _ := b.Top(ctx, Key{Format: blitz}, 2); len(two) != 2 || total != 4 {
		t.Fatalf("top 2 = %v of %d", ids(two), total)
	}
	if college, total, _ := b.Top(ctx, Key{Format: blitz, College: "iit-bombay"}, 10); !same(ids(college), []string{"ana", "bo"}) || total != 2 {
		t.Fatalf("college top = %v of %d", ids(college), total)
	}
	if e, ok, _ := b.Rank(ctx, Key{Format: blitz}, "bo"); !ok || e.Rank != 2 || e.Rating != 1250 {
		t.Fatalf("bo's rank = %+v %v", e, ok)
	}
	if _, ok, _ := b.Rank(ctx, Key{Format: qb}, "bo"); ok {
		t.Fatal("bo is ranked in a format they never played")
	}

	// A new rating moves the player on both their boards.
	if err := b.Set(ctx, blitz, "di", "nit-trichy", 1500); err != nil {
		t.Fatal(err)
	}
	if e, _, _ := b.Rank(ctx, Key{Format: blitz}, "di"); e.Rank != 1 {
		t.Fatalf("di after a win = %+v", e)
	}
	if e, _, _ := b.Rank(ctx, Key{Format: blitz, College: "nit-trichy"}, "di"); e.Rating != 1500 {
		t.Fatalf("di on their college board = %+v", e)
	}

	// Changing college moves every format's entry.
	if err := b.Move(ctx, "ana", "iit-bombay", "nit-trichy", map[arenav1.Format]int{blitz: 1400, qb: 1180}); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := b.Rank(ctx, Key{Format: qb, College: "iit-bombay"}, "ana"); ok {
		t.Fatal("ana is still on the old college's board")
	}
	if c, _, _ := b.Top(ctx, Key{Format: blitz, College: "nit-trichy"}, 10); !same(ids(c), []string{"di", "ana"}) {
		t.Fatalf("new college board = %v", ids(c))
	}

	// A rebuild drops boards that no longer have anyone.
	if err := b.Rebuild(ctx, rows[:1]); err != nil {
		t.Fatal(err)
	}
	if c, total, _ := b.Top(ctx, Key{Format: blitz, College: "nit-trichy"}, 10); len(c) != 0 || total != 0 {
		t.Fatalf("stale board survived a rebuild: %v", ids(c))
	}
	if empty, total, err := b.Top(ctx, Key{Format: qb}, 10); err != nil || len(empty) != 0 || total != 0 {
		t.Fatalf("empty board = %v %d %v", ids(empty), total, err)
	}
}
