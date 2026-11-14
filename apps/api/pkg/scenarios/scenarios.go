// Package scenarios turns the authored scenarios in content/ into the wire
// scenario a match plays, plus what the player reads about it.
package scenarios

import (
	"errors"
	"fmt"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/simconv"
	"arena/apps/api/pkg/store"
	"arena/content"
)

// ErrUnknown is returned for a format without scenarios or a scenario ID that
// does not exist in the format.
var ErrUnknown = errors.New("scenarios: unknown")

func formatOf(f arenav1.Format) (content.Format, bool) {
	switch f {
	case arenav1.Format_FORMAT_BLITZ:
		return content.Blitz, true
	case arenav1.Format_FORMAT_QUICK_BUILD:
		return content.QuickBuild, true
	}
	return "", false
}

var tiers = map[content.Tier]arenav1.Tier{
	content.Easy:   arenav1.Tier_TIER_EASY,
	content.Medium: arenav1.Tier_TIER_MEDIUM,
	content.Hard:   arenav1.Tier_TIER_HARD,
}

// TierToProto converts a content tier to its wire form.
func TierToProto(t content.Tier) arenav1.Tier { return tiers[t] }

// SeedGhostName is what players see for a seed ghost from content/.
const SeedGhostName = "Practice ghost"

// SeedGhosts returns content's seed ghosts as store ghosts, for loading at
// startup.
func SeedGhosts() ([]store.Ghost, error) {
	cat, err := content.Default()
	if err != nil {
		return nil, err
	}
	var out []store.Ghost
	for _, g := range cat.Ghosts() {
		f := arenav1.Format_FORMAT_BLITZ
		if g.Format == content.QuickBuild {
			f = arenav1.Format_FORMAT_QUICK_BUILD
		}
		out = append(out, store.Ghost{
			ID: "seed_" + g.ID, Format: f, ScenarioID: g.Scenario, Name: SeedGhostName, Rating: g.Rating,
			Design: simconv.DesignToProto(g.Design.Sim()),
		})
	}
	return out, nil
}

// Pick returns the scenario a match of format f with this seed plays, and what
// the player reads about it. An empty id picks one from the seed; otherwise id
// must name a scenario of the format. Both players in a match get the same
// result, because it depends only on these inputs.
func Pick(f arenav1.Format, id string, seed uint64) (*arenav1.Scenario, *arenav1.ScenarioInfo, error) {
	cf, ok := formatOf(f)
	if !ok {
		return nil, nil, fmt.Errorf("%w: no scenarios for format %v", ErrUnknown, f)
	}
	cat, err := content.Default()
	if err != nil {
		return nil, nil, err
	}
	var s content.Scenario
	if id == "" {
		s, ok = cat.Pick(cf, seed)
	} else {
		s, ok = cat.Get(id)
		ok = ok && s.Format == cf
	}
	if !ok {
		return nil, nil, fmt.Errorf("%w: no %s scenario %q", ErrUnknown, cf, id)
	}
	info := &arenav1.ScenarioInfo{Id: s.ID, Title: s.Title, Brief: s.Brief, Tier: tiers[s.Tier], Slug: s.Slug}
	return simconv.ScenarioToProto(s.Sim(seed)), info, nil
}
