package content

import (
	"strings"
	"testing"

	"arena/engine/sim"
)

func TestEmbeddedContentLoads(t *testing.T) {
	c := mustCatalog(t)
	for _, f := range Formats() {
		if len(c.ByFormat(f)) == 0 {
			t.Fatalf("no %s scenarios", f)
		}
		for _, s := range c.ByFormat(f) {
			if s.Format != f {
				t.Fatalf("%s is filed under %s but says %s", s.ID, f, s.Format)
			}
		}
	}
	if _, ok := c.Get("launch-day"); !ok {
		t.Fatal("launch-day is missing")
	}
}

func TestPickIsDeterministicAndCoversEveryScenario(t *testing.T) {
	c := mustCatalog(t)
	for _, f := range Formats() {
		seen := map[string]bool{}
		for seed := uint64(0); seed < 400; seed++ {
			a, _ := c.Pick(f, seed)
			b, _ := c.Pick(f, seed)
			if a.ID != b.ID {
				t.Fatalf("%s seed %d picked %s then %s", f, seed, a.ID, b.ID)
			}
			seen[a.ID] = true
		}
		if len(seen) != len(c.ByFormat(f)) {
			t.Fatalf("%s: 400 seeds reached %d of %d scenarios", f, len(seen), len(c.ByFormat(f)))
		}
	}
}

// Every seed draws distinct chaos from the pool, and every event in a pool
// turns up for some seed.
func TestChaosDrawsAreDistinctAndCoverThePool(t *testing.T) {
	for _, s := range mustCatalog(t).All() {
		reached := map[sim.ChaosKind]bool{}
		for seed := uint64(0); seed < 200; seed++ {
			sc := s.Sim(seed)
			if len(sc.Chaos) != s.Chaos.Count {
				t.Fatalf("%s seed %d drew %d events, want %d", s.ID, seed, len(sc.Chaos), s.Chaos.Count)
			}
			seen := map[sim.ChaosKind]bool{}
			for _, k := range sc.Chaos {
				if seen[k] {
					t.Fatalf("%s seed %d repeats %s", s.ID, seed, k)
				}
				seen[k], reached[k] = true, true
			}
			if err := sc.Validate(); err != nil {
				t.Fatalf("%s seed %d: %v", s.ID, seed, err)
			}
		}
		if len(reached) != len(s.Chaos.Pool) {
			t.Fatalf("%s: only %d of %d pool events are ever drawn", s.ID, len(reached), len(s.Chaos.Pool))
		}
	}
}

func TestSimCarriesTheScenarioNumbers(t *testing.T) {
	s, _ := mustCatalog(t).Get("flash-sale")
	sc := s.Sim(9)
	if sc.Shape != sim.ShapeBurst || sc.Ticks != s.Traffic.Ticks || sc.Budget != s.Budget || sc.WritePct != s.Traffic.WritePct {
		t.Fatalf("sim scenario %+v does not match %+v", sc, s)
	}
	ramp, _ := mustCatalog(t).Get("launch-day")
	if ramp.Sim(1).Shape != sim.ShapeRamp {
		t.Fatalf("\"ramp\" should map to the simulator's default shape")
	}
}

const good = `{
  "id": "x", "title": "T", "brief": "B", "tier": "easy", "notes": "N",
  "traffic": {"shape": "ramp", "ticks": 60, "base_rps": 100, "peak_rps": 200, "jitter_pct": 5, "write_pct": 10},
  "budget": 20, "chaos": {"pool": ["node_crash", "cache_flush"], "count": 1}
}`

func TestValidationRejectsBadFiles(t *testing.T) {
	if s, err := parse([]byte(good)); err != nil || s.Validate() != nil {
		t.Fatalf("the good file should pass: %v / %v", err, s.Validate())
	}
	bad := map[string]string{
		"unknown field":     strings.Replace(good, `"notes": "N"`, `"notes": "N", "colour": "red"`, 1),
		"bad id":            strings.Replace(good, `"id": "x"`, `"id": "Flash Sale"`, 1),
		"no notes":          strings.Replace(good, `"notes": "N"`, `"notes": ""`, 1),
		"bad tier":          strings.Replace(good, `"easy"`, `"nightmare"`, 1),
		"no shape":          strings.Replace(good, `"ramp"`, `""`, 1),
		"unknown shape":     strings.Replace(good, `"ramp"`, `"sawtooth"`, 1),
		"too long":          strings.Replace(good, `"ticks": 60`, `"ticks": 500`, 1),
		"peak below base":   strings.Replace(good, `"peak_rps": 200`, `"peak_rps": 50`, 1),
		"no budget":         strings.Replace(good, `"budget": 20`, `"budget": 0`, 1),
		"count over pool":   strings.Replace(good, `"count": 1`, `"count": 3`, 1),
		"repeated chaos":    strings.Replace(good, `"cache_flush"`, `"node_crash"`, 1),
		"unknown chaos":     strings.Replace(good, `"cache_flush"`, `"meteor"`, 1),
		"writes over limit": strings.Replace(good, `"write_pct": 10`, `"write_pct": 95`, 1),
	}
	for name, raw := range bad {
		s, err := parse([]byte(raw))
		if err == nil {
			err = s.Validate()
		}
		if err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}
