package scenarios

import (
	"errors"
	"testing"

	"google.golang.org/protobuf/proto"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/simconv"
)

var formats = []arenav1.Format{arenav1.Format_FORMAT_QUICK_BUILD, arenav1.Format_FORMAT_BLITZ}

func TestSameSeedSameScenario(t *testing.T) {
	for _, f := range formats {
		a, ai, err := Pick(f, "", 12345)
		if err != nil {
			t.Fatal(err)
		}
		b, bi, _ := Pick(f, "", 12345)
		if !proto.Equal(a, b) || !proto.Equal(ai, bi) {
			t.Fatalf("%v: scenario differs for the same seed", f)
		}
	}
}

func TestEveryPickIsAValidSimScenario(t *testing.T) {
	for _, f := range formats {
		titles := map[string]bool{}
		for seed := uint64(0); seed < 300; seed++ {
			s, info, err := Pick(f, "", seed)
			if err != nil {
				t.Fatal(err)
			}
			if info.GetTitle() == "" || info.GetBrief() == "" || info.GetTier() == arenav1.Tier_TIER_UNSPECIFIED {
				t.Fatalf("%v seed %d: incomplete info %v", f, seed, info)
			}
			sc, err := simconv.ScenarioFromProto(s)
			if err == nil {
				err = sc.Validate()
			}
			if err != nil {
				t.Fatalf("%v seed %d: %v", f, seed, err)
			}
			titles[info.GetTitle()] = true
		}
		if len(titles) < 2 {
			t.Fatalf("%v: 300 seeds played only %d scenario(s)", f, len(titles))
		}
	}
}

func TestPickByID(t *testing.T) {
	s, info, err := Pick(arenav1.Format_FORMAT_QUICK_BUILD, "flash-sale", 7)
	if err != nil {
		t.Fatal(err)
	}
	if info.GetId() != "flash-sale" || s.GetShape() != arenav1.TrafficShape_TRAFFIC_SHAPE_BURST {
		t.Fatalf("got %v with shape %v", info, s.GetShape())
	}
	// A scenario of another format, or one that does not exist, is refused.
	for _, id := range []string{"checkout", "no-such-scenario"} {
		if _, _, err := Pick(arenav1.Format_FORMAT_QUICK_BUILD, id, 7); !errors.Is(err, ErrUnknown) {
			t.Fatalf("%s: err = %v, want ErrUnknown", id, err)
		}
	}
}

func TestUnknownFormat(t *testing.T) {
	if _, _, err := Pick(arenav1.Format_FORMAT_UNSPECIFIED, "", 1); !errors.Is(err, ErrUnknown) {
		t.Fatalf("err = %v, want ErrUnknown", err)
	}
}
