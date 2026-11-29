package content

import (
	"fmt"

	"arena/engine/sim"
)

// candidate is one design from the family the balance gate plays every
// scenario with: the chain a Quick Build player can build, plus the forks a
// Blitz player can draw (a queue that takes the writes and drains into the
// database, two databases sharing the load, or NoSQL for reads with the writes
// queued into a SQL database of their own).
type candidate struct {
	cdn, lb bool
	app     int
	cache   bool
	nosql   bool
	dbRep   int
	queue   int  // queue replicas fed from the app; 0 for none
	twoDBs  bool // a second, identical database in parallel
	res     sim.Resilience
	// sqlWrites: the queue drains into its own SQL database (dbRep replicas)
	// instead of the NoSQL one that serves reads.
	sqlWrites bool
}

func (c candidate) String() string {
	s := ""
	if c.cdn {
		s += "cdn "
	}
	if c.lb {
		s += "lb "
	}
	s += fmt.Sprintf("app×%d ", c.app)
	if c.cache {
		s += "cache "
	}
	db := "sql"
	if c.nosql {
		db = "nosql"
	}
	s += fmt.Sprintf("%s×%d", db, c.dbRep)
	if c.twoDBs {
		s += " (×2 dbs)"
	}
	if c.queue > 0 {
		s += fmt.Sprintf(" queue×%d", c.queue)
		if c.sqlWrites {
			s += fmt.Sprintf(" → sql×%d", c.dbRep)
		}
	}
	if c.res.Failover {
		s += " +failover"
	}
	if c.res.RetryBackoff {
		s += " +retry"
	}
	if c.res.CircuitBreaker {
		s += " +breaker"
	}
	return s
}

func (c candidate) design() sim.Design {
	nodes := []sim.Node{{ID: "client", Kind: sim.KindClient, Replicas: 1}}
	var edges []sim.Edge
	prev := "client"
	add := func(id string, k sim.Kind, replicas int) {
		nodes = append(nodes, sim.Node{ID: id, Kind: k, Replicas: replicas})
		edges = append(edges, sim.Edge{From: prev, To: id})
		prev = id
	}
	if c.cdn {
		add("cdn", sim.KindCDN, 1)
	}
	if c.lb {
		add("lb", sim.KindLoadBalancer, 1)
	}
	add("app", sim.KindAppServer, c.app)
	if c.cache {
		add("cache", sim.KindCache, 1)
	}
	dbKind := sim.KindSQLDB
	if c.nosql {
		dbKind = sim.KindNoSQLDB
	}
	beforeDB := prev
	add("db", dbKind, c.dbRep)
	if c.twoDBs {
		nodes = append(nodes, sim.Node{ID: "db2", Kind: dbKind, Replicas: c.dbRep})
		edges = append(edges, sim.Edge{From: beforeDB, To: "db2"})
	}
	if c.queue > 0 {
		nodes = append(nodes, sim.Node{ID: "queue", Kind: sim.KindQueue, Replicas: c.queue})
		edges = append(edges, sim.Edge{From: "app", To: "queue"})
		switch {
		case c.sqlWrites:
			nodes = append(nodes, sim.Node{ID: "wdb", Kind: sim.KindSQLDB, Replicas: c.dbRep})
			edges = append(edges, sim.Edge{From: "queue", To: "wdb"})
		default:
			edges = append(edges, sim.Edge{From: "queue", To: "db"})
			if c.twoDBs {
				edges = append(edges, sim.Edge{From: "queue", To: "db2"})
			}
		}
	}
	return sim.Design{Nodes: nodes, Edges: edges, Resilience: c.res}
}

// Resilience combinations worth trying; the rest are rarely better and make
// the gate slow.
var resilienceSets = []sim.Resilience{
	{},
	{Failover: true},
	{Failover: true, CircuitBreaker: true},
	{Failover: true, RetryBackoff: true},
}

// family returns every candidate the format allows that fits the budget.
func family(f Format, budget int) []candidate {
	queues, forks := []int{0}, []bool{false}
	if f == Blitz {
		queues, forks = []int{0, 1, 2}, []bool{false, true}
	}
	var out []candidate
	for _, cdn := range []bool{false, true} {
		for _, lb := range []bool{false, true} {
			for app := 1; app <= 6; app++ {
				for _, cache := range []bool{false, true} {
					for _, nosql := range []bool{false, true} {
						for rep := 1; rep <= 3; rep++ {
							for _, q := range queues {
								for _, two := range forks {
									for _, sqlWrites := range []bool{false, true} {
										// Writes to their own SQL database only make
										// sense behind a queue, beside NoSQL reads.
										if sqlWrites && (q == 0 || !nosql || two) {
											continue
										}
										for _, res := range resilienceSets {
											c := candidate{cdn, lb, app, cache, nosql, rep, q, two, res, sqlWrites}
											if sim.Cost(c.design()) <= budget {
												out = append(out, c)
											}
										}
									}
								}
							}
						}
					}
				}
			}
		}
	}
	return out
}

// bare is the first thing a new player builds: one server, one database.
var bare = candidate{app: 1, dbRep: 1}
