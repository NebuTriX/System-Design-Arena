package content

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"testing"

	"arena/engine/sim"
)

var update = flag.Bool("update", false, "rewrite ghosts/*.json from the generator")

// Seed ghosts per scenario, spread from the weakest to the strongest design.
const ghostsPerScenario = 12

// ghostRating maps a design's mean score (0..1000) to a rating: a middling
// design sits near a new player's 1200, the best near the top of the range.
func ghostRating(mean int) int {
	return min(max(MinGhostRating+mean*11/10, MinGhostRating), MaxGhostRating)
}

// generateGhosts picks ghostsPerScenario designs whose mean scores are evenly
// spaced from the family's weakest to its strongest, so every rating has
// opponents nearby even when most designs score at the extremes.
func generateGhosts(t *testing.T, s Scenario) []Ghost {
	fam := family(s.Format, s.Budget)
	all := make([]scored, len(fam))
	for i, c := range fam {
		all[i] = play(t, s, c, gateSeeds)
	}
	sort.SliceStable(all, func(i, j int) bool { return all[i].mean < all[j].mean })
	lo, hi := all[0].mean, all[len(all)-1].mean
	out := make([]Ghost, 0, ghostsPerScenario)
	last := -1
	for i := 0; i < ghostsPerScenario; i++ {
		target := lo + i*(hi-lo)/(ghostsPerScenario-1)
		// The first design at or above the target, or the closer one below.
		idx := sort.Search(len(all), func(k int) bool { return all[k].mean >= target })
		if idx == len(all) || idx > 0 && target-all[idx-1].mean < all[idx].mean-target {
			idx--
		}
		if idx <= last {
			continue
		}
		last = idx
		out = append(out, Ghost{
			ID:       fmt.Sprintf("%s-%02d", s.ID, len(out)+1),
			Scenario: s.ID,
			Rating:   ghostRating(all[idx].mean),
			Design:   ghostDesignOf(all[idx].c.design()),
		})
	}
	return out
}

func TestSeedGhosts(t *testing.T) {
	if testing.Short() {
		t.Skip("generating ghosts plays thousands of designs; run without -short")
	}
	cat, err := loadScenarios()
	if err != nil {
		t.Fatal(err)
	}
	byScenario := map[string][]Ghost{}
	var mu sync.Mutex
	// The group returns once every parallel subtest has finished.
	t.Run("generate", func(t *testing.T) {
		for _, s := range cat.All() {
			t.Run(s.ID, func(t *testing.T) {
				t.Parallel()
				g := generateGhosts(t, s)
				mu.Lock()
				byScenario[s.ID] = g
				mu.Unlock()
			})
		}
	})
	for _, f := range Formats() {
		var gf ghostFile
		for _, s := range cat.ByFormat(f) {
			gf.Ghosts = append(gf.Ghosts, byScenario[s.ID]...)
		}
		want, err := json.MarshalIndent(gf, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		want = append(want, '\n')
		path := filepath.Join("ghosts", string(f)+".json")
		if *update {
			if err := os.WriteFile(path, want, 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		got, err := files.ReadFile("ghosts/" + string(f) + ".json")
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(bytes.ReplaceAll(got, []byte("\r\n"), []byte("\n")), want) {
			t.Errorf("%s is stale: run go test arena/content -run SeedGhosts -update", path)
		}
	}
}

func TestSeedGhostsLoad(t *testing.T) {
	c := mustCatalog(t)
	for _, f := range Formats() {
		lo, hi := MaxGhostRating, MinGhostRating
		for _, g := range c.Ghosts() {
			if g.Format != f {
				continue
			}
			lo, hi = min(lo, g.Rating), max(hi, g.Rating)
		}
		// Ghosts must cover new players (1200) and stronger ones.
		if lo > 1100 || hi < 1500 {
			t.Errorf("%s ghosts span %d..%d, want from at most 1100 to at least 1500", f, lo, hi)
		}
	}
}

func TestGhostValidation(t *testing.T) {
	c := mustCatalog(t)
	g := c.Ghosts()[0]
	bad := map[string]func(*Ghost){
		"unknown scenario": func(g *Ghost) { g.Scenario = "nope" },
		"wrong format":     func(g *Ghost) { g.Format = otherFormat(g.Format) },
		"rating too high":  func(g *Ghost) { g.Rating = MaxGhostRating + 1 },
		"invalid design":   func(g *Ghost) { g.Design.Nodes = nil },
		"over budget": func(g *Ghost) {
			g.Design.Nodes = append(g.Design.Nodes, GhostNode{ID: "big", Kind: sim.KindNoSQLDB, Replicas: 10})
			g.Design.Edges = append(g.Design.Edges, GhostEdge{From: "client", To: "big"})
		},
	}
	for name, mutate := range bad {
		x := g
		x.Design.Nodes = append([]GhostNode(nil), g.Design.Nodes...)
		x.Design.Edges = append([]GhostEdge(nil), g.Design.Edges...)
		mutate(&x)
		if err := c.validGhost(x); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func otherFormat(f Format) Format {
	if f == Blitz {
		return QuickBuild
	}
	return Blitz
}
