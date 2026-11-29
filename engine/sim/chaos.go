package sim

// ChaosKind is one of the 6 simulator v1 chaos events.
type ChaosKind string

const (
	ChaosTrafficSpike   ChaosKind = "traffic_spike"
	ChaosNodeCrash      ChaosKind = "node_crash"
	ChaosDBFailure      ChaosKind = "db_primary_failure"
	ChaosCacheFlush     ChaosKind = "cache_flush"
	ChaosHotKey         ChaosKind = "hot_key"
	ChaosSlowDependency ChaosKind = "slow_dependency"
)

// ChaosKinds lists every chaos event in a fixed order.
func ChaosKinds() []ChaosKind {
	return []ChaosKind{
		ChaosTrafficSpike, ChaosNodeCrash, ChaosDBFailure,
		ChaosCacheFlush, ChaosHotKey, ChaosSlowDependency,
	}
}

// Ticks an event lasts when the design has no resilience against it.
var chaosDurations = map[ChaosKind]int{
	ChaosTrafficSpike:   8,
	ChaosNodeCrash:      10,
	ChaosDBFailure:      10,
	ChaosCacheFlush:     8,
	ChaosHotKey:         12,
	ChaosSlowDependency: 10,
}

// failoverTicks is how long a crash or primary failure lasts when failover
// applies (a DB failover needs a replica to promote).
const failoverTicks = 3

// ChaosEvent is one scheduled event, reported in Result.Events so replays can
// announce it. Duration is the effective length after resilience settings.
// TargetID is empty when the event has nothing to hit in this design (a cache
// flush with no cache) or targets no single node (a traffic spike). Magnitude
// is the traffic multiplier in percent for a spike, otherwise 0.
type ChaosEvent struct {
	Kind      ChaosKind
	StartTick int
	Duration  int
	TargetID  string
	Magnitude int
}

type plannedEvent struct {
	ChaosEvent
	target int // node index, -1 when none
}

// candidates are the node kinds an event may hit, in the order they are
// matched against the design's node order.
func candidates(k ChaosKind) []Kind {
	switch k {
	case ChaosNodeCrash:
		return []Kind{KindAppServer}
	case ChaosDBFailure:
		return []Kind{KindSQLDB, KindNoSQLDB}
	case ChaosCacheFlush:
		return []Kind{KindCache}
	case ChaosHotKey:
		return []Kind{KindCache, KindSQLDB, KindNoSQLDB}
	case ChaosSlowDependency:
		return []Kind{KindSQLDB, KindNoSQLDB, KindQueue}
	}
	return nil
}

func isCandidate(k ChaosKind, kind Kind) bool {
	for _, c := range candidates(k) {
		if c == kind {
			return true
		}
	}
	return false
}

// schedule derives the event plan from the seed. Kind, start tick, duration
// and magnitude depend only on seed and scenario, never on the design, so both
// players in a match face the same chaos. Only the target (and resilience
// shortening) depend on the design. Every event consumes exactly three draws
// whatever the design looks like.
func schedule(seed uint64, s Scenario, g *graph, res Resilience) []plannedEvent {
	r := newRNG(seed, streamChaos)
	plan := make([]plannedEvent, 0, len(s.Chaos))
	for _, k := range s.Chaos {
		dur := chaosDurations[k]
		hi := max(s.Ticks-dur, 0)
		lo := min(s.Ticks/5, hi)
		start := lo + r.intn(hi-lo+1)
		pick := r.next()
		mag := 150 + r.intn(151)

		ev := plannedEvent{ChaosEvent: ChaosEvent{Kind: k, StartTick: start, Duration: dur}, target: -1}
		if k == ChaosTrafficSpike {
			ev.Magnitude = mag
		}
		var matches []int
		for i, nd := range g.nodes {
			if isCandidate(k, nd.Kind) {
				matches = append(matches, i)
			}
		}
		if len(matches) > 0 {
			ev.target = matches[pick%uint64(len(matches))]
			ev.TargetID = g.nodes[ev.target].ID
		}
		if res.Failover && ev.target >= 0 {
			switch k {
			case ChaosNodeCrash:
				ev.Duration = min(ev.Duration, failoverTicks)
			case ChaosDBFailure:
				if g.nodes[ev.target].Replicas >= 2 {
					ev.Duration = min(ev.Duration, failoverTicks)
				}
			}
		}
		plan = append(plan, ev)
	}
	return plan
}

// nodeFx are the chaos modifiers on one node for one tick.
type nodeFx struct {
	crashed      bool // half the replicas (rounded up) are down
	primaryDown  bool // a SQL primary failed: replicas serve reads, writes fail
	capPct       int
	flatReplicas bool // replicas stop helping (hot key)
	latMult      int
	hitScalePct  int
}

// effects folds the active events for tick t into a traffic multiplier (in
// percent) and per-node modifiers. Events are applied in plan order.
func effects(plan []plannedEvent, t int, kinds []Kind) (int, []nodeFx) {
	trafficPct := 100
	fx := make([]nodeFx, len(kinds))
	for i := range fx {
		fx[i] = nodeFx{capPct: 100, latMult: 1, hitScalePct: 100}
	}
	for _, ev := range plan {
		if t < ev.StartTick || t >= ev.StartTick+ev.Duration {
			continue
		}
		if ev.Kind == ChaosTrafficSpike {
			trafficPct = trafficPct * ev.Magnitude / 100
			continue
		}
		if ev.target < 0 {
			continue
		}
		f := &fx[ev.target]
		switch ev.Kind {
		case ChaosNodeCrash:
			f.crashed = true
		case ChaosDBFailure:
			// SQL loses its primary: until failover its replicas keep serving
			// reads but every write fails, and a database with no replica
			// serves nothing. NoSQL has no primary: it loses half its
			// replicas, like a crash.
			if kinds[ev.target] == KindNoSQLDB {
				f.crashed = true
			} else {
				f.primaryDown = true
			}
		case ChaosCacheFlush:
			// Hit rate restarts at zero and recovers linearly over the event.
			f.hitScalePct = f.hitScalePct * (t - ev.StartTick) / ev.Duration
		case ChaosHotKey:
			f.flatReplicas = true
			f.capPct = f.capPct * 50 / 100
		case ChaosSlowDependency:
			f.latMult *= 4
			f.capPct = f.capPct * 50 / 100
		}
	}
	return trafficPct, fx
}
