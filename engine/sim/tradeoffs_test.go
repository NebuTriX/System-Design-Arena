package sim

import (
	"errors"
	"testing"
)

func chain(kinds ...Node) Design {
	d := Design{Nodes: kinds}
	for i := 1; i < len(kinds); i++ {
		d.Edges = append(d.Edges, Edge{kinds[i-1].ID, kinds[i].ID})
	}
	return d
}

func nodeTick(t *testing.T, r Result, tick int, id string) NodeTick {
	t.Helper()
	for _, n := range r.Ticks[tick].Nodes {
		if n.ID == id {
			return n
		}
	}
	t.Fatalf("no node %q in tick %d", id, tick)
	return NodeTick{}
}

// Every write to a SQL database goes to its primary: replicas scale reads but
// not writes. A NoSQL store spreads writes over all its replicas.
func TestSQLReplicasAddReadCapacityNotWriteCapacity(t *testing.T) {
	build := func(kind Kind, replicas int) Design {
		return chain(node("client", KindClient, 1), node("app", KindAppServer, 10), node("db", kind, replicas))
	}
	reads := flat(1000, 5)
	reads.JitterPct = 0
	if got := nodeTick(t, mustRun(t, 1, reads, build(KindSQLDB, 4)), 2, "db"); got.Dropped != 0 {
		t.Fatalf("4 SQL replicas (1200 a tick) dropped %d of 1000 reads, want none", got.Dropped)
	}
	writes := reads
	writes.WritePct = 50 // 500 writes, but the primary takes 300
	sql := nodeTick(t, mustRun(t, 1, writes, build(KindSQLDB, 4)), 2, "db")
	if sql.Dropped != 200 {
		t.Fatalf("SQL with 4 replicas dropped %d of 500 writes, want the 200 over one primary's 300", sql.Dropped)
	}
	nosql := nodeTick(t, mustRun(t, 1, writes, build(KindNoSQLDB, 2)), 2, "db")
	if nosql.Dropped != 0 {
		t.Fatalf("2 NoSQL replicas (1200 a tick) dropped %d, want none: writes spread over replicas", nosql.Dropped)
	}
	r := mustRun(t, 1, writes, build(KindSQLDB, 4))
	if r.writeBound != "db" || r.writeBoundTicks == 0 {
		t.Fatalf("write bound %q on %d ticks, want the SQL database", r.writeBound, r.writeBoundTicks)
	}
	if !reviewHas(BuildReview(r, writes, build(KindSQLDB, 4)), ReviewPrimaryWrites) {
		t.Fatal("the review should say the primary could not take every write")
	}
}

// In a strongly consistent scenario every write a NoSQL store takes is unsafe
// and costs reliability; SQL writes are not.
func TestStrongConsistencyMakesNoSQLWritesUnsafe(t *testing.T) {
	sc := flat(400, 20)
	sc.WritePct = 30
	sc.JitterPct = 0
	nosql := chain(node("client", KindClient, 1), node("app", KindAppServer, 2), node("db", KindNoSQLDB, 2))
	sql := chain(node("client", KindClient, 1), node("app", KindAppServer, 2), node("db", KindSQLDB, 2))

	loose := mustRun(t, 1, sc, nosql)
	if loose.Summary.Unsafe != 0 || loose.Summary.ReliabilityPts != reliabilityMax {
		t.Fatalf("without strong consistency: unsafe %d, reliability %d; want 0 and full marks", loose.Summary.Unsafe, loose.Summary.ReliabilityPts)
	}
	sc.StrongConsistency = true
	strict := mustRun(t, 1, sc, nosql)
	if want := 400 * 30 / 100 * 20; strict.Summary.Unsafe != want {
		t.Fatalf("unsafe writes %d, want every write (%d)", strict.Summary.Unsafe, want)
	}
	if strict.Summary.AvailabilityPermille != 1000 || strict.Summary.ReliabilityPts != 0 {
		t.Fatalf("availability %d reliability %d; want every request answered but 30%% unsafe to cost all reliability",
			strict.Summary.AvailabilityPermille, strict.Summary.ReliabilityPts)
	}
	rv := BuildReview(strict, sc, nosql)
	if rv.Decisions[0].Code != ReviewUnsafeWrites || rv.Decisions[0].Value != 30 {
		t.Fatalf("first decision %+v, want unsafe writes at 30%%", rv.Decisions[0])
	}
	if r := mustRun(t, 1, sc, sql); r.Summary.Unsafe != 0 || r.Summary.ReliabilityPts != reliabilityMax {
		t.Fatalf("SQL under strong consistency: unsafe %d reliability %d, want 0 and full marks", r.Summary.Unsafe, r.Summary.ReliabilityPts)
	}
}

func queued(dbKind Kind, dbReplicas int) Design {
	return Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("q", KindQueue, 1), node("db", dbKind, dbReplicas)},
		Edges: []Edge{{"client", "app"}, {"app", "q"}, {"app", "db"}, {"q", "db"}},
	}
}

// A queue answers writes at once and the database behind it takes them with
// the capacity its readers leave.
func TestQueueDrainsIntoTheDatabaseBehindIt(t *testing.T) {
	sc := forkScenario(600, 40) // 360 reads straight to the db, 240 writes queued
	sc.JitterPct = 0
	r := mustRun(t, 1, sc, queued(KindNoSQLDB, 1))
	db, q := nodeTick(t, r, 2, "db"), nodeTick(t, r, 2, "q")
	if db.Load != 600 || q.Backlog != 0 {
		t.Fatalf("db load %d, queue backlog %d; want the 360 reads plus all 240 writes drained", db.Load, q.Backlog)
	}
	if l := r.Ticks[2].Links[3]; l.Sent != 240 {
		t.Fatalf("queue -> db link carried %d, want 240", l.Sent)
	}
	if r.Summary.Unfinished != 0 || r.Summary.AvailabilityPermille != 1000 {
		t.Fatalf("unfinished %d availability %d, want 0 and 1000", r.Summary.Unfinished, r.Summary.AvailabilityPermille)
	}
}

// A queue smooths a burst: the SQL primary cannot take the peak's writes as
// they arrive, but it catches up once the burst passes.
func TestQueueAbsorbsABurstOfWrites(t *testing.T) {
	sc := Scenario{Ticks: 60, BaseRPS: 200, PeakRPS: 900, WritePct: 50, Shape: ShapeBurst}
	direct := chain(node("client", KindClient, 1), node("app", KindAppServer, 10), node("db", KindSQLDB, 3))
	viaQueue := queued(KindSQLDB, 3)
	a, b := mustRun(t, 1, sc, direct), mustRun(t, 1, sc, viaQueue)
	if a.Failure == nil {
		t.Fatal("450 writes a tick at the peak should overwhelm one SQL primary")
	}
	if b.Failure != nil || b.Summary.Unfinished != 0 {
		t.Fatalf("with a queue: failure %+v, unfinished %d; want the burst absorbed and drained by the end", b.Failure, b.Summary.Unfinished)
	}
	peak := 0
	for _, tk := range b.Ticks {
		peak = max(peak, tk.Nodes[2].Backlog)
	}
	if peak == 0 {
		t.Fatal("the queue should have held writes during the burst")
	}
	if b.Summary.Score <= a.Summary.Score {
		t.Fatalf("queue score %d, direct %d; want the queue to win on bursty writes", b.Summary.Score, a.Summary.Score)
	}
}

// Writes still queued when the run ends were never stored: they cost
// reliability like drops, and the review says so.
func TestWritesLeftInTheQueueAreUnfinished(t *testing.T) {
	sc := forkScenario(1000, 60) // 600 writes a tick, one primary takes 300
	sc.JitterPct = 0
	d := queued(KindSQLDB, 2)
	r := mustRun(t, 1, sc, d)
	if r.Summary.Unfinished == 0 {
		t.Fatal("a queue fed faster than it drains should end with writes in it")
	}
	if r.Summary.AvailabilityPermille != 1000 || r.Summary.ReliabilityPts >= reliabilityMax {
		t.Fatalf("availability %d reliability %d; want every caller answered but the backlog to cost reliability",
			r.Summary.AvailabilityPermille, r.Summary.ReliabilityPts)
	}
	if !reviewHas(BuildReview(r, sc, d), ReviewQueueBacklog) {
		t.Fatal("the review should name the backlog")
	}
	// A queue nothing drains loses every write.
	noDrain := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("q", KindQueue, 1), node("db", KindSQLDB, 4)},
		Edges: []Edge{{"client", "app"}, {"app", "q"}, {"app", "db"}},
	}
	small := forkScenario(500, 20)
	small.JitterPct = 0
	if got := mustRun(t, 1, small, noDrain).Summary.Unfinished; got != 100*5 {
		t.Fatalf("undrained queue left %d writes, want all 500", got)
	}
}

// A queue holds writes while the database behind it is down and drains them
// after failover, so the writes are not lost.
func TestQueueHoldsWritesThroughADatabaseFailure(t *testing.T) {
	sc := forkScenario(300, 30)
	sc.Ticks = 60
	sc.Chaos = []ChaosKind{ChaosDBFailure}
	sc.JitterPct = 0
	d := queued(KindSQLDB, 2)
	d.Resilience.Failover = true
	r := mustRun(t, 3, sc, d)
	ev := r.Events[0]
	if ev.TargetID != "db" {
		t.Fatalf("event hit %q, want the database", ev.TargetID)
	}
	if got := nodeTick(t, r, ev.StartTick+ev.Duration-1, "q").Backlog; got == 0 {
		t.Fatal("writes should wait in the queue while the primary is down")
	}
	if r.Summary.Unfinished != 0 || r.Summary.Dropped != 0 {
		t.Fatalf("unfinished %d dropped %d, want every write stored after failover", r.Summary.Unfinished, r.Summary.Dropped)
	}
}

func TestQueueCanOnlyDrainIntoADatabase(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("q", KindQueue, 1), node("app", KindAppServer, 1)},
		Edges: []Edge{{"client", "q"}, {"q", "app"}},
	}
	if err := d.Validate(); !errors.Is(err, ErrInvalid) {
		t.Fatalf("queue -> app server: %v, want invalid", err)
	}
	if err := queued(KindNoSQLDB, 1).Validate(); err != nil {
		t.Fatalf("queue -> database: %v, want valid", err)
	}
}

func TestQueuedRunsAreDeterministic(t *testing.T) {
	sc := SampleScenario()
	sc.Budget = 0
	sc.StrongConsistency = true
	d := queued(KindNoSQLDB, 2)
	if a, b := mustRun(t, 9, sc, d).Fingerprint(), mustRun(t, 9, sc, d).Fingerprint(); a != b {
		t.Fatalf("fingerprints differ: %x vs %x", a, b)
	}
}
