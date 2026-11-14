// Package store persists matches, submissions, ghosts, ratings and Daily
// Outage plays. Postgres is
// the real implementation; Memory backs tests and running the API with no
// database.
package store

import (
	"context"
	"errors"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
)

var (
	ErrNotFound = errors.New("store: not found")
	// ErrConflict means the submission was not in the state the caller expected.
	ErrConflict = errors.New("store: state conflict")
)

// Ghost is a design players can be matched against: a seed design from
// content/ (PlayerID empty) or a player's rated submission.
type Ghost struct {
	ID         string
	Format     arenav1.Format
	ScenarioID string
	Name       string
	// The rating it plays at: its own player's rating when it was recorded.
	Rating   int
	PlayerID string
	Design   *arenav1.Design
}

// Rated settles a rated submission inside Complete: the player's rating moves
// by Elo against OpponentRating, and the design becomes a ghost at the
// player's rating before the game.
type Rated struct {
	PlayerID       string
	Format         arenav1.Format
	OpponentRating int
	// Elo score: 1 win, 0.5 draw, 0 loss.
	Score float64
	// Its ID, format, scenario, name, player and design; Rating is filled in.
	Ghost Ghost
}

// Completion is everything a scored submission records at once.
type Completion struct {
	Result *arenav1.SimResult
	// Nil when the match has no opponent.
	Showdown *arenav1.Showdown
	// Nil when the submission is not rated. When set, Complete fills in
	// Showdown.Rating, which must then be non-nil.
	Rated *Rated
}

// Store is the persistence the API and the worker share.
type Store interface {
	CreateMatch(ctx context.Context, m *arenav1.Match) error
	GetMatch(ctx context.Context, id string) (*arenav1.Match, error)

	// CreateSubmission stores a QUEUED submission. Only one submission per
	// match is rated: if s is marked rated (Unrated unspecified) and another
	// already is, s is stored as a retry and s.Unrated is updated to say so.
	CreateSubmission(ctx context.Context, s *arenav1.Submission) error
	GetSubmission(ctx context.Context, id string) (*arenav1.Submission, error)

	// StartSimulating moves QUEUED to SIMULATING. It returns ErrConflict if the
	// submission is in any other state, so a redelivered job is not run twice.
	StartSimulating(ctx context.Context, id string) error
	// Complete records the authoritative result, the showdown and (when rated)
	// the rating change in one step, and moves SIMULATING to SCORED. It returns
	// ErrConflict in any other state, so a rating is never applied twice.
	Complete(ctx context.Context, id string, c Completion) error
	// Fail records an error and moves to FAILED.
	Fail(ctx context.Context, id string, reason string) error

	// SeedGhosts adds the given ghosts, leaving any that already exist alone.
	SeedGhosts(ctx context.Context, ghosts []Ghost) error
	// NearestGhosts returns up to n ghosts of the format closest to rating,
	// never one recorded by excludePlayer. scenarioID, when set, limits them to
	// that scenario. Ties break by ID, so the result is stable.
	NearestGhosts(ctx context.Context, format arenav1.Format, scenarioID string, rating int, excludePlayer string, n int) ([]Ghost, error)
	GetGhost(ctx context.Context, id string) (Ghost, error)

	// GetRating returns the player's rating and rated games in the format,
	// or the default rating and 0 when they have not played it.
	GetRating(ctx context.Context, playerID string, format arenav1.Format) (rating, games int, err error)

	// OpenDaily records that the player opened the day's Daily Outage at the
	// given time, unless they already had, and returns their play of it.
	OpenDaily(ctx context.Context, playerID, date string, at time.Time) (DailyPlay, error)
	// GetDailyPlay returns the player's play of a day, or ErrNotFound.
	GetDailyPlay(ctx context.Context, playerID, date string) (DailyPlay, error)
	// Diagnose records the player's answer. ErrNotFound if they never opened
	// the day, ErrConflict if they already answered.
	Diagnose(ctx context.Context, playerID, date string, d *arenav1.Diagnosis) error
	// FixDaily records the player's one fix. ErrNotFound if they never opened
	// the day, ErrConflict if they have not answered yet or already tried one.
	FixDaily(ctx context.Context, playerID, date string, f DailyFix) error
	// DailyDays lists the days the player answered, oldest first.
	DailyDays(ctx context.Context, playerID string) ([]DailyDay, error)
}

// DailyPlay is one player's play of one Daily Outage day.
type DailyPlay struct {
	PlayerID string
	// YYYY-MM-DD, India time.
	Date     string
	OpenedAt time.Time
	// Nil until the player answers.
	Diagnosis *arenav1.Diagnosis
	// Nil until the player tries a fix.
	Fix *DailyFix
}

// DailyFix is the move a player tried and whether it held. The fixed design
// and its result are rebuilt from the content when needed.
type DailyFix struct {
	MoveID string
	Held   bool
}

// DailyDay is a day the player answered, for streaks.
type DailyDay struct {
	Date string
	// Both steps of the diagnosis were right.
	Solved bool
}
