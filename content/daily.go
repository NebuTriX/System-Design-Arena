package content

import (
	"fmt"
	"strings"
	"time"

	"arena/engine/sim"
)

// Puzzle is one Daily Outage, a file in daily-outage/. The player sees a
// design suffer an outage and must say where it started and what caused it,
// then make one change that would have held. The design, traffic and seed fix
// the outage completely; the simulator decides the answer (see Answer), and
// Validate checks that it matches what the author wrote.
type Puzzle struct {
	ID string `json:"id"`
	// Order in the rotation, 1..N with no gaps.
	Number int `json:"number"`
	// The incident's title, as a pager would show it.
	Title string `json:"title"`
	// What was seen, never what caused it.
	Brief   string        `json:"brief"`
	Tier    Tier          `json:"tier"`
	Traffic Traffic       `json:"traffic"`
	Budget  int           `json:"budget"`
	Chaos   sim.ChaosKind `json:"chaos"`
	// Fixes when the event hits and which part it hits.
	Seed   uint64      `json:"seed"`
	Design GhostDesign `json:"design"`
	// The four causes the player chooses from, one of them Chaos.
	Causes []sim.ChaosKind `json:"causes"`
	// The answer, which must agree with the simulator.
	Answer Answer `json:"answer"`
	// Shown after answering: what happened. Never the fix, which is the next step.
	Explain string `json:"explain"`
	// Shown after the fix is tried: why the moves that hold work.
	FixNote string `json:"fix_note"`
	// For authors: why the seed and design make a fair puzzle.
	Notes string `json:"notes"`
}

// Answer is where an outage started and what caused it.
type Answer struct {
	Part  string        `json:"part"`
	Cause sim.ChaosKind `json:"cause"`
}

// Limits on puzzle files.
const (
	CauseChoices  = 4
	MaxExplainLen = 500
	// Of the moves that fit the budget, at most this share may fix the outage,
	// so choosing the fix is a real decision.
	maxFixingPct = 50
)

// Sim is the scenario the puzzle runs: its traffic, budget and one event.
func (p Puzzle) Sim() sim.Scenario {
	return sim.Scenario{
		Ticks: p.Traffic.Ticks, BaseRPS: p.Traffic.BaseRPS, PeakRPS: p.Traffic.PeakRPS,
		JitterPct: p.Traffic.JitterPct, WritePct: p.Traffic.WritePct, Shape: p.Traffic.SimShape(),
		CDNHitPct: p.Traffic.CDNHitPct, CacheHitPct: p.Traffic.CacheHitPct,
		StrongConsistency: p.Traffic.StrongConsistency,
		Budget:            p.Budget, Chaos: []sim.ChaosKind{p.Chaos},
	}
}

// Outage runs the puzzle's design on its seed.
func (p Puzzle) Outage() (sim.Result, error) {
	return sim.Run(p.Seed, p.Sim(), p.Design.Sim())
}

// Try runs the puzzle's design with one move made.
func (p Puzzle) Try(m Move) (sim.Design, sim.Result, error) {
	d, err := Apply(p.Design.Sim(), m)
	if err != nil {
		return sim.Design{}, sim.Result{}, err
	}
	if cost := sim.Cost(d); cost > p.Budget {
		return sim.Design{}, sim.Result{}, fmt.Errorf("move %q costs %d, over the budget of %d", m.ID, cost, p.Budget)
	}
	r, err := sim.Run(p.Seed, p.Sim(), d)
	return d, r, err
}

// AnswerOf reads the answer from an outage: the cause is the event, and the
// part is the one it hit, or for an event with no single target (a traffic
// spike) the part that failed.
func AnswerOf(r sim.Result) Answer {
	var a Answer
	if len(r.Events) > 0 {
		a.Cause = r.Events[0].Kind
		a.Part = r.Events[0].TargetID
	}
	if a.Part == "" && r.Failure != nil {
		a.Part = r.Failure.NodeID
	}
	return a
}

// Held reports whether a run never failed.
func Held(r sim.Result) bool { return r.Failure == nil }

// Validate checks the file's rules and that the simulator agrees with it: the
// design holds without the event and fails with it, the answer is what the
// simulator says, and some moves that fit the budget fix it but not most.
func (p Puzzle) Validate() error {
	switch {
	case p.ID == "" || strings.Trim(p.ID, "abcdefghijklmnopqrstuvwxyz0123456789-") != "":
		return fmt.Errorf("id %q must be lowercase letters, digits and dashes", p.ID)
	case p.Number < 1:
		return fmt.Errorf("number must be 1 or more")
	case p.Title == "" || len(p.Title) > MaxTitleLen:
		return fmt.Errorf("title must be 1..%d characters", MaxTitleLen)
	case p.Brief == "" || len(p.Brief) > MaxBriefLen:
		return fmt.Errorf("brief must be 1..%d characters", MaxBriefLen)
	case p.Explain == "" || len(p.Explain) > MaxExplainLen:
		return fmt.Errorf("explain must be 1..%d characters", MaxExplainLen)
	case p.FixNote == "" || len(p.FixNote) > MaxExplainLen:
		return fmt.Errorf("fix_note must be 1..%d characters", MaxExplainLen)
	case p.Tier != Easy && p.Tier != Medium && p.Tier != Hard:
		return fmt.Errorf("tier %q must be easy, medium or hard", p.Tier)
	case p.Notes == "":
		return fmt.Errorf("notes are required: say why the puzzle is fair")
	case p.Traffic.Shape == "":
		return fmt.Errorf("traffic shape is required: ramp, wave, burst or plateau")
	case p.Traffic.Ticks > MaxTicks:
		return fmt.Errorf("ticks %d over the limit of %d", p.Traffic.Ticks, MaxTicks)
	case p.Traffic.PeakRPS < p.Traffic.BaseRPS:
		return fmt.Errorf("peak_rps %d is below base_rps %d", p.Traffic.PeakRPS, p.Traffic.BaseRPS)
	case p.Budget <= 0:
		return fmt.Errorf("budget must be set")
	case len(p.Causes) != CauseChoices:
		return fmt.Errorf("give exactly %d causes to choose from", CauseChoices)
	}
	seen := map[sim.ChaosKind]bool{}
	for _, k := range p.Causes {
		if seen[k] {
			return fmt.Errorf("cause %q is listed twice", k)
		}
		seen[k] = true
	}
	if !seen[p.Chaos] {
		return fmt.Errorf("the causes must include the real one, %q", p.Chaos)
	}
	sc := p.Sim()
	sc.Chaos = p.Causes
	if err := sc.Validate(); err != nil {
		return err
	}
	d := p.Design.Sim()
	if err := d.Validate(); err != nil {
		return err
	}
	if cost := sim.Cost(d); cost > p.Budget {
		return fmt.Errorf("design costs %d, over the budget of %d", cost, p.Budget)
	}

	calm := p.Sim()
	calm.Chaos = nil
	r, err := sim.Run(p.Seed, calm, d)
	if err != nil {
		return err
	}
	if !Held(r) {
		return fmt.Errorf("design fails without the event (tick %d, %s): the outage must come from %q", r.Failure.Tick, r.Failure.NodeID, p.Chaos)
	}
	out, err := p.Outage()
	if err != nil {
		return err
	}
	if Held(out) {
		return fmt.Errorf("design holds through the event on seed %d: there is no outage", p.Seed)
	}
	if got := AnswerOf(out); got != p.Answer {
		return fmt.Errorf("answer is %+v but the simulator says %+v", p.Answer, got)
	}

	fit, fixing := 0, 0
	for _, m := range Moves(d) {
		_, r, err := p.Try(m)
		if err != nil {
			continue // over budget
		}
		fit++
		if Held(r) {
			fixing++
		}
	}
	switch {
	case fixing == 0:
		return fmt.Errorf("none of the %d moves that fit the budget fixes the outage", fit)
	case fixing*100 > fit*maxFixingPct:
		return fmt.Errorf("%d of %d moves fix the outage: too easy, at most %d%% may", fixing, fit, maxFixingPct)
	}
	return nil
}

// FixingMoves lists the moves that fit the budget and hold, in Moves order.
func (p Puzzle) FixingMoves() []Move {
	var out []Move
	for _, m := range Moves(p.Design.Sim()) {
		if _, r, err := p.Try(m); err == nil && Held(r) {
			out = append(out, m)
		}
	}
	return out
}

func (c *Catalog) loadPuzzles() error {
	names, err := files.ReadDir(puzzleDir)
	if err != nil {
		return err
	}
	byNumber := map[int]string{}
	for _, e := range names {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		file := puzzleDir + "/" + e.Name()
		raw, err := files.ReadFile(file)
		if err != nil {
			return err
		}
		var p Puzzle
		if err := decodeStrict(raw, &p); err != nil {
			return fmt.Errorf("%s: %w", file, err)
		}
		if want := strings.TrimSuffix(e.Name(), ".json"); p.ID != want {
			return fmt.Errorf("%s: id %q must match the file name %q", file, p.ID, want)
		}
		if err := p.Validate(); err != nil {
			return fmt.Errorf("%s: %w", file, err)
		}
		if other, dup := byNumber[p.Number]; dup {
			return fmt.Errorf("%s: number %d is also %s", file, p.Number, other)
		}
		byNumber[p.Number] = p.ID
		c.puzzles = append(c.puzzles, p)
	}
	if len(c.puzzles) == 0 {
		return fmt.Errorf("content: no daily outages")
	}
	// Order by number, which must run 1..N.
	ordered := make([]Puzzle, len(c.puzzles))
	for _, p := range c.puzzles {
		if p.Number > len(ordered) {
			return fmt.Errorf("content: daily outage numbers must run 1..%d without gaps; %s is %d", len(ordered), p.ID, p.Number)
		}
		ordered[p.Number-1] = p
	}
	c.puzzles = ordered
	return nil
}

const puzzleDir = "daily-outage"

// Puzzles returns every Daily Outage in rotation order.
func (c *Catalog) Puzzles() []Puzzle {
	out := make([]Puzzle, len(c.puzzles))
	copy(out, c.puzzles)
	return out
}

// India Standard Time, where the day turns over for everyone. A fixed zone, so
// no time zone database is needed.
var ist = time.FixedZone("IST", 5*3600+30*60)

// DailyEpoch is the first Daily Outage day, #1.
var DailyEpoch = time.Date(2026, 11, 16, 0, 0, 0, 0, ist)

// Day is one Daily Outage day.
type Day struct {
	// The date in India, YYYY-MM-DD.
	Date string
	// #1 on DailyEpoch, counting up; days before it are #1 too.
	Number int
}

// DayOf is the Daily Outage day at instant t.
func DayOf(t time.Time) Day {
	local := t.In(ist)
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, ist)
	n := int(midnight.Sub(DailyEpoch).Hours()/24) + 1
	return Day{Date: midnight.Format(time.DateOnly), Number: max(n, 1)}
}

// ParseDay reads a date as DayOf writes it.
func ParseDay(date string) (Day, error) {
	t, err := time.ParseInLocation(time.DateOnly, date, ist)
	if err != nil {
		return Day{}, err
	}
	return DayOf(t), nil
}

// PuzzleFor is the puzzle everyone plays on a day; the rotation repeats.
func (c *Catalog) PuzzleFor(d Day) Puzzle {
	return c.puzzles[(d.Number-1)%len(c.puzzles)]
}
