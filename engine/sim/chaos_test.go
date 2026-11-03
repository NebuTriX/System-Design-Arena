package sim

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// roomy is client -> app (10 replicas) -> nosql: capacity that never limits
// the tests below unless a chaos event or the test itself makes it.
func roomy(res Resilience) Design {
	return Design{
		Nodes:      []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("nosql", KindNoSQLDB, 1)},
		Edges:      []Edge{{"client", "app"}, {"app", "nosql"}},
		Resilience: res,
	}
}

func flat(rps, ticks int, chaos ...ChaosKind) Scenario {
	return Scenario{Ticks: ticks, BaseRPS: rps, PeakRPS: rps, Chaos: chaos}
}

// Both players in a match must face the same chaos: kind, start, magnitude
// and (without resilience) duration depend on the seed only, not the design.
func TestChaosScheduleIgnoresDesign(t *testing.T) {
	sc := Scenario{Ticks: 60, BaseRPS: 100, PeakRPS: 100, Chaos: ChaosKinds()}
	other := SampleDesign()
	other.Resilience = Resilience{}
	a := mustRun(t, 11, sc, baseline())
	b := mustRun(t, 11, sc, other)
	if len(a.Events) != 6 || len(b.Events) != 6 {
		t.Fatalf("events = %d and %d, want 6", len(a.Events), len(b.Events))
	}
	for i := range a.Events {
		x, y := a.Events[i], b.Events[i]
		if x.Kind != y.Kind || x.StartTick != y.StartTick || x.Duration != y.Duration || x.Magnitude != y.Magnitude {
			t.Errorf("event %d differs between designs: %+v vs %+v", i, x, y)
		}
	}
}

func TestChaosEventsAreScheduledInsideTheRun(t *testing.T) {
	for seed := uint64(0); seed < 50; seed++ {
		res := mustRun(t, seed, Scenario{Ticks: 30, BaseRPS: 100, PeakRPS: 100, Chaos: ChaosKinds()}, SampleDesign())
		for _, ev := range res.Events {
			if ev.StartTick < 0 || ev.StartTick+ev.Duration > 30 {
				t.Fatalf("seed %d: event %+v leaves the 30-tick run", seed, ev)
			}
		}
	}
}

func TestTrafficSpike(t *testing.T) {
	res := mustRun(t, 4, flat(100, 40, ChaosTrafficSpike), roomy(Resilience{}))
	ev := res.Events[0]
	if ev.Magnitude < 150 || ev.Magnitude > 300 {
		t.Fatalf("magnitude %d outside 150..300", ev.Magnitude)
	}
	for _, tk := range res.Ticks {
		want := 100
		if tk.T >= ev.StartTick && tk.T < ev.StartTick+ev.Duration {
			want = 100 * ev.Magnitude / 100
		}
		if tk.Offered != want {
			t.Fatalf("tick %d offered %d, want %d", tk.T, tk.Offered, want)
		}
	}
}

func TestNodeCrashAndFailover(t *testing.T) {
	single := func(res Resilience) Design {
		d := roomy(res)
		d.Nodes[1].Replicas = 1
		return d
	}
	plain := mustRun(t, 1, flat(100, 40, ChaosNodeCrash), single(Resilience{}))
	failover := mustRun(t, 1, flat(100, 40, ChaosNodeCrash), single(Resilience{Failover: true}))
	if plain.Events[0].Duration != 10 || failover.Events[0].Duration != failoverTicks {
		t.Fatalf("durations plain=%d failover=%d, want 10 and %d", plain.Events[0].Duration, failover.Events[0].Duration, failoverTicks)
	}
	if plain.Events[0].TargetID != "app" {
		t.Fatalf("target = %q, want app", plain.Events[0].TargetID)
	}
	if plain.Summary.Completed != 3000 || failover.Summary.Completed != 3700 {
		t.Fatalf("completed plain=%d failover=%d, want 3000 and 3700", plain.Summary.Completed, failover.Summary.Completed)
	}
	if plain.Failure == nil || plain.Failure.NodeID != "app" || plain.Failure.Tick != plain.Events[0].StartTick {
		t.Fatalf("failure = %+v, want app at the crash tick", plain.Failure)
	}
}

// A crash takes out half the replicas (rounded up), so a wide tier rides it out
// and a thin one does not.
func TestNodeCrashLosesHalfTheReplicas(t *testing.T) {
	wide := roomy(Resilience{})
	wide.Nodes[1].Replicas = 10 // 5 left, still far above the load of 500
	res := mustRun(t, 1, flat(500, 40, ChaosNodeCrash), wide)
	if res.Failure != nil || res.Summary.AvailabilityPermille != 1000 {
		t.Fatalf("losing 5 of 10 replicas should be survivable: availability %d, failure %+v", res.Summary.AvailabilityPermille, res.Failure)
	}

	thin := roomy(Resilience{})
	thin.Nodes[1].Replicas = 2 // 1 left: 400 capacity against a load of 500
	res = mustRun(t, 1, flat(500, 40, ChaosNodeCrash), thin)
	if res.Failure == nil {
		t.Fatal("losing 1 of 2 replicas should drop requests")
	}
}

func TestDBFailoverNeedsAReplica(t *testing.T) {
	build := func(replicas int, f bool) Design {
		return Design{
			Nodes:      []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("db", KindSQLDB, replicas)},
			Edges:      []Edge{{"client", "app"}, {"app", "db"}},
			Resilience: Resilience{Failover: f},
		}
	}
	sc := flat(100, 40, ChaosDBFailure)
	cases := []struct {
		replicas int
		failover bool
		want     int
	}{{1, false, 10}, {1, true, 10}, {2, false, 10}, {2, true, failoverTicks}}
	for _, c := range cases {
		got := mustRun(t, 2, sc, build(c.replicas, c.failover)).Events[0].Duration
		if got != c.want {
			t.Errorf("replicas=%d failover=%v: duration %d, want %d", c.replicas, c.failover, got, c.want)
		}
	}
}

func TestCacheFlushSpikesDatabaseLoad(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 10), node("cache", KindCache, 1), node("db", KindSQLDB, 1)},
		Edges: []Edge{{"client", "app"}, {"app", "cache"}, {"cache", "db"}},
	}
	res := mustRun(t, 6, flat(500, 60, ChaosCacheFlush), d)
	ev := res.Events[0]
	before := res.Ticks[ev.StartTick-1].Nodes[3].Load
	at := res.Ticks[ev.StartTick].Nodes[3].Load
	if before != 100 || at != 500 {
		t.Fatalf("db load before flush %d, at flush %d; want 100 then 500", before, at)
	}
	if res.Ticks[ev.StartTick].Nodes[3].Dropped != 200 {
		t.Fatalf("db dropped %d at flush, want 200 (300 capacity)", res.Ticks[ev.StartTick].Nodes[3].Dropped)
	}
	if later := res.Ticks[ev.StartTick+ev.Duration-1].Nodes[3].Load; later >= at {
		t.Fatalf("db load should recover as the cache warms: %d at flush, %d at the end", at, later)
	}
}

func TestHotKeyIgnoresReplicas(t *testing.T) {
	d := roomy(Resilience{})
	d.Nodes[2].Replicas = 5 // 3000 capacity normally; a hot key pins it to one shard at half speed
	res := mustRun(t, 3, flat(1000, 60, ChaosHotKey), d)
	ev := res.Events[0]
	if ev.TargetID != "nosql" {
		t.Fatalf("target = %q, want nosql", ev.TargetID)
	}
	if before := res.Ticks[ev.StartTick-1].Nodes[2].Dropped; before != 0 {
		t.Fatalf("dropped %d before the event, want 0", before)
	}
	if at := res.Ticks[ev.StartTick].Nodes[2].Dropped; at != 700 {
		t.Fatalf("dropped %d at the hot key, want 700 (300 capacity)", at)
	}
}

func TestSlowDependencyRaisesLatency(t *testing.T) {
	res := mustRun(t, 5, flat(100, 60, ChaosSlowDependency), roomy(Resilience{}))
	ev := res.Events[0]
	before, at := res.Ticks[ev.StartTick-1].AvgLatencyMs, res.Ticks[ev.StartTick].AvgLatencyMs
	if at <= before {
		t.Fatalf("latency before %dms, during %dms; want an increase", before, at)
	}
}

func TestEventWithNothingToHitIsHarmless(t *testing.T) {
	// A queue is a candidate for none of the three events.
	d := Design{Nodes: []Node{node("client", KindClient, 1), node("db", KindQueue, 1)}, Edges: []Edge{{"client", "db"}}}
	res := mustRun(t, 8, flat(100, 40, ChaosCacheFlush, ChaosNodeCrash, ChaosDBFailure), d)
	for _, ev := range res.Events {
		if ev.TargetID != "" {
			t.Errorf("%s has target %q in a design without candidates", ev.Kind, ev.TargetID)
		}
	}
	// Nothing was hit, so the run matches one without any chaos. (The client
	// feeds a queue directly, which takes writes only; that is the same either way.)
	calm := mustRun(t, 8, flat(100, 40), d)
	if res.Summary.AvailabilityPermille != calm.Summary.AvailabilityPermille {
		t.Fatalf("availability %d with harmless chaos, %d without", res.Summary.AvailabilityPermille, calm.Summary.AvailabilityPermille)
	}
}

// Retries add load, never capacity: they help only when there is slack.
func TestRetryRescuesTransientDrops(t *testing.T) {
	d := func(r bool) Design {
		d := roomy(Resilience{RetryBackoff: r})
		d.Nodes[1].Replicas = 1 // app capacity 400
		return d
	}
	// Enough jitter that overload ticks are common, so retried completions
	// move the integer-millisecond average.
	sc := Scenario{Ticks: 60, BaseRPS: 380, PeakRPS: 380, JitterPct: 30}
	off := mustRun(t, 12, sc, d(false))
	on := mustRun(t, 12, sc, d(true))
	if on.Summary.Retries == 0 {
		t.Fatal("expected retries")
	}
	if on.Summary.Completed <= off.Summary.Completed {
		t.Fatalf("completed with retries %d, without %d; want more", on.Summary.Completed, off.Summary.Completed)
	}
	if on.Summary.AvgLatencyMs <= off.Summary.AvgLatencyMs {
		t.Fatalf("retried requests are slower: latency %d with retries vs %d without", on.Summary.AvgLatencyMs, off.Summary.AvgLatencyMs)
	}
}

func TestRetriesAreCappedUnderSustainedOverload(t *testing.T) {
	d := roomy(Resilience{RetryBackoff: true})
	d.Nodes[1].Replicas = 1
	res := mustRun(t, 12, flat(1000, 30), d)
	for _, tk := range res.Ticks {
		if tk.Retried > 1000*retryCapPct/100 {
			t.Fatalf("tick %d retried %d, above the %d%% cap", tk.T, tk.Retried, retryCapPct)
		}
	}
	if res.Ticks[10].Retried == 0 {
		t.Fatal("expected retries during overload")
	}
	// No free lunch: the app still serves 400 a tick, retries only add queueing.
	plain := mustRun(t, 12, flat(1000, 30), func() Design { x := roomy(Resilience{}); x.Nodes[1].Replicas = 1; return x }())
	if res.Summary.Completed != plain.Summary.Completed {
		t.Fatalf("completed %d with retries vs %d without; capacity bound should make them equal", res.Summary.Completed, plain.Summary.Completed)
	}
}

// A dead dependency holds its callers up and drags them down too, unless a
// circuit breaker sheds the doomed calls.
func TestCircuitBreakerProtectsCallers(t *testing.T) {
	d := func(cb bool) Design {
		return Design{
			Nodes: []Node{
				node("client", KindClient, 1), node("app", KindAppServer, 3),
				node("queue", KindQueue, 5), node("db", KindSQLDB, 1),
			},
			Edges:      []Edge{{"client", "app"}, {"app", "queue"}, {"app", "db"}},
			Resilience: Resilience{CircuitBreaker: cb},
		}
	}
	sc := flat(700, 60, ChaosDBFailure)
	sc.WritePct = 50 // a queue takes writes only: half the traffic goes to it
	// The healthy path is app -> queue. Without the breaker, calls stuck on
	// the dead db eat the app's capacity and the healthy path suffers too.
	healthyServed := func(r Result) (sum int) {
		for _, tk := range r.Ticks {
			sum += tk.Nodes[2].Served
		}
		return sum
	}
	off := mustRun(t, 9, sc, d(false))
	on := mustRun(t, 9, sc, d(true))
	if healthyServed(on) <= healthyServed(off) {
		t.Fatalf("queue served %d with the breaker, %d without; want more with", healthyServed(on), healthyServed(off))
	}
}

// Whatever the seed, chaos and resilience, runs repeat exactly and nothing is
// created or lost.
func TestChaosAndResilienceInvariants(t *testing.T) {
	for seed := uint64(1); seed <= 20; seed++ {
		for mask := 0; mask < 8; mask++ {
			d := SampleDesign()
			d.Resilience = Resilience{Failover: mask&1 != 0, RetryBackoff: mask&2 != 0, CircuitBreaker: mask&4 != 0}
			a := mustRun(t, seed, SampleScenario(), d)
			b := mustRun(t, seed, SampleScenario(), d)
			if a.Fingerprint() != b.Fingerprint() {
				t.Fatalf("seed %d mask %d: not deterministic", seed, mask)
			}
			for _, tk := range a.Ticks {
				if tk.Offered+tk.Retried != tk.Completed+tk.Dropped {
					t.Fatalf("seed %d mask %d tick %d: %d+%d != %d+%d", seed, mask, tk.T, tk.Offered, tk.Retried, tk.Completed, tk.Dropped)
				}
				for _, nt := range tk.Nodes {
					if nt.Load != nt.Served+nt.Dropped || nt.Served < 0 {
						t.Fatalf("seed %d mask %d tick %d node %s: load %d served %d dropped %d", seed, mask, tk.T, nt.ID, nt.Load, nt.Served, nt.Dropped)
					}
				}
			}
			s := a.Summary
			if s.Completed > s.Offered || s.Dropped != s.Offered-s.Completed || s.AvailabilityPermille > 1000 {
				t.Fatalf("seed %d mask %d: bad summary %+v", seed, mask, s)
			}
		}
	}
}

func TestChaosValidation(t *testing.T) {
	d := roomy(Resilience{})
	for name, sc := range map[string]Scenario{
		"unknown kind": flat(10, 10, ChaosKind("meteor")),
		"too many":     flat(10, 10, make([]ChaosKind, MaxChaosEvents+1)...),
	} {
		if _, err := Run(1, sc, d); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: err = %v, want ErrInvalid", name, err)
		}
	}
}

// The fingerprint pins the sample run across builds: native Go here, and
// TinyGo WASM through engine/wasm/check.mjs.
func TestSampleFingerprintPinned(t *testing.T) {
	got := fmt.Sprintf("%016x\n", mustRun(t, SampleSeed, SampleScenario(), SampleDesign()).Fingerprint())
	path := filepath.Join("testdata", "sample_fingerprint.txt")
	if *update {
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read pinned fingerprint (run with -update to create): %v", err)
	}
	if strings.TrimSpace(string(want)) != strings.TrimSpace(got) {
		t.Fatalf("sample fingerprint %s, pinned %s; if the change is intended, rerun with -update", strings.TrimSpace(got), strings.TrimSpace(string(want)))
	}
}
