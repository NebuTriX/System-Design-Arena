package simconv

import (
	"errors"
	"testing"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/engine/sim"
)

func wireSample() (*arenav1.Design, *arenav1.Scenario) {
	d := &arenav1.Design{
		Nodes: []*arenav1.Node{
			{Id: "client", Kind: arenav1.ComponentKind_COMPONENT_KIND_CLIENT, Replicas: 1},
			{Id: "cdn", Kind: arenav1.ComponentKind_COMPONENT_KIND_CDN, Replicas: 1},
			{Id: "lb", Kind: arenav1.ComponentKind_COMPONENT_KIND_LOAD_BALANCER, Replicas: 1},
			{Id: "app1", Kind: arenav1.ComponentKind_COMPONENT_KIND_APP_SERVER, Replicas: 2},
			{Id: "app2", Kind: arenav1.ComponentKind_COMPONENT_KIND_APP_SERVER, Replicas: 2},
			{Id: "cache", Kind: arenav1.ComponentKind_COMPONENT_KIND_CACHE, Replicas: 1},
			{Id: "db", Kind: arenav1.ComponentKind_COMPONENT_KIND_SQL_DB, Replicas: 2},
		},
		Edges: []*arenav1.Edge{
			{From: "client", To: "cdn"}, {From: "cdn", To: "lb"},
			{From: "lb", To: "app1"}, {From: "lb", To: "app2"},
			{From: "app1", To: "cache"}, {From: "app2", To: "cache"},
			{From: "cache", To: "db"},
		},
		Resilience: &arenav1.Resilience{Failover: true, RetryBackoff: true, CircuitBreaker: true},
	}
	s := &arenav1.Scenario{
		Ticks: 60, BaseRps: 800, PeakRps: 2000, JitterPct: 8,
		Chaos: []arenav1.ChaosKind{
			arenav1.ChaosKind_CHAOS_KIND_TRAFFIC_SPIKE,
			arenav1.ChaosKind_CHAOS_KIND_NODE_CRASH,
			arenav1.ChaosKind_CHAOS_KIND_DB_PRIMARY_FAILURE,
			arenav1.ChaosKind_CHAOS_KIND_CACHE_FLUSH,
			arenav1.ChaosKind_CHAOS_KIND_HOT_KEY,
			arenav1.ChaosKind_CHAOS_KIND_SLOW_DEPENDENCY,
		},
	}
	return d, s
}

// The wire sample is the engine's SampleDesign/SampleScenario, so converting
// it must reproduce the engine's pinned fingerprint.
func TestWireSampleMatchesEngineSample(t *testing.T) {
	d, s := wireSample()
	design, err := DesignFromProto(d)
	if err != nil {
		t.Fatal(err)
	}
	scenario, err := ScenarioFromProto(s)
	if err != nil {
		t.Fatal(err)
	}
	got, err := sim.Run(sim.SampleSeed, scenario, design)
	if err != nil {
		t.Fatal(err)
	}
	want, err := sim.Run(sim.SampleSeed, sim.SampleScenario(), sim.SampleDesign())
	if err != nil {
		t.Fatal(err)
	}
	if got.Fingerprint() != want.Fingerprint() {
		t.Fatalf("converted design fingerprint %016x, engine sample %016x", got.Fingerprint(), want.Fingerprint())
	}
}

func TestResultToProto(t *testing.T) {
	res, err := sim.Run(sim.SampleSeed, sim.SampleScenario(), sim.SampleDesign())
	if err != nil {
		t.Fatal(err)
	}
	p := ResultToProto(res)
	if p.GetSeed() != res.Seed || len(p.GetTicks()) != len(res.Ticks) || len(p.GetEvents()) != len(res.Events) {
		t.Fatalf("shape mismatch: seed %d ticks %d events %d", p.GetSeed(), len(p.GetTicks()), len(p.GetEvents()))
	}
	if int(p.GetSummary().GetScore()) != res.Summary.Score || p.GetSummary().GetOffered() != int64(res.Summary.Offered) {
		t.Fatalf("summary mismatch: %+v vs %+v", p.GetSummary(), res.Summary)
	}
	if (res.Failure == nil) != (p.GetFailure() == nil) {
		t.Fatalf("failure presence differs: %+v vs %+v", res.Failure, p.GetFailure())
	}
	for i, tk := range res.Ticks {
		got := p.GetTicks()[i]
		if int(got.GetOffered()) != tk.Offered || int(got.GetCompleted()) != tk.Completed || len(got.GetNodes()) != len(tk.Nodes) {
			t.Fatalf("tick %d differs", i)
		}
	}
	for _, e := range p.GetEvents() {
		if e.GetKind() == arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED {
			t.Fatal("event kind did not convert")
		}
	}
	for _, n := range p.GetTicks()[0].GetNodes() {
		if n.GetHealth() == arenav1.Health_HEALTH_UNSPECIFIED {
			t.Fatalf("node %s health did not convert", n.GetId())
		}
	}
}

func TestScenarioRoundTrip(t *testing.T) {
	_, s := wireSample()
	sc, err := ScenarioFromProto(s)
	if err != nil {
		t.Fatal(err)
	}
	back := ScenarioToProto(sc)
	if back.GetTicks() != s.GetTicks() || back.GetBaseRps() != s.GetBaseRps() || len(back.GetChaos()) != len(s.GetChaos()) {
		t.Fatalf("round trip changed the scenario: %+v vs %+v", back, s)
	}
	for i := range s.GetChaos() {
		if back.GetChaos()[i] != s.GetChaos()[i] {
			t.Fatalf("chaos %d: %v vs %v", i, back.GetChaos()[i], s.GetChaos()[i])
		}
	}
}

func TestRejectsUnknownKinds(t *testing.T) {
	d, s := wireSample()
	d.Nodes[1].Kind = arenav1.ComponentKind_COMPONENT_KIND_UNSPECIFIED
	if _, err := DesignFromProto(d); !errors.Is(err, sim.ErrInvalid) {
		t.Fatalf("unspecified component kind: err = %v, want ErrInvalid", err)
	}
	s.Chaos = append(s.Chaos, arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED)
	if _, err := ScenarioFromProto(s); !errors.Is(err, sim.ErrInvalid) {
		t.Fatalf("unspecified chaos kind: err = %v, want ErrInvalid", err)
	}
	if _, err := DesignFromProto(nil); !errors.Is(err, sim.ErrInvalid) {
		t.Fatalf("nil design: err = %v, want ErrInvalid", err)
	}
	if _, err := ScenarioFromProto(nil); !errors.Is(err, sim.ErrInvalid) {
		t.Fatalf("nil scenario: err = %v, want ErrInvalid", err)
	}
}

// Every engine kind must have a wire counterpart, or a new component would
// silently become unusable over the API.
func TestEveryEngineKindIsMapped(t *testing.T) {
	for _, k := range sim.Kinds() {
		if _, ok := kindFromProtoReverse(k); !ok {
			t.Errorf("component kind %q has no wire value", k)
		}
	}
	for _, k := range sim.ChaosKinds() {
		if chaosToProto(k) == arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED {
			t.Errorf("chaos kind %q has no wire value", k)
		}
	}
}

func kindFromProtoReverse(k sim.Kind) (arenav1.ComponentKind, bool) {
	for _, e := range kinds {
		if e.sim == k {
			return e.wire, true
		}
	}
	return 0, false
}
