package sim

// SampleSeed, SampleScenario and SampleDesign are a fixed, richly exercised
// fixture: every chaos event, every resilience setting. The worker and the
// WASM build print its fingerprint, and tests pin it, so a divergence between
// builds is caught immediately.
const SampleSeed uint64 = 42

func SampleScenario() Scenario {
	return Scenario{Ticks: 60, BaseRPS: 800, PeakRPS: 2000, JitterPct: 8, WritePct: 15, Budget: 60, Chaos: ChaosKinds()}
}

func SampleDesign() Design {
	return Design{
		Nodes: []Node{
			{ID: "client", Kind: KindClient, Replicas: 1},
			{ID: "cdn", Kind: KindCDN, Replicas: 1},
			{ID: "lb", Kind: KindLoadBalancer, Replicas: 1},
			{ID: "app1", Kind: KindAppServer, Replicas: 2},
			{ID: "app2", Kind: KindAppServer, Replicas: 2},
			{ID: "cache", Kind: KindCache, Replicas: 1},
			{ID: "db", Kind: KindSQLDB, Replicas: 2},
		},
		Edges: []Edge{
			{From: "client", To: "cdn"}, {From: "cdn", To: "lb"},
			{From: "lb", To: "app1"}, {From: "lb", To: "app2"},
			{From: "app1", To: "cache"}, {From: "app2", To: "cache"},
			{From: "cache", To: "db"},
		},
		Resilience: Resilience{Failover: true, RetryBackoff: true, CircuitBreaker: true},
	}
}
