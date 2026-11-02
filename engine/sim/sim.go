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
// nodes with no usable downstream drop what they cannot hand on.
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
)

// NodeTick is one node's metrics for one tick. Load = Served + Dropped.
// Served counts requests that left the node successfully (completed here or
// forwarded); Dropped counts overload drops plus requests with nowhere to go.
type NodeTick struct {
	ID      string
	Load    int
	Served  int
	Dropped int
	UtilPct int
	Health  Health
}

// Tick is the whole system's metrics for one tick. Offered = Completed + Dropped.
type Tick struct {
	T            int
	Offered      int
	Completed    int
	Dropped      int
	AvgLatencyMs int
	Nodes        []NodeTick
}

// FailureMoment marks the first tick where more than 5% of offered requests
// were dropped, and the node responsible for most of the drops.
type FailureMoment struct {
	Tick   int
	NodeID string
	Reason string
}

// Summary aggregates a run. Availability is in permille (0..1000). Score is a
// v0 placeholder: availability minus a latency penalty.
type Summary struct {
	Offered              int
	Completed            int
	Dropped              int
	AvailabilityPermille int
	AvgLatencyMs         int
	Score                int
}

// Result is the full structured output of a run, consumed by replays and the
// post-match review.
type Result struct {
	Seed    uint64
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

// Run simulates a design against the scenario's traffic, jittered by seed.
func Run(seed uint64, s Scenario, d Design) (Result, error) {
	if err := s.validate(); err != nil {
		return Result{}, err
	}
	g, err := d.compile()
	if err != nil {
		return Result{}, err
	}

	traffic := newRNG(seed, streamTraffic)
	res := Result{Seed: seed, Ticks: make([]Tick, 0, s.Ticks)}
	var totLat int64

	for t := 0; t < s.Ticks; t++ {
		offered := s.offered(t, traffic)
		tick, completed, culprit := g.step(t, offered)
		res.Ticks = append(res.Ticks, tick)

		res.Summary.Offered += tick.Offered
		res.Summary.Completed += tick.Completed
		res.Summary.Dropped += tick.Dropped
		totLat += completed.lat

		if res.Failure == nil && tick.Offered > 0 && tick.Dropped*100 > tick.Offered*failureDropPct {
			res.Failure = &FailureMoment{Tick: t, NodeID: culprit.id, Reason: culprit.reason}
		}
	}

	sum := &res.Summary
	sum.AvailabilityPermille = 1000
	if sum.Offered > 0 {
		sum.AvailabilityPermille = sum.Completed * 1000 / sum.Offered
	}
	if sum.Completed > 0 {
		sum.AvgLatencyMs = int(totLat / int64(sum.Completed))
	}
	penalty := 0
	if sum.AvgLatencyMs > latencyPenaltyFrom {
		penalty = (sum.AvgLatencyMs - latencyPenaltyFrom) / 2
	}
	if penalty > 200 {
		penalty = 200
	}
	if penalty > sum.AvailabilityPermille {
		penalty = sum.AvailabilityPermille
	}
	sum.Score = sum.AvailabilityPermille - penalty
	return res, nil
}

// offered returns the jittered request count for tick t. It always draws once
// from the traffic stream so the stream position depends only on the tick.
func (s Scenario) offered(t int, r *rng) int {
	base := s.BaseRPS
	if s.Ticks > 1 {
		base += (s.PeakRPS - s.BaseRPS) * t / (s.Ticks - 1)
	}
	jitter := r.intn(2*s.JitterPct+1) - s.JitterPct
	n := base + base*jitter/100
	if n < 0 {
		n = 0
	}
	return n
}

type culprit struct {
	id     string
	reason string
}

// step pushes one tick of offered load through the graph.
func (g *graph) step(t, offered int) (Tick, flow, culprit) {
	n := len(g.nodes)
	inbound := make([]flow, n)
	inbound[g.client] = flow{count: offered}
	nodes := make([]NodeTick, n)
	var completed flow
	var worst culprit
	worstDrops := 0
	totalDropped := 0

	for _, i := range g.order {
		nd := g.nodes[i]
		sp := specs[nd.Kind]
		in := inbound[i]

		var served flow
		util := 0
		overload := 0
		if sp.behavior == source {
			served = in
		} else {
			capTotal := sp.capacity * nd.Replicas
			util = in.count * 100 / capTotal
			u := util
			if u > 100 {
				u = 100
			}
			nodeLat := sp.latencyMs + sp.latencyMs*3*u*u/10000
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
			hits := served.portion(served.count * sp.hitPct / 100)
			completed.add(hits)
			forward = flow{count: served.count - hits.count, lat: served.lat - hits.lat}
		}

		deadEnd := 0
		if forward.count > 0 {
			if len(g.out[i]) == 0 {
				deadEnd = forward.count
			} else {
				for k, part := range split(forward, len(g.out[i])) {
					inbound[g.out[i][k]].add(part)
				}
			}
		}

		dropped := overload + deadEnd
		totalDropped += dropped
		health := HealthOK
		switch {
		case dropped > 0:
			health = HealthFail
		case util >= warnUtilPct:
			health = HealthWarn
		}
		if util > 999 {
			util = 999
		}
		nodes[i] = NodeTick{
			ID:      nd.ID,
			Load:    in.count,
			Served:  in.count - dropped,
			Dropped: dropped,
			UtilPct: util,
			Health:  health,
		}
		if dropped > worstDrops {
			worstDrops = dropped
			worst = culprit{id: nd.ID, reason: ReasonOverload}
			if deadEnd > overload {
				worst.reason = ReasonDeadEnd
			}
		}
	}

	tick := Tick{T: t, Offered: offered, Completed: completed.count, Dropped: totalDropped, Nodes: nodes}
	if completed.count > 0 {
		tick.AvgLatencyMs = int(completed.lat / int64(completed.count))
	}
	return tick, completed, worst
}
