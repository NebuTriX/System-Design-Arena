package showdown

import (
	"testing"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
)

var t0 = time.Date(2026, 11, 22, 20, 0, 0, 0, time.UTC)

func entry(player string, scenario, score int, minute int) store.Entry {
	return store.Entry{PlayerID: player, Scenario: scenario, Score: score, CreatedAt: t0.Add(time.Duration(minute) * time.Minute)}
}

func TestStandingsAddScoresAndHackPoints(t *testing.T) {
	hacked := entry("bo", 1, 900, 20)
	hacked.HackedBy, hacked.HackedScore = "hck_1", 400
	entries := []store.Entry{
		entry("ana", 0, 800, 10), entry("ana", 1, 700, 30),
		entry("bo", 0, 850, 5), hacked,
		entry("cy", 2, 1000, 40),
	}
	hacks := []store.Hack{
		{HackerID: "ana", Outcome: arenav1.HackOutcome_HACK_OUTCOME_LANDED},
		{HackerID: "ana", Outcome: arenav1.HackOutcome_HACK_OUTCOME_MISSED},
		{HackerID: "cy", Outcome: arenav1.HackOutcome_HACK_OUTCOME_BEATEN},
		{HackerID: "cy", Outcome: arenav1.HackOutcome_HACK_OUTCOME_PENDING},
		// Hackers without an entry never get a standing.
		{HackerID: "drive-by", Outcome: arenav1.HackOutcome_HACK_OUTCOME_LANDED},
	}
	got := Standings(entries, hacks, map[string]string{"ana": "cln_a"})
	if len(got) != 3 {
		t.Fatalf("%d standings, want 3: %+v", len(got), got)
	}
	ana, bo, cy := got[0], got[1], got[2]
	if ana.PlayerID != "ana" || ana.Total != 800+700+100-25 || ana.HackPoints != 75 || ana.Rank != 1 || ana.ClanID != "cln_a" {
		t.Fatalf("first %+v", ana)
	}
	if ana.Scores != [3]int{800, 700, -1} || !ana.FinishedAt.Equal(t0.Add(30*time.Minute)) {
		t.Fatalf("ana scores %v finished %v", ana.Scores, ana.FinishedAt)
	}
	if bo.PlayerID != "bo" || bo.Total != 850+400 || bo.Hacked != [3]bool{false, true, false} || bo.Rank != 2 {
		t.Fatalf("second %+v", bo)
	}
	if cy.PlayerID != "cy" || cy.Total != 1000 || cy.HackPoints != 0 || cy.Rank != 3 {
		t.Fatalf("third %+v", cy)
	}
}

func TestTiesGoToWhoeverFinishedFirst(t *testing.T) {
	got := Standings([]store.Entry{entry("late", 0, 500, 30), entry("early", 0, 500, 10), entry("same", 0, 500, 10)}, nil, nil)
	if got[0].PlayerID != "early" || got[1].PlayerID != "same" || got[2].PlayerID != "late" {
		t.Fatalf("order %v %v %v", got[0].PlayerID, got[1].PlayerID, got[2].PlayerID)
	}
	if got[0].Rank != 1 || got[1].Rank != 1 || got[2].Rank != 3 {
		t.Fatalf("ranks %d %d %d, want 1 1 3", got[0].Rank, got[1].Rank, got[2].Rank)
	}
}

func TestClansCountTheirBestMembers(t *testing.T) {
	var entries []store.Entry
	clans := map[string]string{}
	// Big clan: five members of 500 count 3 x 500. Small clan: two of 800.
	for i, p := range []string{"b1", "b2", "b3", "b4", "b5"} {
		entries = append(entries, entry(p, 0, 500, i))
		clans[p] = "big"
	}
	for i, p := range []string{"s1", "s2"} {
		entries = append(entries, entry(p, 0, 800, i))
		clans[p] = "small"
	}
	entries = append(entries, entry("loner", 0, 999, 0))
	got := Clans(Standings(entries, nil, clans))
	if len(got) != 2 {
		t.Fatalf("%d clans, want 2", len(got))
	}
	if got[0].ClanID != "small" || got[0].Total != 1600 || got[0].Players != 2 || got[0].Rank != 1 {
		t.Fatalf("first %+v", got[0])
	}
	if got[1].ClanID != "big" || got[1].Total != 1500 || got[1].Players != 5 || got[1].Rank != 2 {
		t.Fatalf("second %+v", got[1])
	}
}
