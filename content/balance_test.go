package content

import (
	"os"
	"sort"
	"testing"

	"arena/engine/sim"
)

// The balance gate. Every scenario must:
//   - beat the bare design (one server, one database): it may not hold;
//   - be solvable: the best affordable design reaches gateSolved on average;
//   - reward skill: the best design beats the median affordable one by
//     gateSpread, so choices matter;
//   - leave room to choose: at least gateChoices affordable designs.
//
// It plays each scenario on gateSeeds seeds with the chaos that seed draws, so
// every chaos event in the pool is covered. Run with -v to see the numbers, or
// set ARENA_BALANCE=1 for the full report (best design per chaos event).
const (
	gateSeeds   = 12
	gateBareMax = 600
	gateSolved  = 800
	gateSpread  = 150
	gateChoices = 40
)

type scored struct {
	c    candidate
	mean int
	held int // seeds with no failure moment
}

func play(t *testing.T, s Scenario, c candidate, seeds int) scored {
	t.Helper()
	d := c.design()
	out := scored{c: c}
	for seed := uint64(1); seed <= uint64(seeds); seed++ {
		r, err := runSim(seed, s, d)
		if err != nil {
			t.Fatalf("%s: %s: %v", s.ID, c, err)
		}
		out.mean += r.Summary.Score
		if r.Failure == nil {
			out.held++
		}
	}
	out.mean /= seeds
	return out
}

func TestBalanceGate(t *testing.T) {
	if testing.Short() {
		t.Skip("the balance gate plays thousands of designs; run without -short")
	}
	cat := mustCatalog(t)
	all := cat.All()
	for _, sd := range cat.Showdowns() {
		all = append(all, sd.Scenarios...)
	}
	for _, s := range all {
		t.Run(s.ID, func(t *testing.T) {
			t.Parallel()
			fam := family(s.Format, s.Budget)
			if len(fam) < gateChoices {
				t.Fatalf("only %d designs fit the budget of %d, want at least %d", len(fam), s.Budget, gateChoices)
			}
			all := make([]scored, len(fam))
			for i, c := range fam {
				all[i] = play(t, s, c, gateSeeds)
			}
			sort.SliceStable(all, func(i, j int) bool { return all[i].mean > all[j].mean })
			best, median := all[0], all[len(all)/2]
			b := play(t, s, bare, gateSeeds)
			t.Logf("%d designs; bare %d (held %d/%d); median %d; best %d (held %d/%d): %s",
				len(all), b.mean, b.held, gateSeeds, median.mean, best.mean, best.held, gateSeeds, best.c)
			for _, a := range all[1:4] {
				t.Logf("  next: %d %s", a.mean, a.c)
			}
			if b.mean > gateBareMax || b.held == gateSeeds {
				t.Errorf("too easy: the bare design scores %d and holds %d/%d seeds (max %d, must fail at least once)",
					b.mean, b.held, gateSeeds, gateBareMax)
			}
			if best.mean < gateSolved {
				t.Errorf("too hard: the best design scores %d, want at least %d", best.mean, gateSolved)
			}
			if best.mean-median.mean < gateSpread {
				t.Errorf("flat: best %d is only %d above the median %d, want %d", best.mean, best.mean-median.mean, median.mean, gateSpread)
			}
			if os.Getenv("ARENA_BALANCE") != "" {
				reportByChaos(t, s, fam)
			}
		})
	}
}

// reportByChaos prints the best design against each event in the pool on its
// own. If one design wins against every event, the chaos does not change what
// a player should build.
func reportByChaos(t *testing.T, s Scenario, fam []candidate) {
	for _, k := range s.Chaos.Pool {
		one := s
		one.Chaos = Chaos{Pool: one.Chaos.Pool[:0:0], Count: 1}
		one.Chaos.Pool = append(one.Chaos.Pool, k)
		var best scored
		for _, c := range fam {
			if r := play(t, one, c, 6); r.mean > best.mean {
				best = r
			}
		}
		t.Logf("  vs %-20s best %4d %s", k, best.mean, best.c)
	}
}

func runSim(seed uint64, s Scenario, d sim.Design) (sim.Result, error) {
	return sim.Run(seed, s.Sim(seed), d)
}

func mustCatalog(t *testing.T) *Catalog {
	t.Helper()
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	return c
}
