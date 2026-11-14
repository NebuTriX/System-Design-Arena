package content

import (
	"fmt"

	"arena/engine/sim"
)

// MoveKind is one kind of change a player may make to fix a Daily Outage.
type MoveKind string

const (
	// MoveReplica adds one replica to a part.
	MoveReplica MoveKind = "replica"
	// MoveCache puts a cache in front of a database.
	MoveCache MoveKind = "cache"
	// MoveLoadBalancer puts a load balancer in front of an app server.
	MoveLoadBalancer MoveKind = "load_balancer"
	// The three resilience settings, turned on.
	MoveFailover       MoveKind = "failover"
	MoveRetryBackoff   MoveKind = "retry_backoff"
	MoveCircuitBreaker MoveKind = "circuit_breaker"
)

// Move is one change to a design. Node is the part it applies to; resilience
// moves apply to the whole design and leave it empty.
type Move struct {
	ID   string
	Kind MoveKind
	Node string
}

// IDs of the parts a move inserts.
const (
	fixCacheID = "fix-cache"
	fixLBID    = "fix-lb"
)

// Moves lists every single change that applies to d, in a fixed order: a
// replica per part (by node order), then inserted parts, then resilience
// settings. Moves may be over a budget; callers check the cost.
func Moves(d sim.Design) []Move {
	var out []Move
	for _, n := range d.Nodes {
		if n.Kind == sim.KindClient || n.Kind == sim.KindLoadBalancer || n.Replicas >= sim.MaxReplicas {
			continue
		}
		out = append(out, Move{ID: string(MoveReplica) + ":" + n.ID, Kind: MoveReplica, Node: n.ID})
	}
	for _, n := range d.Nodes {
		switch n.Kind {
		case sim.KindSQLDB, sim.KindNoSQLDB:
			if !hasNode(d, fixCacheID) && !fedBy(d, n.ID, sim.KindCache) {
				out = append(out, Move{ID: string(MoveCache) + ":" + n.ID, Kind: MoveCache, Node: n.ID})
			}
		case sim.KindAppServer:
			if !hasNode(d, fixLBID) && !fedBy(d, n.ID, sim.KindLoadBalancer) {
				out = append(out, Move{ID: string(MoveLoadBalancer) + ":" + n.ID, Kind: MoveLoadBalancer, Node: n.ID})
			}
		}
	}
	r := d.Resilience
	for _, s := range []struct {
		kind MoveKind
		on   bool
	}{{MoveFailover, r.Failover}, {MoveRetryBackoff, r.RetryBackoff}, {MoveCircuitBreaker, r.CircuitBreaker}} {
		if !s.on {
			out = append(out, Move{ID: string(s.kind), Kind: s.kind})
		}
	}
	return out
}

// FindMove returns the move with this ID, if it applies to d.
func FindMove(d sim.Design, id string) (Move, bool) {
	for _, m := range Moves(d) {
		if m.ID == id {
			return m, true
		}
	}
	return Move{}, false
}

// Apply returns a copy of d with the move made. An inserted part takes over
// every edge into its target, in place, so edge order and load splits are kept.
func Apply(d sim.Design, m Move) (sim.Design, error) {
	out := sim.Design{
		Nodes:      append([]sim.Node(nil), d.Nodes...),
		Edges:      append([]sim.Edge(nil), d.Edges...),
		Resilience: d.Resilience,
	}
	switch m.Kind {
	case MoveReplica:
		for i := range out.Nodes {
			if out.Nodes[i].ID == m.Node {
				out.Nodes[i].Replicas++
				return out, nil
			}
		}
	case MoveCache:
		return insertBefore(out, m.Node, sim.Node{ID: fixCacheID, Kind: sim.KindCache, Replicas: 1})
	case MoveLoadBalancer:
		return insertBefore(out, m.Node, sim.Node{ID: fixLBID, Kind: sim.KindLoadBalancer, Replicas: 1})
	case MoveFailover:
		out.Resilience.Failover = true
		return out, nil
	case MoveRetryBackoff:
		out.Resilience.RetryBackoff = true
		return out, nil
	case MoveCircuitBreaker:
		out.Resilience.CircuitBreaker = true
		return out, nil
	}
	return sim.Design{}, fmt.Errorf("move %q does not apply", m.ID)
}

func insertBefore(d sim.Design, target string, n sim.Node) (sim.Design, error) {
	found := false
	for i := range d.Edges {
		if d.Edges[i].To == target {
			d.Edges[i].To = n.ID
			found = true
		}
	}
	if !found {
		return sim.Design{}, fmt.Errorf("nothing calls %q", target)
	}
	d.Nodes = append(d.Nodes, n)
	d.Edges = append(d.Edges, sim.Edge{From: n.ID, To: target})
	return d, nil
}

func hasNode(d sim.Design, id string) bool {
	for _, n := range d.Nodes {
		if n.ID == id {
			return true
		}
	}
	return false
}

// fedBy reports whether any edge into node comes from a part of this kind.
func fedBy(d sim.Design, node string, k sim.Kind) bool {
	kinds := make(map[string]sim.Kind, len(d.Nodes))
	for _, n := range d.Nodes {
		kinds[n.ID] = n.Kind
	}
	for _, e := range d.Edges {
		if e.To == node && kinds[e.From] == k {
			return true
		}
	}
	return false
}
