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
)

// spec holds the v0 balance numbers. Capacity is requests per tick per
// replica; latency is milliseconds. Content balancing happens against these.
type spec struct {
	behavior  behavior
	capacity  int
	latencyMs int
	hitPct    int
}

var specs = map[Kind]spec{
	KindClient:       {behavior: source},
	KindCDN:          {behavior: hitOrForward, capacity: 5000, latencyMs: 5, hitPct: 70},
	KindLoadBalancer: {behavior: passThrough, capacity: 20000, latencyMs: 1},
	KindAppServer:    {behavior: passThrough, capacity: 400, latencyMs: 20},
	KindCache:        {behavior: hitOrForward, capacity: 8000, latencyMs: 2, hitPct: 80},
	KindSQLDB:        {behavior: terminal, capacity: 300, latencyMs: 15},
	KindNoSQLDB:      {behavior: terminal, capacity: 600, latencyMs: 8},
	KindQueue:        {behavior: terminal, capacity: 1000, latencyMs: 3},
}
