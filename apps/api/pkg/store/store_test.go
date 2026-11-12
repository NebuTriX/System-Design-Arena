package store

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	arenav1 "arena/apps/api/gen/arena/v1"
)

func TestMemory(t *testing.T) {
	contract(t, func(t *testing.T) Store { return NewMemory() })
}

// Runs the same contract against a real database when one is provided:
//
//	ARENA_TEST_DATABASE_URL=postgres://arena:arena-local-dev@localhost:5432/arena go test ./apps/api/pkg/store
//
// The tables are created by the migrations and are not cleaned up; ids are
// unique per run.
func TestPostgres(t *testing.T) {
	url := os.Getenv("ARENA_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("ARENA_TEST_DATABASE_URL not set")
	}
	contract(t, func(t *testing.T) Store {
		p, err := NewPostgres(context.Background(), url)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(p.Close)
		return p
	})
}

var runID = time.Now().UnixNano()

func uniq(t *testing.T, kind string) string {
	t.Helper()
	return kind + "_" + t.Name() + "_" + time.Unix(0, runID).Format("150405.000000000")
}

func sampleMatch(id string) *arenav1.Match {
	return &arenav1.Match{
		Id: id, Format: arenav1.Format_FORMAT_QUICK_BUILD,
		// A seed above MaxInt64 proves the uint64 survives storage.
		Seed: 0xF234_5678_9ABC_DEF0,
		Scenario: &arenav1.Scenario{
			Ticks: 60, BaseRps: 300, PeakRps: 900, JitterPct: 8,
			Chaos: []arenav1.ChaosKind{arenav1.ChaosKind_CHAOS_KIND_NODE_CRASH},
			Shape: arenav1.TrafficShape_TRAFFIC_SHAPE_BURST,
		},
		ScenarioInfo: &arenav1.ScenarioInfo{
			Id: "flash-sale", Title: "Flash sale", Brief: "A sale.", Tier: arenav1.Tier_TIER_MEDIUM, Slug: "flash-sale",
		},
	}
}

func sampleSubmission(id, matchID string) *arenav1.Submission {
	return &arenav1.Submission{
		Id: id, MatchId: matchID, PlayerId: "p1",
		Design: &arenav1.Design{
			Nodes:      []*arenav1.Node{{Id: "client", Kind: arenav1.ComponentKind_COMPONENT_KIND_CLIENT, Replicas: 1}},
			Resilience: &arenav1.Resilience{Failover: true},
		},
		Status:    arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED,
		CreatedAt: timestamppb.New(time.Unix(1_700_000_000, 0)),
	}
}

func contract(t *testing.T, newStore func(*testing.T) Store) {
	ctx := context.Background()

	t.Run("match round trip", func(t *testing.T) {
		s := newStore(t)
		m := sampleMatch(uniq(t, "mch"))
		if err := s.CreateMatch(ctx, m); err != nil {
			t.Fatal(err)
		}
		got, err := s.GetMatch(ctx, m.GetId())
		if err != nil {
			t.Fatal(err)
		}
		if !proto.Equal(got, m) {
			t.Fatalf("got %v, want %v", got, m)
		}
		if err := s.CreateMatch(ctx, m); !errors.Is(err, ErrConflict) {
			t.Fatalf("duplicate match: err = %v, want ErrConflict", err)
		}
		if _, err := s.GetMatch(ctx, "nope"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("missing match: err = %v, want ErrNotFound", err)
		}
	})

	t.Run("match without scenario info", func(t *testing.T) {
		s := newStore(t)
		m := sampleMatch(uniq(t, "mch"))
		m.ScenarioInfo = nil
		if err := s.CreateMatch(ctx, m); err != nil {
			t.Fatal(err)
		}
		got, err := s.GetMatch(ctx, m.GetId())
		if err != nil {
			t.Fatal(err)
		}
		if got.GetScenarioInfo() != nil {
			t.Fatalf("got scenario info %v, want none", got.GetScenarioInfo())
		}
	})

	t.Run("submission needs a match", func(t *testing.T) {
		s := newStore(t)
		if err := s.CreateSubmission(ctx, sampleSubmission(uniq(t, "sub"), "no-such-match")); !errors.Is(err, ErrNotFound) {
			t.Fatalf("err = %v, want ErrNotFound", err)
		}
	})

	t.Run("submission lifecycle", func(t *testing.T) {
		s := newStore(t)
		m := sampleMatch(uniq(t, "mch"))
		if err := s.CreateMatch(ctx, m); err != nil {
			t.Fatal(err)
		}
		sub := sampleSubmission(uniq(t, "sub"), m.GetId())
		if err := s.CreateSubmission(ctx, sub); err != nil {
			t.Fatal(err)
		}
		got, err := s.GetSubmission(ctx, sub.GetId())
		if err != nil || !proto.Equal(got, sub) {
			t.Fatalf("round trip: err %v, got %v, want %v", err, got, sub)
		}

		// Complete before starting is refused.
		if err := s.Complete(ctx, sub.GetId(), &arenav1.SimResult{}); !errors.Is(err, ErrConflict) {
			t.Fatalf("complete while queued: err = %v, want ErrConflict", err)
		}
		if err := s.StartSimulating(ctx, sub.GetId()); err != nil {
			t.Fatal(err)
		}
		// A redelivered job must not start the same submission twice.
		if err := s.StartSimulating(ctx, sub.GetId()); !errors.Is(err, ErrConflict) {
			t.Fatalf("second start: err = %v, want ErrConflict", err)
		}
		result := &arenav1.SimResult{
			Seed:    m.GetSeed(),
			Summary: &arenav1.Summary{Offered: 100, Completed: 90, Score: 880},
			Ticks:   []*arenav1.Tick{{T: 0, Offered: 100, Nodes: []*arenav1.NodeTick{{Id: "client", Health: arenav1.Health_HEALTH_OK}}}},
			Failure: &arenav1.FailureMoment{Tick: 3, NodeId: "client", Reason: arenav1.FailureReason_FAILURE_REASON_OVERLOAD},
		}
		if err := s.Complete(ctx, sub.GetId(), result); err != nil {
			t.Fatal(err)
		}
		done, err := s.GetSubmission(ctx, sub.GetId())
		if err != nil {
			t.Fatal(err)
		}
		if done.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED || !proto.Equal(done.GetResult(), result) {
			t.Fatalf("scored submission: status %v result %v", done.GetStatus(), done.GetResult())
		}
		if err := s.Complete(ctx, sub.GetId(), result); !errors.Is(err, ErrConflict) {
			t.Fatalf("second complete: err = %v, want ErrConflict", err)
		}
		if err := s.StartSimulating(ctx, "nope"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("unknown submission: err = %v, want ErrNotFound", err)
		}
	})

	t.Run("failure is recorded", func(t *testing.T) {
		s := newStore(t)
		m := sampleMatch(uniq(t, "mch"))
		_ = s.CreateMatch(ctx, m)
		sub := sampleSubmission(uniq(t, "sub"), m.GetId())
		if err := s.CreateSubmission(ctx, sub); err != nil {
			t.Fatal(err)
		}
		if err := s.StartSimulating(ctx, sub.GetId()); err != nil {
			t.Fatal(err)
		}
		if err := s.Fail(ctx, sub.GetId(), "design has a cycle"); err != nil {
			t.Fatal(err)
		}
		got, _ := s.GetSubmission(ctx, sub.GetId())
		if got.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_FAILED || got.GetError() != "design has a cycle" || got.GetResult() != nil {
			t.Fatalf("failed submission: %v", got)
		}
	})
}
