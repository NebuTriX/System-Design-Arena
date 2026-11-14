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

// Runs the same contract against a real database when one is provided. Use a
// database of its own, never the dev one: the tests leave ghosts behind that
// matchmaking would otherwise hand to players.
//
//	docker compose exec postgres createdb -U arena arena_test   (once)
//	ARENA_TEST_DATABASE_URL=postgres://arena:arena-local-dev@localhost:5432/arena_test go test arena/apps/api/pkg/store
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
		PlayerId: "p1",
		Opponent: &arenav1.Opponent{GhostId: "seed_flash-sale-03", Name: "Practice ghost", Rating: 1180},
		// Postgres keeps microseconds.
		Deadline: timestamppb.New(time.Unix(1_700_000_600, 123_456_000)),
	}
}

func sampleGhost(id, scenario string, r int) Ghost {
	return Ghost{
		ID: id, Format: arenav1.Format_FORMAT_QUICK_BUILD, ScenarioID: scenario, Name: "Practice ghost", Rating: r,
		Design: &arenav1.Design{Nodes: []*arenav1.Node{{Id: "client", Kind: arenav1.ComponentKind_COMPONENT_KIND_CLIENT, Replicas: 1}}},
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
		if err := s.Complete(ctx, sub.GetId(), Completion{Result: &arenav1.SimResult{}}); !errors.Is(err, ErrConflict) {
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
		if err := s.Complete(ctx, sub.GetId(), Completion{Result: result}); err != nil {
			t.Fatal(err)
		}
		done, err := s.GetSubmission(ctx, sub.GetId())
		if err != nil {
			t.Fatal(err)
		}
		if done.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED || !proto.Equal(done.GetResult(), result) {
			t.Fatalf("scored submission: status %v result %v", done.GetStatus(), done.GetResult())
		}
		if err := s.Complete(ctx, sub.GetId(), Completion{Result: result}); !errors.Is(err, ErrConflict) {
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

	t.Run("only one submission per match is rated", func(t *testing.T) {
		s := newStore(t)
		m := sampleMatch(uniq(t, "mch"))
		_ = s.CreateMatch(ctx, m)
		first, second := sampleSubmission(uniq(t, "sub1"), m.GetId()), sampleSubmission(uniq(t, "sub2"), m.GetId())
		for _, sub := range []*arenav1.Submission{first, second} {
			if err := s.CreateSubmission(ctx, sub); err != nil {
				t.Fatal(err)
			}
		}
		if first.GetUnrated() != arenav1.Unrated_UNRATED_UNSPECIFIED || second.GetUnrated() != arenav1.Unrated_UNRATED_RETRY {
			t.Fatalf("unrated: first %v, second %v; want rated then RETRY", first.GetUnrated(), second.GetUnrated())
		}
		if got, _ := s.GetSubmission(ctx, second.GetId()); got.GetUnrated() != arenav1.Unrated_UNRATED_RETRY {
			t.Fatalf("stored second submission: %v, want RETRY", got.GetUnrated())
		}
		// An unrated submission (late, say) does not use up the rated slot.
		late := sampleSubmission(uniq(t, "sub3"), m.GetId())
		late.Unrated = arenav1.Unrated_UNRATED_LATE
		if err := s.CreateSubmission(ctx, late); err != nil || late.GetUnrated() != arenav1.Unrated_UNRATED_LATE {
			t.Fatalf("late submission: err %v unrated %v", err, late.GetUnrated())
		}
	})

	t.Run("a rated completion settles the rating once", func(t *testing.T) {
		s := newStore(t)
		player := uniq(t, "player")
		m := sampleMatch(uniq(t, "mch"))
		_ = s.CreateMatch(ctx, m)
		sub := sampleSubmission(uniq(t, "sub"), m.GetId())
		sub.PlayerId = player
		_ = s.CreateSubmission(ctx, sub)
		if err := s.StartSimulating(ctx, sub.GetId()); err != nil {
			t.Fatal(err)
		}
		ghostID := uniq(t, "gst")
		c := Completion{
			Result:   &arenav1.SimResult{Summary: &arenav1.Summary{Score: 700}},
			Showdown: &arenav1.Showdown{Opponent: m.GetOpponent(), Outcome: arenav1.Outcome_OUTCOME_WIN, OpponentResult: &arenav1.SimResult{}},
			Rated: &Rated{
				PlayerID: player, Format: arenav1.Format_FORMAT_QUICK_BUILD, OpponentRating: 1200, Score: 1,
				Ghost: Ghost{ID: ghostID, Format: arenav1.Format_FORMAT_QUICK_BUILD, ScenarioID: "flash-sale", Name: "Player 1", PlayerID: player, Design: sub.GetDesign()},
			},
		}
		if err := s.Complete(ctx, sub.GetId(), c); err != nil {
			t.Fatal(err)
		}
		got, _ := s.GetSubmission(ctx, sub.GetId())
		rc := got.GetShowdown().GetRating()
		if rc.GetBefore() != 1200 || rc.GetAfter() != 1216 || got.GetShowdown().GetOutcome() != arenav1.Outcome_OUTCOME_WIN {
			t.Fatalf("showdown %v, want a win from 1200 to 1216", got.GetShowdown())
		}
		if r, games, err := s.GetRating(ctx, player, arenav1.Format_FORMAT_QUICK_BUILD); err != nil || r != 1216 || games != 1 {
			t.Fatalf("rating %d after %d games (err %v), want 1216 after 1", r, games, err)
		}
		if g, err := s.GetGhost(ctx, ghostID); err != nil || g.Rating != 1200 || g.PlayerID != player {
			t.Fatalf("ghost %+v err %v, want the player's design at 1200", g, err)
		}
		// A redelivered job cannot apply the rating twice.
		if err := s.Complete(ctx, sub.GetId(), c); !errors.Is(err, ErrConflict) {
			t.Fatalf("second complete: err = %v, want ErrConflict", err)
		}
		if r, games, _ := s.GetRating(ctx, player, arenav1.Format_FORMAT_QUICK_BUILD); r != 1216 || games != 1 {
			t.Fatalf("after a second complete: %d after %d games", r, games)
		}
		if r, games, _ := s.GetRating(ctx, player, arenav1.Format_FORMAT_BLITZ); r != 1200 || games != 0 {
			t.Fatalf("an unplayed format: %d after %d games, want 1200 after 0", r, games)
		}
	})

	t.Run("ghosts are seeded once and picked by rating", func(t *testing.T) {
		s := newStore(t)
		scenario := uniq(t, "scn")
		a, b, c := sampleGhost(uniq(t, "a"), scenario, 1000), sampleGhost(uniq(t, "b"), scenario, 1250), sampleGhost(uniq(t, "c"), scenario, 1600)
		c.PlayerID = "p9"
		if err := s.SeedGhosts(ctx, []Ghost{a, b, c}); err != nil {
			t.Fatal(err)
		}
		changed := a
		changed.Rating = 1900
		if err := s.SeedGhosts(ctx, []Ghost{changed}); err != nil {
			t.Fatal(err)
		}
		if g, _ := s.GetGhost(ctx, a.ID); g.Rating != 1000 || !proto.Equal(g.Design, a.Design) {
			t.Fatalf("reseeding changed a ghost: %+v", g)
		}
		got, err := s.NearestGhosts(ctx, arenav1.Format_FORMAT_QUICK_BUILD, scenario, 1200, "", 2)
		if err != nil || len(got) != 2 || got[0].ID != b.ID || got[1].ID != a.ID {
			t.Fatalf("nearest to 1200: %v (err %v), want b then a", ids(got), err)
		}
		got, _ = s.NearestGhosts(ctx, arenav1.Format_FORMAT_QUICK_BUILD, scenario, 1700, "p9", 3)
		for _, g := range got {
			if g.PlayerID == "p9" {
				t.Fatalf("excluded player's ghost was returned: %v", ids(got))
			}
		}
		if got, _ := s.NearestGhosts(ctx, arenav1.Format_FORMAT_BLITZ, scenario, 1200, "", 3); len(got) != 0 {
			t.Fatalf("another format's ghosts were returned: %v", ids(got))
		}
		if _, err := s.GetGhost(ctx, "nope"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("unknown ghost: err = %v, want ErrNotFound", err)
		}
	})

	t.Run("a daily play is opened, answered and fixed once each", func(t *testing.T) {
		s := newStore(t)
		player := uniq(t, "player")
		day := "2026-11-20"
		// Postgres keeps microseconds.
		opened := time.Unix(1_800_000_000, 123_456_000).UTC()
		d := &arenav1.Diagnosis{PartId: "db", PartCorrect: true, CauseCorrect: true, AnswerPartId: "db", ElapsedMs: 61_000}

		if err := s.Diagnose(ctx, player, day, d); !errors.Is(err, ErrNotFound) {
			t.Fatalf("answer before opening: err = %v, want ErrNotFound", err)
		}
		p, err := s.OpenDaily(ctx, player, day, opened)
		if err != nil || !p.OpenedAt.Equal(opened) || p.Diagnosis != nil || p.Fix != nil {
			t.Fatalf("open: %+v err %v", p, err)
		}
		// Opening again keeps the first time.
		if again, _ := s.OpenDaily(ctx, player, day, opened.Add(time.Hour)); !again.OpenedAt.Equal(opened) {
			t.Fatalf("reopen moved the clock to %v", again.OpenedAt)
		}
		if err := s.FixDaily(ctx, player, day, DailyFix{MoveID: "replica:db", Held: true}); !errors.Is(err, ErrConflict) {
			t.Fatalf("fix before answering: err = %v, want ErrConflict", err)
		}
		if err := s.Diagnose(ctx, player, day, d); err != nil {
			t.Fatal(err)
		}
		if err := s.Diagnose(ctx, player, day, d); !errors.Is(err, ErrConflict) {
			t.Fatalf("second answer: err = %v, want ErrConflict", err)
		}
		if err := s.FixDaily(ctx, player, day, DailyFix{MoveID: "replica:db", Held: true}); err != nil {
			t.Fatal(err)
		}
		if err := s.FixDaily(ctx, player, day, DailyFix{MoveID: "failover"}); !errors.Is(err, ErrConflict) {
			t.Fatalf("second fix: err = %v, want ErrConflict", err)
		}
		got, err := s.GetDailyPlay(ctx, player, day)
		if err != nil || !proto.Equal(got.Diagnosis, d) || got.Fix == nil || *got.Fix != (DailyFix{MoveID: "replica:db", Held: true}) {
			t.Fatalf("stored play %+v err %v", got, err)
		}
		if _, err := s.GetDailyPlay(ctx, player, "2026-11-21"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("unplayed day: err = %v, want ErrNotFound", err)
		}
	})

	t.Run("daily days list answered days in order", func(t *testing.T) {
		s := newStore(t)
		player := uniq(t, "player")
		at := time.Unix(1_800_000_000, 0)
		for _, day := range []string{"2026-11-21", "2026-11-19", "2026-11-20"} {
			if _, err := s.OpenDaily(ctx, player, day, at); err != nil {
				t.Fatal(err)
			}
		}
		_ = s.Diagnose(ctx, player, "2026-11-21", &arenav1.Diagnosis{PartCorrect: true})
		_ = s.Diagnose(ctx, player, "2026-11-19", &arenav1.Diagnosis{PartCorrect: true, CauseCorrect: true})
		// 2026-11-20 was opened but never answered, so it does not count.
		days, err := s.DailyDays(ctx, player)
		if err != nil {
			t.Fatal(err)
		}
		want := []DailyDay{{Date: "2026-11-19", Solved: true}, {Date: "2026-11-21", Solved: false}}
		if len(days) != len(want) || days[0] != want[0] || days[1] != want[1] {
			t.Fatalf("days = %+v, want %+v", days, want)
		}
		if other, _ := s.DailyDays(ctx, uniq(t, "nobody")); len(other) != 0 {
			t.Fatalf("a new player has days: %+v", other)
		}
	})
}

func ids(gs []Ghost) []string {
	out := make([]string, len(gs))
	for i, g := range gs {
		out[i] = g.ID
	}
	return out
}
