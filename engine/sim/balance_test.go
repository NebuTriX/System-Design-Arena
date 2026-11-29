package sim

import (
	"errors"
	"testing"
)

func TestCostAddsReplicasAndResilience(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("cdn", KindCDN, 1), node("app", KindAppServer, 3), node("db", KindSQLDB, 2)},
		Edges: []Edge{{"client", "cdn"}, {"cdn", "app"}, {"app", "db"}},
	}
	// cdn 6 + app 3x2 + db 2x3 = 18; the client is free.
	if got := Cost(d); got != 18 {
		t.Fatalf("cost %d, want 18", got)
	}
	d.Resilience = Resilience{Failover: true, RetryBackoff: true, CircuitBreaker: true}
	if got := Cost(d); got != 18+costFailover+costRetryBackoff+costCircuitBreaker {
		t.Fatalf("cost with resilience %d, want %d", got, 18+4)
	}
}

func TestOverBudgetDesignIsRejected(t *testing.T) {
	sc := flat(100, 10)
	sc.Budget = 5
	d := baseline()
	d.Nodes[1].Replicas = 4 // costs more than the budget of 5
	_, err := Run(1, sc, d)
	if !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v, want ErrInvalid for a design over budget", err)
	}
	sc.Budget = 0
	if _, err := Run(1, sc, d); err != nil {
		t.Fatalf("no budget means no cap, got %v", err)
	}
}

func TestScoreIsTheSumOfItsParts(t *testing.T) {
	for seed := uint64(1); seed <= 20; seed++ {
		r := mustRun(t, seed, SampleScenario(), SampleDesign())
		s := r.Summary
		if s.Score != s.ReliabilityPts+s.LatencyPts+s.EfficiencyPts {
			t.Fatalf("seed %d: score %d != %d+%d+%d", seed, s.Score, s.ReliabilityPts, s.LatencyPts, s.EfficiencyPts)
		}
		if s.Score < 0 || s.Score > 1000 || s.ReliabilityPts > reliabilityMax || s.LatencyPts > latencyMax || s.EfficiencyPts > efficiencyMax {
			t.Fatalf("seed %d: out-of-range score parts %+v", seed, s)
		}
	}
}

func TestEfficiencyRewardsUnspentBudget(t *testing.T) {
	sc := flat(100, 20)
	sc.Budget = 40
	cheap := mustRun(t, 1, sc, baseline())
	dear := baseline()
	dear.Nodes[1].Replicas = 6
	spent := mustRun(t, 1, sc, dear)
	if cheap.Summary.EfficiencyPts <= spent.Summary.EfficiencyPts {
		t.Fatalf("efficiency cheap %d, spent %d; want the cheaper design to earn more", cheap.Summary.EfficiencyPts, spent.Summary.EfficiencyPts)
	}
	sc.Budget = 0
	if got := mustRun(t, 1, sc, baseline()).Summary.EfficiencyPts; got != efficiencyMax {
		t.Fatalf("no budget should award full efficiency, got %d", got)
	}
}

func TestSurvivingBeatsCrashing(t *testing.T) {
	ok := mustRun(t, 1, flat(100, 30), roomy(Resilience{}))
	bad := mustRun(t, 1, flat(5000, 30), overloaded())
	if ok.Summary.Score <= bad.Summary.Score {
		t.Fatalf("a healthy design scored %d, an overloaded one %d", ok.Summary.Score, bad.Summary.Score)
	}
	if bad.Summary.ReliabilityPts != 0 {
		t.Fatalf("a design that dropped most traffic earned %d reliability points", bad.Summary.ReliabilityPts)
	}
}

// Replicas beyond the first only add part of a server unless a load balancer
// fronts them.
func TestLoadBalancerUnlocksAppReplicas(t *testing.T) {
	build := func(lb bool) Design {
		nodes := []Node{node("client", KindClient, 1)}
		var edges []Edge
		prev := "client"
		if lb {
			nodes = append(nodes, node("lb", KindLoadBalancer, 1))
			edges = append(edges, Edge{prev, "lb"})
			prev = "lb"
		}
		nodes = append(nodes, node("app", KindAppServer, 4), node("db", KindNoSQLDB, 10))
		edges = append(edges, Edge{prev, "app"}, Edge{"app", "db"})
		return Design{Nodes: nodes, Edges: edges}
	}
	// 4 servers are 1600 requests with a balancer, 1240 without.
	sc := flat(1450, 10)
	without := mustRun(t, 1, sc, build(false))
	with := mustRun(t, 1, sc, build(true))
	if without.Failure == nil {
		t.Fatal("1450 rps should overload 4 unbalanced servers")
	}
	if with.Failure != nil || with.Summary.AvailabilityPermille != 1000 {
		t.Fatalf("a load balancer should let 4 servers carry 1450 rps: %+v", with.Summary)
	}
}

// Writes cannot be answered from a cache, so the more writes, the more reach
// the database.
func TestWritesBypassCaches(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("cache", KindCache, 1), node("db", KindNoSQLDB, 5)},
		Edges: []Edge{{"client", "app"}, {"app", "cache"}, {"cache", "db"}},
	}
	dbLoad := func(writePct int) int {
		sc := flat(1000, 5)
		sc.WritePct = writePct
		return mustRun(t, 1, sc, d).Ticks[2].Nodes[3].Load
	}
	reads, mixed := dbLoad(0), dbLoad(40)
	if mixed <= reads {
		t.Fatalf("db load with 40%% writes %d, with none %d; want more with writes", mixed, reads)
	}
}

// Caches change the mix: the database behind a cache sees the writes plus the
// reads that missed, so a queue behind a cache takes every write, not the
// scenario's write share of what is left.
func TestQueueBehindCacheTakesEveryWrite(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("cache", KindCache, 1), node("db", KindNoSQLDB, 5), node("queue", KindQueue, 2)},
		Edges: []Edge{{"client", "app"}, {"app", "cache"}, {"cache", "db"}, {"cache", "queue"}},
	}
	sc := flat(1000, 5)
	sc.WritePct = 30
	sc.JitterPct = 0
	r := mustRun(t, 1, sc, d)
	tk := r.Ticks[2]
	queue := tk.Nodes[4].Load
	if queue != 300 {
		t.Fatalf("queue load %d, want all 300 writes", queue)
	}
	// 700 reads, 80% hit: 140 reach the database.
	if db := tk.Nodes[3].Load; db != 140 {
		t.Fatalf("db load %d, want the 140 reads that missed", db)
	}
}

// How cacheable the traffic is belongs to the scenario.
func TestScenarioSetsHitRates(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("cdn", KindCDN, 1), node("app", KindAppServer, 10), node("db", KindNoSQLDB, 5)},
		Edges: []Edge{{"client", "cdn"}, {"cdn", "app"}, {"app", "db"}},
	}
	sc := flat(1000, 5)
	sc.JitterPct = 0
	appLoad := func(cdnHit int) int {
		sc.CDNHitPct = cdnHit
		return mustRun(t, 1, sc, d).Ticks[2].Nodes[2].Load
	}
	if got := appLoad(0); got != 450 { // usual 55%
		t.Fatalf("app load with the usual CDN rate %d, want 450", got)
	}
	if got := appLoad(10); got != 900 {
		t.Fatalf("app load with a 10%% CDN rate %d, want 900", got)
	}
	if sc.HitPct(KindAppServer) != 0 {
		t.Fatal("an app server answers no reads")
	}
	bad := flat(10, 5)
	bad.CacheHitPct = 101
	if bad.Validate() == nil {
		t.Fatal("a hit rate over 100 should be invalid")
	}
}

func TestNoSQLSurvivesDatabaseFailureWithReplicas(t *testing.T) {
	build := func(kind Kind, replicas int) Design {
		return Design{
			Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("db", kind, replicas)},
			Edges: []Edge{{"client", "app"}, {"app", "db"}},
		}
	}
	sc := flat(400, 40, ChaosDBFailure)
	sc.WritePct = 20
	sql := mustRun(t, 2, sc, build(KindSQLDB, 4))
	nosql := mustRun(t, 2, sc, build(KindNoSQLDB, 4))
	if sql.Events[0].TargetID != "db" || nosql.Events[0].TargetID != "db" {
		t.Fatalf("both databases should be hit: %q and %q", sql.Events[0].TargetID, nosql.Events[0].TargetID)
	}
	if sql.Failure == nil {
		t.Fatal("a SQL primary failure should drop the writes until failover")
	}
	if nosql.Failure != nil {
		t.Fatalf("4 NoSQL replicas (2 survive, 1200 capacity) should ride out the failure: %+v", nosql.Failure)
	}
}

// When a SQL primary fails, its replicas keep serving reads and only writes
// fail; a SQL database with no replica serves nothing.
func TestSQLReplicasServeReadsWhilePrimaryIsDown(t *testing.T) {
	build := func(replicas int) Design {
		return Design{
			Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("db", KindSQLDB, replicas)},
			Edges: []Edge{{"client", "app"}, {"app", "db"}},
		}
	}
	sc := flat(400, 40, ChaosDBFailure)
	sc.WritePct = 25
	during := func(r Result) NodeTick {
		ev := r.Events[0]
		return r.Ticks[ev.StartTick+1].Nodes[2]
	}
	two := mustRun(t, 2, sc, build(2))
	if got := during(two); got.Served != 300 || got.Dropped != 100 {
		t.Fatalf("2 replicas with the primary down: served %d dropped %d, want the 300 reads served and the 100 writes dropped", got.Served, got.Dropped)
	}
	one := mustRun(t, 2, sc, build(1))
	if got := during(one); got.Served != 0 {
		t.Fatalf("a lone SQL database with its primary down served %d, want 0", got.Served)
	}
}

func TestInvalidWritesAndBudgetAreRejected(t *testing.T) {
	for _, sc := range []Scenario{
		{Ticks: 10, BaseRPS: 1, PeakRPS: 1, WritePct: -1},
		{Ticks: 10, BaseRPS: 1, PeakRPS: 1, WritePct: MaxWritePct + 1},
		{Ticks: 10, BaseRPS: 1, PeakRPS: 1, Budget: -1},
		{Ticks: 10, BaseRPS: 1, PeakRPS: 1, Budget: MaxBudget + 1},
	} {
		if err := sc.Validate(); !errors.Is(err, ErrInvalid) {
			t.Errorf("%+v: err = %v, want ErrInvalid", sc, err)
		}
	}
}

// ---- review ----

func codes(items []ReviewItem) []ReviewCode {
	out := make([]ReviewCode, len(items))
	for i, it := range items {
		out[i] = it.Code
	}
	return out
}

func hasCode(items []ReviewItem, c ReviewCode) bool {
	for _, it := range items {
		if it.Code == c {
			return true
		}
	}
	return false
}

func TestReviewForADesignThatHeld(t *testing.T) {
	sc := flat(100, 30)
	r := mustRun(t, 1, sc, roomy(Resilience{}))
	rv := BuildReview(r, sc, roomy(Resilience{}))
	if rv.Headline.Code != ReviewHeld || rv.Headline.Value != r.Summary.Score {
		t.Fatalf("headline = %+v, want held with the score", rv.Headline)
	}
}

func TestReviewNamesTheMissingParts(t *testing.T) {
	// A bare design against a database failure: no CDN, a single DB replica,
	// no failover and no breaker.
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 1), node("db", KindSQLDB, 1)},
		Edges: []Edge{{"client", "app"}, {"app", "db"}},
	}
	sc := flat(200, 40, ChaosDBFailure)
	r := mustRun(t, 3, sc, d)
	rv := BuildReview(r, sc, d)

	if rv.Headline.Code != ReviewFellToChaos || rv.Headline.Chaos != ChaosDBFailure || rv.Headline.NodeID != "db" {
		t.Fatalf("headline = %+v, want a fall to db_primary_failure on db", rv.Headline)
	}
	if !hasCode(rv.Decisions, ReviewDBNoReplica) {
		t.Fatalf("decisions %v should include %s", codes(rv.Decisions), ReviewDBNoReplica)
	}
	if len(rv.Decisions) > maxDecisions {
		t.Fatalf("%d decisions, want at most %d", len(rv.Decisions), maxDecisions)
	}
	if rv.Tip != rv.Decisions[0].Code {
		t.Fatalf("tip %s should be the top decision %s", rv.Tip, rv.Decisions[0].Code)
	}
}

func TestReviewCreditsFailoverThatPaidOff(t *testing.T) {
	d := Design{
		Nodes:      []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("db", KindSQLDB, 3)},
		Edges:      []Edge{{"client", "app"}, {"app", "db"}},
		Resilience: Resilience{Failover: true},
	}
	sc := flat(150, 40, ChaosDBFailure)
	r := mustRun(t, 3, sc, d)
	rv := BuildReview(r, sc, d)
	if !hasCode(rv.Decisions, ReviewFailoverPaidOff) {
		t.Fatalf("decisions %v should credit failover", codes(rv.Decisions))
	}
	if hasCode(rv.Decisions, ReviewDBNoReplica) || hasCode(rv.Decisions, ReviewNoFailover) {
		t.Fatalf("decisions %v blame a missing replica or failover that exist", codes(rv.Decisions))
	}
}

func TestReviewOnSteadyTrafficOverload(t *testing.T) {
	sc := flat(2000, 20)
	r := mustRun(t, 1, sc, overloaded())
	rv := BuildReview(r, sc, overloaded())
	if rv.Headline.Code != ReviewFellToTraffic || rv.Headline.NodeID == "" {
		t.Fatalf("headline = %+v, want a fall to traffic with the node", rv.Headline)
	}
}

func TestReviewIsDeterministic(t *testing.T) {
	sc := SampleScenario()
	d := SampleDesign()
	a := BuildReview(mustRun(t, SampleSeed, sc, d), sc, d)
	b := BuildReview(mustRun(t, SampleSeed, sc, d), sc, d)
	if a.Headline != b.Headline || a.Tip != b.Tip || len(a.Decisions) != len(b.Decisions) {
		t.Fatalf("reviews differ: %+v vs %+v", a, b)
	}
	for i := range a.Decisions {
		if a.Decisions[i] != b.Decisions[i] {
			t.Fatalf("decision %d differs: %+v vs %+v", i, a.Decisions[i], b.Decisions[i])
		}
	}
}
