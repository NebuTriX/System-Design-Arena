package daily

import (
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
)

// Streak counts a player's days in a row from the days they answered (oldest
// first). The current streak runs up to today, or up to yesterday while today
// is still unplayed, so it does not break before the player has had the chance.
func Streak(days []store.DailyDay, today string) *arenav1.Streak {
	s := &arenav1.Streak{Played: int32(len(days))}
	run := 0
	var prev time.Time
	for i, d := range days {
		t, err := time.Parse(time.DateOnly, d.Date)
		if err != nil {
			continue
		}
		if i > 0 && t.Sub(prev) == 24*time.Hour {
			run++
		} else {
			run = 1
		}
		prev = t
		s.Best = max(s.Best, int32(run))
		if d.Solved {
			s.Solved++
		}
	}
	if len(days) == 0 {
		return s
	}
	s.LastDate = days[len(days)-1].Date
	now, err := time.Parse(time.DateOnly, today)
	if err == nil {
		if gap := now.Sub(prev); gap == 0 || gap == 24*time.Hour {
			s.Current = int32(run)
		}
	}
	return s
}
