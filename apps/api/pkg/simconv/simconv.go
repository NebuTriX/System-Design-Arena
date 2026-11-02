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
	}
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
	}
	for _, c := range s.Chaos {
		out.Chaos = append(out.Chaos, chaosToProto(c))
	}
	return out
}

// ResultToProto converts a simulator result to its wire form.
func ResultToProto(r sim.Result) *arenav1.SimResult {
	out := &arenav1.SimResult{
		Seed:  r.Seed,
		Ticks: make([]*arenav1.Tick, 0, len(r.Ticks)),
		Summary: &arenav1.Summary{
			Offered:              int64(r.Summary.Offered),
			Completed:            int64(r.Summary.Completed),
			Dropped:              int64(r.Summary.Dropped),
			Retries:              int64(r.Summary.Retries),
			AvailabilityPermille: int32(r.Summary.AvailabilityPermille),
			AvgLatencyMs:         int32(r.Summary.AvgLatencyMs),
			Score:                int32(r.Summary.Score),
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
			})
		}
		out.Ticks = append(out.Ticks, tick)
	}
	if f := r.Failure; f != nil {
		out.Failure = &arenav1.FailureMoment{Tick: int32(f.Tick), NodeId: f.NodeID, Reason: reasonToProto(f.Reason)}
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
