// Package store persists matches and submissions. Postgres is the real
// implementation; Memory backs tests and running the API with no database.
package store

import (
	"context"
	"errors"

	arenav1 "arena/apps/api/gen/arena/v1"
)

var (
	ErrNotFound = errors.New("store: not found")
	// ErrConflict means the submission was not in the state the caller expected.
	ErrConflict = errors.New("store: state conflict")
)

// Store is the persistence the API and the worker share.
type Store interface {
	CreateMatch(ctx context.Context, m *arenav1.Match) error
	GetMatch(ctx context.Context, id string) (*arenav1.Match, error)

	CreateSubmission(ctx context.Context, s *arenav1.Submission) error
	GetSubmission(ctx context.Context, id string) (*arenav1.Submission, error)

	// StartSimulating moves QUEUED to SIMULATING. It returns ErrConflict if the
	// submission is in any other state, so a redelivered job is not run twice.
	StartSimulating(ctx context.Context, id string) error
	// Complete records the authoritative result and moves to SCORED.
	Complete(ctx context.Context, id string, result *arenav1.SimResult) error
	// Fail records an error and moves to FAILED.
	Fail(ctx context.Context, id string, reason string) error
}
