package sim

import (
	"fmt"
	"os"
	"testing"
)

// TestReferenceDesigns prints how a few designs a player would plausibly try
// score on the Quick Build scenario over many seeds.
func TestReferenceDesigns(t *testing.T) {
	if os.Getenv("ARENA_BALANCE") == "" {
		t.Skip()
	}
	refs := []struct {
		name string
		d    slotDesign
	}{
		{"first try (app+sql)", slotDesign{app: 1, dbRep: 1}},
		{"two apps", slotDesign{app: 2, dbRep: 1}},
		{"cdn + 2 apps", slotDesign{cdn: true, app: 2, dbRep: 1}},
		{"cdn + 2 apps + cache", slotDesign{cdn: true, app: 2, cache: true, dbRep: 1}},
		{"cdn+lb+3 apps+cache+sql", slotDesign{cdn: true, lb: true, app: 3, cache: true, dbRep: 1}},
		{"cdn+lb+3 apps+cache+nosql", slotDesign{cdn: true, lb: true, app: 3, cache: true, nosql: true, dbRep: 1}},
		{"above + db x2 + failover", slotDesign{cdn: true, lb: true, app: 3, cache: true, nosql: true, dbRep: 2, res: Resilience{Failover: true}}},
	}
	for _, r := range refs {
		d := r.d.design()
		var sum, held, worst, best, n int
		worst = 1000
		for s := uint64(1); s <= 60; s++ {
			res, err := Run(s, quickBuild(s), d)
			if err != nil {
				fmt.Printf("%-28s cost %2d: %v\n", r.name, Cost(d), err)
				break
			}
			sum += res.Summary.Score
			worst = min(worst, res.Summary.Score)
			best = max(best, res.Summary.Score)
			if res.Failure == nil {
				held++
			}
			n++
		}
		if n > 0 {
			fmt.Printf("%-28s cost %2d  mean %4d  range %4d-%4d  held %2d/%d\n", r.name, Cost(d), sum/n, worst, best, held, n)
		}
	}
}
