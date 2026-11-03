package sim

import "testing"

// loadOf returns the load a node saw in the given tick.
func loadOf(t *testing.T, r Result, tick int, id string) int {
	t.Helper()
	for _, n := range r.Ticks[tick].Nodes {
		if n.ID == id {
			return n.Load
		}
	}
	t.Fatalf("no node %q in tick %d", id, tick)
	return 0
}

func forkScenario(rps, writePct int) Scenario {
	sc := flat(rps, 5)
	sc.WritePct = writePct
	return sc
}

func TestQueueTakesOnlyTheWriteShare(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("q", KindQueue, 1), node("db", KindSQLDB, 4)},
		Edges: []Edge{{"client", "app"}, {"app", "q"}, {"app", "db"}},
	}
	r := mustRun(t, 1, forkScenario(1000, 20), d)
	q, db := loadOf(t, r, 2, "q"), loadOf(t, r, 2, "db")
	if q != 200 || db != 800 {
		t.Fatalf("queue saw %d and the database %d, want 200 writes and 800 reads", q, db)
	}
	if r.Summary.AvailabilityPermille != 1000 {
		t.Fatalf("availability %d, want every request served", r.Summary.AvailabilityPermille)
	}
}

func TestQueueLetsASmallDatabaseKeepUp(t *testing.T) {
	sc := forkScenario(1000, 40)
	withoutQueue := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("db", KindSQLDB, 2)},
		Edges: []Edge{{"client", "app"}, {"app", "db"}},
	}
	withQueue := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("q", KindQueue, 1), node("db", KindSQLDB, 2)},
		Edges: []Edge{{"client", "app"}, {"app", "q"}, {"app", "db"}},
	}
	a, b := mustRun(t, 1, sc, withoutQueue), mustRun(t, 1, sc, withQueue)
	if b.Summary.AvailabilityPermille <= a.Summary.AvailabilityPermille {
		t.Fatalf("availability with a queue %d, without %d; want the queue to take pressure off the database",
			b.Summary.AvailabilityPermille, a.Summary.AvailabilityPermille)
	}
}

func TestReadsBehindOnlyAQueueHaveNowhereToGo(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("q", KindQueue, 2)},
		Edges: []Edge{{"client", "app"}, {"app", "q"}},
	}
	r := mustRun(t, 1, forkScenario(1000, 20), d)
	if got := r.Summary.AvailabilityPermille; got != 200 {
		t.Fatalf("availability %d, want 200: only the 20%% of writes can be taken", got)
	}
	if r.Failure == nil || r.Failure.Reason != ReasonDeadEnd {
		t.Fatalf("failure %+v, want a dead end", r.Failure)
	}
}

func TestParallelBranchesShareTheLoad(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("a", KindSQLDB, 2), node("b", KindSQLDB, 2)},
		Edges: []Edge{{"client", "app"}, {"app", "a"}, {"app", "b"}},
	}
	r := mustRun(t, 1, forkScenario(1000, 0), d)
	if a, b := loadOf(t, r, 2, "a"), loadOf(t, r, 2, "b"); a != 500 || b != 500 {
		t.Fatalf("branches saw %d and %d, want an even 500 each", a, b)
	}
	single := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("a", KindSQLDB, 2)},
		Edges: []Edge{{"client", "app"}, {"app", "a"}},
	}
	one := mustRun(t, 1, forkScenario(1000, 0), single)
	if r.Summary.AvailabilityPermille <= one.Summary.AvailabilityPermille {
		t.Fatalf("two branches %d, one %d; want parallel branches to carry more", r.Summary.AvailabilityPermille, one.Summary.AvailabilityPermille)
	}
}

func TestForkedDesignsAreDeterministic(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("lb", KindLoadBalancer, 1), node("a1", KindAppServer, 2), node("a2", KindAppServer, 2), node("q", KindQueue, 1), node("db", KindSQLDB, 2)},
		Edges: []Edge{{"client", "lb"}, {"lb", "a1"}, {"lb", "a2"}, {"a1", "q"}, {"a1", "db"}, {"a2", "q"}, {"a2", "db"}},
	}
	sc := SampleScenario()
	sc.Budget = 0
	if a, b := mustRun(t, 7, sc, d).Fingerprint(), mustRun(t, 7, sc, d).Fingerprint(); a != b {
		t.Fatalf("fingerprints differ: %x vs %x", a, b)
	}
}
