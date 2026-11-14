package sim

import (
	"fmt"
	"os"
	"sort"
	"testing"
)

// slotDesign mirrors the Quick Build slot builder (apps/mobile/src/lib/design.ts).
type slotDesign struct {
	cdn, lb bool
	app     int
	cache   bool
	nosql   bool
	dbRep   int
	res     Resilience
}

func (s slotDesign) design() Design {
	nodes := []Node{{ID: "client", Kind: KindClient, Replicas: 1}}
	if s.cdn {
		nodes = append(nodes, Node{ID: "cdn", Kind: KindCDN, Replicas: 1})
	}
	if s.lb {
		nodes = append(nodes, Node{ID: "lb", Kind: KindLoadBalancer, Replicas: 1})
	}
	nodes = append(nodes, Node{ID: "app", Kind: KindAppServer, Replicas: s.app})
	if s.cache {
		nodes = append(nodes, Node{ID: "cache", Kind: KindCache, Replicas: 1})
	}
	db := KindSQLDB
	if s.nosql {
		db = KindNoSQLDB
	}
	nodes = append(nodes, Node{ID: "db", Kind: db, Replicas: s.dbRep})
	edges := make([]Edge, 0, len(nodes)-1)
	for i := 1; i < len(nodes); i++ {
		edges = append(edges, Edge{From: nodes[i-1].ID, To: nodes[i].ID})
	}
	return Design{Nodes: nodes, Edges: edges, Resilience: s.res}
}

func allSlotDesigns() []slotDesign {
	var out []slotDesign
	for _, cdn := range []bool{false, true} {
		for _, lb := range []bool{false, true} {
			for app := 1; app <= 6; app++ {
				for _, cache := range []bool{false, true} {
					for _, nosql := range []bool{false, true} {
						for rep := 1; rep <= 3; rep++ {
							for r := 0; r < 8; r++ {
								out = append(out, slotDesign{cdn, lb, app, cache, nosql, rep,
									Resilience{Failover: r&1 != 0, RetryBackoff: r&2 != 0, CircuitBreaker: r&4 != 0}})
							}
						}
					}
				}
			}
		}
	}
	return out
}

// qbScenario holds the traffic, write share and budget of the first Quick
// Build scenario, content/quick-build/launch-day.json. The engine's sweeps tune
// the rules against it; each scenario's own balance is checked by the gate in
// content/.
//
// ARENA_QB="base,peak,write,budget" overrides the numbers while tuning.
func qbScenario() Scenario {
	s := Scenario{Ticks: 60, BaseRPS: 300, PeakRPS: 1000, JitterPct: 8, WritePct: 15, Budget: 22}
	if v := os.Getenv("ARENA_QB"); v != "" {
		_, _ = fmt.Sscanf(v, "%d,%d,%d,%d", &s.BaseRPS, &s.PeakRPS, &s.WritePct, &s.Budget)
	}
	return s
}

// affordable returns the slot designs that fit the Quick Build budget.
func affordable() []slotDesign {
	var out []slotDesign
	for _, sd := range allSlotDesigns() {
		if Cost(sd.design()) <= qbScenario().Budget {
			out = append(out, sd)
		}
	}
	return out
}

// quickBuild mirrors launch-day's chaos draw (content.Scenario.Sim) with the
// full pool.
func quickBuild(seed uint64) Scenario {
	kinds := ChaosKinds()
	count := uint64(len(kinds))
	start := seed % count
	stride := uint64(1)
	if (seed/count)%2 == 1 {
		stride = count - 1
	}
	s := qbScenario()
	for i := uint64(0); i < 2; i++ {
		s.Chaos = append(s.Chaos, kinds[(start+i*stride)%count])
	}
	return s
}

// TestBalanceByChaos prints, for each chaos event on its own, how much each
// feature moves the mean score. A good event has at least one clear counter.
func TestBalanceByChaos(t *testing.T) {
	if os.Getenv("ARENA_BALANCE") == "" {
		t.Skip("set ARENA_BALANCE=1 to print the balance sweep")
	}
	designs := affordable()
	type feat struct {
		name string
		on   func(slotDesign) bool
	}
	feats := []feat{
		{"cdn", func(s slotDesign) bool { return s.cdn }},
		{"lb", func(s slotDesign) bool { return s.lb }},
		{"app>=3", func(s slotDesign) bool { return s.app >= 3 }},
		{"cache", func(s slotDesign) bool { return s.cache }},
		{"nosql", func(s slotDesign) bool { return s.nosql }},
		{"dbRep>=2", func(s slotDesign) bool { return s.dbRep >= 2 }},
		{"failover", func(s slotDesign) bool { return s.res.Failover }},
		{"retry", func(s slotDesign) bool { return s.res.RetryBackoff }},
		{"breaker", func(s slotDesign) bool { return s.res.CircuitBreaker }},
	}
	for _, k := range ChaosKinds() {
		sc := qbScenario()
		sc.Chaos = []ChaosKind{k}
		means := make([]int, len(designs))
		total := 0
		for i, sd := range designs {
			d := sd.design()
			sum := 0
			for s := uint64(1); s <= 12; s++ {
				r, err := Run(s, sc, d)
				if err != nil {
					t.Fatal(err)
				}
				sum += r.Summary.Score
			}
			means[i] = sum / 12
			total += means[i]
		}
		fmt.Printf("%-20s overall %4d |", k, total/len(designs))
		for _, f := range feats {
			var on, off, non, noff int
			for i, sd := range designs {
				if f.on(sd) {
					on += means[i]
					non++
				} else {
					off += means[i]
					noff++
				}
			}
			fmt.Printf(" %s %+d", f.name, on/non-off/noff)
		}
		fmt.Println()
	}
}

// TestBalancePaired answers "if I add X to a decent design and can afford it,
// does it help against this chaos?" Each cell is the mean score change over all
// decent designs (base mean >= 450 on that event) where the toggle is allowed.
func TestBalancePaired(t *testing.T) {
	if os.Getenv("ARENA_BALANCE") == "" {
		t.Skip("set ARENA_BALANCE=1 to print the balance sweep")
	}
	type toggle struct {
		name  string
		apply func(slotDesign) (slotDesign, bool)
	}
	toggles := []toggle{
		{"+cdn", func(s slotDesign) (slotDesign, bool) { o := s; o.cdn = true; return o, !s.cdn }},
		{"+lb", func(s slotDesign) (slotDesign, bool) { o := s; o.lb = true; return o, !s.lb }},
		{"+cache", func(s slotDesign) (slotDesign, bool) { o := s; o.cache = true; return o, !s.cache }},
		{"nosql", func(s slotDesign) (slotDesign, bool) { o := s; o.nosql = true; return o, !s.nosql }},
		{"+app", func(s slotDesign) (slotDesign, bool) { o := s; o.app++; return o, s.app < 6 }},
		{"+dbRep", func(s slotDesign) (slotDesign, bool) { o := s; o.dbRep++; return o, s.dbRep < 3 }},
		{"+failov", func(s slotDesign) (slotDesign, bool) { o := s; o.res.Failover = true; return o, !s.res.Failover }},
		{"+retry", func(s slotDesign) (slotDesign, bool) {
			o := s
			o.res.RetryBackoff = true
			return o, !s.res.RetryBackoff
		}},
		{"+breaker", func(s slotDesign) (slotDesign, bool) {
			o := s
			o.res.CircuitBreaker = true
			return o, !s.res.CircuitBreaker
		}},
	}
	designs := affordable()
	for _, k := range ChaosKinds() {
		sc := qbScenario()
		sc.Chaos = []ChaosKind{k}
		mean := func(sd slotDesign) int {
			sum := 0
			for s := uint64(1); s <= 12; s++ {
				r, err := Run(s, sc, sd.design())
				if err != nil {
					t.Fatal(err)
				}
				sum += r.Summary.Score
			}
			return sum / 12
		}
		base := map[slotDesign]int{}
		for _, sd := range designs {
			base[sd] = mean(sd)
		}
		fmt.Printf("%-19s", k)
		for _, tg := range toggles {
			var delta, n int
			for _, sd := range designs {
				if base[sd] < 450 {
					continue
				}
				o, ok := tg.apply(sd)
				if !ok {
					continue
				}
				ob, affordable := base[o]
				if !affordable {
					continue
				}
				delta += ob - base[sd]
				n++
			}
			if n == 0 {
				fmt.Printf(" %s n/a", tg.name)
				continue
			}
			fmt.Printf(" %s %+d", tg.name, delta/n)
		}
		fmt.Println()
	}
}

// TestBalanceBest prints the best affordable design for each chaos event. If
// every event has the same winner, the choices do not matter.
func TestBalanceBest(t *testing.T) {
	if os.Getenv("ARENA_BALANCE") == "" {
		t.Skip("set ARENA_BALANCE=1 to print the balance sweep")
	}
	designs := affordable()
	for _, k := range ChaosKinds() {
		sc := qbScenario()
		sc.Chaos = []ChaosKind{k}
		type scored struct {
			sd   slotDesign
			mean int
		}
		var all []scored
		for _, sd := range designs {
			sum := 0
			for s := uint64(1); s <= 12; s++ {
				r, err := Run(s, sc, sd.design())
				if err != nil {
					t.Fatal(err)
				}
				sum += r.Summary.Score
			}
			all = append(all, scored{sd, sum / 12})
		}
		sort.SliceStable(all, func(i, j int) bool { return all[i].mean > all[j].mean })
		fmt.Printf("%s\n", k)
		for _, a := range all[:3] {
			s := a.sd
			fmt.Printf("   %4d cost %2d  cdn=%v lb=%v app=%d cache=%v nosql=%v dbRep=%d fo=%v retry=%v brk=%v\n",
				a.mean, Cost(s.design()), s.cdn, s.lb, s.app, s.cache, s.nosql, s.dbRep,
				s.res.Failover, s.res.RetryBackoff, s.res.CircuitBreaker)
		}
	}
}

// TestBalanceSweep prints how scores spread over every slot design. Run with
// ARENA_BALANCE=1 go test arena/engine/sim -run BalanceSweep -v
func TestBalanceSweep(t *testing.T) {
	if os.Getenv("ARENA_BALANCE") == "" {
		t.Skip("set ARENA_BALANCE=1 to print the balance sweep")
	}
	designs := affordable()
	const seeds = 40
	type row struct {
		d     slotDesign
		mean  int
		worst int
		held  int // seeds with no failure moment
	}
	rows := make([]row, 0, len(designs))
	hist := make([]int, 11)
	for _, sd := range designs {
		d := sd.design()
		sum, worst, held := 0, 1000, 0
		for s := uint64(1); s <= seeds; s++ {
			r, err := Run(s, quickBuild(s), d)
			if err != nil {
				t.Fatal(err)
			}
			sum += r.Summary.Score
			worst = min(worst, r.Summary.Score)
			if r.Failure == nil {
				held++
			}
		}
		mean := sum / seeds
		rows = append(rows, row{sd, mean, worst, held})
		hist[min(mean/100, 10)]++
	}
	fmt.Println("mean score histogram (per 100):")
	for i, n := range hist {
		fmt.Printf("  %4d+ %5d designs\n", i*100, n)
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].mean < rows[j].mean })
	perfect, allHeld := 0, 0
	for _, r := range rows {
		if r.mean >= 990 {
			perfect++
		}
		if r.held == seeds {
			allHeld++
		}
	}
	fmt.Printf("designs: %d, mean>=990: %d, never failed on any seed: %d\n", len(rows), perfect, allHeld)

	feature := func(name string, pick func(slotDesign) string) {
		agg := map[string][2]int{}
		var keys []string
		for _, r := range rows {
			k := pick(r.d)
			a, ok := agg[k]
			if !ok {
				keys = append(keys, k)
			}
			a[0] += r.mean
			a[1]++
			agg[k] = a
		}
		sort.Strings(keys)
		fmt.Printf("%s:", name)
		for _, k := range keys {
			fmt.Printf("  %s=%d", k, agg[k][0]/agg[k][1])
		}
		fmt.Println()
	}
	b := func(v bool) string {
		if v {
			return "on"
		}
		return "off"
	}
	feature("cdn", func(s slotDesign) string { return b(s.cdn) })
	feature("lb", func(s slotDesign) string { return b(s.lb) })
	feature("app", func(s slotDesign) string { return fmt.Sprint(s.app) })
	feature("cache", func(s slotDesign) string { return b(s.cache) })
	feature("nosql", func(s slotDesign) string { return b(s.nosql) })
	feature("dbRep", func(s slotDesign) string { return fmt.Sprint(s.dbRep) })
	feature("failover", func(s slotDesign) string { return b(s.res.Failover) })
	feature("retry", func(s slotDesign) string { return b(s.res.RetryBackoff) })
	feature("breaker", func(s slotDesign) string { return b(s.res.CircuitBreaker) })

	show := func(title string, rs []row) {
		fmt.Println(title)
		for _, r := range rs {
			fmt.Printf("  mean %4d worst %4d held %2d/%d  %+v\n", r.mean, r.worst, r.held, seeds, r.d)
		}
	}
	show("lowest 5:", rows[:5])
	show("highest 5:", rows[len(rows)-5:])
}
