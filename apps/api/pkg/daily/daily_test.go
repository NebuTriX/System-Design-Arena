package daily

import (
	"testing"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
	"arena/content"
	"arena/engine/sim"
)

func TestStreak(t *testing.T) {
	days := func(dates ...string) []store.DailyDay {
		var out []store.DailyDay
		for i, d := range dates {
			out = append(out, store.DailyDay{Date: d, Solved: i%2 == 0})
		}
		return out
	}
	for _, c := range []struct {
		name          string
		days          []store.DailyDay
		today         string
		current, best int32
	}{
		{"never played", nil, "2026-11-20", 0, 0},
		{"played today", days("2026-11-20"), "2026-11-20", 1, 1},
		{"played yesterday", days("2026-11-18", "2026-11-19"), "2026-11-20", 2, 2},
		{"missed yesterday", days("2026-11-17", "2026-11-18"), "2026-11-20", 0, 2},
		{"broken then rebuilt", days("2026-11-10", "2026-11-11", "2026-11-12", "2026-11-19", "2026-11-20"), "2026-11-20", 2, 3},
		{"across a month", days("2026-11-30", "2026-12-01"), "2026-12-01", 2, 2},
	} {
		s := Streak(c.days, c.today)
		if s.GetCurrent() != c.current || s.GetBest() != c.best || s.GetPlayed() != int32(len(c.days)) {
			t.Errorf("%s: streak = %v, want current %d best %d", c.name, s, c.current, c.best)
		}
	}
	if s := Streak(days("2026-11-19", "2026-11-20", "2026-11-21"), "2026-11-21"); s.GetSolved() != 2 || s.GetLastDate() != "2026-11-21" {
		t.Errorf("solved and last date: %v", s)
	}
}

func TestGrade(t *testing.T) {
	ans := content.Answer{Part: "db", Cause: sim.ChaosCacheFlush}
	opened := time.Unix(1_800_000_000, 0)
	flush := arenav1.ChaosKind_CHAOS_KIND_CACHE_FLUSH
	if d := Grade(ans, "db", flush, opened, opened.Add(90*time.Second)); !d.GetPartCorrect() || !d.GetCauseCorrect() || d.GetElapsedMs() != 90_000 {
		t.Errorf("right answer: %v", d)
	}
	if d := Grade(ans, "app", flush, opened, opened.Add(time.Second)); d.GetPartCorrect() || !d.GetCauseCorrect() || d.GetAnswerPartId() != "db" {
		t.Errorf("wrong part: %v", d)
	}
	if d := Grade(ans, "db", flush, opened, opened.Add(DiagnoseTime+Grace)); d.GetTimedOut() {
		t.Errorf("an answer inside the grace is on time: %v", d)
	}
	if d := Grade(ans, "db", flush, opened, opened.Add(DiagnoseTime+Grace+time.Millisecond)); !d.GetTimedOut() || d.GetPartCorrect() || d.GetCauseCorrect() {
		t.Errorf("late answer: %v", d)
	}
}

// Every puzzle's log is deterministic, never names a part outside the design,
// and shows something going wrong.
func TestLogEveryPuzzle(t *testing.T) {
	cat, err := content.Default()
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range cat.Puzzles() {
		out, err := p.Outage()
		if err != nil {
			t.Fatal(err)
		}
		lines := Log(out)
		ids := map[string]bool{"": true}
		for _, n := range p.Design.Nodes {
			ids[n.ID] = true
		}
		dropping := false
		for _, l := range lines {
			if !ids[l.GetNodeId()] {
				t.Errorf("%s: log names unknown part %q", p.ID, l.GetNodeId())
			}
			dropping = dropping || l.GetCode() == arenav1.LogCode_LOG_CODE_DROPPING
		}
		if !dropping || len(lines) > maxLines {
			t.Errorf("%s: %d lines, dropping %v", p.ID, len(lines), dropping)
		}
		again := Log(out)
		for i := range lines {
			if lines[i].String() != again[i].String() {
				t.Fatalf("%s: log is not deterministic at line %d", p.ID, i)
			}
		}
	}
}

func TestMovesCostAndBudget(t *testing.T) {
	cat, err := content.Default()
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range cat.Puzzles() {
		base := sim.Cost(p.Design.Sim())
		affordable := 0
		for _, m := range Moves(p) {
			if m.GetCost() <= 0 || m.GetKind() == arenav1.MoveKind_MOVE_KIND_UNSPECIFIED {
				t.Errorf("%s: move %v", p.ID, m)
			}
			if m.GetAffordable() != (base+int(m.GetCost()) <= p.Budget) {
				t.Errorf("%s: move %s affordable = %v at cost %d of %d", p.ID, m.GetId(), m.GetAffordable(), base+int(m.GetCost()), p.Budget)
			}
			if m.GetAffordable() {
				affordable++
			}
		}
		if affordable < 2 {
			t.Errorf("%s: only %d affordable moves", p.ID, affordable)
		}
	}
}
