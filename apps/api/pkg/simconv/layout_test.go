package simconv

import (
	"testing"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/engine/sim"
)

// Positions are layout only: a design with them simulates exactly like one
// without, and every tick carries one link per edge.
func TestPositionsDoNotChangeTheResult(t *testing.T) {
	wire := &arenav1.Design{
		Nodes: []*arenav1.Node{
			{Id: "client", Kind: arenav1.ComponentKind_COMPONENT_KIND_CLIENT, Replicas: 1},
			{Id: "app", Kind: arenav1.ComponentKind_COMPONENT_KIND_APP_SERVER, Replicas: 2},
			{Id: "sql", Kind: arenav1.ComponentKind_COMPONENT_KIND_SQL_DB, Replicas: 1},
		},
		Edges: []*arenav1.Edge{{From: "client", To: "app"}, {From: "app", To: "sql"}},
	}
	plain, err := DesignFromProto(wire)
	if err != nil {
		t.Fatal(err)
	}
	for i, n := range wire.Nodes {
		n.Position = &arenav1.Position{X: int32(40 + i*120), Y: int32(300 - i*50)}
	}
	placed, err := DesignFromProto(wire)
	if err != nil {
		t.Fatal(err)
	}
	sc := sim.SampleScenario()
	a, err := sim.Run(7, sc, plain)
	if err != nil {
		t.Fatal(err)
	}
	b, err := sim.Run(7, sc, placed)
	if err != nil {
		t.Fatal(err)
	}
	if a.Fingerprint() != b.Fingerprint() {
		t.Fatal("positions changed the simulation result")
	}
	out := ResultToProto(b, sc, placed)
	for _, tk := range out.GetTicks() {
		if len(tk.GetLinks()) != len(wire.GetEdges()) {
			t.Fatalf("tick %d has %d links for %d edges", tk.GetT(), len(tk.GetLinks()), len(wire.GetEdges()))
		}
	}
}

func TestPricesCarrySpecs(t *testing.T) {
	for _, c := range PricesToProto().GetComponents() {
		if c.GetKind() == arenav1.ComponentKind_COMPONENT_KIND_CLIENT {
			continue
		}
		if c.GetCapacity() <= 0 || c.GetLatencyMs() <= 0 {
			t.Fatalf("%v has no capacity or latency", c.GetKind())
		}
	}
}
