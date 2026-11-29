package sim

// Kind is one of the 8 simulator v1 component types.
type Kind string

const (
	KindClient       Kind = "client"
	KindCDN          Kind = "cdn"
	KindLoadBalancer Kind = "load_balancer"
	KindAppServer    Kind = "app_server"
	KindCache        Kind = "cache"
	KindSQLDB        Kind = "sql_db"
	KindNoSQLDB      Kind = "nosql_db"
	KindQueue        Kind = "queue"
)

// Kinds lists every component kind in a fixed order.
func Kinds() []Kind {
	return []Kind{
		KindClient, KindCDN, KindLoadBalancer, KindAppServer,
		KindCache, KindSQLDB, KindNoSQLDB, KindQueue,
	}
}

type behavior int

const (
	// source injects the offered load (the client).
	source behavior = iota
	// passThrough forwards everything it serves downstream.
	passThrough
	// hitOrForward completes hitPct of what it serves and forwards the rest.
	hitOrForward
	// terminal completes every request it serves.
	terminal
	// buffer (a queue) accepts writes and answers the caller at once, then holds
	// them until the databases behind it have spare capacity to take them.
	buffer
)

// spec holds the v0 balance numbers. Capacity is requests per tick per
// replica; latency is milliseconds. Content balancing happens against these.
type spec struct {
	behavior  behavior
	capacity  int
	latencyMs int
	hitPct    int
	cost      int // budget units per replica
	// writesOnPrimary: every write goes to one replica, the primary, so extra
	// replicas add read capacity but no write capacity. SQL works this way and
	// in return keeps data consistent (Scenario.StrongConsistency); a NoSQL
	// store spreads writes over all its replicas but gives up that guarantee.
	writesOnPrimary bool
}

// Every part has a situation it suits and one it does not (the tradeoff table
// in docs/balance.md); keep it that way when changing these numbers.
var specs = map[Kind]spec{
	KindClient:       {behavior: source},
	KindCDN:          {behavior: hitOrForward, capacity: 5000, latencyMs: 5, hitPct: 55, cost: 6},
	KindLoadBalancer: {behavior: passThrough, capacity: 20000, latencyMs: 1, cost: 1},
	KindAppServer:    {behavior: passThrough, capacity: 400, latencyMs: 20, cost: 2},
	KindCache:        {behavior: hitOrForward, capacity: 8000, latencyMs: 2, hitPct: 80, cost: 4},
	KindSQLDB:        {behavior: terminal, capacity: 300, latencyMs: 15, cost: 3, writesOnPrimary: true},
	KindNoSQLDB:      {behavior: terminal, capacity: 600, latencyMs: 8, cost: 5},
	KindQueue:        {behavior: buffer, capacity: 1000, latencyMs: 3, cost: 3},
}

// Budget units each resilience setting costs.
const (
	costFailover       = 2
	costRetryBackoff   = 1
	costCircuitBreaker = 1
)

// PriceOf is the budget cost of one replica of a component.
func PriceOf(k Kind) int { return specs[k].cost }

// SpecOf is how one replica of a component performs: requests per tick it can
// serve, the latency it adds at low load, and the share of reads it answers.
func SpecOf(k Kind) (capacity, latencyMs, hitPct int) {
	s := specs[k]
	return s.capacity, s.latencyMs, s.hitPct
}

// WritesOnPrimary reports whether every write to a component goes to a single
// replica, so replicas scale its reads but not its writes.
func WritesOnPrimary(k Kind) bool { return specs[k].writesOnPrimary }

// IsDatabase reports whether k stores data: the only parts a queue may drain into.
func IsDatabase(k Kind) bool { return k == KindSQLDB || k == KindNoSQLDB }

// UnbalancedReplicaPct is the share of a server's capacity each app replica
// beyond the first adds when no load balancer sits in front of it.
const UnbalancedReplicaPct = unbalancedScaledPct

// ResiliencePrices are the budget costs of the three resilience settings.
func ResiliencePrices() (failover, retryBackoff, circuitBreaker int) {
	return costFailover, costRetryBackoff, costCircuitBreaker
}

// Cost is what a design spends from the scenario budget: every replica of
// every component plus each enabled resilience setting.
func Cost(d Design) int {
	total := 0
	for _, n := range d.Nodes {
		total += specs[n.Kind].cost * n.Replicas
	}
	if d.Resilience.Failover {
		total += costFailover
	}
	if d.Resilience.RetryBackoff {
		total += costRetryBackoff
	}
	if d.Resilience.CircuitBreaker {
		total += costCircuitBreaker
	}
	return total
}
