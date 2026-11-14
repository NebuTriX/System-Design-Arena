package content

import (
	"strings"
	"testing"
	"time"

	"arena/engine/sim"
)

func chainDesign() sim.Design {
	return sim.Design{
		Nodes: []sim.Node{
			{ID: "client", Kind: sim.KindClient, Replicas: 1},
			{ID: "app", Kind: sim.KindAppServer, Replicas: 2},
			{ID: "db", Kind: sim.KindSQLDB, Replicas: 1},
		},
		Edges: []sim.Edge{{From: "client", To: "app"}, {From: "app", To: "db"}},
	}
}

func TestMoves(t *testing.T) {
	d := chainDesign()
	var ids []string
	for _, m := range Moves(d) {
		ids = append(ids, m.ID)
	}
	want := "replica:app replica:db load_balancer:app cache:db failover retry_backoff circuit_breaker"
	if got := strings.Join(ids, " "); got != want {
		t.Fatalf("moves = %s\nwant    %s", got, want)
	}

	cached, err := Apply(d, Move{ID: "cache:db", Kind: MoveCache, Node: "db"})
	if err != nil {
		t.Fatal(err)
	}
	if err := cached.Validate(); err != nil {
		t.Fatal(err)
	}
	if e := cached.Edges; e[1] != (sim.Edge{From: "app", To: fixCacheID}) || e[2] != (sim.Edge{From: fixCacheID, To: "db"}) {
		t.Fatalf("cache insert edges = %v", e)
	}
	// The original is untouched, and the new design offers no second cache.
	if len(d.Edges) != 2 || d.Edges[1].To != "db" {
		t.Fatalf("Apply changed its input: %v", d.Edges)
	}
	for _, m := range Moves(cached) {
		if m.Kind == MoveCache {
			t.Fatalf("a cached database offers %s", m.ID)
		}
	}

	more, _ := Apply(d, Move{ID: "replica:db", Kind: MoveReplica, Node: "db"})
	on, _ := Apply(d, Move{ID: "failover", Kind: MoveFailover})
	if more.Nodes[2].Replicas != 2 || !on.Resilience.Failover || d.Nodes[2].Replicas != 1 {
		t.Fatal("replica or setting move did not apply cleanly")
	}
	if _, ok := FindMove(on, "failover"); ok {
		t.Fatal("failover is offered when it is already on")
	}
	if _, err := Apply(d, Move{ID: "replica:nope", Kind: MoveReplica, Node: "nope"}); err == nil {
		t.Fatal("a move on a missing part applied")
	}
}

func TestDayOf(t *testing.T) {
	for _, c := range []struct {
		at   time.Time
		date string
		n    int
	}{
		{DailyEpoch, "2026-11-16", 1},
		// 18:29 UTC is 23:59 in India; 18:30 is the next day.
		{time.Date(2026, 11, 16, 18, 29, 0, 0, time.UTC), "2026-11-16", 1},
		{time.Date(2026, 11, 16, 18, 30, 0, 0, time.UTC), "2026-11-17", 2},
		{time.Date(2026, 12, 16, 6, 0, 0, 0, time.UTC), "2026-12-16", 31},
		{time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), "2026-01-01", 1},
	} {
		got := DayOf(c.at)
		if got.Date != c.date || got.Number != c.n {
			t.Errorf("DayOf(%v) = %+v, want %s #%d", c.at, got, c.date, c.n)
		}
		if back, err := ParseDay(got.Date); err != nil || back != got {
			t.Errorf("ParseDay(%s) = %+v, %v", got.Date, back, err)
		}
	}
}

func TestPuzzlesLoadAndRotate(t *testing.T) {
	cat, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	ps := cat.Puzzles()
	if len(ps) < 7 {
		t.Fatalf("%d puzzles, want a week's worth", len(ps))
	}
	causes := map[sim.ChaosKind]bool{}
	for i, p := range ps {
		if p.Number != i+1 {
			t.Fatalf("puzzle %d is number %d", i, p.Number)
		}
		causes[p.Chaos] = true
	}
	if len(causes) < 5 {
		t.Errorf("only %d different causes across the puzzles", len(causes))
	}
	first := DayOf(DailyEpoch)
	if cat.PuzzleFor(first).ID != ps[0].ID || cat.PuzzleFor(Day{Number: len(ps) + 1}).ID != ps[0].ID {
		t.Fatal("rotation does not start at #1 and repeat")
	}
}

func TestPuzzleValidation(t *testing.T) {
	cat, err := Default()
	if err != nil {
		t.Fatal(err)
	}
	good := cat.Puzzles()[0]
	for _, c := range []struct {
		name string
		edit func(*Puzzle)
		want string
	}{
		{"wrong part", func(p *Puzzle) { p.Answer.Part = "client" }, "simulator says"},
		{"wrong cause", func(p *Puzzle) { p.Answer.Cause = sim.ChaosTrafficSpike }, "simulator says"},
		{"cause not offered", func(p *Puzzle) { p.Causes = without(p.Causes, p.Chaos) }, "causes"},
		{"three causes", func(p *Puzzle) { p.Causes = p.Causes[:3] }, "exactly 4"},
		{"over budget", func(p *Puzzle) { p.Budget = 1 }, "budget"},
		{"no outage", func(p *Puzzle) { p.Traffic.BaseRPS, p.Traffic.PeakRPS = 10, 10 }, "no outage"},
		{"missing explain", func(p *Puzzle) { p.Explain = "" }, "explain"},
	} {
		p := good
		p.Causes = append([]sim.ChaosKind(nil), good.Causes...)
		c.edit(&p)
		err := p.Validate()
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: err = %v, want it to mention %q", c.name, err, c.want)
		}
	}
}

func without(ks []sim.ChaosKind, k sim.ChaosKind) []sim.ChaosKind {
	out := []sim.ChaosKind{}
	for _, x := range ks {
		if x != k {
			out = append(out, x)
		}
	}
	for len(out) < CauseChoices {
		for _, c := range sim.ChaosKinds() {
			if c != k && len(out) < CauseChoices && !contains(out, c) {
				out = append(out, c)
			}
		}
	}
	return out
}

func contains(ks []sim.ChaosKind, k sim.ChaosKind) bool {
	for _, x := range ks {
		if x == k {
			return true
		}
	}
	return false
}
