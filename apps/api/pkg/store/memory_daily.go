package store

import (
	"context"
	"sort"
	"time"

	"google.golang.org/protobuf/proto"

	arenav1 "arena/apps/api/gen/arena/v1"
)

// clone copies a play so callers cannot mutate stored state.
func (p DailyPlay) clone() DailyPlay {
	if p.Diagnosis != nil {
		p.Diagnosis = proto.Clone(p.Diagnosis).(*arenav1.Diagnosis)
	}
	if p.Fix != nil {
		f := *p.Fix
		p.Fix = &f
	}
	return p
}

func (m *Memory) OpenDaily(_ context.Context, player, date string, at time.Time) (DailyPlay, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := dailyKey{player, date}
	p, ok := m.daily[k]
	if !ok {
		p = DailyPlay{PlayerID: player, Date: date, OpenedAt: at}
		m.daily[k] = p
	}
	return p.clone(), nil
}

func (m *Memory) GetDailyPlay(_ context.Context, player, date string) (DailyPlay, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	p, ok := m.daily[dailyKey{player, date}]
	if !ok {
		return DailyPlay{}, ErrNotFound
	}
	return p.clone(), nil
}

func (m *Memory) Diagnose(_ context.Context, player, date string, d *arenav1.Diagnosis) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := dailyKey{player, date}
	p, ok := m.daily[k]
	switch {
	case !ok:
		return ErrNotFound
	case p.Diagnosis != nil:
		return ErrConflict
	}
	p.Diagnosis = proto.Clone(d).(*arenav1.Diagnosis)
	m.daily[k] = p
	return nil
}

func (m *Memory) FixDaily(_ context.Context, player, date string, f DailyFix) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := dailyKey{player, date}
	p, ok := m.daily[k]
	switch {
	case !ok:
		return ErrNotFound
	case p.Diagnosis == nil || p.Fix != nil:
		return ErrConflict
	}
	p.Fix = &f
	m.daily[k] = p
	return nil
}

func (m *Memory) DailyDays(_ context.Context, player string) ([]DailyDay, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []DailyDay
	for k, p := range m.daily {
		if k.player != player || p.Diagnosis == nil {
			continue
		}
		out = append(out, DailyDay{Date: k.date, Solved: p.Diagnosis.GetPartCorrect() && p.Diagnosis.GetCauseCorrect()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	return out, nil
}
