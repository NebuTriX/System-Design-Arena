package sim

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

var update = flag.Bool("update", false, "rewrite golden files in testdata/")

func node(id string, k Kind, replicas int) Node { return Node{ID: id, Kind: k, Replicas: replicas} }

// baseline is a healthy classic stack: client -> lb -> 2 app -> cache -> sql.
func baseline() Design {
	return Design{
		Nodes: []Node{
			node("client", KindClient, 1),
			node("lb", KindLoadBalancer, 1),
			node("app1", KindAppServer, 1),
			node("app2", KindAppServer, 1),
			node("cache", KindCache, 1),
			node("db", KindSQLDB, 1),
		},
		Edges: []Edge{
			{"client", "lb"}, {"lb", "app1"}, {"lb", "app2"},
			{"app1", "cache"}, {"app2", "cache"}, {"cache", "db"},
		},
	}
}

// overloaded sends far more traffic to a single app server than it can serve.
func overloaded() Design {
	return Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 1), node("db", KindNoSQLDB, 1)},
		Edges: []Edge{{"client", "app"}, {"app", "db"}},
	}
}

var (
	rampScenario = Scenario{Ticks: 30, BaseRPS: 200, PeakRPS: 600, JitterPct: 5}
	flatHeavy    = Scenario{Ticks: 20, BaseRPS: 1000, PeakRPS: 1000, JitterPct: 5}
	flat500      = Scenario{Ticks: 20, BaseRPS: 500, PeakRPS: 500, JitterPct: 5}
)

func mustRun(t *testing.T, seed uint64, s Scenario, d Design) Result {
	t.Helper()
	res, err := Run(seed, s, d)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	return res
}

// Same seed, scenario and design must give an identical result.
func TestDeterminism(t *testing.T) {
	a := mustRun(t, 42, rampScenario, baseline())
	b := mustRun(t, 42, rampScenario, baseline())
	if !reflect.DeepEqual(a, b) {
		t.Fatal("non-deterministic: results differ for the same seed")
	}
	ja, _ := json.Marshal(a)
	jb, _ := json.Marshal(b)
	if !bytes.Equal(ja, jb) {
		t.Fatal("non-deterministic: serialized results differ for the same seed")
	}
}

func TestSeedChangesTraffic(t *testing.T) {
	a := mustRun(t, 1, rampScenario, baseline())
	b := mustRun(t, 2, rampScenario, baseline())
	same := true
	for i := range a.Ticks {
		if a.Ticks[i].Offered != b.Ticks[i].Offered {
			same = false
		}
	}
	if same {
		t.Fatal("different seeds produced identical traffic")
	}
}

// Golden replays pin the exact output. Regenerate deliberately with:
//
//	go test ./engine/sim -run Golden -update
func TestGoldenReplay(t *testing.T) {
	cases := []struct {
		name     string
		seed     uint64
		scenario Scenario
		design   Design
	}{
		{"baseline", 42, rampScenario, baseline()},
		{"overloaded", 7, flatHeavy, overloaded()},
		{"sample", SampleSeed, SampleScenario(), SampleDesign()},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := json.MarshalIndent(mustRun(t, c.seed, c.scenario, c.design), "", " ")
			if err != nil {
				t.Fatal(err)
			}
			got = append(got, '\n')
			path := filepath.Join("testdata", "golden_"+c.name+".json")
			if *update {
				if err := os.MkdirAll("testdata", 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, got, 0o644); err != nil {
					t.Fatal(err)
				}
				return
			}
			want, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("read golden (run with -update to create): %v", err)
			}
			if !bytes.Equal(bytes.ReplaceAll(want, []byte("\r\n"), []byte("\n")), got) {
				t.Fatalf("output differs from %s; if the change is intended, rerun with -update", path)
			}
		})
	}
}

// No request is created or lost: every offered request completes or is dropped.
func TestConservation(t *testing.T) {
	for name, d := range map[string]Design{"baseline": baseline(), "overloaded": overloaded()} {
		res := mustRun(t, 9, flatHeavy, d)
		for _, tk := range res.Ticks {
			if tk.Offered+tk.Retried != tk.Completed+tk.Dropped {
				t.Fatalf("%s tick %d: offered %d + retried %d != completed %d + dropped %d", name, tk.T, tk.Offered, tk.Retried, tk.Completed, tk.Dropped)
			}
			sum := 0
			for _, nt := range tk.Nodes {
				if nt.Load != nt.Served+nt.Dropped {
					t.Fatalf("%s tick %d node %s: load %d != served %d + dropped %d", name, tk.T, nt.ID, nt.Load, nt.Served, nt.Dropped)
				}
				sum += nt.Dropped
			}
			if sum != tk.Dropped {
				t.Fatalf("%s tick %d: node drops %d != tick drops %d", name, tk.T, sum, tk.Dropped)
			}
		}
	}
}

func TestHealthyDesignHasNoFailure(t *testing.T) {
	res := mustRun(t, 42, rampScenario, baseline())
	if res.Failure != nil {
		t.Fatalf("unexpected failure: %+v", *res.Failure)
	}
	if res.Summary.AvailabilityPermille != 1000 {
		t.Fatalf("availability %d, want 1000", res.Summary.AvailabilityPermille)
	}
}

func TestOverloadSetsFailureMoment(t *testing.T) {
	res := mustRun(t, 7, flatHeavy, overloaded())
	if res.Failure == nil {
		t.Fatal("expected a failure moment")
	}
	if res.Failure.Tick != 0 || res.Failure.NodeID != "app" || res.Failure.Reason != ReasonOverload {
		t.Fatalf("failure = %+v, want tick 0, node app, overload", *res.Failure)
	}
	if res.Ticks[0].Nodes[1].Health != HealthFail {
		t.Fatalf("app health = %s, want fail", res.Ticks[0].Nodes[1].Health)
	}
}

func TestDeadEnd(t *testing.T) {
	d := Design{Nodes: []Node{node("client", KindClient, 1)}}
	res := mustRun(t, 1, flat500, d)
	if res.Summary.Completed != 0 || res.Failure == nil || res.Failure.Reason != ReasonDeadEnd || res.Failure.NodeID != "client" {
		t.Fatalf("got completed=%d failure=%+v, want all dropped as dead_end at client", res.Summary.Completed, res.Failure)
	}
}

func TestReplicasAddCapacity(t *testing.T) {
	build := func(replicas int) Design {
		return Design{
			Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, replicas), node("db", KindNoSQLDB, 1)},
			Edges: []Edge{{"client", "app"}, {"app", "db"}},
		}
	}
	one := mustRun(t, 3, flat500, build(1))
	two := mustRun(t, 3, flat500, build(2))
	if two.Summary.AvailabilityPermille != 1000 || one.Summary.AvailabilityPermille >= two.Summary.AvailabilityPermille {
		t.Fatalf("availability 1 replica=%d, 2 replicas=%d; want 2 replicas at 1000 and better", one.Summary.AvailabilityPermille, two.Summary.AvailabilityPermille)
	}
}

func TestCacheShieldsDatabase(t *testing.T) {
	scenario := Scenario{Ticks: 10, BaseRPS: 600, PeakRPS: 600}
	without := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 4), node("db", KindSQLDB, 1)},
		Edges: []Edge{{"client", "app"}, {"app", "db"}},
	}
	with := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 4), node("cache", KindCache, 1), node("db", KindSQLDB, 1)},
		Edges: []Edge{{"client", "app"}, {"app", "cache"}, {"cache", "db"}},
	}
	a := mustRun(t, 5, scenario, without)
	b := mustRun(t, 5, scenario, with)
	if a.Summary.AvailabilityPermille != 500 {
		t.Fatalf("without cache availability = %d, want 500 (db serves 300 of 600)", a.Summary.AvailabilityPermille)
	}
	if b.Summary.AvailabilityPermille != 1000 {
		t.Fatalf("with cache availability = %d, want 1000", b.Summary.AvailabilityPermille)
	}
	if dbLoad := b.Ticks[0].Nodes[3].Load; dbLoad != 120 {
		t.Fatalf("db load behind cache = %d, want 120 (20%% of 600)", dbLoad)
	}
}

func TestLatencyRisesWithUtilization(t *testing.T) {
	light := mustRun(t, 1, Scenario{Ticks: 5, BaseRPS: 40, PeakRPS: 40}, overloaded())
	heavy := mustRun(t, 1, Scenario{Ticks: 5, BaseRPS: 380, PeakRPS: 380}, overloaded())
	if heavy.Summary.AvgLatencyMs <= light.Summary.AvgLatencyMs {
		t.Fatalf("latency light=%d heavy=%d; want heavy > light", light.Summary.AvgLatencyMs, heavy.Summary.AvgLatencyMs)
	}
}

func TestSplitRemainderGoesToEarlierEdges(t *testing.T) {
	parts := split(flow{count: 10, writes: 5, lat: 100}, 3)
	want := []flow{{count: 4, writes: 2, lat: 40}, {count: 3, writes: 2, lat: 30}, {count: 3, writes: 1, lat: 30}}
	if !reflect.DeepEqual(parts, want) {
		t.Fatalf("split = %+v, want %+v", parts, want)
	}
}

func TestExportedValidate(t *testing.T) {
	if err := baseline().Validate(); err != nil {
		t.Fatalf("baseline design: %v", err)
	}
	if err := (Design{}).Validate(); !errors.Is(err, ErrInvalid) {
		t.Fatalf("empty design: err = %v, want ErrInvalid", err)
	}
	if err := rampScenario.Validate(); err != nil {
		t.Fatalf("ramp scenario: %v", err)
	}
	if err := (Scenario{}).Validate(); !errors.Is(err, ErrInvalid) {
		t.Fatalf("empty scenario: err = %v, want ErrInvalid", err)
	}
}

func TestValidation(t *testing.T) {
	good := overloaded()
	with := func(mut func(*Design)) Design {
		d := Design{Nodes: append([]Node(nil), good.Nodes...), Edges: append([]Edge(nil), good.Edges...)}
		mut(&d)
		return d
	}
	cases := map[string]Design{
		"no client":         {Nodes: []Node{node("app", KindAppServer, 1)}},
		"two clients":       with(func(d *Design) { d.Nodes = append(d.Nodes, node("c2", KindClient, 1)) }),
		"duplicate id":      with(func(d *Design) { d.Nodes = append(d.Nodes, node("app", KindCache, 1)) }),
		"empty id":          with(func(d *Design) { d.Nodes = append(d.Nodes, node("", KindCache, 1)) }),
		"unknown kind":      with(func(d *Design) { d.Nodes = append(d.Nodes, node("x", Kind("mainframe"), 1)) }),
		"zero replicas":     with(func(d *Design) { d.Nodes[1].Replicas = 0 }),
		"too many replicas": with(func(d *Design) { d.Nodes[1].Replicas = MaxReplicas + 1 }),
		"unknown edge":      with(func(d *Design) { d.Edges = append(d.Edges, Edge{"app", "ghost"}) }),
		"self loop":         with(func(d *Design) { d.Edges = append(d.Edges, Edge{"app", "app"}) }),
		"into client":       with(func(d *Design) { d.Edges = append(d.Edges, Edge{"app", "client"}) }),
		"duplicate edge":    with(func(d *Design) { d.Edges = append(d.Edges, Edge{"client", "app"}) }),
		"cycle": with(func(d *Design) {
			d.Nodes = append(d.Nodes, node("app2", KindAppServer, 1))
			d.Edges = append(d.Edges, Edge{"app", "app2"}, Edge{"app2", "app"})
		}),
		"empty design": {},
	}
	for name, d := range cases {
		if _, err := Run(1, flat500, d); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: err = %v, want ErrInvalid", name, err)
		}
	}
	bad := []Scenario{{Ticks: 0}, {Ticks: MaxTicks + 1}, {Ticks: 1, BaseRPS: -1}, {Ticks: 1, JitterPct: 51}}
	for _, s := range bad {
		if _, err := Run(1, s, good); !errors.Is(err, ErrInvalid) {
			t.Errorf("scenario %+v: err = %v, want ErrInvalid", s, err)
		}
	}
}
