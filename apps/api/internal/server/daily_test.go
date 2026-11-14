package server

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/simconv"
	"arena/content"
)

func as[T any](msg *T, player string) *connect.Request[T] {
	req := connect.NewRequest(msg)
	req.Header().Set("X-Player-Id", player)
	return req
}

// today is the puzzle the env's clock falls on.
func (e *env) today(t *testing.T) (content.Day, content.Puzzle) {
	t.Helper()
	cat, err := content.Default()
	if err != nil {
		t.Fatal(err)
	}
	day := content.DayOf(e.clock)
	return day, cat.PuzzleFor(day)
}

func (e *env) openDaily(t *testing.T, player string) *arenav1.GetDailyResponse {
	t.Helper()
	res, err := e.daily.GetDaily(context.Background(), as(&arenav1.GetDailyRequest{}, player))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func (e *env) diagnose(t *testing.T, player, date, part string, cause arenav1.ChaosKind) *arenav1.DiagnoseResponse {
	t.Helper()
	res, err := e.daily.Diagnose(context.Background(), as(&arenav1.DiagnoseRequest{Date: date, PartId: part, Cause: cause}, player))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func TestDailyHidesTheAnswer(t *testing.T) {
	e := newEnv(t)
	day, p := e.today(t)
	got := e.openDaily(t, "p1")
	pz := got.GetPuzzle()
	if pz.GetDate() != day.Date || pz.GetTitle() != p.Title || len(pz.GetCauses()) != content.CauseChoices || len(pz.GetMoves()) == 0 {
		t.Fatalf("puzzle = %v", pz)
	}
	if ev := pz.GetEvidence(); len(ev.GetEvents()) > 0 || ev.GetFailure() != nil || ev.GetReview() != nil || len(ev.GetTicks()) == 0 {
		t.Fatalf("evidence gives the answer away or is empty: events %v failure %v", ev.GetEvents(), ev.GetFailure())
	}
	if len(pz.GetScenario().GetChaos()) > 0 {
		t.Fatalf("scenario names the chaos: %v", pz.GetScenario().GetChaos())
	}
	play := got.GetPlay()
	if play.GetDiagnosis() != nil || play.GetOutage() != nil || play.GetExplain() != "" {
		t.Fatalf("unanswered play shows the answer: %v", play)
	}
	if want := e.clock.Add(2 * time.Minute); !play.GetDeadline().AsTime().Equal(want) {
		t.Fatalf("deadline = %v, want %v", play.GetDeadline().AsTime(), want)
	}
	// Opening again later keeps the first clock.
	e.clock = e.clock.Add(time.Minute)
	if again := e.openDaily(t, "p1").GetPlay(); !again.GetDeadline().AsTime().Equal(play.GetDeadline().AsTime()) {
		t.Fatalf("reopening restarted the clock: %v", again.GetDeadline().AsTime())
	}
}

func TestDailyDiagnoseThenFix(t *testing.T) {
	e := newEnv(t)
	day, p := e.today(t)
	e.openDaily(t, "p1")
	e.clock = e.clock.Add(70 * time.Second)

	res := e.diagnose(t, "p1", day.Date, p.Answer.Part, simconv.ChaosKindToProto(p.Answer.Cause))
	d := res.GetPlay().GetDiagnosis()
	if !d.GetPartCorrect() || !d.GetCauseCorrect() || d.GetTimedOut() || d.GetElapsedMs() != 70_000 {
		t.Fatalf("diagnosis = %v", d)
	}
	if res.GetPlay().GetExplain() != p.Explain || len(res.GetPlay().GetOutage().GetEvents()) != 1 || res.GetPlay().GetOutage().GetFailure() == nil {
		t.Fatalf("answered play should reveal the outage: %v", res.GetPlay())
	}
	if res.GetPlay().GetFix() != nil {
		t.Fatalf("the fix and its note show before the player tries one: %v", res.GetPlay().GetFix())
	}
	if s := res.GetStreak(); s.GetCurrent() != 1 || s.GetSolved() != 1 || s.GetPlayed() != 1 || s.GetLastDate() != day.Date {
		t.Fatalf("streak = %v", s)
	}
	_, err := e.daily.Diagnose(context.Background(), as(&arenav1.DiagnoseRequest{Date: day.Date, PartId: "x"}, "p1"))
	if code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second diagnosis: %v", err)
	}

	fixing := p.FixingMoves()
	fx, err := e.daily.Fix(context.Background(), as(&arenav1.FixRequest{Date: day.Date, MoveId: fixing[0].ID}, "p1"))
	if err != nil {
		t.Fatal(err)
	}
	f := fx.Msg.GetPlay().GetFix()
	if !f.GetHeld() || f.GetResult().GetFailure() != nil || len(f.GetFixingMoveIds()) != len(fixing) || f.GetNote() != p.FixNote {
		t.Fatalf("fix = held %v failure %v fixing %v", f.GetHeld(), f.GetResult().GetFailure(), f.GetFixingMoveIds())
	}
	_, err = e.daily.Fix(context.Background(), as(&arenav1.FixRequest{Date: day.Date, MoveId: fixing[0].ID}, "p1"))
	if code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second fix: %v", err)
	}
	// The play is the same when opened again.
	if again := e.openDaily(t, "p1").GetPlay(); again.GetFix().GetMoveId() != fixing[0].ID || !again.GetDiagnosis().GetPartCorrect() {
		t.Fatalf("reopened play = %v", again)
	}
}

func TestDailyLateAnswerIsWrong(t *testing.T) {
	e := newEnv(t)
	day, p := e.today(t)
	e.openDaily(t, "p1")
	e.clock = e.clock.Add(3 * time.Minute)
	d := e.diagnose(t, "p1", day.Date, p.Answer.Part, simconv.ChaosKindToProto(p.Answer.Cause))
	if dg := d.GetPlay().GetDiagnosis(); !dg.GetTimedOut() || dg.GetPartCorrect() || dg.GetCauseCorrect() {
		t.Fatalf("late diagnosis = %v", dg)
	}
	// A late answer still keeps the streak; it is not a solve.
	if s := d.GetStreak(); s.GetCurrent() != 1 || s.GetSolved() != 0 {
		t.Fatalf("streak = %v", s)
	}
}

func TestDailyOrderOfSteps(t *testing.T) {
	e := newEnv(t)
	day, p := e.today(t)
	_, err := e.daily.Diagnose(context.Background(), as(&arenav1.DiagnoseRequest{Date: day.Date, PartId: p.Answer.Part}, "p1"))
	if code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("diagnose before opening: %v", err)
	}
	e.openDaily(t, "p1")
	_, err = e.daily.Fix(context.Background(), as(&arenav1.FixRequest{Date: day.Date, MoveId: p.FixingMoves()[0].ID}, "p1"))
	if code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("fix before diagnosing: %v", err)
	}
	e.diagnose(t, "p1", day.Date, "nowhere", arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED)
	_, err = e.daily.Fix(context.Background(), as(&arenav1.FixRequest{Date: day.Date, MoveId: "no-such-move"}, "p1"))
	if code(err) != connect.CodeInvalidArgument {
		t.Fatalf("unknown move: %v", err)
	}
	_, err = e.daily.Diagnose(context.Background(), as(&arenav1.DiagnoseRequest{Date: "yesterday"}, "p1"))
	if code(err) != connect.CodeInvalidArgument {
		t.Fatalf("bad date: %v", err)
	}
}

func TestDailyStreakAcrossDays(t *testing.T) {
	e := newEnv(t)
	e.clock = content.DailyEpoch.Add(9 * time.Hour)
	for i := 0; i < 3; i++ {
		day, _ := e.today(t)
		e.openDaily(t, "p1")
		res := e.diagnose(t, "p1", day.Date, "nowhere", arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED)
		if s := res.GetStreak(); s.GetCurrent() != int32(i+1) {
			t.Fatalf("day %d streak = %v", i+1, s)
		}
		e.clock = e.clock.Add(24 * time.Hour)
	}
	// A day off: the streak still shows until today is missed.
	st, err := e.daily.GetStreak(context.Background(), as(&arenav1.GetStreakRequest{}, "p1"))
	if err != nil {
		t.Fatal(err)
	}
	if st.Msg.GetStreak().GetCurrent() != 3 || st.Msg.GetPlayedToday() {
		t.Fatalf("next morning: %v", st.Msg)
	}
	e.clock = e.clock.Add(24 * time.Hour)
	st, err = e.daily.GetStreak(context.Background(), as(&arenav1.GetStreakRequest{}, "p1"))
	if err != nil {
		t.Fatal(err)
	}
	if s := st.Msg.GetStreak(); s.GetCurrent() != 0 || s.GetBest() != 3 {
		t.Fatalf("after a missed day: %v", s)
	}
}
