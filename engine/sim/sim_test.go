package sim

import "testing"

// Same seed and design must give an identical result.
func TestDeterminism(t *testing.T) {
	d := Design{Components: []string{"client", "lb", "app", "db"}}
	a := Run(42, d)
	b := Run(42, d)
	if a != b {
		t.Fatalf("non-deterministic: %+v vs %+v", a, b)
	}
}
