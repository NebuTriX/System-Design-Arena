package sim

import (
	"fmt"
	"os"
	"testing"
)

// withQueue turns a slot design into a forked one: the app also feeds a queue
// that takes the writes, and the database (behind the cache, if any) gets the reads.
func withQueue(sd slotDesign, queueReplicas int) Design {
	d := sd.design()
	d.Nodes = append(d.Nodes, Node{ID: "queue", Kind: KindQueue, Replicas: queueReplicas})
	d.Edges = append(d.Edges, Edge{From: "app", To: "queue"})
	// With a cache between the app and the database the queue edge must leave
	// the app too, so the writes skip the cache. Reads still take the main path.
	return d
}

func meanScore(t *testing.T, sc Scenario, d Design, seeds int) int {
	t.Helper()
	total := 0
	for seed := uint64(1); seed <= uint64(seeds); seed++ {
		s := sc
		kinds := ChaosKinds()
		s.Chaos = []ChaosKind{kinds[seed%uint64(len(kinds))], kinds[(seed+2)%uint64(len(kinds))]}
		r, err := Run(seed, s, d)
		if err != nil {
			t.Fatalf("run: %v", err)
		}
		total += r.Summary.Score
	}
	return total / seeds
}

// TestShapeSweep prints, for several write shares, the best slot design against
// the best design with a queue added. A queue earns its place when writes are
// heavy and is a waste when they are rare.
func TestShapeSweep(t *testing.T) {
	if os.Getenv("ARENA_BALANCE") == "" {
		t.Skip("set ARENA_BALANCE=1 to print the shape sweep")
	}
	const seeds = 20
	for _, write := range []int{5, 15, 40, 60, 80} {
		sc := qbScenario()
		sc.WritePct = write
		bestSlot, bestQueue := 0, 0
		var slotName, queueName string
		for _, sd := range affordable() {
			if m := meanScore(t, sc, sd.design(), seeds); m > bestSlot {
				bestSlot, slotName = m, fmt.Sprintf("%+v", sd)
			}
			for q := 1; q <= 2; q++ {
				d := withQueue(sd, q)
				if Cost(d) > sc.Budget {
					continue
				}
				if m := meanScore(t, sc, d, seeds); m > bestQueue {
					bestQueue, queueName = m, fmt.Sprintf("%+v queue x%d", sd, q)
				}
			}
		}
		t.Logf("writes %2d%%: best slots %d (%s)", write, bestSlot, slotName)
		t.Logf("            best with queue %d (%s)", bestQueue, queueName)
	}
}

// Any graph the validator accepts must run, conserve requests and stay
// deterministic, whatever its shape.
func TestRandomGraphsHoldTheirInvariants(t *testing.T) {
	kinds := []Kind{KindCDN, KindLoadBalancer, KindAppServer, KindCache, KindSQLDB, KindNoSQLDB, KindQueue}
	for seed := uint64(1); seed <= 300; seed++ {
		r := newRNG(seed, streamTraffic)
		n := 2 + r.intn(7)
		d := Design{Nodes: []Node{node("client", KindClient, 1)}}
		for i := 1; i < n; i++ {
			d.Nodes = append(d.Nodes, node(fmt.Sprintf("n%d", i), kinds[r.intn(len(kinds))], 1+r.intn(3)))
		}
		// Edges only go forward in node order, so the graph is acyclic. A queue
		// may only feed a database.
		link := func(from, to int) {
			if d.Nodes[from].Kind != KindQueue || IsDatabase(d.Nodes[to].Kind) {
				d.Edges = append(d.Edges, Edge{From: d.Nodes[from].ID, To: d.Nodes[to].ID})
			}
		}
		for to := 1; to < n; to++ {
			from := r.intn(to)
			link(from, to)
			if to >= 2 && r.intn(3) == 0 {
				if other := r.intn(to); other != from {
					link(other, to)
				}
			}
		}
		d.Resilience = Resilience{Failover: r.intn(2) == 0, RetryBackoff: r.intn(2) == 0, CircuitBreaker: r.intn(2) == 0}
		sc := SampleScenario()
		sc.Budget = 0
		sc.WritePct = r.intn(MaxWritePct + 1)
		sc.StrongConsistency = r.intn(2) == 0
		a, err := Run(seed, sc, d)
		if err != nil {
			t.Fatalf("seed %d: valid-looking graph rejected: %v", seed, err)
		}
		b, _ := Run(seed, sc, d)
		if a.Fingerprint() != b.Fingerprint() {
			t.Fatalf("seed %d: not deterministic", seed)
		}
		for _, tk := range a.Ticks {
			if tk.Offered+tk.Retried != tk.Completed+tk.Dropped {
				t.Fatalf("seed %d tick %d: %d+%d != %d+%d", seed, tk.T, tk.Offered, tk.Retried, tk.Completed, tk.Dropped)
			}
		}
	}
}
