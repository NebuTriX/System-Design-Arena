package content

import (
	"fmt"
	"sort"
	"strings"
	"testing"

	"arena/engine/sim"
)

// The variety gate. The balance gate checks each scenario on its own; this
// checks the set: the best design must change from puzzle to puzzle and every
// part must earn its place somewhere. A puzzle is one scenario on one seed.
// For each format it plays every scenario's gate family on varietySeeds seeds
// and looks at the winning design's shape: which parts it uses and how they
// are wired. Replica counts and resilience settings are tuning, not shape.
//
//   - no shape may win more than varietyMaxWinPct of the puzzles;
//   - every part must be in the winning design of at least varietyMinPartPct
//     of the puzzles and missing from at least as many (the app server is in
//     every design, and queues only exist in Blitz);
//   - the brief must predict the answer: CDNs win less where traffic is barely
//     cacheable than where it is; NoSQL keeps the writes less often where data
//     must be strongly consistent than where it need not be; and in Blitz a
//     queue wins more where writes are heavy than where they are rare.
//
// Run with -v for the full report: the winner and its close rivals per puzzle.
// docs/balance.md explains the tradeoffs behind these rules.
const (
	varietySeeds      = 8
	varietyMaxWinPct  = 35
	varietyMinPartPct = 10
	// Close rivals: shapes whose best version is within this many points.
	varietyNear = 20
)

func TestVarietyGate(t *testing.T) {
	if testing.Short() {
		t.Skip("the variety gate plays every design on every scenario; run without -short")
	}
	cat := mustCatalog(t)
	for _, f := range []Format{QuickBuild, Blitz} {
		t.Run(string(f), func(t *testing.T) {
			t.Parallel()
			checkVariety(t, f, cat.ByFormat(f))
		})
	}
}

type puzzle struct {
	scenario Scenario
	seed     uint64
	best     int
	shape    string
	near     []string // close rival shapes with their best scores, best first
}

func checkVariety(t *testing.T, f Format, scenarios []Scenario) {
	var all []puzzle
	for _, s := range scenarios {
		fam := family(f, s.Budget)
		for seed := uint64(1); seed <= varietySeeds; seed++ {
			p := solvePuzzle(t, s, seed, fam)
			all = append(all, p)
			t.Logf("%-14s seed %d best %4d %-30s close: %s", s.ID, seed, p.best, p.shape, strings.Join(p.near, ", "))
		}
	}
	n := len(all)
	wins := map[string]int{}
	for _, p := range all {
		wins[p.shape]++
	}
	shapes := make([]string, 0, len(wins))
	for sh := range wins {
		shapes = append(shapes, sh)
	}
	sort.Slice(shapes, func(i, j int) bool {
		return wins[shapes[i]] > wins[shapes[j]] || wins[shapes[i]] == wins[shapes[j]] && shapes[i] < shapes[j]
	})
	for _, sh := range shapes {
		t.Logf("wins %3d%%  %s", wins[sh]*100/n, sh)
	}
	if top := shapes[0]; wins[top]*100 > varietyMaxWinPct*n {
		t.Errorf("one design dominates: %q wins %d%% of %d puzzles (max %d%%)", top, wins[top]*100/n, n, varietyMaxWinPct)
	}

	parts := []string{"cdn", "lb", "cache", "sql", "nosql"}
	if f == Blitz {
		parts = append(parts, "queue")
	}
	var line []string
	for _, part := range parts {
		in := count(all, func(p puzzle) bool { return hasPart(p.shape, part) })
		line = append(line, fmt.Sprintf("%s %d%%", part, in*100/n))
		switch {
		case in*100 < varietyMinPartPct*n:
			t.Errorf("%s is almost never worth it: in %d%% of winning designs (min %d%%)", part, in*100/n, varietyMinPartPct)
		case (n-in)*100 < varietyMinPartPct*n:
			t.Errorf("%s is almost always worth it: in %d%% of winning designs (max %d%%)", part, in*100/n, 100-varietyMinPartPct)
		}
	}
	t.Logf("part in the winning design: %s", strings.Join(line, " · "))

	// The brief must predict the answer.
	lowCache := func(p puzzle) bool { return p.scenario.Sim(0).HitPct(sim.KindCDN) <= 20 }
	highCache := func(p puzzle) bool { return p.scenario.Sim(0).HitPct(sim.KindCDN) >= 50 }
	if lo, hi := share(all, lowCache, "cdn"), share(all, highCache, "cdn"); lo >= 0 && hi >= 0 {
		t.Logf("CDN wins %d%% where traffic is barely cacheable, %d%% where it is", lo, hi)
		if lo >= hi {
			t.Errorf("CDNs win as often on barely cacheable traffic (%d%%) as on cacheable traffic (%d%%)", lo, hi)
		}
	}
	// NoSQL cannot keep money right, so where data must be consistent the
	// writes belong in SQL.
	strong := func(p puzzle) bool { return p.scenario.Traffic.StrongConsistency }
	loose := func(p puzzle) bool { return !p.scenario.Traffic.StrongConsistency }
	if s, l := share(all, strong, nosqlTakesWrites), share(all, loose, nosqlTakesWrites); s >= 0 && l >= 0 {
		t.Logf("NoSQL keeps the writes in %d%% of strongly consistent winners, %d%% of the rest", s, l)
		if s >= l {
			t.Errorf("NoSQL keeping the writes wins as often where data must be consistent (%d%%) as elsewhere (%d%%)", s, l)
		}
	}
	// A queue earns its place by spreading writes out.
	if f == Blitz {
		writeHeavy := func(p puzzle) bool { return p.scenario.Traffic.WritePct >= 40 }
		readHeavy := func(p puzzle) bool { return p.scenario.Traffic.WritePct <= 15 }
		if w, r := share(all, writeHeavy, "queue"), share(all, readHeavy, "queue"); w >= 0 && r >= 0 {
			t.Logf("a queue is in %d%% of write-heavy winners, %d%% of read-heavy ones", w, r)
			if w <= r {
				t.Errorf("a queue wins no more with heavy writes (%d%%) than with few (%d%%)", w, r)
			}
		}
	}

	near := make([]int, n)
	for i, p := range all {
		near[i] = len(p.near)
	}
	sort.Ints(near)
	t.Logf("close rival shapes (within %d points): median %d, max %d", varietyNear, near[n/2], near[n-1])
}

// solvePuzzle plays every design of the family on one seed and groups the
// scores by shape.
func solvePuzzle(t *testing.T, s Scenario, seed uint64, fam []candidate) puzzle {
	t.Helper()
	sc := s.Sim(seed)
	bestOf := map[string]int{}
	p := puzzle{scenario: s, seed: seed, best: -1}
	for _, c := range fam {
		d := c.design()
		r, err := sim.Run(seed, sc, d)
		if err != nil {
			t.Fatalf("%s seed %d: %s: %v", s.ID, seed, c, err)
		}
		sh := shapeOf(d)
		if v, ok := bestOf[sh]; !ok || r.Summary.Score > v {
			bestOf[sh] = r.Summary.Score
		}
		if r.Summary.Score > p.best {
			p.best, p.shape = r.Summary.Score, sh
		}
	}
	var near []string
	for sh, v := range bestOf {
		if v >= p.best-varietyNear {
			near = append(near, sh)
		}
	}
	sort.Slice(near, func(i, j int) bool {
		return bestOf[near[i]] > bestOf[near[j]] || bestOf[near[i]] == bestOf[near[j]] && near[i] < near[j]
	})
	for i, sh := range near {
		near[i] = fmt.Sprintf("%s (%d)", sh, bestOf[sh])
	}
	p.near = near
	return p
}

// shapeOf names the parts a design uses, in path order, with a count when
// there is more than one node of a kind (two databases side by side).
func shapeOf(d sim.Design) string {
	count := map[sim.Kind]int{}
	for _, n := range d.Nodes {
		count[n.Kind]++
	}
	var parts []string
	for _, k := range []sim.Kind{sim.KindCDN, sim.KindLoadBalancer, sim.KindAppServer, sim.KindCache, sim.KindSQLDB, sim.KindNoSQLDB, sim.KindQueue} {
		switch c := count[k]; {
		case c == 1:
			parts = append(parts, shortKind[k])
		case c > 1:
			parts = append(parts, fmt.Sprintf("%s×%d", shortKind[k], c))
		}
	}
	return strings.Join(parts, " ")
}

var shortKind = map[sim.Kind]string{
	sim.KindCDN: "cdn", sim.KindLoadBalancer: "lb", sim.KindAppServer: "app", sim.KindCache: "cache",
	sim.KindSQLDB: "sql", sim.KindNoSQLDB: "nosql", sim.KindQueue: "queue",
}

// nosqlTakesWrites is a pseudo part for share: the writes end up in NoSQL,
// because there is no SQL database beside it to store them.
const nosqlTakesWrites = "nosql-takes-writes"

func hasPart(shape, part string) bool {
	if part == nosqlTakesWrites {
		return hasPart(shape, "nosql") && !hasPart(shape, "sql")
	}
	for _, f := range strings.Fields(shape) {
		if strings.Split(f, "×")[0] == part {
			return true
		}
	}
	return false
}

func count(all []puzzle, keep func(puzzle) bool) int {
	n := 0
	for _, p := range all {
		if keep(p) {
			n++
		}
	}
	return n
}

// share is the percentage of the puzzles matching where that the winner uses
// part, or -1 when no puzzle matches.
func share(all []puzzle, where func(puzzle) bool, part string) int {
	n := count(all, where)
	if n == 0 {
		return -1
	}
	return count(all, func(p puzzle) bool { return where(p) && hasPart(p.shape, part) }) * 100 / n
}
