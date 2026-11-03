// Package scenarios holds the built-in scenarios used until authored content
// (content/) is wired in. The chaos list is derived from the match seed.
package scenarios

import (
	"fmt"

	arenav1 "arena/apps/api/gen/arena/v1"
)

var chaosKinds = []arenav1.ChaosKind{
	arenav1.ChaosKind_CHAOS_KIND_TRAFFIC_SPIKE,
	arenav1.ChaosKind_CHAOS_KIND_NODE_CRASH,
	arenav1.ChaosKind_CHAOS_KIND_DB_PRIMARY_FAILURE,
	arenav1.ChaosKind_CHAOS_KIND_CACHE_FLUSH,
	arenav1.ChaosKind_CHAOS_KIND_HOT_KEY,
	arenav1.ChaosKind_CHAOS_KIND_SLOW_DEPENDENCY,
}

// Quick Build numbers come from the balance sweep in engine/sim
// (balance_sweep_test.go): at this traffic and budget a bare design fails, a
// design with a CDN and a cache holds most seeds, and different chaos events
// favour different parts. Re-run the sweep before changing them.
const (
	quickBuildTicks  = 60
	quickBuildBase   = 300
	quickBuildPeak   = 1000
	quickBuildWrites = 15
	quickBuildBudget = 22
)

const (
	blitzTicks  = 120
	blitzBase   = 400
	blitzPeak   = 1600
	blitzWrites = 40
	blitzBudget = 30
)

// ForFormat returns the scenario for a format. Both players in a match get the
// same one, because it depends only on the format and the match seed.
func ForFormat(f arenav1.Format, seed uint64) (*arenav1.Scenario, error) {
	switch f {
	case arenav1.Format_FORMAT_QUICK_BUILD:
		s := build(quickBuildTicks, quickBuildBase, quickBuildPeak, 2, seed)
		s.WritePct, s.Budget = quickBuildWrites, quickBuildBudget
		return s, nil
	case arenav1.Format_FORMAT_BLITZ:
		// Writes are heavy and the budget is tight enough that a queue, a fork or a
		// second database is a real decision. Not balanced yet: see TestShapeSweep.
		s := build(blitzTicks, blitzBase, blitzPeak, 3, seed)
		s.WritePct, s.Budget = blitzWrites, blitzBudget
		return s, nil
	}
	return nil, fmt.Errorf("no scenario for format %v", f)
}

// build picks n distinct chaos kinds: a seed-derived start, walking the list
// with a stride that is coprime with its length so kinds never repeat.
func build(ticks, base, peak, n int, seed uint64) *arenav1.Scenario {
	count := uint64(len(chaosKinds))
	start := seed % count
	stride := uint64(1)
	if (seed/count)%2 == 1 {
		stride = count - 1
	}
	s := &arenav1.Scenario{Ticks: int32(ticks), BaseRps: int32(base), PeakRps: int32(peak), JitterPct: 8}
	for i := uint64(0); i < uint64(n); i++ {
		s.Chaos = append(s.Chaos, chaosKinds[(start+i*stride)%count])
	}
	return s
}
