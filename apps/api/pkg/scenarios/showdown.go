package scenarios

import (
	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/simconv"
	"arena/content"
)

// Showdown returns the set a week plays and its scenarios as everyone plays
// them, each on its own seed for that week.
func Showdown(w content.Week) (content.Showdown, []*arenav1.ShowdownScenario, error) {
	cat, err := content.Default()
	if err != nil {
		return content.Showdown{}, nil, err
	}
	set := cat.ShowdownFor(w)
	out := make([]*arenav1.ShowdownScenario, len(set.Scenarios))
	for i, s := range set.Scenarios {
		seed := set.ScenarioSeed(w.Number, i)
		out[i] = &arenav1.ShowdownScenario{
			Index:    int32(i),
			Info:     &arenav1.ScenarioInfo{Id: s.ID, Title: s.Title, Brief: s.Brief, Tier: tiers[s.Tier], Slug: s.Slug},
			Scenario: simconv.ScenarioToProto(s.Sim(seed)),
			Seed:     seed,
		}
	}
	return set, out, nil
}

// Hacked is a scenario with one more chaos event appended. The engine draws
// each event's timing from the seed in order, so the scenario's own events are
// unchanged and only the new one is added.
func Hacked(s *arenav1.Scenario, chaos arenav1.ChaosKind) *arenav1.Scenario {
	out := &arenav1.Scenario{
		Ticks: s.GetTicks(), BaseRps: s.GetBaseRps(), PeakRps: s.GetPeakRps(), JitterPct: s.GetJitterPct(),
		WritePct: s.GetWritePct(), Budget: s.GetBudget(), Shape: s.GetShape(),
		CdnHitPct: s.GetCdnHitPct(), CacheHitPct: s.GetCacheHitPct(), StrongConsistency: s.GetStrongConsistency(),
	}
	out.Chaos = append(append(out.Chaos, s.GetChaos()...), chaos)
	return out
}
