package store

import (
	"context"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
)

// Entry is one design a player submitted to one Weekly Showdown scenario.
type Entry struct {
	ID         string
	ShowdownID string
	Scenario   int
	PlayerID   string
	// Nil from CountedScores, which only needs the numbers.
	Design    *arenav1.Design
	Status    arenav1.SubmissionStatus
	Result    *arenav1.SimResult
	Error     string
	CreatedAt time.Time
	// From Result when scored: its score and whether the design held (no
	// failure moment).
	Score int
	Held  bool
	// Set when a hack landed on the entry; HackedScore then counts.
	HackedBy    string
	HackedScore int
}

// Hack is one extra chaos event a player threw at another player's entry.
type Hack struct {
	ID         string
	ShowdownID string
	EntryID    string
	Scenario   int
	HackerID   string
	TargetID   string
	Chaos      arenav1.ChaosKind
	Outcome    arenav1.HackOutcome
	// Set when simulated.
	Result    *arenav1.SimResult
	CreatedAt time.Time
}

// HackFilter picks a showdown's hacks; empty fields match anything.
type HackFilter struct {
	HackerID string
	TargetID string
}

// ShowdownStore is the Weekly Showdown part of Store.
type ShowdownStore interface {
	// CreateEntry stores a QUEUED entry.
	CreateEntry(ctx context.Context, e Entry) error
	GetEntry(ctx context.Context, id string) (Entry, error)
	// StartEntry moves QUEUED to SIMULATING, or returns ErrConflict.
	StartEntry(ctx context.Context, id string) error
	// CompleteEntry records the result and moves SIMULATING to SCORED, or
	// returns ErrConflict.
	CompleteEntry(ctx context.Context, id string, result *arenav1.SimResult) error
	// FailEntry records an error and moves SIMULATING to FAILED.
	FailEntry(ctx context.Context, id string, reason string) error
	// PlayerEntries returns the player's entry per scenario that counts: the
	// newest scored one, or the newest of all when none is scored yet. Ordered
	// by scenario.
	PlayerEntries(ctx context.Context, showdownID, playerID string) ([]Entry, error)
	// CountedScores returns every player's newest scored entry per scenario,
	// without designs or results.
	CountedScores(ctx context.Context, showdownID string) ([]Entry, error)

	// CreateHack stores a PENDING hack. ErrConflict when the hacker already
	// hacked the entry.
	CreateHack(ctx context.Context, h Hack) error
	GetHack(ctx context.Context, id string) (Hack, error)
	// FinishHack records the hack's run and outcome. A LANDED outcome marks the
	// entry hacked, unless another hack already did, which makes this one
	// BEATEN. ErrConflict when the hack is no longer pending.
	FinishHack(ctx context.Context, id string, result *arenav1.SimResult, outcome arenav1.HackOutcome) (Hack, error)
	// Hacks lists a showdown's hacks, newest first.
	Hacks(ctx context.Context, showdownID string, f HackFilter) ([]Hack, error)
}

// scored fills in an entry's numbers from its result.
func (e *Entry) scored(r *arenav1.SimResult) {
	e.Result = r
	e.Score = int(r.GetSummary().GetScore())
	e.Held = r.GetFailure() == nil
}
