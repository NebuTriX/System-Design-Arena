// Package sim is the deterministic System Design Arena simulator core.
//
// Determinism rule: the same seed, Scenario and Design must always produce the
// same Result. Do not use wall-clock time, unseeded randomness, goroutine
// ordering or map iteration order in simulation logic. All arithmetic is
// integer so results do not depend on the CPU's floating-point behaviour.
//
// The model is a per-tick fluid simulation: each tick the client offers some
// number of requests, which flow through the design in topological order.
// Every node serves up to capacity*replicas requests and drops the rest;
// nodes with no usable downstream drop what they cannot hand on. A SQL database
// takes every write on its primary, so its replicas add read capacity only. A
// queue answers writes at once and holds them until the databases behind it
// have spare capacity; whatever is still queued when the run ends was never
// stored. Chaos events
// (chaos.go) modify capacity, latency, hit rate or traffic for a window of
// ticks, and the design's Resilience settings change how it copes.
package sim

// Health is a node's status for one tick. Values match the UI status tokens.
type Health string

const (
	HealthOK   Health = "ok"
	HealthWarn Health = "warn"
	HealthFail Health = "fail"
)

// Why a failure moment was declared.
const (
	ReasonOverload = "overload"
	ReasonDeadEnd  = "dead_end"
)

const (
	warnUtilPct    = 85
	failureDropPct = 5

	// A node that fails to serve requests also holds its callers up: callers
	// lose stallPct percent of the capacity they spent on requests the node
	// dropped, on the next tick. This is what makes failures cascade.
	stallPct = 300

	// Share of a callee's stall that also blocks its caller's own callers.
	stallSpillPct = 60

	// App replicas without a load balancer in front each add this percent of a
	// server's capacity (the first replica adds 100).
	unbalancedScaledPct = 70

	// Circuit breaker: trips when a node drops tripPermille of its load, then
	// sheds traffic to it for breakerOpenTicks ticks.
	tripPermille     = 500
	breakerOpenTicks = 3
	breakerShedPct   = 80
	recoverPermille  = 100 // probes overloaded below this close the breaker early

	// Retry with backoff: retryPct of overload drops are re-sent retryDelay
	// ticks later, capped at retryCapPct of that tick's new traffic. Retried
	// requests carry retryLatencyMs of extra latency.
	retryPct       = 50
	retryDelay     = 2
	retryCapPct    = 25
	retryLatencyMs = 400

	// Latency charged to a failed attempt: a timeout when it hit an overloaded
	// node, almost nothing when it was failed fast.
	timeoutMs  = 500
	failFastMs = 10
)

// NodeTick is one node's metrics for one tick. Load = Served + Dropped.
// Served counts requests that left the node successfully (completed here or
// forwarded); Dropped counts overload drops, requests shed by an open circuit
// breaker, and requests with nowhere to go. A database's Load includes the
// writes it took from queues. Backlog is how many writes a queue holds at the
// end of the tick (0 for other parts).
type NodeTick struct {
	ID      string
	Load    int
	Served  int
	Dropped int
	UtilPct int
	Health  Health
	Backlog int
}

// LinkTick is the traffic on one edge for one tick. Sent reached the edge's
// target; Shed was failed fast by an open circuit breaker on the way, so Sent +
// Shed is the edge's share of what its source forwarded.
type LinkTick struct {
	Sent int
	Shed int
}

// Tick is the whole system's metrics for one tick. Offered counts new
// requests and Retried counts re-sent ones, so Offered + Retried = Completed +
// Dropped. Dropped counts attempts: a dropped request that is retried and then
// completes appears in both. Links has one entry per design edge, in the
// design's edge order.
type Tick struct {
	T            int
	Offered      int
	Retried      int
	Completed    int
	Dropped      int
	AvgLatencyMs int
	Nodes        []NodeTick
	Links        []LinkTick
}

// FailureMoment marks the first tick where more than 5% of attempts were
// dropped, and the node responsible for most of the drops.
type FailureMoment struct {
	Tick   int
	NodeID string
	Reason string
}

// Summary aggregates a run. Offered counts new requests; Completed those that
// were served (including after a retry); Dropped = Offered - Completed.
// Availability is in permille (0..1000). Score is 0..1000 and is the sum of
// three parts, so a review can say where points were lost:
//
//   - ReliabilityPts (0..700): full marks at 99.9% of requests kept, losing 5
//     points for every permille below that. A request is kept when it
//     completed and was not lost later: Unsafe writes (taken by NoSQL in a
//     strongly consistent scenario) and Unfinished ones (still queued at the
//     end) count against it like drops.
//   - LatencyPts (0..200): full marks at or under 60 ms average, none at 260 ms.
//   - EfficiencyPts (0..100): the share of the budget left unspent. Scenarios
//     without a budget award it in full.
//
// Cost is what the design spent; Budget is the scenario cap (0 = none).
type Summary struct {
	Offered              int
	Completed            int
	Dropped              int
	Retries              int
	AvailabilityPermille int
	AvgLatencyMs         int
	Score                int
	ReliabilityPts       int
	LatencyPts           int
	EfficiencyPts        int
	Cost                 int
	Budget               int
	Unsafe               int
	Unfinished           int
}

const (
	reliabilityMax     = 700
	reliabilityPerMill = 5
	reliabilityFullAt  = 999
	latencyMax         = 200
	latencyFullMs      = 60
	latencyZeroMs      = 260
	efficiencyMax      = 100
)

// score splits a run's summary into its three parts and their total.
func (s *Summary) score() {
	kept := s.AvailabilityPermille
	if s.Offered > 0 {
		kept = min(max(s.Completed-s.Unsafe-s.Unfinished, 0)*1000/s.Offered, 1000)
	}
	s.ReliabilityPts = max(reliabilityMax-reliabilityPerMill*max(reliabilityFullAt-kept, 0), 0)
	switch {
	case s.AvgLatencyMs <= latencyFullMs:
		s.LatencyPts = latencyMax
	case s.AvgLatencyMs >= latencyZeroMs:
		s.LatencyPts = 0
	default:
		s.LatencyPts = latencyMax * (latencyZeroMs - s.AvgLatencyMs) / (latencyZeroMs - latencyFullMs)
	}
	s.EfficiencyPts = efficiencyMax
	if s.Budget > 0 {
		s.EfficiencyPts = efficiencyMax * max(s.Budget-s.Cost, 0) / s.Budget
	}
	// A run that completed nothing earns nothing, whatever it cost.
	if s.Completed == 0 {
		s.LatencyPts, s.EfficiencyPts = 0, 0
	}
	s.Score = s.ReliabilityPts + s.LatencyPts + s.EfficiencyPts
}

// Result is the full structured output of a run, consumed by replays and the
// post-match review.
type Result struct {
	Seed    uint64
	Events  []ChaosEvent
	Ticks   []Tick
	Failure *FailureMoment
	Summary Summary

	// For the review: the first SQL database whose primary could not take
	// every write, and on how many ticks.
	writeBound      string
	writeBoundTicks int
}

// flow is a batch of requests with the sum of their latencies in ms. writes is
// how many of them are writes: caches and CDNs answer only reads, so the write
// share grows as traffic passes them, and the parts behind see the real mix.
type flow struct {
	count  int
	writes int
	lat    int64
}

// portion takes count requests from f with the same write share and latency.
func (f flow) portion(count int) flow {
	if f.count == 0 {
		return flow{}
	}
	return flow{count: count, writes: f.writes * count / f.count, lat: f.lat * int64(count) / int64(f.count)}
}

// reads takes count requests from f's reads only.
func (f flow) readPortion(count int) flow {
	if f.count == 0 {
		return flow{}
	}
	return flow{count: count, lat: f.lat * int64(count) / int64(f.count)}
}

func (f flow) minus(o flow) flow {
	return flow{count: f.count - o.count, writes: f.writes - o.writes, lat: f.lat - o.lat}
}

func (f *flow) add(o flow) {
	f.count += o.count
	f.writes += o.writes
	f.lat += o.lat
}

// split divides f across n edges: even counts and even writes, remainders to
// the earlier edges, latency shared in proportion to count.
func split(f flow, n int) []flow {
	parts := make([]flow, n)
	base, rem := f.count/n, f.count%n
	wbase, wrem := f.writes/n, f.writes%n
	for i := range parts {
		c, w := base, wbase
		if i < rem {
			c++
		}
		if i < wrem {
			w++
		}
		parts[i] = f.portion(c)
		parts[i].writes = min(w, c)
	}
	return parts
}

// route divides what node i forwards across its outgoing edges. Without a queue
// among them it is an even split, so parallel branches share the load. A queue
// only takes writes: the writes go to the queue edges and the reads are split
// across the other edges. Reads with no other edge to go to come back as lost,
// a dead end.
func (g *graph) route(i int, f flow) (parts []flow, lost flow) {
	edges := g.out[i]
	queues := 0
	for _, c := range edges {
		if g.nodes[c].Kind == KindQueue {
			queues++
		}
	}
	if queues == 0 {
		return split(f, len(edges)), flow{}
	}
	writes := f.portion(f.writes)
	writes.writes = writes.count
	reads := f.minus(writes)
	var toQueues, toReads []flow
	toQueues = split(writes, queues)
	if others := len(edges) - queues; others > 0 {
		toReads = split(reads, others)
	} else {
		lost = reads
	}
	parts = make([]flow, len(edges))
	qi, ri := 0, 0
	for k, c := range edges {
		if g.nodes[c].Kind == KindQueue {
			parts[k] = toQueues[qi]
			qi++
		} else {
			parts[k] = toReads[ri]
			ri++
		}
	}
	return parts, lost
}

// state carries what one tick leaves for the next.
type state struct {
	open    []int // circuit breaker: ticks left that traffic to the node is shed
	stall   []int // capacity each node loses this tick to stalled calls
	backlog []int // writes each queue holds
}

// Run simulates a design against the scenario's traffic and chaos, both
// derived from seed.
func Run(seed uint64, s Scenario, d Design) (Result, error) {
	if err := s.validate(); err != nil {
		return Result{}, err
	}
	g, err := d.compile()
	if err != nil {
		return Result{}, err
	}
	if cost := Cost(d); s.Budget > 0 && cost > s.Budget {
		return Result{}, invalid("design costs %d, over the budget of %d", cost, s.Budget)
	}

	kinds := make([]Kind, len(g.nodes))
	for i, nd := range g.nodes {
		kinds[i] = nd.Kind
	}
	traffic := newRNG(seed, streamTraffic)
	plan := schedule(seed, s, g, d.Resilience)
	res := Result{Seed: seed, Ticks: make([]Tick, 0, s.Ticks)}
	for _, ev := range plan {
		res.Events = append(res.Events, ev.ChaosEvent)
	}
	st := &state{open: make([]int, len(g.nodes)), stall: make([]int, len(g.nodes)), backlog: make([]int, len(g.nodes))}
	pending := make([]int, retryDelay) // retries scheduled; index 0 enters this tick
	var totLat int64
	totAttempts := 0

	for t := 0; t < s.Ticks; t++ {
		trafficPct, fx := effects(plan, t, kinds)
		offered := s.offered(t, traffic, trafficPct)

		retried := 0
		if d.Resilience.RetryBackoff {
			retried = pending[0]
			copy(pending, pending[1:])
			pending[retryDelay-1] = 0
		}
		entering := flow{count: offered + retried, lat: int64(retried) * retryLatencyMs}
		entering.writes = entering.count * s.WritePct / 100

		out := g.step(t, entering, fx, st, d.Resilience.CircuitBreaker, s)
		out.tick.Offered = offered
		out.tick.Retried = retried

		// Failures count towards latency: a request that hit an overloaded
		// node waited for a timeout, while one failed fast (shed by a breaker
		// or with nowhere to go) did not.
		slow := out.retryable
		fast := out.tick.Dropped - slow
		tickLat := out.completed.lat + int64(slow)*timeoutMs + int64(fast)*failFastMs
		attempts := out.tick.Completed + out.tick.Dropped
		out.tick.AvgLatencyMs = 0
		if attempts > 0 {
			out.tick.AvgLatencyMs = int(tickLat / int64(attempts))
		}
		totLat += tickLat
		totAttempts += attempts
		res.Ticks = append(res.Ticks, out.tick)

		if d.Resilience.RetryBackoff {
			pending[retryDelay-1] = min(out.retryable*retryPct/100, offered*retryCapPct/100)
			res.Summary.Retries += pending[retryDelay-1]
		}

		res.Summary.Offered += offered
		res.Summary.Completed += out.tick.Completed
		res.Summary.Unsafe += out.unsafe
		if out.writeBound != "" {
			if res.writeBound == "" {
				res.writeBound = out.writeBound
			}
			res.writeBoundTicks++
		}

		if res.Failure == nil && entering.count > 0 && out.tick.Dropped*100 > entering.count*failureDropPct {
			res.Failure = &FailureMoment{Tick: t, NodeID: out.culprit.id, Reason: out.culprit.reason}
		}
	}

	sum := &res.Summary
	sum.Dropped = sum.Offered - sum.Completed
	sum.AvailabilityPermille = 1000
	if sum.Offered > 0 {
		sum.AvailabilityPermille = min(sum.Completed*1000/sum.Offered, 1000)
	}
	if totAttempts > 0 {
		sum.AvgLatencyMs = int(totLat / int64(totAttempts))
	}
	sum.Cost, sum.Budget = Cost(d), s.Budget
	for _, b := range st.backlog {
		sum.Unfinished += b
	}
	sum.score()
	return res, nil
}

// offered returns the jittered new-request count for tick t. It always draws
// once from the traffic stream so the stream position depends only on the
// tick. trafficPct is the active traffic-spike multiplier.
func (s Scenario) offered(t int, r *rng, trafficPct int) int {
	base := s.level(t)
	jitter := r.intn(2*s.JitterPct+1) - s.JitterPct
	n := base + base*jitter/100
	n = n * trafficPct / 100
	if n < 0 {
		n = 0
	}
	return n
}

// level is the un-jittered request rate for tick t, following the shape.
func (s Scenario) level(t int) int {
	last := s.Ticks - 1
	if last < 1 {
		return s.BaseRPS
	}
	span := s.PeakRPS - s.BaseRPS
	switch s.Shape {
	case ShapeWave:
		// Distance from the middle, scaled so the ends are 0 and the middle is last.
		dist := 2*t - last
		if dist < 0 {
			dist = -dist
		}
		return s.PeakRPS - span*dist/last
	case ShapeBurst:
		start, hold := s.Ticks/3, s.Ticks/6
		fade := max(s.Ticks/6, 1)
		switch {
		case t < start:
			return s.BaseRPS
		case t < start+hold:
			return s.PeakRPS
		case t < start+hold+fade:
			return s.PeakRPS - span*(t-start-hold)/fade
		}
		return s.BaseRPS
	case ShapePlateau:
		climb := max(s.Ticks/4, 1)
		if t >= climb {
			return s.PeakRPS
		}
		return s.BaseRPS + span*t/climb
	}
	return s.BaseRPS + span*t/last
}

type culprit struct {
	id     string
	reason string
}

type stepOut struct {
	tick      Tick
	completed flow
	culprit   culprit
	retryable int // overload drops, eligible for retry
	unsafe    int // writes a NoSQL store took in a strongly consistent scenario
	// writeBound is the first SQL database whose primary refused writes.
	writeBound string
}

// step pushes one tick of traffic through the graph and updates st for the
// next tick. The caller fills in Tick.Offered and Tick.Retried.
func (g *graph) step(t int, entering flow, fx []nodeFx, st *state, breaker bool, s Scenario) stepOut {
	n := len(g.nodes)
	inbound := make([]flow, n)
	inbound[g.client] = entering
	nodes := make([]NodeTick, n)
	overloads := make([]int, n)
	deadEnds := make([]int, n)
	shedBy := make([]int, n) // requests shed on the way to this node
	sent := make([][]int, n)
	links := make([]LinkTick, g.nEdges)
	var completed flow
	totalDropped, retryable, unsafe := 0, 0, 0
	writeBound := ""

	for _, i := range g.order {
		nd := g.nodes[i]
		sp := specs[nd.Kind]
		f := fx[i]
		in := inbound[i]

		var served flow
		util := 0
		overload := 0
		pulled := 0 // writes taken from queues
		if sp.behavior == source {
			served = in
		} else {
			replicas := nd.Replicas
			if f.crashed {
				replicas -= (replicas + 1) / 2
			}
			if f.flatReplicas && replicas > 1 {
				replicas = 1
			}
			replicas = max(replicas, 0)
			// A SQL database whose primary failed serves reads from its other
			// replicas and fails every write; with no other replica it is dark.
			offered := in
			if f.primaryDown {
				replicas--
				writes := in.portion(in.writes)
				writes.writes = writes.count
				offered = in.minus(writes)
				if replicas < 1 {
					offered = flow{}
				}
			}
			// App replicas beyond the first only add part of a server's capacity
			// unless a load balancer fronts them: without one, traffic lands
			// unevenly and some replicas sit idle.
			scaled := 100 * replicas
			if nd.Kind == KindAppServer && !g.balanced[i] && replicas > 1 {
				scaled = 100 + (replicas-1)*unbalancedScaledPct
			}
			capTotal := max(sp.capacity*scaled/100*f.capPct/100-st.stall[i], 0)
			// A SQL database writes on its primary only: one replica's share.
			writeCap := capTotal
			if sp.writesOnPrimary && scaled > 0 {
				writeCap = capTotal * 100 / scaled
			}
			served = offered
			if offered.writes > writeCap {
				writes := offered.portion(offered.writes)
				writes.writes = writes.count
				kept := writes.portion(writeCap)
				kept.writes = kept.count
				served = offered.minus(writes)
				served.add(kept)
				if writeBound == "" {
					writeBound = nd.ID
				}
			}
			if served.count > capTotal {
				served = served.portion(capTotal)
			}
			// A database takes writes from the queues in front of it with
			// whatever capacity its callers left, in edge order.
			for _, qe := range g.drains[i] {
				room := min(capTotal-served.count, writeCap-served.writes) - pulled
				if f.primaryDown {
					room = 0
				}
				take := min(max(room, 0), st.backlog[qe.queue])
				st.backlog[qe.queue] -= take
				pulled += take
				links[qe.edge].Sent = take
			}
			load := offered.count + pulled
			switch {
			case capTotal > 0:
				util = load * 100 / capTotal
			case load > 0:
				util = 999
			}
			switch {
			case writeCap > 0:
				util = max(util, offered.writes*100/writeCap)
			case offered.writes > 0:
				util = 999
			}
			if offered.count < in.count {
				util = max(util, 100) // refusing requests: show it as full
			}
			u := min(util, 100)
			nodeLat := (sp.latencyMs + sp.latencyMs*3*u*u/10000) * f.latMult
			served.lat += int64(served.count) * int64(nodeLat)
			overload = in.count - served.count
			if s.StrongConsistency && nd.Kind == KindNoSQLDB {
				unsafe += served.writes + pulled
			}
		}

		forward := served
		switch sp.behavior {
		case terminal:
			completed.add(served)
			forward = flow{}
		case buffer:
			// The caller has its answer; the write waits for a database.
			completed.add(served)
			st.backlog[i] += served.count
			forward = flow{}
		case hitOrForward:
			// Writes cannot be answered from a cache, so only the reads that
			// arrive can hit, at the scenario's rate for this part.
			hitPct := s.HitPct(nd.Kind) * f.hitScalePct / 100
			hits := served.readPortion((served.count - served.writes) * hitPct / 100)
			completed.add(hits)
			forward = served.minus(hits)
		}

		deadEnd, shed := 0, 0
		if forward.count > 0 {
			if len(g.out[i]) == 0 {
				deadEnd = forward.count
			} else {
				sent[i] = make([]int, len(g.out[i]))
				parts, lost := g.route(i, forward)
				deadEnd += lost.count
				for k, part := range parts {
					c := g.out[i][k]
					link := &links[g.edgeOf[i][k]]
					if breaker && st.open[c] > 0 {
						// Half-open: most traffic is failed fast, the rest probes
						// the dependency so recovery is noticed.
						dropped := part.count * breakerShedPct / 100
						shed += dropped
						shedBy[c] += dropped
						link.Shed = dropped
						part = part.portion(part.count - dropped)
					}
					inbound[c].add(part)
					sent[i][k] = part.count
					link.Sent = part.count
				}
			}
		}

		dropped := overload + deadEnd + shed
		totalDropped += dropped
		retryable += overload
		overloads[i] = overload
		deadEnds[i] = deadEnd

		health := HealthOK
		switch {
		case dropped > 0:
			health = HealthFail
		case util >= warnUtilPct:
			health = HealthWarn
		}
		nodes[i] = NodeTick{
			ID:      nd.ID,
			Load:    in.count + pulled,
			Served:  in.count + pulled - dropped,
			Dropped: dropped,
			UtilPct: min(util, 999),
			Health:  health,
		}
	}
	// Queues report what they still hold once every database has drained them.
	for i, nd := range g.nodes {
		if nd.Kind == KindQueue {
			nodes[i].Backlog = st.backlog[i]
		}
	}

	// The responsible node is the one whose own failure dropped the most:
	// overload plus dead ends plus traffic shed on the way to it.
	var worst culprit
	worstDrops := 0
	for _, i := range g.order {
		own := overloads[i] + deadEnds[i] + shedBy[i]
		if own > worstDrops {
			worstDrops = own
			worst = culprit{id: g.nodes[i].ID, reason: ReasonOverload}
			if deadEnds[i] > overloads[i]+shedBy[i] {
				worst.reason = ReasonDeadEnd
			}
		}
	}

	// Carry state to the next tick.
	// Stalls spill upstream: connections blocked on a dead dependency also
	// hold up whoever called the caller. Reverse topological order means a
	// node's callees are final before it is computed.
	nextStall := make([]int, n)
	for oi := len(g.order) - 1; oi >= 0; oi-- {
		i := g.order[oi]
		for k, c := range g.out[i] {
			nextStall[i] += nextStall[c] * stallSpillPct / 100
			if sent[i] == nil || inbound[c].count == 0 {
				continue
			}
			wasted := sent[i][k] * (overloads[c] * 1000 / inbound[c].count) / 1000
			nextStall[i] += wasted * stallPct / 100
		}
	}
	st.stall = nextStall
	if breaker {
		for c := range g.nodes {
			switch {
			case st.open[c] > 0 && inbound[c].count > 0 && overloads[c]*1000/inbound[c].count < recoverPermille:
				// The probes got through: the dependency has recovered.
				st.open[c] = 0
			case st.open[c] > 0:
				st.open[c]--
			case inbound[c].count > 0 && overloads[c]*1000/inbound[c].count >= tripPermille:
				st.open[c] = breakerOpenTicks
			}
		}
	}

	tick := Tick{T: t, Completed: completed.count, Dropped: totalDropped, Nodes: nodes, Links: links}
	if completed.count > 0 {
		tick.AvgLatencyMs = int(completed.lat / int64(completed.count))
	}
	return stepOut{tick: tick, completed: completed, culprit: worst, retryable: retryable, unsafe: unsafe, writeBound: writeBound}
}
