package content

import (
	"encoding/json"
	"fmt"

	"arena/engine/sim"
)

// Ghost is a recorded design a player can be matched against. Seed ghosts
// live in ghosts/<format>.json and are generated, not written by hand: run
// `go test arena/content -run SeedGhosts -update` after changing scenarios or
// the engine. Each one is a design from the balance gate's family, rated by
// how well it scores on its scenario.
type Ghost struct {
	ID       string      `json:"id"`
	Scenario string      `json:"scenario"`
	Rating   int         `json:"rating"`
	Design   GhostDesign `json:"design"`

	Format Format `json:"-"`
}

type GhostNode struct {
	ID       string   `json:"id"`
	Kind     sim.Kind `json:"kind"`
	Replicas int      `json:"replicas"`
}

type GhostEdge struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type GhostResilience struct {
	Failover       bool `json:"failover,omitempty"`
	RetryBackoff   bool `json:"retry_backoff,omitempty"`
	CircuitBreaker bool `json:"circuit_breaker,omitempty"`
}

// GhostDesign is a design in file form.
type GhostDesign struct {
	Nodes      []GhostNode     `json:"nodes"`
	Edges      []GhostEdge     `json:"edges"`
	Resilience GhostResilience `json:"resilience"`
}

// Sim converts the design for the simulator.
func (d GhostDesign) Sim() sim.Design {
	out := sim.Design{Resilience: sim.Resilience{
		Failover: d.Resilience.Failover, RetryBackoff: d.Resilience.RetryBackoff, CircuitBreaker: d.Resilience.CircuitBreaker,
	}}
	for _, n := range d.Nodes {
		out.Nodes = append(out.Nodes, sim.Node{ID: n.ID, Kind: n.Kind, Replicas: n.Replicas})
	}
	for _, e := range d.Edges {
		out.Edges = append(out.Edges, sim.Edge{From: e.From, To: e.To})
	}
	return out
}

// ghostDesignOf converts a simulator design to file form.
func ghostDesignOf(d sim.Design) GhostDesign {
	out := GhostDesign{Resilience: GhostResilience{
		Failover: d.Resilience.Failover, RetryBackoff: d.Resilience.RetryBackoff, CircuitBreaker: d.Resilience.CircuitBreaker,
	}}
	for _, n := range d.Nodes {
		out.Nodes = append(out.Nodes, GhostNode{ID: n.ID, Kind: n.Kind, Replicas: n.Replicas})
	}
	for _, e := range d.Edges {
		out.Edges = append(out.Edges, GhostEdge{From: e.From, To: e.To})
	}
	return out
}

type ghostFile struct {
	Ghosts []Ghost `json:"ghosts"`
}

// Ghost ratings stay inside this range.
const (
	MinGhostRating = 800
	MaxGhostRating = 1900
)

func (c *Catalog) loadGhosts() error {
	for _, f := range Formats() {
		file := "ghosts/" + string(f) + ".json"
		raw, err := files.ReadFile(file)
		if err != nil {
			return err
		}
		var gf ghostFile
		if err := json.Unmarshal(raw, &gf); err != nil {
			return fmt.Errorf("%s: %w", file, err)
		}
		seen := map[string]bool{}
		for _, g := range gf.Ghosts {
			g.Format = f
			if err := c.validGhost(g); err != nil {
				return fmt.Errorf("%s: ghost %q: %w", file, g.ID, err)
			}
			if seen[g.ID] {
				return fmt.Errorf("%s: ghost id %q is used twice", file, g.ID)
			}
			seen[g.ID] = true
			c.ghosts = append(c.ghosts, g)
		}
	}
	for _, s := range c.all {
		if !c.hasGhost(s.ID) {
			return fmt.Errorf("content: scenario %q has no seed ghosts; regenerate them", s.ID)
		}
	}
	return nil
}

func (c *Catalog) validGhost(g Ghost) error {
	s, ok := c.Get(g.Scenario)
	switch {
	case g.ID == "":
		return fmt.Errorf("empty id")
	case !ok:
		return fmt.Errorf("unknown scenario %q", g.Scenario)
	case s.Format != g.Format:
		return fmt.Errorf("scenario %q is %s, not %s", g.Scenario, s.Format, g.Format)
	case g.Rating < MinGhostRating || g.Rating > MaxGhostRating:
		return fmt.Errorf("rating %d out of range %d..%d", g.Rating, MinGhostRating, MaxGhostRating)
	}
	d := g.Design.Sim()
	if err := d.Validate(); err != nil {
		return err
	}
	if cost := sim.Cost(d); cost > s.Budget {
		return fmt.Errorf("costs %d, over %s's budget of %d", cost, s.ID, s.Budget)
	}
	return nil
}

func (c *Catalog) hasGhost(scenario string) bool {
	for _, g := range c.ghosts {
		if g.Scenario == scenario {
			return true
		}
	}
	return false
}

// Ghosts returns every seed ghost, in file order.
func (c *Catalog) Ghosts() []Ghost {
	out := make([]Ghost, len(c.ghosts))
	copy(out, c.ghosts)
	return out
}
