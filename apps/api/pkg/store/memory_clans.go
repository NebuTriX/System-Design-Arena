package store

import (
	"context"
	"sort"
	"strings"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
)

// count fills in a clan's member count. Must be called with m.mu held.
func (m *Memory) count(c Clan) Clan {
	c.Members = 0
	for _, id := range m.memberOf {
		if id == c.ID {
			c.Members++
		}
	}
	return c
}

func (m *Memory) CreateClan(_ context.Context, c Clan) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, o := range m.clans {
		if o.Tag == c.Tag {
			return ErrTagTaken
		}
		if strings.EqualFold(o.Name, c.Name) {
			return ErrNameTaken
		}
	}
	if _, in := m.memberOf[c.OwnerID]; in {
		return ErrConflict
	}
	now := time.Now()
	c.Created, c.Members = now, 0
	m.clans[c.ID] = c
	m.memberOf[c.OwnerID] = c.ID
	m.members[c.OwnerID] = ClanMember{PlayerID: c.OwnerID, Joined: now}
	return nil
}

func (m *Memory) GetClan(_ context.Context, idOrTag string) (Clan, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if c, ok := m.clans[idOrTag]; ok {
		return m.count(c), nil
	}
	for _, c := range m.clans {
		if strings.EqualFold(c.Tag, idOrTag) {
			return m.count(c), nil
		}
	}
	return Clan{}, ErrNotFound
}

func (m *Memory) SearchClans(_ context.Context, query string, t arenav1.ClanType, n int) ([]Clan, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	q := strings.ToLower(strings.TrimSpace(query))
	var out []Clan
	for _, c := range m.clans {
		if t != arenav1.ClanType_CLAN_TYPE_UNSPECIFIED && c.Type != t {
			continue
		}
		if q == "" || strings.EqualFold(c.Tag, q) || wordPrefix(strings.ToLower(c.Name), q) {
			out = append(out, m.count(c))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Members != out[j].Members {
			return out[i].Members > out[j].Members
		}
		return out[i].Name < out[j].Name
	})
	if len(out) > n {
		out = out[:n]
	}
	return out, nil
}

func (m *Memory) ClanMembers(_ context.Context, clanID string) ([]ClanMember, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.clanMembers(clanID), nil
}

// clanMembers must be called with m.mu held.
func (m *Memory) clanMembers(clanID string) []ClanMember {
	var out []ClanMember
	for p, id := range m.memberOf {
		if id == clanID {
			out = append(out, m.members[p])
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].Joined.Equal(out[j].Joined) {
			return out[i].Joined.Before(out[j].Joined)
		}
		return out[i].PlayerID < out[j].PlayerID
	})
	return out
}

// leave must be called with m.mu held.
func (m *Memory) leave(player string) string {
	clanID, ok := m.memberOf[player]
	if !ok {
		return ""
	}
	delete(m.memberOf, player)
	delete(m.members, player)
	c := m.clans[clanID]
	if c.OwnerID == player {
		if rest := m.clanMembers(clanID); len(rest) > 0 {
			c.OwnerID = rest[0].PlayerID
			m.clans[clanID] = c
		} else {
			delete(m.clans, clanID)
		}
	}
	return clanID
}

func (m *Memory) JoinClan(_ context.Context, player, clanID string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.memberOf[player] == clanID {
		return "", nil
	}
	if _, ok := m.clans[clanID]; !ok {
		return "", ErrNotFound
	}
	left := m.leave(player)
	// Leaving may have closed the clan only if it was the player's own, which
	// is not clanID; so clanID still exists.
	m.memberOf[player] = clanID
	// Strictly later than everyone already in, so handing on stays in join order.
	m.members[player] = ClanMember{PlayerID: player, Joined: time.Now().Add(time.Duration(len(m.members)) * time.Nanosecond)}
	return left, nil
}

func (m *Memory) LeaveClan(_ context.Context, player string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.leave(player), nil
}

func (m *Memory) UpdateClan(_ context.Context, c Clan) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	old, ok := m.clans[c.ID]
	if !ok {
		return ErrNotFound
	}
	for id, o := range m.clans {
		if id != c.ID && strings.EqualFold(o.Name, c.Name) {
			return ErrNameTaken
		}
	}
	old.Name, old.Type, old.Open = c.Name, c.Type, c.Open
	m.clans[c.ID] = old
	return nil
}

func (m *Memory) SetInviteCode(_ context.Context, clanID, code string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	c, ok := m.clans[clanID]
	if !ok {
		return ErrNotFound
	}
	c.InviteCode = code
	m.clans[clanID] = c
	return nil
}
