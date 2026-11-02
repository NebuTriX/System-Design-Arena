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
// nodes with no usable downstream drop what they cannot hand on. Chaos events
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
	warnUtilPct        = 85
	failureDropPct     = 5
	latencyPenaltyFrom = 100

	// A node that fails to serve requests also holds its callers up: callers
	// lose stallPct percent of the capacity they spent on requests the node
	// dropped, on the next tick. This is what makes failures cascade.
	stallPct = 50

	// Circuit breaker: trips when a node drops tripPermille of its load, then
	// sheds traffic to it for breakerOpenTicks ticks.
	tripPermille     = 500
	breakerOpenTicks = 3

	// Retry with backoff: retryPct of overload drops are re-sent retryDelay
	// ticks later, capped at retryCapPct of that tick's new traffic. Retried
	// requests carry retryLatencyMs of extra latency.
	retryPct       = 50
	retryDelay     = 2
	retryCapPct    = 25
	retryLatencyMs = 400
)

// NodeTick is one node's metrics for one tick. Load = Served + Dropped.
// Served counts requests that left the node successfully (completed here or
// forwarded); Dropped counts overload drops, requests shed by an open circuit
// breaker, and requests with nowhere to go.
type NodeTick struct {
	ID      string
	Load    int
	Served  int
	Dropped int
	UtilPct int
	Health  Health
}

// Tick is the whole system's metrics for one tick. Offered counts new
// requests and Retried counts re-sent ones, so Offered + Retried = Completed +
// Dropped. Dropped counts attempts: a dropped request that is retried and then
// completes appears in both.
type Tick struct {
	T            int
	Offered      int
	Retried      int
	Completed    int
	Dropped      int
	AvgLatencyMs int
	Nodes        []NodeTick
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
// Availability is in permille (0..1000). Score is a v0 placeholder:
// availability minus a latency penalty.
type Summary struct {
	Offered              int
	Completed            int
	Dropped              int
	Retries              int
	AvailabilityPermille int
	AvgLatencyMs         int
	Score                int
}

// Result is the full structured output of a run, consumed by replays and the
// post-match review.
type Result struct {
	Seed    uint64
	Events  []ChaosEvent
	Ticks   []Tick
	Failure *FailureMoment
	Summary Summary
}

// flow is a batch of requests with the sum of their latencies in ms.
type flow struct {
	count int
	lat   int64
}

func (f flow) portion(count int) flow {
	if f.count == 0 {
		return flow{}
	}
	return flow{count: count, lat: f.lat * int64(count) / int64(f.count)}
}

func (f *flow) add(o flow) {
	f.count += o.count
	f.lat += o.lat
}

// split divides f across n edges: even counts, remainder to the earlier
// edges, latency shared in proportion to count.
func split(f flow, n int) []flow {
	parts := make([]flow, n)
	base, rem := f.count/n, f.count%n
	for i := range parts {
		c := base
		if i < rem {
			c++
		}
		parts[i] = f.portion(c)
	}
	return parts
}

// state carries what one tick leaves for the next.
type state struct {
	open  []int // circuit breaker: ticks left that traffic to the node is shed
	stall []int // capacity each node loses this tick to stalled calls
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

	traffic := newRNG(seed, streamTraffic)
	plan := schedule(seed, s, g, d.Resilience)
	res := Result{Seed: seed, Ticks: make([]Tick, 0, s.Ticks)}
	for _, ev := range plan {
		res.Events = append(res.Events, ev.ChaosEvent)
	}
	st := &state{open: make([]int, len(g.nodes)), stall: make([]int, len(g.nodes))}
	pending := make([]int, retryDelay) // retries scheduled; index 0 enters this tick
	var totLat int64

	for t := 0; t < s.Ticks; t++ {
		trafficPct, fx := effects(plan, t, len(g.nodes))
		offered := s.offered(t, traffic, trafficPct)

		retried := 0
		if d.Resilience.RetryBackoff {
			retried = pending[0]
			copy(pending, pending[1:])
			pending[retryDelay-1] = 0
		}
		entering := flow{count: offered + retried, lat: int64(retried) * retryLatencyMs}

		out := g.step(t, entering, fx, st, d.Resilience.CircuitBreaker)
		out.tick.Offered = offered
		out.tick.Retried = retried
		res.Ticks = append(res.Ticks, out.tick)

		if d.Resilience.RetryBackoff {
			pending[retryDelay-1] = min(out.retryable*retryPct/100, offered*retryCapPct/100)
			res.Summary.Retries += pending[retryDelay-1]
		}

		res.Summary.Offered += offered
		res.Summary.Completed += out.tick.Completed
		totLat += out.completed.lat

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
	if sum.Completed > 0 {
		sum.AvgLatencyMs = int(totLat / int64(sum.Completed))
	}
	penalty := 0
	if sum.AvgLatencyMs > latencyPenaltyFrom {
		penalty = (sum.AvgLatencyMs - latencyPenaltyFrom) / 2
	}
	penalty = min(penalty, 200, sum.AvailabilityPermille)
	sum.Score = sum.AvailabilityPermille - penalty
	return res, nil
}

// offered returns the jittered new-request count for tick t. It always draws
// once from the traffic stream so the stream position depends only on the
// tick. trafficPct is the active traffic-spike multiplier.
func (s Scenario) offered(t int, r *rng, trafficPct int) int {
	base := s.BaseRPS
	if s.Ticks > 1 {
		base += (s.PeakRPS - s.BaseRPS) * t / (s.Ticks - 1)
	}
	jitter := r.intn(2*s.JitterPct+1) - s.JitterPct
	n := base + base*jitter/100
	n = n * trafficPct / 100
	if n < 0 {
		n = 0
	}
	return n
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
}

// step pushes one tick of traffic through the graph and updates st for the
// next tick. The caller fills in Tick.Offered and Tick.Retried.
func (g *graph) step(t int, entering flow, fx []nodeFx, st *state, breaker bool) stepOut {
	n := len(g.nodes)
	inbound := make([]flow, n)
	inbound[g.client] = entering
	nodes := make([]NodeTick, n)
	overloads := make([]int, n)
	deadEnds := make([]int, n)
	shedBy := make([]int, n) // requests shed on the way to this node
	sent := make([][]int, n)
	var completed flow
	totalDropped, retryable := 0, 0

	for _, i := range g.order {
		nd := g.nodes[i]
		sp := specs[nd.Kind]
		f := fx[i]
		in := inbound[i]

		var served flow
		util := 0
		overload := 0
		if sp.behavior == source {
			served = in
		} else {
			replicas := nd.Replicas - f.lostReplicas
			if f.flatReplicas && replicas > 1 {
				replicas = 1
			}
			replicas = max(replicas, 0)
			capTotal := max(sp.capacity*replicas*f.capPct/100-st.stall[i], 0)
			switch {
			case capTotal > 0:
				util = in.count * 100 / capTotal
			case in.count > 0:
				util = 999
			}
			u := min(util, 100)
			nodeLat := (sp.latencyMs + sp.latencyMs*3*u*u/10000) * f.latMult
			served = in.portion(min(in.count, capTotal))
			served.lat += int64(served.count) * int64(nodeLat)
			overload = in.count - served.count
		}

		forward := served
		switch sp.behavior {
		case terminal:
			completed.add(served)
			forward = flow{}
		case hitOrForward:
			hits := served.portion(served.count * (sp.hitPct * f.hitScalePct / 100) / 100)
			completed.add(hits)
			forward = flow{count: served.count - hits.count, lat: served.lat - hits.lat}
		}

		deadEnd, shed := 0, 0
		if forward.count > 0 {
			if len(g.out[i]) == 0 {
				deadEnd = forward.count
			} else {
				sent[i] = make([]int, len(g.out[i]))
				for k, part := range split(forward, len(g.out[i])) {
					c := g.out[i][k]
					if breaker && st.open[c] > 0 {
						shed += part.count
						shedBy[c] += part.count
						continue
					}
					inbound[c].add(part)
					sent[i][k] = part.count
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
			Load:    in.count,
			Served:  in.count - dropped,
			Dropped: dropped,
			UtilPct: min(util, 999),
			Health:  health,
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
	nextStall := make([]int, n)
	for i := range g.nodes {
		for k, c := range g.out[i] {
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
			case st.open[c] > 0:
				st.open[c]--
			case inbound[c].count > 0 && overloads[c]*1000/inbound[c].count >= tripPermille:
				st.open[c] = breakerOpenTicks
			}
		}
	}

	tick := Tick{T: t, Completed: completed.count, Dropped: totalDropped, Nodes: nodes}
	if completed.count > 0 {
		tick.AvgLatencyMs = int(completed.lat / int64(completed.count))
	}
	return stepOut{tick: tick, completed: completed, culprit: worst, retryable: retryable}
}
