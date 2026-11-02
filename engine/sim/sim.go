// Package sim is the deterministic System Design Arena simulator core.
//
// Determinism rule: the same Seed and Design must always produce the same
// Result. Do not use wall-clock time, unseeded randomness or map iteration
// order in simulation logic.
package sim

import "math/rand/v2"

// Design is a player's architecture. Placeholder until the component model lands.
type Design struct {
	Components []string
}

// Result is the outcome of a simulation run.
type Result struct {
	Score int
}

// Run simulates a design against the traffic and chaos derived from seed.
func Run(seed uint64, d Design) Result {
	r := rand.New(rand.NewPCG(seed, seed^0x9e3779b97f4a7c15))
	return Result{Score: r.IntN(1000) + len(d.Components)}
}
