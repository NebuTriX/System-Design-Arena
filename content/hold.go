package content

// Hold the Line is the daily Reddit game (apps/reddit): each UTC day everyone
// builds a Quick Build design for the same scenario and seed. This file lays
// out the calendar. For every day it scores the whole Quick Build design space
// (every slot combination the budget allows), so the day ships with its par
// (the best possible score) and is checked for balance before anyone plays.
//
// The calendar is generated into reddit/days.json by
//
//	go test arena/content -run TestHoldCalendar -update-hold
//
// and the Devvit server only reads that file.

import (
	"encoding/json"
	"fmt"
	"sort"
	"time"

	"arena/engine/sim"
	"arena/engine/sim/wire"
)

// Calendar settings. Day 1 is HoldFirstDate; days turn over at 00:00 UTC.
const (
	HoldFirstDate = "2026-11-27"
	HoldDays      = 45
	// Seeds tried per day before giving up on a scenario for that day.
	holdSeedTries = 64
)

// Balance rules for one day, on its fixed seed (stricter than nothing, looser
// than the many-seed format gate, since a day is a single puzzle):
//   - the bare design (one server, one SQL database) must not hold, or score
//     at most holdBareMax;
//   - par must reach holdParMin, so a great design feels great;
//   - par must beat the median affordable design by holdSpreadMin, so skill
//     shows;
//   - at least holdAtParMin designs must reach par minus holdNearPar, so there
//     is more than one way to win;
//   - at least holdHeldMin designs, par among them, must hold to the end, so
//     "it held" is always within reach.
const (
	holdBareMax   = 600
	holdParMin    = 800
	holdSpreadMin = 150
	holdNearPar   = 30
	holdAtParMin  = 3
	holdHeldMin   = 3
)

// Quick Build limits; they mirror packages/core/src/slots.ts.
const (
	slotsMaxApp = 6
	slotsMaxDB  = 3
)

// HoldSlots is one Quick Build design: the same slots as @arena/core's Slots.
type HoldSlots struct {
	CDN            bool   `json:"cdn"`
	LB             bool   `json:"lb"`
	AppReplicas    int    `json:"appReplicas"`
	Cache          bool   `json:"cache"`
	DB             string `json:"db"` // "sql" or "nosql"
	DBReplicas     int    `json:"dbReplicas"`
	Failover       bool   `json:"failover"`
	RetryBackoff   bool   `json:"retryBackoff"`
	CircuitBreaker bool   `json:"circuitBreaker"`
}

// Design builds the chain client -> [cdn] -> [lb] -> app -> [cache] -> db with
// the same node IDs and order as buildDesign in packages/core/src/slots.ts.
func (s HoldSlots) Design() sim.Design {
	nodes := []sim.Node{{ID: "client", Kind: sim.KindClient, Replicas: 1}}
	if s.CDN {
		nodes = append(nodes, sim.Node{ID: "cdn", Kind: sim.KindCDN, Replicas: 1})
	}
	if s.LB {
		nodes = append(nodes, sim.Node{ID: "lb", Kind: sim.KindLoadBalancer, Replicas: 1})
	}
	nodes = append(nodes, sim.Node{ID: "app", Kind: sim.KindAppServer, Replicas: s.AppReplicas})
	if s.Cache {
		nodes = append(nodes, sim.Node{ID: "cache", Kind: sim.KindCache, Replicas: 1})
	}
	db := sim.KindSQLDB
	if s.DB == "nosql" {
		db = sim.KindNoSQLDB
	}
	nodes = append(nodes, sim.Node{ID: "db", Kind: db, Replicas: s.DBReplicas})
	edges := make([]sim.Edge, 0, len(nodes)-1)
	for i := 1; i < len(nodes); i++ {
		edges = append(edges, sim.Edge{From: nodes[i-1].ID, To: nodes[i].ID})
	}
	return sim.Design{Nodes: nodes, Edges: edges, Resilience: sim.Resilience{
		Failover: s.Failover, RetryBackoff: s.RetryBackoff, CircuitBreaker: s.CircuitBreaker,
	}}
}

// AllSlots lists every Quick Build design in a fixed order.
func AllSlots() []HoldSlots {
	var out []HoldSlots
	bools := []bool{false, true}
	for _, cdn := range bools {
		for _, lb := range bools {
			for app := 1; app <= slotsMaxApp; app++ {
				for _, cache := range bools {
					for _, db := range []string{"sql", "nosql"} {
						for rep := 1; rep <= slotsMaxDB; rep++ {
							for _, fo := range bools {
								for _, rb := range bools {
									for _, cb := range bools {
										out = append(out, HoldSlots{cdn, lb, app, cache, db, rep, fo, rb, cb})
									}
								}
							}
						}
					}
				}
			}
		}
	}
	return out
}

// HoldDay is one entry of reddit/days.json.
type HoldDay struct {
	Number int    `json:"number"`
	Date   string `json:"date"`
	// The authored scenario this day plays (quick-build/<id>.json).
	ScenarioID string `json:"scenarioId"`
	Title      string `json:"title"`
	Brief      string `json:"brief"`
	Tier       Tier   `json:"tier"`
	// Seed is secret until the day is over; the server never sends it.
	Seed string `json:"seed"`
	// arena.v1.Scenario in proto JSON, chaos already drawn for the seed.
	Scenario json.RawMessage `json:"scenario"`
	// Best score any affordable design reaches, and one design that does.
	Par       int             `json:"par"`
	ParDesign json.RawMessage `json:"parDesign"`
	ParSlots  HoldSlots       `json:"parSlots"`
	// For tuning and the post-day reveal.
	Median     int `json:"median"`
	Bare       int `json:"bare"`
	Affordable int `json:"affordable"`
	NearPar    int `json:"nearPar"`
	// Affordable designs that hold to the end.
	Held int `json:"held"`
	// Every affordable design's score, bucketed by 100 (0-99 ... 900-1000).
	Spread [10]int `json:"spread"`
}

type scoredSlots struct {
	slots HoldSlots
	score int
	held  bool
}

// sweep scores every affordable Quick Build design on one scenario and seed,
// best first; ties keep AllSlots order, so the result is stable.
func sweep(sc sim.Scenario, seed uint64) ([]scoredSlots, error) {
	var out []scoredSlots
	for _, s := range AllSlots() {
		d := s.Design()
		if sc.Budget > 0 && sim.Cost(d) > sc.Budget {
			continue
		}
		r, err := sim.Run(seed, sc, d)
		if err != nil {
			return nil, err
		}
		out = append(out, scoredSlots{s, r.Summary.Score, r.Failure == nil})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].score > out[j].score })
	return out, nil
}

var bareSlots = HoldSlots{AppReplicas: 1, DB: "sql", DBReplicas: 1}

// holdDay builds and checks the day on one seed. ok is false when the day
// breaks a balance rule; why says which.
func holdDay(sc Scenario, seed uint64) (HoldDay, bool, string, error) {
	simSc := sc.Sim(seed)
	all, err := sweep(simSc, seed)
	if err != nil {
		return HoldDay{}, false, "", err
	}
	if len(all) == 0 {
		return HoldDay{}, false, "no affordable design", nil
	}
	bare, err := sim.Run(seed, simSc, bareSlots.Design())
	if err != nil {
		return HoldDay{}, false, "", err
	}
	par, median := all[0], all[len(all)/2]
	near, held := 0, 0
	var spread [10]int
	for _, s := range all {
		if s.score >= par.score-holdNearPar {
			near++
		}
		if s.held {
			held++
		}
		b := s.score / 100
		if b > 9 {
			b = 9
		}
		spread[b]++
	}
	sj, err := wire.MarshalScenario(simSc)
	if err != nil {
		return HoldDay{}, false, "", err
	}
	dj, err := wire.MarshalDesign(par.slots.Design())
	if err != nil {
		return HoldDay{}, false, "", err
	}
	day := HoldDay{
		ScenarioID: sc.ID, Title: sc.Title, Brief: sc.Brief, Tier: sc.Tier,
		Seed: fmt.Sprint(seed), Scenario: sj,
		Par: par.score, ParDesign: dj, ParSlots: par.slots,
		Median: median.score, Bare: bare.Summary.Score, Affordable: len(all), NearPar: near, Held: held, Spread: spread,
	}
	switch {
	case bare.Failure == nil && bare.Summary.Score > holdBareMax:
		return day, false, fmt.Sprintf("bare design holds with %d", bare.Summary.Score), nil
	case par.score < holdParMin:
		return day, false, fmt.Sprintf("par %d below %d", par.score, holdParMin), nil
	case par.score-median.score < holdSpreadMin:
		return day, false, fmt.Sprintf("par %d only %d above median %d", par.score, par.score-median.score, median.score), nil
	case near < holdAtParMin:
		return day, false, fmt.Sprintf("only %d designs near par", near), nil
	case !par.held:
		return day, false, fmt.Sprintf("par %d goes down", par.score), nil
	case held < holdHeldMin:
		return day, false, fmt.Sprintf("only %d designs hold", held), nil
	}
	return day, true, "", nil
}

// holdSeed is the n-th seed tried for a day: mixed so neighbouring days and
// tries share nothing.
func holdSeed(number, try int) uint64 {
	return mix(uint64(number)<<16 | uint64(try) | 0x484f4c44<<32) // "HOLD"
}

// HoldCalendar lays out days 1..n. Scenarios rotate in catalog order so no
// scenario repeats on consecutive days; each day takes the first seed whose
// draw passes the balance rules.
func (c *Catalog) HoldCalendar(n int) ([]HoldDay, error) {
	first, err := time.Parse("2006-01-02", HoldFirstDate)
	if err != nil {
		return nil, err
	}
	pool := c.ByFormat(QuickBuild)
	out := make([]HoldDay, 0, n)
	for number := 1; number <= n; number++ {
		sc := pool[(number-1)%len(pool)]
		var reasons []string
		found := false
		for try := 0; try < holdSeedTries && !found; try++ {
			day, ok, why, err := holdDay(sc, holdSeed(number, try))
			if err != nil {
				return nil, fmt.Errorf("day %d (%s): %w", number, sc.ID, err)
			}
			if !ok {
				if len(reasons) < 3 {
					reasons = append(reasons, why)
				}
				continue
			}
			day.Number = number
			day.Date = first.AddDate(0, 0, number-1).Format("2006-01-02")
			out = append(out, day)
			found = true
		}
		if !found {
			return nil, fmt.Errorf("day %d (%s): no seed in %d passes the balance rules, e.g. %v", number, sc.ID, holdSeedTries, reasons)
		}
	}
	return out, nil
}
