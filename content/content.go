// Package content loads the authored game content in this folder: one JSON
// file per scenario under blitz/ and quick-build/, seed ghosts under ghosts/
// one file per Daily Outage under daily-outage/ and one per Weekly Showdown set
// under showdown/. Files are embedded, so a
// build always carries the content it was tested with.
//
// A scenario fixes the traffic, write share, budget and the pool of chaos a
// match can draw from. The match seed picks the scenario and then which chaos
// from the pool, so both players in a match always face the same thing.
package content

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"path"
	"strings"
	"sync"

	"arena/engine/sim"
)

//go:embed blitz/*.json quick-build/*.json ghosts/*.json daily-outage/*.json showdown/*.json
var files embed.FS

// Format is a ranked format, named after its folder.
type Format string

const (
	Blitz      Format = "blitz"
	QuickBuild Format = "quick-build"
)

// Formats lists the formats that have scenarios, in a fixed order.
func Formats() []Format { return []Format{Blitz, QuickBuild} }

// Tier is how hard a scenario is meant to be.
type Tier string

const (
	Easy   Tier = "easy"
	Medium Tier = "medium"
	Hard   Tier = "hard"
)

// Limits every scenario must respect. Previews run any scenario on the API, so
// these stay within its preview limits (apps/api/internal/server).
const (
	MaxTicks    = 120
	MaxChaos    = 3
	MaxTitleLen = 40
	// About 30 seconds of reading.
	MaxBriefLen = 400
)

// Traffic is a scenario's load: Shape between BaseRPS and PeakRPS over Ticks.
// Shape is "ramp", "wave", "burst" or "plateau" (see sim.Shape).
type Traffic struct {
	Shape     string `json:"shape"`
	Ticks     int    `json:"ticks"`
	BaseRPS   int    `json:"base_rps"`
	PeakRPS   int    `json:"peak_rps"`
	JitterPct int    `json:"jitter_pct"`
	WritePct  int    `json:"write_pct"`
	// How cacheable the reads are (see sim.Scenario): the share a CDN or a
	// cache answers. Omit for the part's usual rate.
	CDNHitPct   int `json:"cdn_hit_pct,omitempty"`
	CacheHitPct int `json:"cache_hit_pct,omitempty"`
	// Data that must never be wrong, such as money: NoSQL writes count as
	// unsafe (see sim.Scenario).
	StrongConsistency bool `json:"strong_consistency,omitempty"`
}

// SimShape is the simulator's name for the shape; the ramp is its zero value.
func (t Traffic) SimShape() sim.Shape {
	if t.Shape == "ramp" {
		return sim.ShapeRamp
	}
	return sim.Shape(t.Shape)
}

// Chaos is the pool a match draws Count distinct events from.
type Chaos struct {
	Pool  []sim.ChaosKind `json:"pool"`
	Count int             `json:"count"`
}

// Scenario is one authored scenario file.
type Scenario struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	// What the player reads before building.
	Brief string `json:"brief"`
	Tier  Tier   `json:"tier"`
	// Public page slug, for scenarios that map to a well-known problem.
	Slug    string  `json:"slug,omitempty"`
	Traffic Traffic `json:"traffic"`
	Budget  int     `json:"budget"`
	Chaos   Chaos   `json:"chaos"`
	// For authors and reviewers: what a strong design looks like and why.
	// Never shown to players.
	Notes string `json:"notes"`

	Format Format `json:"-"`
}

// Catalog holds every scenario, sorted by format then ID, and the seed ghosts.
type Catalog struct {
	all       []Scenario
	byFormat  map[Format][]int
	byID      map[string]int
	ghosts    []Ghost
	puzzles   []Puzzle
	showdowns []Showdown
}

var (
	defaultOnce sync.Once
	defaultCat  *Catalog
	defaultErr  error
)

// Default returns the embedded catalog, loading it once.
func Default() (*Catalog, error) {
	defaultOnce.Do(func() { defaultCat, defaultErr = Load() })
	return defaultCat, defaultErr
}

// Load parses and validates every embedded scenario, seed ghost and Daily
// Outage.
func Load() (*Catalog, error) {
	c, err := loadScenarios()
	if err != nil {
		return nil, err
	}
	if err := c.loadGhosts(); err != nil {
		return nil, err
	}
	if err := c.loadPuzzles(); err != nil {
		return nil, err
	}
	if err := c.loadShowdowns(); err != nil {
		return nil, err
	}
	return c, nil
}

// loadScenarios loads the scenarios alone; the ghost generator starts here.
func loadScenarios() (*Catalog, error) {
	c := &Catalog{byFormat: map[Format][]int{}, byID: map[string]int{}}
	for _, f := range Formats() {
		names, err := files.ReadDir(string(f))
		if err != nil {
			return nil, err
		}
		// ReadDir sorts by name, so the catalog order is stable.
		for _, e := range names {
			if e.IsDir() || path.Ext(e.Name()) != ".json" {
				continue
			}
			file := string(f) + "/" + e.Name()
			raw, err := files.ReadFile(file)
			if err != nil {
				return nil, err
			}
			s, err := parse(raw)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", file, err)
			}
			s.Format = f
			if want := strings.TrimSuffix(e.Name(), ".json"); s.ID != want {
				return nil, fmt.Errorf("%s: id %q must match the file name %q", file, s.ID, want)
			}
			if err := s.Validate(); err != nil {
				return nil, fmt.Errorf("%s: %w", file, err)
			}
			if _, dup := c.byID[s.ID]; dup {
				return nil, fmt.Errorf("%s: id %q is used twice", file, s.ID)
			}
			c.byID[s.ID] = len(c.all)
			c.byFormat[f] = append(c.byFormat[f], len(c.all))
			c.all = append(c.all, s)
		}
	}
	for _, f := range Formats() {
		if len(c.byFormat[f]) == 0 {
			return nil, fmt.Errorf("content: no %s scenarios", f)
		}
	}
	return c, nil
}

func parse(raw []byte) (Scenario, error) {
	var s Scenario
	if err := decodeStrict(raw, &s); err != nil {
		return Scenario{}, err
	}
	return s, nil
}

// decodeStrict decodes JSON, rejecting unknown fields.
func decodeStrict(raw []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	return dec.Decode(v)
}

// Validate checks the authoring rules and that every possible draw is a valid
// simulator scenario.
func (s Scenario) Validate() error {
	switch {
	case s.ID == "" || strings.Trim(s.ID, "abcdefghijklmnopqrstuvwxyz0123456789-") != "":
		return fmt.Errorf("id %q must be lowercase letters, digits and dashes", s.ID)
	case s.Title == "" || len(s.Title) > MaxTitleLen:
		return fmt.Errorf("title must be 1..%d characters", MaxTitleLen)
	case s.Brief == "" || len(s.Brief) > MaxBriefLen:
		return fmt.Errorf("brief must be 1..%d characters", MaxBriefLen)
	case s.Tier != Easy && s.Tier != Medium && s.Tier != Hard:
		return fmt.Errorf("tier %q must be easy, medium or hard", s.Tier)
	case s.Notes == "":
		return fmt.Errorf("notes are required: say what a strong design looks like")
	case s.Traffic.Shape == "":
		return fmt.Errorf("traffic shape is required: ramp, wave, burst or plateau")
	case s.Traffic.Ticks > MaxTicks:
		return fmt.Errorf("ticks %d over the limit of %d", s.Traffic.Ticks, MaxTicks)
	case s.Traffic.PeakRPS < s.Traffic.BaseRPS:
		return fmt.Errorf("peak_rps %d is below base_rps %d", s.Traffic.PeakRPS, s.Traffic.BaseRPS)
	case s.Budget <= 0:
		return fmt.Errorf("budget must be set: every ranked scenario has a cap")
	case s.Chaos.Count < 1 || s.Chaos.Count > MaxChaos:
		return fmt.Errorf("chaos count %d out of range 1..%d", s.Chaos.Count, MaxChaos)
	case s.Chaos.Count > len(s.Chaos.Pool):
		return fmt.Errorf("chaos count %d is more than the pool of %d", s.Chaos.Count, len(s.Chaos.Pool))
	}
	seen := map[sim.ChaosKind]bool{}
	for _, k := range s.Chaos.Pool {
		if seen[k] {
			return fmt.Errorf("chaos %q is in the pool twice", k)
		}
		seen[k] = true
	}
	// The simulator checks the traffic numbers and chaos kinds. Hand it the
	// whole pool, not one seed's draw, so a bad entry cannot hide.
	sc := s.Sim(0)
	sc.Chaos = s.Chaos.Pool
	return sc.Validate()
}

// Sim is the simulator scenario a match with this seed runs: the fixed traffic
// and budget plus Count distinct events drawn from the pool. The draw starts at
// a seed-derived place and walks the pool forwards or backwards; both strides
// are coprime with any pool length, so events never repeat.
func (s Scenario) Sim(seed uint64) sim.Scenario {
	out := sim.Scenario{
		Ticks: s.Traffic.Ticks, BaseRPS: s.Traffic.BaseRPS, PeakRPS: s.Traffic.PeakRPS,
		JitterPct: s.Traffic.JitterPct, WritePct: s.Traffic.WritePct, Shape: s.Traffic.SimShape(),
		CDNHitPct: s.Traffic.CDNHitPct, CacheHitPct: s.Traffic.CacheHitPct,
		StrongConsistency: s.Traffic.StrongConsistency,
		Budget:            s.Budget,
	}
	n := uint64(len(s.Chaos.Pool))
	if n == 0 {
		return out
	}
	start := seed % n
	stride := uint64(1)
	if (seed/n)%2 == 1 {
		stride = n - 1
	}
	for i := uint64(0); i < uint64(s.Chaos.Count); i++ {
		out.Chaos = append(out.Chaos, s.Chaos.Pool[(start+i*stride)%n])
	}
	return out
}

// All returns every scenario in catalog order.
func (c *Catalog) All() []Scenario {
	out := make([]Scenario, len(c.all))
	copy(out, c.all)
	return out
}

// ByFormat returns the scenarios of a format, sorted by ID.
func (c *Catalog) ByFormat(f Format) []Scenario {
	out := make([]Scenario, 0, len(c.byFormat[f]))
	for _, i := range c.byFormat[f] {
		out = append(out, c.all[i])
	}
	return out
}

// Get returns a scenario by ID.
func (c *Catalog) Get(id string) (Scenario, bool) {
	i, ok := c.byID[id]
	if !ok {
		return Scenario{}, false
	}
	return c.all[i], true
}

// Pick chooses the scenario a match with this seed plays. The choice uses a
// mixed copy of the seed so it does not line up with the chaos draw.
func (c *Catalog) Pick(f Format, seed uint64) (Scenario, bool) {
	ids := c.byFormat[f]
	if len(ids) == 0 {
		return Scenario{}, false
	}
	return c.all[ids[mix(seed)%uint64(len(ids))]], true
}

// mix is the splitmix64 finaliser.
func mix(x uint64) uint64 {
	x ^= x >> 30
	x *= 0xbf58476d1ce4e5b9
	x ^= x >> 27
	x *= 0x94d049bb133111eb
	x ^= x >> 31
	return x
}
