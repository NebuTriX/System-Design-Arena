package scenarios

import (
	"testing"

	arenav1 "arena/apps/api/gen/arena/v1"
	"google.golang.org/protobuf/proto"
)

func TestSameSeedSameScenario(t *testing.T) {
	a, err := ForFormat(arenav1.Format_FORMAT_QUICK_BUILD, 12345)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := ForFormat(arenav1.Format_FORMAT_QUICK_BUILD, 12345)
	if !proto.Equal(a, b) {
		t.Fatal("scenario differs for the same seed")
	}
}

func TestChaosKindsAreDistinctForEverySeed(t *testing.T) {
	for _, f := range []arenav1.Format{arenav1.Format_FORMAT_QUICK_BUILD, arenav1.Format_FORMAT_BLITZ} {
		for seed := uint64(0); seed < 500; seed++ {
			s, err := ForFormat(f, seed)
			if err != nil {
				t.Fatal(err)
			}
			seen := map[arenav1.ChaosKind]bool{}
			for _, k := range s.GetChaos() {
				if seen[k] {
					t.Fatalf("format %v seed %d repeats chaos kind %v", f, seed, k)
				}
				seen[k] = true
			}
		}
	}
}

func TestSeedVariesTheChaos(t *testing.T) {
	first, _ := ForFormat(arenav1.Format_FORMAT_QUICK_BUILD, 0)
	for seed := uint64(1); seed < 50; seed++ {
		s, _ := ForFormat(arenav1.Format_FORMAT_QUICK_BUILD, seed)
		if !proto.Equal(first, s) {
			return
		}
	}
	t.Fatal("50 seeds produced the same scenario")
}

func TestUnknownFormat(t *testing.T) {
	if _, err := ForFormat(arenav1.Format_FORMAT_UNSPECIFIED, 1); err == nil {
		t.Fatal("expected an error for an unspecified format")
	}
}
