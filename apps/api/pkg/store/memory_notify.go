package store

import (
	"context"
	"sort"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
)

type sentKey struct {
	player string
	kind   arenav1.NotificationKind
	key    string
}

type prefKey struct {
	player string
	kind   arenav1.NotificationKind
}

func (m *Memory) SaveDevice(_ context.Context, d Device) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.devices[d.Address]; !ok {
		m.deviceOrder = append(m.deviceOrder, d.Address)
	}
	m.devices[d.Address] = d
	return nil
}

func (m *Memory) DeleteDevice(_ context.Context, playerID, address string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if d, ok := m.devices[address]; ok && (playerID == "" || d.PlayerID == playerID) {
		delete(m.devices, address)
	}
	return nil
}

func (m *Memory) Devices(_ context.Context, playerID string) ([]Device, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []Device
	for _, a := range m.deviceOrder {
		if d, ok := m.devices[a]; ok && d.PlayerID == playerID {
			out = append(out, d)
		}
	}
	return out, nil
}

func (m *Memory) PlayersWithDevices(_ context.Context) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.playersWithDevices(), nil
}

func (m *Memory) playersWithDevices() []string {
	seen := map[string]bool{}
	var out []string
	for _, d := range m.devices {
		if !seen[d.PlayerID] {
			seen[d.PlayerID] = true
			out = append(out, d.PlayerID)
		}
	}
	sort.Strings(out)
	return out
}

func (m *Memory) NotificationsOff(_ context.Context, playerID string) (map[arenav1.NotificationKind]bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	off := map[arenav1.NotificationKind]bool{}
	for k, on := range m.prefs {
		if k.player == playerID && !on {
			off[k.kind] = true
		}
	}
	return off, nil
}

func (m *Memory) SetNotification(_ context.Context, playerID string, kind arenav1.NotificationKind, enabled bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.prefs[prefKey{playerID, kind}] = enabled
	return nil
}

func (m *Memory) ClaimNotification(_ context.Context, playerID string, kind arenav1.NotificationKind, key string, at time.Time) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := sentKey{playerID, kind, key}
	if _, ok := m.sent[k]; ok {
		return false, nil
	}
	m.sent[k] = at
	return true, nil
}

func (m *Memory) StreaksAtRisk(_ context.Context, yesterday, today string) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	answered := func(p, day string) bool {
		play, ok := m.daily[dailyKey{p, day}]
		return ok && play.Diagnosis != nil
	}
	var out []string
	for _, p := range m.playersWithDevices() {
		if answered(p, yesterday) && !answered(p, today) {
			out = append(out, p)
		}
	}
	return out, nil
}
