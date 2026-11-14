package rating

import (
	"math"
	"testing"
)

// The same cases as packages/core/test/rating.test.ts, so client previews and
// server results agree.
func TestMatchesTheClient(t *testing.T) {
	if e := Expected(1200, 1200); e != 0.5 {
		t.Fatalf("even match expected %v", e)
	}
	if e := Expected(1600, 1200); math.Abs(e-10.0/11) > 1e-10 {
		t.Fatalf("+400 expected %v, want 10/11", e)
	}
	if got := Next(Default, Default, 1); got != Default+K/2 {
		t.Fatalf("even win %d, want %d", got, Default+K/2)
	}
	if got := Next(Default, Default, 0); got != Default-K/2 {
		t.Fatalf("even loss %d, want %d", got, Default-K/2)
	}
	if got := Next(1500, 1500, 0.5); got != 1500 {
		t.Fatalf("even draw %d, want 1500", got)
	}
	upset, expected := Next(1200, 1600, 1)-1200, Next(1600, 1200, 1)-1600
	if upset <= expected || expected < 0 {
		t.Fatalf("upset +%d should beat expected win +%d", upset, expected)
	}
}

func TestScore(t *testing.T) {
	cases := []struct {
		player, opp int
		want        float64
	}{
		{800, 700, 1}, {700, 800, 0}, {700, 703, 0.5}, {703, 700, 0.5}, {706, 700, 1}, {700, 706, 0},
	}
	for _, c := range cases {
		if got := Score(c.player, c.opp); got != c.want {
			t.Errorf("Score(%d, %d) = %v, want %v", c.player, c.opp, got, c.want)
		}
	}
}
