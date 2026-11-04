package sim

import "testing"

func forkedDesign(res Resilience) Design {
	return Design{
		Nodes: []Node{
			{ID: "client", Kind: KindClient, Replicas: 1},
			{ID: "lb", Kind: KindLoadBalancer, Replicas: 1},
			{ID: "app", Kind: KindAppServer, Replicas: 2},
			{ID: "cache", Kind: KindCache, Replicas: 1},
			{ID: "sql", Kind: KindSQLDB, Replicas: 2},
			{ID: "queue", Kind: KindQueue, Replicas: 1},
		},
		Edges: []Edge{
			{From: "client", To: "lb"},
			{From: "lb", To: "app"},
			{From: "app", To: "cache"},
			{From: "app", To: "queue"},
			{From: "cache", To: "sql"},
		},
		Resilience: res,
	}
}

// Every tick reports one link per edge, what reaches a node is what its
// inbound links delivered, and a node that only forwards hands on exactly what
// it served.
func TestLinksAccountForEveryRequest(t *testing.T) {
	all := Resilience{Failover: true, RetryBackoff: true, CircuitBreaker: true}
	sc := SampleScenario()
	sc.WritePct = 30
	for _, d := range []Design{SampleDesign(), forkedDesign(Resilience{}), forkedDesign(all)} {
		for seed := uint64(1); seed <= 20; seed++ {
			r := mustRun(t, seed, sc, d)
			for _, tk := range r.Ticks {
				if len(tk.Links) != len(d.Edges) {
					t.Fatalf("tick %d has %d links for %d edges", tk.T, len(tk.Links), len(d.Edges))
				}
				in := map[string]int{}
				out := map[string]int{}
				for k, e := range d.Edges {
					l := tk.Links[k]
					if l.Sent < 0 || l.Shed < 0 {
						t.Fatalf("tick %d edge %s->%s negative traffic %+v", tk.T, e.From, e.To, l)
					}
					in[e.To] += l.Sent
					out[e.From] += l.Sent
				}
				for i, n := range d.Nodes {
					nt := tk.Nodes[i]
					if n.Kind != KindClient && nt.Load != in[n.ID] {
						t.Fatalf("seed %d tick %d: %s load %d, inbound links %d", seed, tk.T, n.ID, nt.Load, in[n.ID])
					}
					if (n.Kind == KindLoadBalancer || n.Kind == KindAppServer) && nt.Served != out[n.ID] {
						t.Fatalf("seed %d tick %d: %s served %d, outbound links %d", seed, tk.T, n.ID, nt.Served, out[n.ID])
					}
				}
			}
		}
	}
}

// A queue edge carries only the write share.
func TestQueueLinkCarriesWrites(t *testing.T) {
	sc := Scenario{Ticks: 5, BaseRPS: 300, PeakRPS: 300, WritePct: 40}
	r := mustRun(t, 1, sc, forkedDesign(Resilience{}))
	l := r.Ticks[0].Links
	app, queue := l[2].Sent, l[3].Sent // app->cache, app->queue
	if total := app + queue; total == 0 || queue*100/total != 40 {
		t.Fatalf("queue link carried %d of %d, want 40%%", queue, total)
	}
}

// Shed traffic shows up on the edge into the node the breaker protects.
func TestBreakerShedIsReportedOnTheLink(t *testing.T) {
	d := forkedDesign(Resilience{CircuitBreaker: true})
	sc := Scenario{Ticks: 30, BaseRPS: 2500, PeakRPS: 2500, WritePct: 10}
	r := mustRun(t, 1, sc, d)
	shed := 0
	for _, tk := range r.Ticks {
		for _, l := range tk.Links {
			shed += l.Shed
		}
	}
	if shed == 0 {
		t.Fatal("an overloaded design with a circuit breaker shed nothing on any link")
	}
}
