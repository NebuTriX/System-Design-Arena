package server

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/players"
	"arena/apps/api/pkg/rating"
	"arena/apps/api/pkg/simconv"
	"arena/engine/sim"
)

func (e *env) ratings(t *testing.T, player string) map[arenav1.Format]*arenav1.Rating {
	t.Helper()
	req := connect.NewRequest(&arenav1.GetRatingsRequest{})
	req.Header().Set("X-Player-Id", player)
	res, err := e.match.GetRatings(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	out := map[arenav1.Format]*arenav1.Rating{}
	for _, r := range res.Msg.GetRatings() {
		out[r.GetFormat()] = r
	}
	return out
}

func TestMatchHasAGhostNearTheRatingAndADeadline(t *testing.T) {
	e := newEnv(t)
	for _, f := range []arenav1.Format{arenav1.Format_FORMAT_QUICK_BUILD, arenav1.Format_FORMAT_BLITZ} {
		for i := 0; i < 10; i++ {
			m := e.createMatchFor(t, "newcomer", f)
			opp := m.GetOpponent()
			if opp == nil || opp.GetGhostId() == "" {
				t.Fatalf("%v: no opponent", f)
			}
			// A new player is 1200; seed ghosts are spread from 800 to 1800.
			if d := opp.GetRating() - rating.Default; d < -150 || d > 150 {
				t.Fatalf("%v: matched a %d against a new player", f, opp.GetRating())
			}
			if m.GetPlayerId() != "newcomer" || m.GetDeadline() == nil {
				t.Fatalf("%v: player %q deadline %v", f, m.GetPlayerId(), m.GetDeadline())
			}
		}
	}
	m := e.createMatchFor(t, "newcomer", arenav1.Format_FORMAT_BLITZ)
	if got := m.GetDeadline().AsTime().Sub(e.now()); got != BlitzTime {
		t.Fatalf("blitz deadline in %v, want %v", got, BlitzTime)
	}
}

// The showdown runs the ghost on the match's own seed and scenario, exactly as
// the engine would, and a first, on-time submission moves the rating.
func TestShowdownIsFairAndRated(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	sub := e.submit(t, m.GetId(), goodDesign())
	if sub.GetUnrated() != arenav1.Unrated_UNRATED_UNSPECIFIED {
		t.Fatalf("first submission is unrated: %v", sub.GetUnrated())
	}
	e.drain(t)
	got := e.get(t, sub.GetId())
	sd := got.GetShowdown()
	if sd == nil || sd.GetOutcome() == arenav1.Outcome_OUTCOME_UNSPECIFIED {
		t.Fatalf("no showdown: %v", sd)
	}

	ghost, err := e.store.GetGhost(context.Background(), m.GetOpponent().GetGhostId())
	if err != nil {
		t.Fatal(err)
	}
	design, _ := simconv.DesignFromProto(ghost.Design)
	scenario, _ := simconv.ScenarioFromProto(m.GetScenario())
	direct, err := sim.Run(m.GetSeed(), scenario, design)
	if err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(sd.GetOpponentResult(), simconv.ResultToProto(direct, scenario, design)) {
		t.Fatal("the ghost's result differs from a direct engine run on the match seed")
	}

	mine, theirs := int(got.GetResult().GetSummary().GetScore()), int(sd.GetOpponentResult().GetSummary().GetScore())
	wantAfter := rating.Next(rating.Default, int(m.GetOpponent().GetRating()), rating.Score(mine, theirs))
	if rc := sd.GetRating(); rc.GetBefore() != rating.Default || int(rc.GetAfter()) != wantAfter {
		t.Fatalf("rating change %v, want %d -> %d", rc, rating.Default, wantAfter)
	}
	r := e.ratings(t, "player-1")[arenav1.Format_FORMAT_QUICK_BUILD]
	if int(r.GetRating()) != wantAfter || r.GetGames() != 1 {
		t.Fatalf("stored rating %v, want %d after 1 game", r, wantAfter)
	}
	// The design is now a ghost others can meet, at the rating it was played at.
	g, err := e.store.GetGhost(context.Background(), "gst_"+sub.GetId())
	if err != nil || g.Rating != rating.Default || g.PlayerID != "player-1" {
		t.Fatalf("player ghost %+v, err %v", g, err)
	}
}

func TestOnlyTheFirstOnTimeSubmissionIsRated(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	e.submit(t, m.GetId(), goodDesign())
	e.drain(t)

	retry := e.submit(t, m.GetId(), goodDesign())
	if retry.GetUnrated() != arenav1.Unrated_UNRATED_RETRY {
		t.Fatalf("second submission: %v, want RETRY", retry.GetUnrated())
	}
	other := e.submitAs(t, "someone-else", m.GetId(), goodDesign())
	if other.GetUnrated() != arenav1.Unrated_UNRATED_NOT_YOURS {
		t.Fatalf("another player's submission: %v, want NOT_YOURS", other.GetUnrated())
	}
	e.drain(t)
	e.drain(t)
	for _, id := range []string{retry.GetId(), other.GetId()} {
		got := e.get(t, id)
		if got.GetShowdown() == nil || got.GetShowdown().GetRating() != nil {
			t.Fatalf("unrated submission: showdown %v, want one without a rating", got.GetShowdown())
		}
	}
	if games := e.ratings(t, "player-1")[arenav1.Format_FORMAT_QUICK_BUILD].GetGames(); games != 1 {
		t.Fatalf("%d rated games, want 1", games)
	}
	if games := e.ratings(t, "someone-else")[arenav1.Format_FORMAT_QUICK_BUILD].GetGames(); games != 0 {
		t.Fatalf("someone-else has %d rated games, want 0", games)
	}

	late := e.createMatch(t)
	e.clock = e.now().Add(QuickBuildTime + LateGrace + time.Second)
	if got := e.submit(t, late.GetId(), goodDesign()).GetUnrated(); got != arenav1.Unrated_UNRATED_LATE {
		t.Fatalf("late submission: %v, want LATE", got)
	}
}

// A player never meets their own ghost.
func TestNeverMatchedWithYourOwnGhost(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	e.submit(t, m.GetId(), goodDesign())
	e.drain(t)
	for i := 0; i < 30; i++ {
		if opp := e.createMatch(t).GetOpponent(); opp.GetName() == players.Name("", "player-1") {
			t.Fatalf("matched with own ghost %v", opp)
		}
	}
}
