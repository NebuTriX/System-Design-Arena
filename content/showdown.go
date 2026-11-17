package content

import (
	"fmt"
	"strings"
	"time"
)

// Showdown is one Weekly Showdown set, a file in showdown/: three Blitz-style
// scenarios everyone plays on Sunday evening. Sets rotate weekly from
// ShowdownEpoch, like Daily Outages, and every week draws a fresh seed, so a
// set coming round again does not replay last time's chaos.
type Showdown struct {
	ID string `json:"id"`
	// Order in the rotation, 1..N with no gaps.
	Number int    `json:"number"`
	Title  string `json:"title"`
	// What the player reads before it starts.
	Brief string `json:"brief"`
	// Mixed with the week's number into each scenario's seed.
	Seed      uint64     `json:"seed"`
	Scenarios []Scenario `json:"scenarios"`
	// For authors: how the three scenarios differ and why.
	Notes string `json:"notes"`
}

// ShowdownScenarios is how many scenarios a showdown has.
const ShowdownScenarios = 3

const showdownDir = "showdown"

// Validate checks the set and each scenario, which follow the Blitz rules.
func (s Showdown) Validate() error {
	switch {
	case s.Number < 1:
		return fmt.Errorf("number must be 1 or more")
	case s.Title == "" || len(s.Title) > MaxTitleLen:
		return fmt.Errorf("title must be 1..%d characters", MaxTitleLen)
	case s.Brief == "" || len(s.Brief) > MaxBriefLen:
		return fmt.Errorf("brief must be 1..%d characters", MaxBriefLen)
	case s.Notes == "":
		return fmt.Errorf("notes are required: say how the three scenarios differ")
	case s.Seed == 0:
		return fmt.Errorf("seed must be set")
	case len(s.Scenarios) != ShowdownScenarios:
		return fmt.Errorf("a showdown has %d scenarios, not %d", ShowdownScenarios, len(s.Scenarios))
	}
	for i, sc := range s.Scenarios {
		if err := sc.Validate(); err != nil {
			return fmt.Errorf("scenario %d (%s): %w", i+1, sc.ID, err)
		}
	}
	return nil
}

// ScenarioSeed is the seed scenario i (0-based) runs on in the given week. It
// fixes the chaos draw and the events' timing for everyone that week.
func (s Showdown) ScenarioSeed(week, i int) uint64 {
	return mix(s.Seed ^ uint64(week)<<16 ^ uint64(i+1))
}

func (c *Catalog) loadShowdowns() error {
	names, err := files.ReadDir(showdownDir)
	if err != nil {
		return err
	}
	byNumber := map[int]string{}
	scenarioIDs := map[string]string{}
	for _, e := range names {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		file := showdownDir + "/" + e.Name()
		raw, err := files.ReadFile(file)
		if err != nil {
			return err
		}
		var s Showdown
		if err := decodeStrict(raw, &s); err != nil {
			return fmt.Errorf("%s: %w", file, err)
		}
		if want := strings.TrimSuffix(e.Name(), ".json"); s.ID != want {
			return fmt.Errorf("%s: id %q must match the file name %q", file, s.ID, want)
		}
		for i := range s.Scenarios {
			s.Scenarios[i].Format = Blitz
		}
		if err := s.Validate(); err != nil {
			return fmt.Errorf("%s: %w", file, err)
		}
		for _, sc := range s.Scenarios {
			if other, dup := scenarioIDs[sc.ID]; dup {
				return fmt.Errorf("%s: scenario id %q is also used in %s", file, sc.ID, other)
			}
			if _, dup := c.byID[sc.ID]; dup {
				return fmt.Errorf("%s: scenario id %q is also a ranked scenario", file, sc.ID)
			}
			scenarioIDs[sc.ID] = s.ID
		}
		if other, dup := byNumber[s.Number]; dup {
			return fmt.Errorf("%s: number %d is also %s", file, s.Number, other)
		}
		byNumber[s.Number] = s.ID
		c.showdowns = append(c.showdowns, s)
	}
	if len(c.showdowns) == 0 {
		return fmt.Errorf("content: no weekly showdowns")
	}
	ordered := make([]Showdown, len(c.showdowns))
	for _, s := range c.showdowns {
		if s.Number > len(ordered) {
			return fmt.Errorf("content: showdown numbers must run 1..%d without gaps; %s is %d", len(ordered), s.ID, s.Number)
		}
		ordered[s.Number-1] = s
	}
	c.showdowns = ordered
	return nil
}

// Showdowns returns every showdown set in rotation order.
func (c *Catalog) Showdowns() []Showdown {
	out := make([]Showdown, len(c.showdowns))
	copy(out, c.showdowns)
	return out
}

// The showdown runs on Sunday evenings, India time: a build phase, then a
// hacking phase, 60 minutes in all.
const (
	ShowdownHour  = 20
	ShowdownBuild = 45 * time.Minute
	ShowdownHack  = 15 * time.Minute
)

// ShowdownEpoch is the first showdown Sunday, week #1.
var ShowdownEpoch = time.Date(2026, 11, 22, 0, 0, 0, 0, ist)

// Week is one Sunday's showdown.
type Week struct {
	// The Sunday in India, YYYY-MM-DD; also the showdown's ID.
	Date string
	// #1 on ShowdownEpoch, counting up.
	Number     int
	Starts     time.Time
	HackStarts time.Time
	Ends       time.Time
}

// weekOn builds the week for a Sunday at midnight IST.
func weekOn(sunday time.Time) Week {
	starts := sunday.Add(ShowdownHour * time.Hour)
	n := int(sunday.Sub(ShowdownEpoch).Hours()/(24*7)) + 1
	return Week{
		Date: sunday.Format(time.DateOnly), Number: max(n, 1),
		Starts: starts, HackStarts: starts.Add(ShowdownBuild), Ends: starts.Add(ShowdownBuild + ShowdownHack),
	}
}

// WeekOf is the showdown a player at instant t is looking at: this week's
// until it ends, then next Sunday's. Never earlier than week #1.
func WeekOf(t time.Time) Week {
	local := t.In(ist)
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, ist)
	sunday := midnight.AddDate(0, 0, (7-int(midnight.Weekday()))%7)
	if sunday.Before(ShowdownEpoch) {
		sunday = ShowdownEpoch
	}
	w := weekOn(sunday)
	if !t.Before(w.Ends) {
		w = weekOn(sunday.AddDate(0, 0, 7))
	}
	return w
}

// ParseWeek reads a showdown ID (its Sunday) back into its week.
func ParseWeek(date string) (Week, error) {
	t, err := time.ParseInLocation(time.DateOnly, date, ist)
	if err != nil {
		return Week{}, err
	}
	if t.Weekday() != time.Sunday {
		return Week{}, fmt.Errorf("%s is not a Sunday", date)
	}
	if t.Before(ShowdownEpoch) {
		return Week{}, fmt.Errorf("%s is before the first showdown", date)
	}
	return weekOn(t), nil
}

// ShowdownFor is the set played in a week; the rotation repeats.
func (c *Catalog) ShowdownFor(w Week) Showdown {
	return c.showdowns[(w.Number-1)%len(c.showdowns)]
}
