package sim

import (
	"errors"
	"testing"
)

func shaped(sh Shape) Scenario {
	return Scenario{Ticks: 60, BaseRPS: 100, PeakRPS: 700, Shape: sh}
}

// offeredSeries runs a roomy design without jitter, so each tick offers exactly
// the shape's level.
func offeredSeries(t *testing.T, sc Scenario) []int {
	t.Helper()
	r := mustRun(t, 1, sc, roomy(Resilience{}))
	out := make([]int, len(r.Ticks))
	for i, tk := range r.Ticks {
		out[i] = tk.Offered
	}
	return out
}

func TestRampClimbsFromBaseToPeak(t *testing.T) {
	got := offeredSeries(t, shaped(ShapeRamp))
	if got[0] != 100 || got[59] != 700 {
		t.Fatalf("ramp ends %d..%d, want 100..700", got[0], got[59])
	}
	for i := 1; i < len(got); i++ {
		if got[i] < got[i-1] {
			t.Fatalf("ramp falls at tick %d: %d after %d", i, got[i], got[i-1])
		}
	}
}

func TestWavePeaksInTheMiddle(t *testing.T) {
	got := offeredSeries(t, shaped(ShapeWave))
	if got[0] != 100 || got[59] != 100 {
		t.Fatalf("wave ends at %d and %d, want base at both", got[0], got[59])
	}
	top := 0
	for i, v := range got {
		if v > got[top] {
			top = i
		}
	}
	if top < 28 || top > 31 || got[top] < 680 {
		t.Fatalf("wave tops out at tick %d with %d, want about 700 near tick 30", top, got[top])
	}
}

func TestBurstJumpsThenFades(t *testing.T) {
	got := offeredSeries(t, shaped(ShapeBurst))
	// 60 ticks: base until 20, peak 20..29, fade 30..39, base after.
	for i := 0; i < 20; i++ {
		if got[i] != 100 {
			t.Fatalf("tick %d: %d before the burst, want base", i, got[i])
		}
	}
	for i := 20; i < 30; i++ {
		if got[i] != 700 {
			t.Fatalf("tick %d: %d during the burst, want peak", i, got[i])
		}
	}
	if !(got[30] > got[35] && got[35] > got[39] && got[39] > 100) {
		t.Fatalf("burst should fade: ticks 30, 35, 39 are %d, %d, %d", got[30], got[35], got[39])
	}
	if got[40] != 100 || got[59] != 100 {
		t.Fatalf("after the fade traffic should be back at base, got %d and %d", got[40], got[59])
	}
}

func TestPlateauClimbsThenHolds(t *testing.T) {
	got := offeredSeries(t, shaped(ShapePlateau))
	if got[0] != 100 {
		t.Fatalf("plateau starts at %d, want base", got[0])
	}
	for i := 15; i < 60; i++ {
		if got[i] != 700 {
			t.Fatalf("tick %d: %d, want the peak held from tick 15", i, got[i])
		}
	}
}

func TestShapesKeepTheTrafficStream(t *testing.T) {
	// Every shape draws the same jitter on every tick, so changing the shape
	// changes only the level, never which draws later ticks get.
	for _, sh := range Shapes() {
		sc := shaped(sh)
		sc.JitterPct = 10
		a := mustRun(t, 7, sc, roomy(Resilience{}))
		b := mustRun(t, 7, sc, roomy(Resilience{}))
		if a.Fingerprint() != b.Fingerprint() {
			t.Fatalf("shape %q is not deterministic", sh)
		}
		for _, tk := range a.Ticks {
			lvl := sc.level(tk.T)
			if tk.Offered < lvl-lvl/10-1 || tk.Offered > lvl+lvl/10+1 {
				t.Fatalf("shape %q tick %d offered %d, outside 10%% of %d", sh, tk.T, tk.Offered, lvl)
			}
		}
	}
}

func TestUnknownShapeIsRejected(t *testing.T) {
	sc := shaped("sawtooth")
	if err := sc.Validate(); !errors.Is(err, ErrInvalid) {
		t.Fatalf("err = %v, want ErrInvalid", err)
	}
}
