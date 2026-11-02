package store

import (
	"context"
	"sync"

	arenav1 "arena/apps/api/gen/arena/v1"
	"google.golang.org/protobuf/proto"
)

// Memory is an in-process Store. Messages are cloned in and out so callers
// cannot mutate stored state.
type Memory struct {
	mu          sync.Mutex
	matches     map[string]*arenav1.Match
	submissions map[string]*arenav1.Submission
}

func NewMemory() *Memory {
	return &Memory{matches: map[string]*arenav1.Match{}, submissions: map[string]*arenav1.Submission{}}
}

func (m *Memory) CreateMatch(_ context.Context, match *arenav1.Match) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.matches[match.GetId()]; ok {
		return ErrConflict
	}
	m.matches[match.GetId()] = proto.Clone(match).(*arenav1.Match)
	return nil
}

func (m *Memory) GetMatch(_ context.Context, id string) (*arenav1.Match, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	match, ok := m.matches[id]
	if !ok {
		return nil, ErrNotFound
	}
	return proto.Clone(match).(*arenav1.Match), nil
}

func (m *Memory) CreateSubmission(_ context.Context, s *arenav1.Submission) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.matches[s.GetMatchId()]; !ok {
		return ErrNotFound
	}
	if _, ok := m.submissions[s.GetId()]; ok {
		return ErrConflict
	}
	m.submissions[s.GetId()] = proto.Clone(s).(*arenav1.Submission)
	return nil
}

func (m *Memory) GetSubmission(_ context.Context, id string) (*arenav1.Submission, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.submissions[id]
	if !ok {
		return nil, ErrNotFound
	}
	return proto.Clone(s).(*arenav1.Submission), nil
}

func (m *Memory) transition(id string, from, to arenav1.SubmissionStatus, apply func(*arenav1.Submission)) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.submissions[id]
	if !ok {
		return ErrNotFound
	}
	if s.GetStatus() != from {
		return ErrConflict
	}
	s.Status = to
	if apply != nil {
		apply(s)
	}
	return nil
}

func (m *Memory) StartSimulating(_ context.Context, id string) error {
	return m.transition(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, nil)
}

func (m *Memory) Complete(_ context.Context, id string, result *arenav1.SimResult) error {
	return m.transition(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED, func(s *arenav1.Submission) {
		s.Result = proto.Clone(result).(*arenav1.SimResult)
	})
}

func (m *Memory) Fail(_ context.Context, id string, reason string) error {
	return m.transition(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_FAILED, func(s *arenav1.Submission) {
		s.Error = reason
	})
}
