// Package showdown ranks a Weekly Showdown: each player's counted scores plus
// hack points, and a clan ranking from its members' best totals.
package showdown

import (
	"sort"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
)

const (
	// Scenarios is how many scenarios a showdown has.
	Scenarios = 3
	// What a hack is worth to the hacker.
	LandedPoints = 100
	MissedPoints = -25
	// A clan's total adds up its best ClanCounted members' totals, so a big
	// clan does not win by size alone and a small one can still compete.
	ClanCounted = 3
)

// Points is what a hack with this outcome is worth to its hacker.
func Points(o arenav1.HackOutcome) int {
	switch o {
	case arenav1.HackOutcome_HACK_OUTCOME_LANDED:
		return LandedPoints
	case arenav1.HackOutcome_HACK_OUTCOME_MISSED:
		return MissedPoints
	}
	return 0
}

// Standing is one player's place.
type Standing struct {
	Rank     int
	PlayerID string
	ClanID   string
	// -1 when the player has no scored entry for the scenario.
	Scores     [Scenarios]int
	Hacked     [Scenarios]bool
	HackPoints int
	Total      int
	// When the last counted entry was submitted; earlier wins a tie.
	FinishedAt time.Time
}

// ClanStanding is one clan's place.
type ClanStanding struct {
	Rank    int
	ClanID  string
	Total   int
	Players int
}

// Standings ranks every player with a counted entry. entries are the counted
// entries (store.CountedScores), hacks all of the showdown's hacks, and clans
// maps players to their clan. Higher totals first; a tie goes to whoever
// finished earlier, and players level on both share a rank.
func Standings(entries []store.Entry, hacks []store.Hack, clans map[string]string) []Standing {
	byPlayer := map[string]*Standing{}
	for _, e := range entries {
		if e.Scenario < 0 || e.Scenario >= Scenarios {
			continue
		}
		s := byPlayer[e.PlayerID]
		if s == nil {
			s = &Standing{PlayerID: e.PlayerID, ClanID: clans[e.PlayerID]}
			for i := range s.Scores {
				s.Scores[i] = -1
			}
			byPlayer[e.PlayerID] = s
		}
		score := e.Score
		if e.HackedBy != "" {
			score = e.HackedScore
			s.Hacked[e.Scenario] = true
		}
		s.Scores[e.Scenario] = score
		s.Total += score
		if e.CreatedAt.After(s.FinishedAt) {
			s.FinishedAt = e.CreatedAt
		}
	}
	for _, h := range hacks {
		if s := byPlayer[h.HackerID]; s != nil {
			p := Points(h.Outcome)
			s.HackPoints += p
			s.Total += p
		}
	}
	out := make([]Standing, 0, len(byPlayer))
	for _, s := range byPlayer {
		out = append(out, *s)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Total != b.Total {
			return a.Total > b.Total
		}
		if !a.FinishedAt.Equal(b.FinishedAt) {
			return a.FinishedAt.Before(b.FinishedAt)
		}
		return a.PlayerID < b.PlayerID
	})
	for i := range out {
		if i > 0 && out[i].Total == out[i-1].Total && out[i].FinishedAt.Equal(out[i-1].FinishedAt) {
			out[i].Rank = out[i-1].Rank
		} else {
			out[i].Rank = i + 1
		}
	}
	return out
}

// Clans ranks clans by the sum of their best ClanCounted members' totals,
// given standings in rank order. Ties go to the clan with more players, then
// share a rank.
func Clans(standings []Standing) []ClanStanding {
	byClan := map[string]*ClanStanding{}
	var order []string
	for _, s := range standings {
		if s.ClanID == "" {
			continue
		}
		c := byClan[s.ClanID]
		if c == nil {
			c = &ClanStanding{ClanID: s.ClanID}
			byClan[s.ClanID] = c
			order = append(order, s.ClanID)
		}
		if c.Players < ClanCounted {
			c.Total += s.Total
		}
		c.Players++
	}
	out := make([]ClanStanding, 0, len(order))
	for _, id := range order {
		out = append(out, *byClan[id])
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Total != b.Total {
			return a.Total > b.Total
		}
		if a.Players != b.Players {
			return a.Players > b.Players
		}
		return a.ClanID < b.ClanID
	})
	for i := range out {
		if i > 0 && out[i].Total == out[i-1].Total && out[i].Players == out[i-1].Players {
			out[i].Rank = out[i-1].Rank
		} else {
			out[i].Rank = i + 1
		}
	}
	return out
}
