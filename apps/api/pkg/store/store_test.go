package store

import (
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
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

	t.Run("players claim unique handles", func(t *testing.T) {
		s := newStore(t)
		a, b := uniq(t, "pa"), uniq(t, "pb")
		handle := "h" + time.Unix(0, runID).Format("150405000")
		if _, err := s.GetPlayer(ctx, a); !errors.Is(err, ErrNotFound) {
			t.Fatalf("unclaimed player: %v", err)
		}
		if err := s.SavePlayer(ctx, Player{ID: a, Handle: handle}); err != nil {
			t.Fatal(err)
		}
		if err := s.SavePlayer(ctx, Player{ID: b, Handle: "X" + handle[1:]}); err != nil {
			t.Fatal(err)
		}
		if err := s.SavePlayer(ctx, Player{ID: b, Handle: handle}); !errors.Is(err, ErrConflict) {
			t.Fatalf("taking a handle ignoring case: %v", err)
		}
		if p, err := s.FindPlayer(ctx, "H"+handle[1:]); err != nil || p.ID != a || p.Clan.ID != "" || p.Joined.IsZero() {
			t.Fatalf("find = %+v %v", p, err)
		}
		if ps, err := s.Players(ctx, []string{a, b, "nobody"}); err != nil || len(ps) != 2 {
			t.Fatalf("players = %v %v", ps, err)
		}
	})

	t.Run("clans have one owner and hand themselves on", func(t *testing.T) {
		s := newStore(t)
		ids := []string{uniq(t, "ca"), uniq(t, "cb"), uniq(t, "cc")}
		stamp := time.Unix(0, runID).Format("150405000")
		for i, id := range ids {
			if err := s.SavePlayer(ctx, Player{ID: id, Handle: "c" + string(rune('a'+i)) + stamp}); err != nil {
				t.Fatal(err)
			}
		}
		// Tags are 2..5 characters; four from the run keep reruns apart, and the
		// test empties its clan, which deletes it.
		tag := "T" + strings.ToUpper(strconv.FormatInt(runID%1679616, 36))
		clan := Clan{
			ClanRef: ClanRef{ID: uniq(t, "cln"), Tag: tag, Name: "Clan " + stamp, Type: arenav1.ClanType_CLAN_TYPE_OFFICE},
			InviteCode: "code1", OwnerID: ids[0],
		}
		if err := s.CreateClan(ctx, clan); err != nil {
			t.Fatal(err)
		}
		other := clan
		other.ID, other.OwnerID = uniq(t, "cln2"), ids[1]
		if err := s.CreateClan(ctx, other); !errors.Is(err, ErrTagTaken) {
			t.Fatalf("same tag: %v", err)
		}
		other.Tag, other.Name = "Z"+tag[1:], "CLAN "+stamp
		if err := s.CreateClan(ctx, other); !errors.Is(err, ErrNameTaken) {
			t.Fatalf("same name ignoring case: %v", err)
		}
		other.Name, other.OwnerID = "Other "+stamp, ids[0]
		if err := s.CreateClan(ctx, other); !errors.Is(err, ErrConflict) {
			t.Fatalf("owner already in a clan: %v", err)
		}
		if p, _ := s.GetPlayer(ctx, ids[0]); p.Clan.ID != clan.ID || p.Clan.Tag != tag || p.Clan.Type != arenav1.ClanType_CLAN_TYPE_OFFICE {
			t.Fatalf("owner's clan = %+v", p.Clan)
		}
		for _, id := range ids[1:] {
			if left, err := s.JoinClan(ctx, id, clan.ID); err != nil || left != "" {
				t.Fatalf("join = %q %v", left, err)
			}
		}
		if _, err := s.JoinClan(ctx, ids[1], "no-such-clan"); !errors.Is(err, ErrNotFound) {
			t.Fatalf("joining a missing clan: %v", err)
		}
		got, err := s.GetClan(ctx, strings.ToLower(tag))
		if err != nil || got.ID != clan.ID || got.Members != 3 || got.InviteCode != "code1" || got.Created.IsZero() {
			t.Fatalf("get by tag = %+v %v", got, err)
		}
		if found, err := s.SearchClans(ctx, "clan", arenav1.ClanType_CLAN_TYPE_OFFICE, 50); err != nil || !hasClan(found, clan.ID) {
			t.Fatalf("search by a word = %+v %v", found, err)
		}
		if found, _ := s.SearchClans(ctx, "lan", arenav1.ClanType_CLAN_TYPE_UNSPECIFIED, 50); hasClan(found, clan.ID) {
			t.Fatal("search matched the middle of a word")
		}
		if found, _ := s.SearchClans(ctx, tag, arenav1.ClanType_CLAN_TYPE_COLLEGE, 50); hasClan(found, clan.ID) {
			t.Fatal("search ignored the type")
		}
		clan.Name, clan.Open = "Renamed "+stamp, true
		if err := s.UpdateClan(ctx, clan); err != nil {
			t.Fatal(err)
		}
		if err := s.SetInviteCode(ctx, clan.ID, "code2"); err != nil {
			t.Fatal(err)
		}
		if got, _ := s.GetClan(ctx, clan.ID); got.Name != clan.Name || !got.Open || got.InviteCode != "code2" {
			t.Fatalf("after update = %+v", got)
		}
		if rows, err := s.Ratings(ctx, ids, arenav1.Format_FORMAT_BLITZ); err != nil || len(rows) != 0 {
			t.Fatalf("ratings of players who never played = %v %v", rows, err)
		}
		// The owner leaves: the next to join takes over.
		if left, err := s.LeaveClan(ctx, ids[0]); err != nil || left != clan.ID {
			t.Fatalf("owner leaves = %q %v", left, err)
		}
		if got, _ := s.GetClan(ctx, clan.ID); got.OwnerID != ids[1] || got.Members != 2 {
			t.Fatalf("handed on = %+v", got)
		}
		if ms, err := s.ClanMembers(ctx, clan.ID); err != nil || len(ms) != 2 || ms[0].PlayerID != ids[1] {
			t.Fatalf("members = %+v %v", ms, err)
		}
		if left, err := s.LeaveClan(ctx, ids[0]); err != nil || left != "" {
			t.Fatalf("leaving no clan = %q %v", left, err)
		}
		// The last two leave; the clan closes.
		for _, id := range ids[1:] {
			if _, err := s.LeaveClan(ctx, id); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := s.GetClan(ctx, clan.ID); !errors.Is(err, ErrNotFound) {
			t.Fatalf("empty clan still there: %v", err)
		}
	})

	t.Run("rated games record history, best runs and ratings", func(t *testing.T) {
		s := newStore(t)
		player := uniq(t, "player")
		for i, score := range []int32{400, 900} {
			m := sampleMatch(uniq(t, "mch") + string(rune('a'+i)))
			_ = s.CreateMatch(ctx, m)
			sub := sampleSubmission(uniq(t, "sub")+string(rune('a'+i)), m.GetId())
			sub.PlayerId = player
			_ = s.CreateSubmission(ctx, sub)
			_ = s.StartSimulating(ctx, sub.GetId())
			c := Completion{
				Result:   &arenav1.SimResult{Summary: &arenav1.Summary{Score: score}},
				Showdown: &arenav1.Showdown{Opponent: m.GetOpponent(), OpponentResult: &arenav1.SimResult{}},
				Rated: &Rated{
					PlayerID: player, Format: arenav1.Format_FORMAT_QUICK_BUILD, OpponentRating: 1200, Score: 1,
					Ghost: Ghost{ID: uniq(t, "gst") + string(rune('a'+i)), Format: arenav1.Format_FORMAT_QUICK_BUILD, ScenarioID: "flash-sale", Name: "x", PlayerID: player, Design: sub.GetDesign()},
				},
			}
			if err := s.Complete(ctx, sub.GetId(), c); err != nil {
				t.Fatal(err)
			}
		}
		h, err := s.RatingHistory(ctx, player, 10)
		if err != nil || len(h) != 2 || h[0].Rating != 1216 || h[1].Rating <= h[0].Rating {
			t.Fatalf("history = %+v %v", h, err)
		}
		if last, _ := s.RatingHistory(ctx, player, 1); len(last) != 1 || last[0].Rating != h[1].Rating {
			t.Fatalf("last point = %+v", last)
		}
		best, err := s.BestRuns(ctx, player, 1)
		if err != nil || len(best) != 1 || best[0].Score != 900 || best[0].ScenarioTitle != "Flash sale" || best[0].Format != arenav1.Format_FORMAT_QUICK_BUILD {
			t.Fatalf("best = %+v %v", best, err)
		}
		rows, err := s.Ratings(ctx, []string{player, "nobody"}, arenav1.Format_FORMAT_QUICK_BUILD)
		if err != nil || len(rows) != 1 || rows[0].Games != 2 {
			t.Fatalf("ratings = %+v %v", rows, err)
		}
		all, err := s.AllRatings(ctx)
		if err != nil || !hasRating(all, player) {
			t.Fatalf("all ratings miss the player: %v", err)
		}
	})

	t.Run("friend requests become friendships", func(t *testing.T) {
		s := newStore(t)
		a, b, c := uniq(t, "a"), uniq(t, "b"), uniq(t, "c")
		if st, err := s.SendFriendRequest(ctx, a, b); err != nil || st != RequestSent {
			t.Fatalf("send = %v %v", st, err)
		}
		if st, _ := s.SendFriendRequest(ctx, a, b); st != RequestSent {
			t.Fatalf("send again = %v", st)
		}
		if st, _ := s.FriendStateOf(ctx, b, a); st != RequestReceived {
			t.Fatalf("b sees %v", st)
		}
		in, out, err := s.FriendRequests(ctx, b)
		if err != nil || len(in) != 1 || in[0].PlayerID != a || len(out) != 0 {
			t.Fatalf("b's requests = %v %v %v", in, out, err)
		}
		if st, err := s.AnswerFriendRequest(ctx, b, a, true); err != nil || st != AreFriends {
			t.Fatalf("accept = %v %v", st, err)
		}
		if _, err := s.AnswerFriendRequest(ctx, b, a, true); !errors.Is(err, ErrNotFound) {
			t.Fatalf("accept twice: %v", err)
		}
		// Crossing requests: c asks a, then a asks c.
		_, _ = s.SendFriendRequest(ctx, c, a)
		if st, _ := s.SendFriendRequest(ctx, a, c); st != AreFriends {
			t.Fatalf("crossing requests = %v", st)
		}
		if fs, err := s.Friends(ctx, a); err != nil || len(fs) != 2 {
			t.Fatalf("a's friends = %v %v", fs, err)
		}
		if err := s.RemoveFriend(ctx, b, a); err != nil {
			t.Fatal(err)
		}
		if st, _ := s.FriendStateOf(ctx, a, b); st != NotFriends {
			t.Fatalf("after removing: %v", st)
		}
		// Declining clears the request; withdrawing does too.
		_, _ = s.SendFriendRequest(ctx, b, c)
		if st, err := s.AnswerFriendRequest(ctx, c, b, false); err != nil || st != NotFriends {
			t.Fatalf("decline = %v %v", st, err)
		}
		_, _ = s.SendFriendRequest(ctx, b, c)
		_ = s.RemoveFriend(ctx, b, c)
		if st, _ := s.FriendStateOf(ctx, c, b); st != NotFriends {
			t.Fatalf("after withdrawing: %v", st)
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

	t.Run("devices, notification settings and sending once", func(t *testing.T) {
		s := newStore(t)
		ana, bo := uniq(t, "ana"), uniq(t, "bo")
		addr := "ExponentPushToken[" + uniq(t, "tok") + "]"
		web := Device{Address: "https://push.example/" + uniq(t, "ep"), PlayerID: ana, Kind: arenav1.DeviceKind_DEVICE_KIND_WEB_PUSH, P256dh: "k", Auth: "a"}
		for _, d := range []Device{{Address: addr, PlayerID: ana, Kind: arenav1.DeviceKind_DEVICE_KIND_EXPO}, web} {
			if err := s.SaveDevice(ctx, d); err != nil {
				t.Fatal(err)
			}
		}
		got, err := s.Devices(ctx, ana)
		if err != nil || len(got) != 2 || got[1] != web {
			t.Fatalf("ana's devices %+v, %v", got, err)
		}
		// The same phone signing in as someone else moves to them.
		if err := s.SaveDevice(ctx, Device{Address: addr, PlayerID: bo, Kind: arenav1.DeviceKind_DEVICE_KIND_EXPO}); err != nil {
			t.Fatal(err)
		}
		if mine, _ := s.Devices(ctx, ana); len(mine) != 1 {
			t.Fatalf("ana kept %d devices", len(mine))
		}
		_ = s.DeleteDevice(ctx, ana, addr) // not ana's any more: no effect
		if theirs, _ := s.Devices(ctx, bo); len(theirs) != 1 {
			t.Fatalf("bo has %d devices", len(theirs))
		}
		all, _ := s.PlayersWithDevices(ctx)
		if !contains(all, ana) || !contains(all, bo) {
			t.Fatalf("players with devices %v", all)
		}

		off, _ := s.NotificationsOff(ctx, ana)
		if len(off) != 0 {
			t.Fatalf("new player has kinds off: %v", off)
		}
		hacked := arenav1.NotificationKind_NOTIFICATION_KIND_HACKED
		_ = s.SetNotification(ctx, ana, hacked, false)
		if off, _ = s.NotificationsOff(ctx, ana); !off[hacked] || len(off) != 1 {
			t.Fatalf("after switching off: %v", off)
		}
		_ = s.SetNotification(ctx, ana, hacked, true)
		if off, _ = s.NotificationsOff(ctx, ana); len(off) != 0 {
			t.Fatalf("after switching back on: %v", off)
		}

		at := time.Unix(1_800_000_000, 0)
		first, err := s.ClaimNotification(ctx, ana, hacked, "hck_1", at)
		again, _ := s.ClaimNotification(ctx, ana, hacked, "hck_1", at)
		other, _ := s.ClaimNotification(ctx, ana, hacked, "hck_2", at)
		if err != nil || !first || again || !other {
			t.Fatalf("claims first %v again %v other %v (%v)", first, again, other, err)
		}

		// ana answered yesterday and not today; bo never played.
		if _, err := s.OpenDaily(ctx, ana, "2026-11-18", at); err != nil {
			t.Fatal(err)
		}
		_ = s.Diagnose(ctx, ana, "2026-11-18", &arenav1.Diagnosis{})
		_, _ = s.OpenDaily(ctx, ana, "2026-11-19", at) // opened, not answered
		risk, err := s.StreaksAtRisk(ctx, "2026-11-18", "2026-11-19")
		if err != nil || !contains(risk, ana) || contains(risk, bo) {
			t.Fatalf("streaks at risk %v, %v", risk, err)
		}
		_ = s.Diagnose(ctx, ana, "2026-11-19", &arenav1.Diagnosis{})
		if risk, _ = s.StreaksAtRisk(ctx, "2026-11-18", "2026-11-19"); contains(risk, ana) {
			t.Fatal("still at risk after answering today")
		}
	})

	t.Run("showdown entries count the newest scored one and hacks land once", func(t *testing.T) {
		s := newStore(t)
		// Each run has its own showdown, so earlier runs' rows never count.
		sd, ana, bo, cy := uniq(t, "sd"), uniq(t, "ana"), uniq(t, "bo"), uniq(t, "cy")
		at := time.Unix(1_800_000_000, 0)
		held := &arenav1.SimResult{Seed: 1, Summary: &arenav1.Summary{Score: 900}}
		fell := &arenav1.SimResult{Seed: 1, Summary: &arenav1.Summary{Score: 300}, Failure: &arenav1.FailureMoment{Tick: 40, NodeId: "db"}}
		enter := func(id, player string, scenario int, minute int, r *arenav1.SimResult) Entry {
			t.Helper()
			e := Entry{
				ID: uniq(t, id), ShowdownID: sd, Scenario: scenario, PlayerID: player, Design: &arenav1.Design{},
				Status: arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED, CreatedAt: at.Add(time.Duration(minute) * time.Minute),
			}
			if err := s.CreateEntry(ctx, e); err != nil {
				t.Fatal(err)
			}
			if r == nil {
				return e
			}
			if err := s.StartEntry(ctx, e.ID); err != nil {
				t.Fatal(err)
			}
			if err := s.StartEntry(ctx, e.ID); !errors.Is(err, ErrConflict) {
				t.Fatalf("second start: %v", err)
			}
			if err := s.CompleteEntry(ctx, e.ID, r); err != nil {
				t.Fatal(err)
			}
			return e
		}
		enter("a0", ana, 0, 1, held)
		a0b := enter("a0b", ana, 0, 2, fell)
		enter("a0c", ana, 0, 3, nil) // still queued: the scored one before it counts
		a1 := enter("a1", ana, 1, 4, held)
		b0 := enter("b0", bo, 0, 5, held)

		mine, err := s.PlayerEntries(ctx, sd, ana)
		if err != nil {
			t.Fatal(err)
		}
		if len(mine) != 2 || mine[0].ID != a0b.ID || mine[1].ID != a1.ID || mine[0].Held || !mine[1].Held || mine[1].Score != 900 {
			t.Fatalf("ana's entries %+v", mine)
		}
		if mine[1].Result.GetSummary().GetScore() != 900 || mine[1].Design == nil {
			t.Fatalf("entry lost its result or design: %+v", mine[1])
		}
		counted, err := s.CountedScores(ctx, sd)
		if err != nil {
			t.Fatal(err)
		}
		if len(counted) != 3 {
			t.Fatalf("%d counted scores, want 3: %+v", len(counted), counted)
		}
		got, err := s.GetEntry(ctx, b0.ID)
		if err != nil || got.Score != 900 || !got.Held || got.Status != arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED {
			t.Fatalf("entry %+v, err %v", got, err)
		}

		hack := func(id, hacker string, minute int) Hack {
			t.Helper()
			h := Hack{
				ID: uniq(t, id), ShowdownID: sd, EntryID: b0.ID, Scenario: 0, HackerID: hacker, TargetID: bo,
				Chaos: arenav1.ChaosKind_CHAOS_KIND_HOT_KEY, Outcome: arenav1.HackOutcome_HACK_OUTCOME_PENDING,
				CreatedAt: at.Add(time.Duration(minute) * time.Minute),
			}
			if err := s.CreateHack(ctx, h); err != nil {
				t.Fatal(err)
			}
			return h
		}
		first, second := hack("h1", ana, 30), hack("h2", cy, 31)
		if err := s.CreateHack(ctx, Hack{ID: uniq(t, "h3"), ShowdownID: sd, EntryID: b0.ID, HackerID: ana, TargetID: bo, CreatedAt: at}); !errors.Is(err, ErrConflict) {
			t.Fatalf("second hack by the same player: %v", err)
		}
		landed, err := s.FinishHack(ctx, first.ID, fell, arenav1.HackOutcome_HACK_OUTCOME_LANDED)
		if err != nil || landed.Outcome != arenav1.HackOutcome_HACK_OUTCOME_LANDED {
			t.Fatalf("first hack: %+v, %v", landed, err)
		}
		beaten, err := s.FinishHack(ctx, second.ID, fell, arenav1.HackOutcome_HACK_OUTCOME_LANDED)
		if err != nil || beaten.Outcome != arenav1.HackOutcome_HACK_OUTCOME_BEATEN {
			t.Fatalf("second landing hack: %+v, %v", beaten, err)
		}
		if _, err := s.FinishHack(ctx, first.ID, fell, arenav1.HackOutcome_HACK_OUTCOME_MISSED); !errors.Is(err, ErrConflict) {
			t.Fatalf("finishing twice: %v", err)
		}
		got, _ = s.GetEntry(ctx, b0.ID)
		if got.HackedBy != first.ID || got.HackedScore != 300 {
			t.Fatalf("hacked entry %+v", got)
		}
		stored, err := s.GetHack(ctx, first.ID)
		if err != nil || stored.Result.GetFailure().GetNodeId() != "db" || stored.Chaos != arenav1.ChaosKind_CHAOS_KIND_HOT_KEY {
			t.Fatalf("stored hack %+v, %v", stored, err)
		}
		byAna, _ := s.Hacks(ctx, sd, HackFilter{HackerID: ana})
		onBo, _ := s.Hacks(ctx, sd, HackFilter{TargetID: bo})
		if len(byAna) != 1 || len(onBo) != 2 || onBo[0].ID != second.ID {
			t.Fatalf("hacks by ana %d, on bo %d (newest first)", len(byAna), len(onBo))
		}
	})
}

func contains(xs []string, x string) bool {
	for _, v := range xs {
		if v == x {
			return true
		}
	}
	return false
}

func hasClan(cs []Clan, id string) bool {
	for _, c := range cs {
		if c.ID == id {
			return true
		}
	}
	return false
}

func hasRating(rows []RatingRow, player string) bool {
	for _, r := range rows {
		if r.PlayerID == player {
			return true
		}
	}
	return false
}

func ids(gs []Ghost) []string {
	out := make([]string, len(gs))
	for i, g := range gs {
		out[i] = g.ID
	}
	return out
}
