package notify

import (
	"context"
	"fmt"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/content"
)

// India time, which the Daily Outage and the Weekly Showdown run on.
var ist = time.FixedZone("IST", 5*3600+30*60)

const (
	// The streak reminder goes out from this hour (India time) until the day
	// is nearly over, to players who answered yesterday but not yet today.
	StreakHour = 20
	streakLast = 23*time.Hour + 30*time.Minute
	// The showdown reminder goes out this long before the start.
	ShowdownLead = 15 * time.Minute
	// How often the scheduler looks.
	tick = time.Minute
)

// Scheduler sends the reminders that depend on the time rather than on
// something a player did. Every API instance may run one: the store makes sure
// each player gets each reminder once.
type Scheduler struct {
	N *Notifier
	// The showdown players are looking at now (it may be moved for dev).
	Week func(now time.Time) content.Week
	// The week's set, for the reminder's words.
	Set func(w content.Week) (title string)
}

// Loop runs Due every minute until ctx is done.
func (s Scheduler) Loop(ctx context.Context) {
	t := time.NewTicker(tick)
	defer t.Stop()
	for {
		s.Due(ctx, s.N.now())
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// Due sends whatever is due at now.
func (s Scheduler) Due(ctx context.Context, now time.Time) {
	if err := s.streaks(ctx, now); err != nil {
		s.N.Log.Error("streak reminders", "err", err)
	}
	if err := s.showdown(ctx, now); err != nil {
		s.N.Log.Error("showdown reminders", "err", err)
	}
}

func (s Scheduler) streaks(ctx context.Context, now time.Time) error {
	local := now.In(ist)
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, ist)
	if since := local.Sub(midnight); since < StreakHour*time.Hour || since >= streakLast {
		return nil
	}
	today := midnight.Format(time.DateOnly)
	yesterday := midnight.AddDate(0, 0, -1).Format(time.DateOnly)
	players, err := s.N.Store.StreaksAtRisk(ctx, yesterday, today)
	if err != nil {
		return err
	}
	for _, p := range players {
		if _, err := s.N.Notify(ctx, StreakAtRisk(p, today)); err != nil {
			return err
		}
	}
	return nil
}

func (s Scheduler) showdown(ctx context.Context, now time.Time) error {
	w := s.Week(now)
	if now.Before(w.Starts.Add(-ShowdownLead)) || !now.Before(w.Starts) {
		return nil
	}
	players, err := s.N.Store.PlayersWithDevices(ctx)
	if err != nil {
		return err
	}
	title := ""
	if s.Set != nil {
		title = s.Set(w)
	}
	for _, p := range players {
		if _, err := s.N.Notify(ctx, ShowdownStarting(p, w, title, now)); err != nil {
			return err
		}
	}
	return nil
}

// StreakAtRisk reminds a player their Daily Outage streak ends at midnight.
func StreakAtRisk(player, today string) Message {
	return Message{
		PlayerID: player, Kind: arenav1.NotificationKind_NOTIFICATION_KIND_STREAK_AT_RISK, Key: today,
		Title: "🔥 Your streak ends at midnight",
		Body:  "Today's Daily Outage takes two minutes. Find where it broke and keep the streak alive.",
		Path:  "/daily",
	}
}

// ShowdownStarting tells a player the Weekly Showdown starts soon.
func ShowdownStarting(player string, w content.Week, title string, now time.Time) Message {
	mins := int(w.Starts.Sub(now).Round(time.Minute) / time.Minute)
	when := "in a few minutes"
	if mins > 1 {
		when = fmt.Sprintf("in %d minutes", mins)
	}
	name := fmt.Sprintf("Weekly Showdown #%d", w.Number)
	if title != "" {
		name += ": " + title
	}
	return Message{
		PlayerID: player, Kind: arenav1.NotificationKind_NOTIFICATION_KIND_SHOWDOWN_STARTING, Key: w.Date,
		Title: "⚡ The Weekly Showdown starts " + when,
		Body:  name + ". Three scenarios, 45 minutes to build, then 15 to hack each other.",
		Path:  "/showdown",
	}
}

// Hacked tells a player a hack landed on their design.
func Hacked(target, hackID, hacker, scenario string, chaos arenav1.ChaosKind, score int) Message {
	return Message{
		PlayerID: target, Kind: arenav1.NotificationKind_NOTIFICATION_KIND_HACKED, Key: hackID,
		Title: "⚡ You were hacked",
		Body:  fmt.Sprintf("%s broke your %s design with %s. It now scores %d.", hacker, scenario, chaosWords[chaos], score),
		Path:  "/showdown",
	}
}

// RivalPassed tells a player a friend's rating just passed theirs.
func RivalPassed(player, submissionID, friend string, format arenav1.Format, theirs, yours int) Message {
	return Message{
		PlayerID: player, Kind: arenav1.NotificationKind_NOTIFICATION_KIND_RIVAL_PASSED, Key: submissionID,
		Title: fmt.Sprintf("%s passed you in %s", friend, formatWords[format]),
		Body:  fmt.Sprintf("They're on %d, you're on %d. One win takes it back.", theirs, yours),
		Path:  "/",
	}
}

var chaosWords = map[arenav1.ChaosKind]string{
	arenav1.ChaosKind_CHAOS_KIND_TRAFFIC_SPIKE:      "a traffic spike",
	arenav1.ChaosKind_CHAOS_KIND_NODE_CRASH:         "a node crash",
	arenav1.ChaosKind_CHAOS_KIND_DB_PRIMARY_FAILURE: "a database primary failure",
	arenav1.ChaosKind_CHAOS_KIND_CACHE_FLUSH:        "a cache flush",
	arenav1.ChaosKind_CHAOS_KIND_HOT_KEY:            "a hot key",
	arenav1.ChaosKind_CHAOS_KIND_SLOW_DEPENDENCY:    "a slow dependency",
}

var formatWords = map[arenav1.Format]string{
	arenav1.Format_FORMAT_BLITZ:       "Blitz",
	arenav1.Format_FORMAT_QUICK_BUILD: "Quick Build",
}
