package store

import (
	"context"
	"sort"

	"google.golang.org/protobuf/proto"

	arenav1 "arena/apps/api/gen/arena/v1"
)

func cloneEntry(e Entry) Entry {
	if e.Design != nil {
		e.Design = proto.Clone(e.Design).(*arenav1.Design)
	}
	if e.Result != nil {
		e.Result = proto.Clone(e.Result).(*arenav1.SimResult)
	}
	return e
}

func cloneHack(h Hack) Hack {
	if h.Result != nil {
		h.Result = proto.Clone(h.Result).(*arenav1.SimResult)
	}
	return h
}

func (m *Memory) CreateEntry(_ context.Context, e Entry) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.entries[e.ID]; ok {
		return ErrConflict
	}
	m.entries[e.ID] = cloneEntry(e)
	return nil
}

func (m *Memory) GetEntry(_ context.Context, id string) (Entry, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.entries[id]
	if !ok {
		return Entry{}, ErrNotFound
	}
	return cloneEntry(e), nil
}

func (m *Memory) moveEntry(id string, from, to arenav1.SubmissionStatus, change func(*Entry)) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	e, ok := m.entries[id]
	switch {
	case !ok:
		return ErrNotFound
	case e.Status != from:
		return ErrConflict
	}
	e.Status = to
	if change != nil {
		change(&e)
	}
	m.entries[id] = e
	return nil
}

func (m *Memory) StartEntry(_ context.Context, id string) error {
	return m.moveEntry(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, nil)
}

func (m *Memory) CompleteEntry(_ context.Context, id string, result *arenav1.SimResult) error {
	r := proto.Clone(result).(*arenav1.SimResult)
	return m.moveEntry(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED,
		func(e *Entry) { e.scored(r) })
}

func (m *Memory) FailEntry(_ context.Context, id string, reason string) error {
	return m.moveEntry(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_FAILED,
		func(e *Entry) { e.Error = reason })
}

// newestFirst orders entries by creation, newest first, ties by ID.
func newestFirst(es []Entry) {
	sort.Slice(es, func(i, j int) bool {
		if !es[i].CreatedAt.Equal(es[j].CreatedAt) {
			return es[i].CreatedAt.After(es[j].CreatedAt)
		}
		return es[i].ID > es[j].ID
	})
}

func (m *Memory) PlayerEntries(_ context.Context, showdownID, playerID string) ([]Entry, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var mine []Entry
	for _, e := range m.entries {
		if e.ShowdownID == showdownID && e.PlayerID == playerID {
			mine = append(mine, e)
		}
	}
	newestFirst(mine)
	pick := map[int]Entry{}
	for _, e := range mine {
		cur, ok := pick[e.Scenario]
		scored := e.Status == arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED
		if !ok || (scored && cur.Status != arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED) {
			pick[e.Scenario] = e
		}
	}
	out := make([]Entry, 0, len(pick))
	for _, e := range pick {
		out = append(out, cloneEntry(e))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Scenario < out[j].Scenario })
	return out, nil
}

func (m *Memory) CountedScores(_ context.Context, showdownID string) ([]Entry, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var scored []Entry
	for _, e := range m.entries {
		if e.ShowdownID == showdownID && e.Status == arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED {
			scored = append(scored, e)
		}
	}
	newestFirst(scored)
	type key struct {
		player   string
		scenario int
	}
	seen := map[key]bool{}
	var out []Entry
	for _, e := range scored {
		k := key{e.PlayerID, e.Scenario}
		if seen[k] {
			continue
		}
		seen[k] = true
		e.Design, e.Result = nil, nil
		out = append(out, e)
	}
	return out, nil
}

func (m *Memory) CreateHack(_ context.Context, h Hack) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.entries[h.EntryID]; !ok {
		return ErrNotFound
	}
	for _, o := range m.hacks {
		if o.ID == h.ID || (o.EntryID == h.EntryID && o.HackerID == h.HackerID) {
			return ErrConflict
		}
	}
	m.hacks[h.ID] = cloneHack(h)
	return nil
}

func (m *Memory) GetHack(_ context.Context, id string) (Hack, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	h, ok := m.hacks[id]
	if !ok {
		return Hack{}, ErrNotFound
	}
	return cloneHack(h), nil
}

func (m *Memory) FinishHack(_ context.Context, id string, result *arenav1.SimResult, outcome arenav1.HackOutcome) (Hack, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	h, ok := m.hacks[id]
	switch {
	case !ok:
		return Hack{}, ErrNotFound
	case h.Outcome != arenav1.HackOutcome_HACK_OUTCOME_PENDING:
		return Hack{}, ErrConflict
	}
	if result != nil {
		h.Result = proto.Clone(result).(*arenav1.SimResult)
	}
	if outcome == arenav1.HackOutcome_HACK_OUTCOME_LANDED {
		e := m.entries[h.EntryID]
		if e.HackedBy != "" {
			outcome = arenav1.HackOutcome_HACK_OUTCOME_BEATEN
		} else {
			e.HackedBy, e.HackedScore = h.ID, int(result.GetSummary().GetScore())
			m.entries[h.EntryID] = e
		}
	}
	h.Outcome = outcome
	m.hacks[id] = h
	return cloneHack(h), nil
}

func (m *Memory) Hacks(_ context.Context, showdownID string, f HackFilter) ([]Hack, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []Hack
	for _, h := range m.hacks {
		if h.ShowdownID == showdownID && (f.HackerID == "" || h.HackerID == f.HackerID) && (f.TargetID == "" || h.TargetID == f.TargetID) {
			out = append(out, cloneHack(h))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].CreatedAt.After(out[j].CreatedAt)
		}
		return out[i].ID > out[j].ID
	})
	return out, nil
}
