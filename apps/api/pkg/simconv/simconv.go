// Package simconv converts between the generated wire types in proto/ and the
// simulator's own types in engine/sim. The wire types are the contract; sim
// types never leave the server.
package simconv

import (
	"fmt"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/engine/sim"
)

var kinds = []struct {
	wire arenav1.ComponentKind
	sim  sim.Kind
}{
	{arenav1.ComponentKind_COMPONENT_KIND_CLIENT, sim.KindClient},
	{arenav1.ComponentKind_COMPONENT_KIND_CDN, sim.KindCDN},
	{arenav1.ComponentKind_COMPONENT_KIND_LOAD_BALANCER, sim.KindLoadBalancer},
	{arenav1.ComponentKind_COMPONENT_KIND_APP_SERVER, sim.KindAppServer},
	{arenav1.ComponentKind_COMPONENT_KIND_CACHE, sim.KindCache},
	{arenav1.ComponentKind_COMPONENT_KIND_SQL_DB, sim.KindSQLDB},
	{arenav1.ComponentKind_COMPONENT_KIND_NOSQL_DB, sim.KindNoSQLDB},
	{arenav1.ComponentKind_COMPONENT_KIND_QUEUE, sim.KindQueue},
}

var chaosKinds = []struct {
	wire arenav1.ChaosKind
	sim  sim.ChaosKind
}{
	{arenav1.ChaosKind_CHAOS_KIND_TRAFFIC_SPIKE, sim.ChaosTrafficSpike},
	{arenav1.ChaosKind_CHAOS_KIND_NODE_CRASH, sim.ChaosNodeCrash},
	{arenav1.ChaosKind_CHAOS_KIND_DB_PRIMARY_FAILURE, sim.ChaosDBFailure},
	{arenav1.ChaosKind_CHAOS_KIND_CACHE_FLUSH, sim.ChaosCacheFlush},
	{arenav1.ChaosKind_CHAOS_KIND_HOT_KEY, sim.ChaosHotKey},
	{arenav1.ChaosKind_CHAOS_KIND_SLOW_DEPENDENCY, sim.ChaosSlowDependency},
}

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", sim.ErrInvalid, fmt.Sprintf(format, args...))
}

// DesignFromProto converts a wire design. Structural validation (unique ids,
// cycles, replica limits) is left to sim.Run.
func DesignFromProto(d *arenav1.Design) (sim.Design, error) {
	if d == nil {
		return sim.Design{}, invalid("design is missing")
	}
	out := sim.Design{
		Nodes: make([]sim.Node, 0, len(d.GetNodes())),
		Edges: make([]sim.Edge, 0, len(d.GetEdges())),
		Resilience: sim.Resilience{
			Failover:       d.GetResilience().GetFailover(),
			RetryBackoff:   d.GetResilience().GetRetryBackoff(),
			CircuitBreaker: d.GetResilience().GetCircuitBreaker(),
		},
	}
	for _, n := range d.GetNodes() {
		k, ok := kindFromProto(n.GetKind())
		if !ok {
			return sim.Design{}, invalid("node %q has unknown component kind %v", n.GetId(), n.GetKind())
		}
		out.Nodes = append(out.Nodes, sim.Node{ID: n.GetId(), Kind: k, Replicas: int(n.GetReplicas())})
	}
	for _, e := range d.GetEdges() {
		out.Edges = append(out.Edges, sim.Edge{From: e.GetFrom(), To: e.GetTo()})
	}
	return out, nil
}

// DesignToProto converts a simulator design to its wire form, without layout.
func DesignToProto(d sim.Design) *arenav1.Design {
	out := &arenav1.Design{Resilience: &arenav1.Resilience{
		Failover: d.Resilience.Failover, RetryBackoff: d.Resilience.RetryBackoff, CircuitBreaker: d.Resilience.CircuitBreaker,
	}}
	for _, n := range d.Nodes {
		out.Nodes = append(out.Nodes, &arenav1.Node{Id: n.ID, Kind: kindToProto(n.Kind), Replicas: int32(n.Replicas)})
	}
	for _, e := range d.Edges {
		out.Edges = append(out.Edges, &arenav1.Edge{From: e.From, To: e.To})
	}
	return out
}

func kindToProto(k sim.Kind) arenav1.ComponentKind {
	for _, m := range kinds {
		if m.sim == k {
			return m.wire
		}
	}
	return arenav1.ComponentKind_COMPONENT_KIND_UNSPECIFIED
}

// ScenarioFromProto converts a wire scenario.
func ScenarioFromProto(s *arenav1.Scenario) (sim.Scenario, error) {
	if s == nil {
		return sim.Scenario{}, invalid("scenario is missing")
	}
	out := sim.Scenario{
		Ticks:     int(s.GetTicks()),
		BaseRPS:   int(s.GetBaseRps()),
		PeakRPS:   int(s.GetPeakRps()),
		JitterPct: int(s.GetJitterPct()),
		WritePct:  int(s.GetWritePct()),
		Budget:    int(s.GetBudget()),

		CDNHitPct:         int(s.GetCdnHitPct()),
		CacheHitPct:       int(s.GetCacheHitPct()),
		StrongConsistency: s.GetStrongConsistency(),
	}
	shape, ok := shapeFromProto(s.GetShape())
	if !ok {
		return sim.Scenario{}, invalid("unknown traffic shape %v", s.GetShape())
	}
	out.Shape = shape
	for _, c := range s.GetChaos() {
		k, ok := chaosFromProto(c)
		if !ok {
			return sim.Scenario{}, invalid("unknown chaos kind %v", c)
		}
		out.Chaos = append(out.Chaos, k)
	}
	return out, nil
}

// ScenarioToProto converts a simulator scenario to its wire form.
func ScenarioToProto(s sim.Scenario) *arenav1.Scenario {
	out := &arenav1.Scenario{
		Ticks:     int32(s.Ticks),
		BaseRps:   int32(s.BaseRPS),
		PeakRps:   int32(s.PeakRPS),
		JitterPct: int32(s.JitterPct),
		WritePct:  int32(s.WritePct),
		Budget:    int32(s.Budget),
		Shape:     shapeToProto(s.Shape),

		CdnHitPct:         int32(s.CDNHitPct),
		CacheHitPct:       int32(s.CacheHitPct),
		StrongConsistency: s.StrongConsistency,
	}
	for _, c := range s.Chaos {
		out.Chaos = append(out.Chaos, chaosToProto(c))
	}
	return out
}

var shapes = []struct {
	wire arenav1.TrafficShape
	sim  sim.Shape
}{
	{arenav1.TrafficShape_TRAFFIC_SHAPE_RAMP, sim.ShapeRamp},
	{arenav1.TrafficShape_TRAFFIC_SHAPE_WAVE, sim.ShapeWave},
	{arenav1.TrafficShape_TRAFFIC_SHAPE_BURST, sim.ShapeBurst},
	{arenav1.TrafficShape_TRAFFIC_SHAPE_PLATEAU, sim.ShapePlateau},
}

// Unspecified reads as a ramp: scenarios stored before shapes existed ramped.
func shapeFromProto(s arenav1.TrafficShape) (sim.Shape, bool) {
	if s == arenav1.TrafficShape_TRAFFIC_SHAPE_UNSPECIFIED {
		return sim.ShapeRamp, true
	}
	for _, m := range shapes {
		if m.wire == s {
			return m.sim, true
		}
	}
	return "", false
}

func shapeToProto(s sim.Shape) arenav1.TrafficShape {
	for _, m := range shapes {
		if m.sim == s {
			return m.wire
		}
	}
	return arenav1.TrafficShape_TRAFFIC_SHAPE_UNSPECIFIED
}

// ResultToProto converts a simulator result to its wire form, including the
// post-match review the engine derives from it. The scenario and design are the
// ones the result was run with.
func ResultToProto(r sim.Result, s sim.Scenario, d sim.Design) *arenav1.SimResult {
	out := &arenav1.SimResult{
		Seed:   r.Seed,
		Ticks:  make([]*arenav1.Tick, 0, len(r.Ticks)),
		Review: reviewToProto(sim.BuildReview(r, s, d)),
		Summary: &arenav1.Summary{
			Offered:              int64(r.Summary.Offered),
			Completed:            int64(r.Summary.Completed),
			Dropped:              int64(r.Summary.Dropped),
			Retries:              int64(r.Summary.Retries),
			AvailabilityPermille: int32(r.Summary.AvailabilityPermille),
			AvgLatencyMs:         int32(r.Summary.AvgLatencyMs),
			Score:                int32(r.Summary.Score),
			ReliabilityPoints:    int32(r.Summary.ReliabilityPts),
			LatencyPoints:        int32(r.Summary.LatencyPts),
			EfficiencyPoints:     int32(r.Summary.EfficiencyPts),
			Cost:                 int32(r.Summary.Cost),
			Budget:               int32(r.Summary.Budget),
			Unsafe:               int64(r.Summary.Unsafe),
			Unfinished:           int64(r.Summary.Unfinished),
		},
	}
	for _, e := range r.Events {
		out.Events = append(out.Events, &arenav1.ChaosEvent{
			Kind:      chaosToProto(e.Kind),
			StartTick: int32(e.StartTick),
			Duration:  int32(e.Duration),
			TargetId:  e.TargetID,
			Magnitude: int32(e.Magnitude),
		})
	}
	for _, t := range r.Ticks {
		tick := &arenav1.Tick{
			T:            int32(t.T),
			Offered:      int32(t.Offered),
			Retried:      int32(t.Retried),
			Completed:    int32(t.Completed),
			Dropped:      int32(t.Dropped),
			AvgLatencyMs: int32(t.AvgLatencyMs),
			Nodes:        make([]*arenav1.NodeTick, 0, len(t.Nodes)),
		}
		for _, n := range t.Nodes {
			tick.Nodes = append(tick.Nodes, &arenav1.NodeTick{
				Id:      n.ID,
				Load:    int32(n.Load),
				Served:  int32(n.Served),
				Dropped: int32(n.Dropped),
				UtilPct: int32(n.UtilPct),
				Health:  healthToProto(n.Health),
				Backlog: int32(n.Backlog),
			})
		}
		tick.Links = make([]*arenav1.LinkTick, 0, len(t.Links))
		for _, l := range t.Links {
			tick.Links = append(tick.Links, &arenav1.LinkTick{Sent: int32(l.Sent), Shed: int32(l.Shed)})
		}
		out.Ticks = append(out.Ticks, tick)
	}
	if f := r.Failure; f != nil {
		out.Failure = &arenav1.FailureMoment{Tick: int32(f.Tick), NodeId: f.NodeID, Reason: reasonToProto(f.Reason)}
	}
	return out
}

// PricesToProto is the engine's price list in wire form, in a fixed component
// order, so clients can show the cost of a design while it is being built.
func PricesToProto() *arenav1.Prices { return PricesFor(sim.Scenario{}) }

// PricesForMatch is PricesFor a wire scenario; a scenario that does not convert
// gets the usual rates.
func PricesForMatch(s *arenav1.Scenario) *arenav1.Prices {
	sc, _ := ScenarioFromProto(s)
	return PricesFor(sc)
}

// PricesFor is the price list for one scenario: the same prices, with the hit
// rates of caches and CDNs set to how cacheable that scenario's traffic is.
func PricesFor(s sim.Scenario) *arenav1.Prices {
	out := &arenav1.Prices{}
	for _, e := range kinds {
		capacity, latency, _ := sim.SpecOf(e.sim)
		out.Components = append(out.Components, &arenav1.ComponentPrice{
			Kind: e.wire, PerReplica: int32(sim.PriceOf(e.sim)),
			Capacity: int32(capacity), LatencyMs: int32(latency), HitPct: int32(s.HitPct(e.sim)),
			WritesOnPrimary: sim.WritesOnPrimary(e.sim),
		})
	}
	f, r, b := sim.ResiliencePrices()
	out.Failover, out.RetryBackoff, out.CircuitBreaker = int32(f), int32(r), int32(b)
	return out
}

var reviewCodes = []struct {
	wire arenav1.ReviewCode
	sim  sim.ReviewCode
}{
	{arenav1.ReviewCode_REVIEW_CODE_HELD, sim.ReviewHeld},
	{arenav1.ReviewCode_REVIEW_CODE_FELL_TO_TRAFFIC, sim.ReviewFellToTraffic},
	{arenav1.ReviewCode_REVIEW_CODE_FELL_TO_CHAOS, sim.ReviewFellToChaos},
	{arenav1.ReviewCode_REVIEW_CODE_NO_CDN, sim.ReviewNoCDN},
	{arenav1.ReviewCode_REVIEW_CODE_NO_CACHE, sim.ReviewNoCache},
	{arenav1.ReviewCode_REVIEW_CODE_NO_LOAD_BALANCER, sim.ReviewNoLoadBalancer},
	{arenav1.ReviewCode_REVIEW_CODE_DB_NO_REPLICA, sim.ReviewDBNoReplica},
	{arenav1.ReviewCode_REVIEW_CODE_NO_FAILOVER, sim.ReviewNoFailover},
	{arenav1.ReviewCode_REVIEW_CODE_NO_BREAKER, sim.ReviewNoBreaker},
	{arenav1.ReviewCode_REVIEW_CODE_RETRY_STORM, sim.ReviewRetryStorm},
	{arenav1.ReviewCode_REVIEW_CODE_APP_SATURATED, sim.ReviewAppSaturated},
	{arenav1.ReviewCode_REVIEW_CODE_OVERSPENT, sim.ReviewOverspent},
	{arenav1.ReviewCode_REVIEW_CODE_UNSAFE_WRITES, sim.ReviewUnsafeWrites},
	{arenav1.ReviewCode_REVIEW_CODE_QUEUE_BACKLOG, sim.ReviewQueueBacklog},
	{arenav1.ReviewCode_REVIEW_CODE_PRIMARY_WRITES, sim.ReviewPrimaryWrites},
	{arenav1.ReviewCode_REVIEW_CODE_FAILOVER_PAID_OFF, sim.ReviewFailoverPaidOff},
	{arenav1.ReviewCode_REVIEW_CODE_BREAKER_PAID_OFF, sim.ReviewBreakerPaidOff},
	{arenav1.ReviewCode_REVIEW_CODE_CHEAP_AND_STEADY, sim.ReviewCheapAndSteady},
	{arenav1.ReviewCode_REVIEW_CODE_TIP_REPLAY_FAILURE, sim.ReviewTipReplayFailure},
	{arenav1.ReviewCode_REVIEW_CODE_TIP_TRY_CHEAPER, sim.ReviewTipTryCheaper},
	{arenav1.ReviewCode_REVIEW_CODE_TIP_PERFECT, sim.ReviewTipPerfect},
}

func reviewCodeToProto(c sim.ReviewCode) arenav1.ReviewCode {
	for _, e := range reviewCodes {
		if e.sim == c {
			return e.wire
		}
	}
	return arenav1.ReviewCode_REVIEW_CODE_UNSPECIFIED
}

func reviewItemToProto(it sim.ReviewItem) *arenav1.ReviewItem {
	return &arenav1.ReviewItem{
		Code:   reviewCodeToProto(it.Code),
		NodeId: it.NodeID,
		Tick:   int32(it.Tick),
		Chaos:  chaosToProto(it.Chaos),
		Value:  int32(it.Value),
	}
}

func reviewToProto(rv sim.Review) *arenav1.Review {
	out := &arenav1.Review{Headline: reviewItemToProto(rv.Headline), Tip: reviewCodeToProto(rv.Tip)}
	for _, d := range rv.Decisions {
		out.Decisions = append(out.Decisions, reviewItemToProto(d))
	}
	return out
}

func kindFromProto(k arenav1.ComponentKind) (sim.Kind, bool) {
	for _, e := range kinds {
		if e.wire == k {
			return e.sim, true
		}
	}
	return "", false
}

func chaosFromProto(k arenav1.ChaosKind) (sim.ChaosKind, bool) {
	for _, e := range chaosKinds {
		if e.wire == k {
			return e.sim, true
		}
	}
	return "", false
}

// ChaosKindToProto converts a chaos kind to its wire form.
func ChaosKindToProto(k sim.ChaosKind) arenav1.ChaosKind { return chaosToProto(k) }

func chaosToProto(k sim.ChaosKind) arenav1.ChaosKind {
	for _, e := range chaosKinds {
		if e.sim == k {
			return e.wire
		}
	}
	return arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED
}

func healthToProto(h sim.Health) arenav1.Health {
	switch h {
	case sim.HealthOK:
		return arenav1.Health_HEALTH_OK
	case sim.HealthWarn:
		return arenav1.Health_HEALTH_WARN
	case sim.HealthFail:
		return arenav1.Health_HEALTH_FAIL
	}
	return arenav1.Health_HEALTH_UNSPECIFIED
}

func reasonToProto(r string) arenav1.FailureReason {
	switch r {
	case sim.ReasonOverload:
		return arenav1.FailureReason_FAILURE_REASON_OVERLOAD
	case sim.ReasonDeadEnd:
		return arenav1.FailureReason_FAILURE_REASON_DEAD_END
	}
	return arenav1.FailureReason_FAILURE_REASON_UNSPECIFIED
}
