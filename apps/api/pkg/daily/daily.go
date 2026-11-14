// Package daily turns a Daily Outage from content/ into what the player sees:
// the evidence (the outage with its cause hidden), an incident log read from
// the metrics alone, the fix moves, and the grading of answers and streaks.
package daily

import (
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/simconv"
	"arena/content"
	"arena/engine/sim"
)

const (
	// How long the player has to diagnose, and the grace after it for a slow
	// network or an answer sent at zero.
	DiagnoseTime = 2 * time.Minute
	Grace        = 10 * time.Second
)

// Evidence is the outage as monitoring saw it: the ticks, without the events,
// failure moment or review, which give the answer away.
func Evidence(out *arenav1.SimResult) *arenav1.SimResult {
	return &arenav1.SimResult{Seed: out.GetSeed(), Ticks: out.GetTicks(), Summary: out.GetSummary()}
}

// Scenario is the puzzle's traffic and budget for clients, without its chaos.
func Scenario(p content.Puzzle) *arenav1.Scenario {
	sc := simconv.ScenarioToProto(p.Sim())
	sc.Chaos = nil
	return sc
}

var moveKinds = map[content.MoveKind]arenav1.MoveKind{
	content.MoveReplica:        arenav1.MoveKind_MOVE_KIND_REPLICA,
	content.MoveCache:          arenav1.MoveKind_MOVE_KIND_CACHE,
	content.MoveLoadBalancer:   arenav1.MoveKind_MOVE_KIND_LOAD_BALANCER,
	content.MoveFailover:       arenav1.MoveKind_MOVE_KIND_FAILOVER,
	content.MoveRetryBackoff:   arenav1.MoveKind_MOVE_KIND_RETRY_BACKOFF,
	content.MoveCircuitBreaker: arenav1.MoveKind_MOVE_KIND_CIRCUIT_BREAKER,
}

// Moves lists every move for the puzzle's design with its cost.
func Moves(p content.Puzzle) []*arenav1.FixMove {
	d := p.Design.Sim()
	base := sim.Cost(d)
	var out []*arenav1.FixMove
	for _, m := range content.Moves(d) {
		changed, err := content.Apply(d, m)
		if err != nil {
			continue
		}
		cost := sim.Cost(changed)
		out = append(out, &arenav1.FixMove{
			Id: m.ID, Kind: moveKinds[m.Kind], NodeId: m.Node,
			Cost: int32(cost - base), Affordable: cost <= p.Budget,
		})
	}
	return out
}

// Grade marks an answer against the simulator's. An answer after the deadline
// (plus grace) counts as wrong on both steps.
func Grade(answer content.Answer, part string, cause arenav1.ChaosKind, opened, at time.Time) *arenav1.Diagnosis {
	elapsed := at.Sub(opened)
	late := elapsed > DiagnoseTime+Grace
	right := simconv.ChaosKindToProto(answer.Cause)
	return &arenav1.Diagnosis{
		PartId: part, Cause: cause,
		PartCorrect:  !late && part == answer.Part,
		CauseCorrect: !late && cause == right,
		AnswerPartId: answer.Part, AnswerCause: right,
		TimedOut: late, ElapsedMs: int32(min(elapsed.Milliseconds(), int64(1<<31-1))),
	}
}
