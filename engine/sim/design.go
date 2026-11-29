package sim

import (
	"errors"
	"fmt"
)

// ErrInvalid wraps every validation failure of a Scenario or Design.
var ErrInvalid = errors.New("sim: invalid input")

const (
	MaxTicks    = 3600
	MaxRPS      = 1_000_000
	MaxNodes    = 64
	MaxReplicas = 10
)

// Node is one placed component. Replicas multiplies its capacity.
type Node struct {
	ID       string
	Kind     Kind
	Replicas int
}

// Edge is a directed connection. Edge order is significant: it fixes how load
// is split among a node's outgoing edges (evenly, remainder to earlier edges).
type Edge struct {
	From string
	To   string
}

// Resilience holds the 3 v1 resilience settings.
//
//   - Failover shortens a node crash, and a DB primary failure when the DB has
//     a replica (Replicas >= 2), to a few ticks.
//   - RetryBackoff re-sends half of the overload drops two ticks later, up to a
//     cap, at the cost of extra load and latency.
//   - CircuitBreaker sheds traffic to a node that dropped over half its load,
//     for a few ticks, so a failing dependency does not drag its callers down.
type Resilience struct {
	Failover       bool
	RetryBackoff   bool
	CircuitBreaker bool
}

// Design is a player's architecture. Node and edge order are part of the input.
type Design struct {
	Nodes      []Node
	Edges      []Edge
	Resilience Resilience
}

// Shape is how offered load moves between BaseRPS and PeakRPS over a run.
type Shape string

const (
	// ShapeRamp climbs linearly from base to peak. It is the zero value.
	ShapeRamp Shape = ""
	// ShapeWave climbs to peak at the middle of the run and falls back to base,
	// like a day of traffic.
	ShapeWave Shape = "wave"
	// ShapeBurst holds base for the first third, jumps to peak for a sixth of
	// the run, then fades back to base over the next sixth: a flash sale.
	ShapeBurst Shape = "burst"
	// ShapePlateau climbs to peak over the first quarter and holds it.
	ShapePlateau Shape = "plateau"
)

// Shapes lists every traffic shape in a fixed order.
func Shapes() []Shape { return []Shape{ShapeRamp, ShapeWave, ShapeBurst, ShapePlateau} }

// Scenario describes the traffic and chaos a design is tested against. One
// tick is one simulated second. Offered load moves from BaseRPS towards
// PeakRPS following Shape and is then jittered by up to ±JitterPct percent
// using the seeded traffic stream. Chaos lists the events to schedule; when and
// where they hit is derived from the seed.
//
// WritePct is the share of requests that are writes: caches and CDNs cannot
// answer them, so they always reach the database. Budget caps what a design may
// spend (see Cost); 0 means no cap.
//
// CDNHitPct and CacheHitPct say how cacheable the traffic is: the share of
// reads a CDN or a cache answers. Static pages suit a CDN; personal data does
// not, though a cache may still help. 0 means the part's usual rate (SpecOf).
// In a strongly consistent scenario the hit rates are the share of reads that
// are safe to answer from a copy.
//
// StrongConsistency marks data that must never be wrong, such as money: every
// write a NoSQL store takes counts as unsafe (it cannot promise the write is
// seen everywhere or applied once) and costs reliability like a failed request.
type Scenario struct {
	Ticks             int
	BaseRPS           int
	PeakRPS           int
	JitterPct         int
	WritePct          int
	Budget            int
	Chaos             []ChaosKind
	Shape             Shape
	CDNHitPct         int
	CacheHitPct       int
	StrongConsistency bool
}

// HitPct is the share of the reads reaching a component of kind k that it
// answers in this scenario; 0 for parts that are not caches.
func (s Scenario) HitPct(k Kind) int {
	switch {
	case k == KindCDN && s.CDNHitPct > 0:
		return s.CDNHitPct
	case k == KindCache && s.CacheHitPct > 0:
		return s.CacheHitPct
	}
	return specs[k].hitPct
}

const (
	MaxChaosEvents = 12
	MaxWritePct    = 90
	MaxBudget      = 10_000
)

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

// Validate reports whether the design is well formed, without running it.
func (d Design) Validate() error {
	_, err := d.compile()
	return err
}

// Validate reports whether the scenario is well formed.
func (s Scenario) Validate() error { return s.validate() }

func (s Scenario) validate() error {
	switch {
	case s.Ticks < 1 || s.Ticks > MaxTicks:
		return invalid("ticks %d out of range 1..%d", s.Ticks, MaxTicks)
	case s.BaseRPS < 0 || s.BaseRPS > MaxRPS || s.PeakRPS < 0 || s.PeakRPS > MaxRPS:
		return invalid("rps out of range 0..%d", MaxRPS)
	case s.JitterPct < 0 || s.JitterPct > 50:
		return invalid("jitter %d out of range 0..50", s.JitterPct)
	case s.WritePct < 0 || s.WritePct > MaxWritePct:
		return invalid("write share %d out of range 0..%d", s.WritePct, MaxWritePct)
	case s.Budget < 0 || s.Budget > MaxBudget:
		return invalid("budget %d out of range 0..%d", s.Budget, MaxBudget)
	case s.CDNHitPct < 0 || s.CDNHitPct > 100 || s.CacheHitPct < 0 || s.CacheHitPct > 100:
		return invalid("hit rates %d and %d out of range 0..100", s.CDNHitPct, s.CacheHitPct)
	case len(s.Chaos) > MaxChaosEvents:
		return invalid("%d chaos events exceeds the maximum of %d", len(s.Chaos), MaxChaosEvents)
	case !validShape(s.Shape):
		return invalid("unknown traffic shape %q", s.Shape)
	}
	for _, k := range s.Chaos {
		if _, ok := chaosDurations[k]; !ok {
			return invalid("unknown chaos kind %q", k)
		}
	}
	return nil
}

func validShape(sh Shape) bool {
	for _, s := range Shapes() {
		if s == sh {
			return true
		}
	}
	return false
}

// graph is a validated, indexed design. order is a topological order that is
// stable for a given Design (Kahn's algorithm, ties broken by node order).
type graph struct {
	nodes []Node
	out   [][]int
	// edgeOf[i][k] is the index in Design.Edges of node i's k-th outgoing edge.
	edgeOf [][]int
	nEdges int
	order  []int
	client int
	// balanced[i] is true when a load balancer sits directly in front of node i.
	balanced []bool
	// drains[i] lists the queue edges into database i, in design edge order: the
	// queues it takes writes from when it has spare capacity.
	drains [][]queueEdge
}

type queueEdge struct {
	queue int // node index of the queue
	edge  int // index in Design.Edges
}

func (d Design) compile() (*graph, error) {
	n := len(d.Nodes)
	if n == 0 || n > MaxNodes {
		return nil, invalid("node count %d out of range 1..%d", n, MaxNodes)
	}
	// Maps below are only used for lookup, never iterated.
	index := make(map[string]int, n)
	client := -1
	for i, nd := range d.Nodes {
		if nd.ID == "" {
			return nil, invalid("node %d has an empty id", i)
		}
		if _, dup := index[nd.ID]; dup {
			return nil, invalid("duplicate node id %q", nd.ID)
		}
		if _, ok := specs[nd.Kind]; !ok {
			return nil, invalid("node %q has unknown kind %q", nd.ID, nd.Kind)
		}
		if nd.Replicas < 1 || nd.Replicas > MaxReplicas {
			return nil, invalid("node %q replicas %d out of range 1..%d", nd.ID, nd.Replicas, MaxReplicas)
		}
		if nd.Kind == KindClient {
			if client >= 0 {
				return nil, invalid("design must have exactly one client")
			}
			client = i
		}
		index[nd.ID] = i
	}
	if client < 0 {
		return nil, invalid("design must have exactly one client")
	}

	out := make([][]int, n)
	edgeOf := make([][]int, n)
	indeg := make([]int, n)
	seen := make(map[Edge]bool, len(d.Edges))
	for ei, e := range d.Edges {
		from, okF := index[e.From]
		to, okT := index[e.To]
		switch {
		case !okF || !okT:
			return nil, invalid("edge %s -> %s references an unknown node", e.From, e.To)
		case from == to:
			return nil, invalid("edge %s -> %s is a self loop", e.From, e.To)
		case to == client:
			return nil, invalid("edge %s -> %s points into the client", e.From, e.To)
		case seen[e]:
			return nil, invalid("duplicate edge %s -> %s", e.From, e.To)
		case d.Nodes[from].Kind == KindQueue && !IsDatabase(d.Nodes[to].Kind):
			return nil, invalid("edge %s -> %s: a queue can only drain into a database", e.From, e.To)
		}
		seen[e] = true
		out[from] = append(out[from], to)
		edgeOf[from] = append(edgeOf[from], ei)
		indeg[to]++
	}

	order := make([]int, 0, n)
	for i := 0; i < n; i++ {
		if indeg[i] == 0 {
			order = append(order, i)
		}
	}
	for head := 0; head < len(order); head++ {
		for _, to := range out[order[head]] {
			indeg[to]--
			if indeg[to] == 0 {
				order = append(order, to)
			}
		}
	}
	if len(order) != n {
		return nil, invalid("design contains a cycle")
	}
	balanced := make([]bool, n)
	for i, nd := range d.Nodes {
		if nd.Kind != KindLoadBalancer {
			continue
		}
		for _, to := range out[i] {
			balanced[to] = true
		}
	}
	drains := make([][]queueEdge, n)
	for ei, e := range d.Edges {
		from, to := index[e.From], index[e.To]
		if d.Nodes[from].Kind == KindQueue {
			drains[to] = append(drains[to], queueEdge{queue: from, edge: ei})
		}
	}
	return &graph{
		nodes: d.Nodes, out: out, edgeOf: edgeOf, nEdges: len(d.Edges),
		order: order, client: client, balanced: balanced, drains: drains,
	}, nil
}
