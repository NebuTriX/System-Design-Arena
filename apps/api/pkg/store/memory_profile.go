package store

import (
	"context"
	"sort"
	"strings"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
)

func (m *Memory) GetPlayer(_ context.Context, id string) (Player, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	p, ok := m.players[id]
	if !ok {
		return Player{}, ErrNotFound
	}
	return p, nil
}

func (m *Memory) FindPlayer(_ context.Context, handle string) (Player, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, p := range m.players {
		if strings.EqualFold(p.Handle, handle) {
			return p, nil
		}
	}
	return Player{}, ErrNotFound
}

func (m *Memory) SavePlayer(_ context.Context, p Player) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, other := range m.players {
		if id != p.ID && strings.EqualFold(other.Handle, p.Handle) {
			return ErrConflict
		}
	}
	if old, ok := m.players[p.ID]; ok {
		p.Joined = old.Joined
	} else {
		p.Joined = time.Now()
	}
	m.players[p.ID] = p
	return nil
}

func (m *Memory) Players(_ context.Context, ids []string) (map[string]Player, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := map[string]Player{}
	for _, id := range ids {
		if p, ok := m.players[id]; ok {
			out[id] = p
		}
	}
	return out, nil
}

// colleges groups players by college, naming each as its first player typed it.
// Must be called with m.mu held.
func (m *Memory) colleges() map[string]*College {
	first := map[string]time.Time{}
	out := map[string]*College{}
	for _, p := range m.players {
		if p.CollegeSlug == "" {
			continue
		}
		c, ok := out[p.CollegeSlug]
		if !ok {
			c = &College{Slug: p.CollegeSlug}
			out[p.CollegeSlug] = c
		}
		c.Players++
		if t, seen := first[p.CollegeSlug]; !seen || p.Joined.Before(t) {
			first[p.CollegeSlug] = p.Joined
			c.Name = p.CollegeName
		}
	}
	return out
}

func (m *Memory) SearchColleges(_ context.Context, query string, n int) ([]College, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	q := strings.ToLower(strings.TrimSpace(query))
	var out []College
	for _, c := range m.colleges() {
		if q == "" || wordPrefix(strings.ToLower(c.Name), q) {
			out = append(out, *c)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Players != out[j].Players {
			return out[i].Players > out[j].Players
		}
		return out[i].Name < out[j].Name
	})
	if len(out) > n {
		out = out[:n]
	}
	return out, nil
}

// wordPrefix reports whether any word of name starts with q.
func wordPrefix(name, q string) bool {
	for _, w := range strings.Fields(name) {
		if strings.HasPrefix(w, q) {
			return true
		}
	}
	return strings.HasPrefix(name, q)
}

func (m *Memory) GetCollege(_ context.Context, slug string) (College, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	c, ok := m.colleges()[slug]
	if !ok {
		return College{}, ErrNotFound
	}
	return *c, nil
}

func (m *Memory) RatingHistory(_ context.Context, player string, n int) ([]RatingPoint, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []RatingPoint
	for _, h := range m.history {
		if h.player == player {
			out = append(out, h.point)
		}
	}
	if len(out) > n {
		out = out[len(out)-n:]
	}
	return out, nil
}

func (m *Memory) BestRuns(_ context.Context, player string, n int) ([]BestRun, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []BestRun
	for _, s := range m.submissions {
		if s.GetPlayerId() != player || s.GetUnrated() != arenav1.Unrated_UNRATED_UNSPECIFIED ||
			s.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED {
			continue
		}
		match := m.matches[s.GetMatchId()]
		out = append(out, BestRun{
			SubmissionID: s.GetId(), Format: match.GetFormat(), ScenarioTitle: match.GetScenarioInfo().GetTitle(),
			Score: int(s.GetResult().GetSummary().GetScore()), At: s.GetCreatedAt().AsTime(),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Score != out[j].Score {
			return out[i].Score > out[j].Score
		}
		return out[i].SubmissionID < out[j].SubmissionID
	})
	if len(out) > n {
		out = out[:n]
	}
	return out, nil
}

func (m *Memory) AllRatings(_ context.Context) ([]RatingRow, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]RatingRow, 0, len(m.ratings))
	for k, r := range m.ratings {
		out = append(out, RatingRow{PlayerID: k.player, Format: k.format, Rating: r.rating, Games: r.games, CollegeSlug: m.players[k.player].CollegeSlug})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].PlayerID != out[j].PlayerID {
			return out[i].PlayerID < out[j].PlayerID
		}
		return out[i].Format < out[j].Format
	})
	return out, nil
}

func (m *Memory) Ratings(_ context.Context, ids []string, format arenav1.Format) ([]RatingRow, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []RatingRow
	for _, id := range ids {
		if r, ok := m.ratings[ratingKey{id, format}]; ok {
			out = append(out, RatingRow{PlayerID: id, Format: format, Rating: r.rating, Games: r.games, CollegeSlug: m.players[id].CollegeSlug})
		}
	}
	return out, nil
}

func friendPair(x, y string) pair {
	if x < y {
		return pair{x, y}
	}
	return pair{y, x}
}

// stateOf must be called with m.mu held.
func (m *Memory) stateOf(me, other string) FriendState {
	switch {
	case !m.friends[friendPair(me, other)].IsZero():
		return AreFriends
	case !m.requests[pair{me, other}].IsZero():
		return RequestSent
	case !m.requests[pair{other, me}].IsZero():
		return RequestReceived
	}
	return NotFriends
}

func (m *Memory) SendFriendRequest(_ context.Context, from, to string) (FriendState, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	switch m.stateOf(from, to) {
	case AreFriends:
		return AreFriends, nil
	case RequestReceived:
		delete(m.requests, pair{to, from})
		m.friends[friendPair(from, to)] = time.Now()
		return AreFriends, nil
	case RequestSent:
		return RequestSent, nil
	}
	m.requests[pair{from, to}] = time.Now()
	return RequestSent, nil
}

func (m *Memory) AnswerFriendRequest(_ context.Context, me, from string, accept bool) (FriendState, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.requests[pair{from, me}].IsZero() {
		return NotFriends, ErrNotFound
	}
	delete(m.requests, pair{from, me})
	if !accept {
		return NotFriends, nil
	}
	m.friends[friendPair(me, from)] = time.Now()
	return AreFriends, nil
}

func (m *Memory) RemoveFriend(_ context.Context, me, other string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.friends, friendPair(me, other))
	delete(m.requests, pair{me, other})
	return nil
}

func (m *Memory) FriendStateOf(_ context.Context, me, other string) (FriendState, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.stateOf(me, other), nil
}

func (m *Memory) Friends(_ context.Context, me string) ([]string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []string
	for p := range m.friends {
		switch me {
		case p.a:
			out = append(out, p.b)
		case p.b:
			out = append(out, p.a)
		}
	}
	sort.Strings(out)
	return out, nil
}

func (m *Memory) FriendRequests(_ context.Context, me string) ([]Request, []Request, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var in, out []Request
	for p, at := range m.requests {
		switch me {
		case p.b:
			in = append(in, Request{PlayerID: p.a, At: at})
		case p.a:
			out = append(out, Request{PlayerID: p.b, At: at})
		}
	}
	newest := func(rs []Request) {
		sort.Slice(rs, func(i, j int) bool {
			if !rs[i].At.Equal(rs[j].At) {
				return rs[i].At.After(rs[j].At)
			}
			return rs[i].PlayerID < rs[j].PlayerID
		})
	}
	newest(in)
	newest(out)
	return in, out, nil
}
