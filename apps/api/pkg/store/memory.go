package store

import (
	"context"
	"sort"
	"sync"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/rating"
	"google.golang.org/protobuf/proto"
)

// Memory is an in-process Store. Messages are cloned in and out so callers
// cannot mutate stored state.
type Memory struct {
	mu          sync.Mutex
	matches     map[string]*arenav1.Match
	submissions map[string]*arenav1.Submission
	ghosts      map[string]Ghost
	ratings     map[ratingKey]ratingRow
	daily       map[dailyKey]DailyPlay
	players     map[string]Player
	history     []historyRow
	requests    map[pair]time.Time // from, to
	friends     map[pair]time.Time // smaller ID first
	clans       map[string]Clan    // Members is filled in on the way out
	members     map[string]ClanMember
	memberOf    map[string]string // player to clan
	entries     map[string]Entry
	hacks       map[string]Hack
	devices     map[string]Device
	deviceOrder []string
	prefs       map[prefKey]bool
	sent        map[sentKey]time.Time
}

type pair struct{ a, b string }

type historyRow struct {
	submission, player string
	point              RatingPoint
}

type dailyKey struct{ player, date string }

type ratingKey struct {
	player string
	format arenav1.Format
}

type ratingRow struct{ rating, games int }

func NewMemory() *Memory {
	return &Memory{
		matches: map[string]*arenav1.Match{}, submissions: map[string]*arenav1.Submission{},
		ghosts: map[string]Ghost{}, ratings: map[ratingKey]ratingRow{}, daily: map[dailyKey]DailyPlay{},
		players: map[string]Player{}, requests: map[pair]time.Time{}, friends: map[pair]time.Time{},
		clans: map[string]Clan{}, members: map[string]ClanMember{}, memberOf: map[string]string{},
		entries: map[string]Entry{}, hacks: map[string]Hack{},
		devices: map[string]Device{}, prefs: map[prefKey]bool{}, sent: map[sentKey]time.Time{},
	}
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
	if s.GetUnrated() == arenav1.Unrated_UNRATED_UNSPECIFIED {
		for _, other := range m.submissions {
			if other.GetMatchId() == s.GetMatchId() && other.GetUnrated() == arenav1.Unrated_UNRATED_UNSPECIFIED {
				s.Unrated = arenav1.Unrated_UNRATED_RETRY
				break
			}
		}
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

// transition must be called with m.mu held.
func (m *Memory) transition(id string, from, to arenav1.SubmissionStatus, apply func(*arenav1.Submission)) error {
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
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.transition(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, nil)
}

func (m *Memory) Complete(_ context.Context, id string, c Completion) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	s, ok := m.submissions[id]
	if !ok {
		return ErrNotFound
	}
	if s.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING {
		return ErrConflict
	}
	var sd *arenav1.Showdown
	if c.Showdown != nil {
		sd = proto.Clone(c.Showdown).(*arenav1.Showdown)
	}
	if r := c.Rated; r != nil {
		key := ratingKey{r.PlayerID, r.Format}
		row, ok := m.ratings[key]
		if !ok {
			row = ratingRow{rating: rating.Default}
		}
		after := rating.Next(row.rating, r.OpponentRating, r.Score)
		sd.Rating = &arenav1.RatingChange{Format: r.Format, Before: int32(row.rating), After: int32(after)}
		m.ratings[key] = ratingRow{rating: after, games: row.games + 1}
		m.history = append(m.history, historyRow{submission: id, player: r.PlayerID, point: RatingPoint{Format: r.Format, Rating: after, At: time.Now()}})
		g := r.Ghost
		g.Rating = row.rating
		g.Design = proto.Clone(g.Design).(*arenav1.Design)
		if _, exists := m.ghosts[g.ID]; !exists {
			m.ghosts[g.ID] = g
		}
	}
	return m.transition(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED, func(s *arenav1.Submission) {
		s.Result = proto.Clone(c.Result).(*arenav1.SimResult)
		s.Showdown = sd
	})
}

func (m *Memory) Fail(_ context.Context, id string, reason string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.transition(id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_FAILED, func(s *arenav1.Submission) {
		s.Error = reason
	})
}

func (m *Memory) SeedGhosts(_ context.Context, ghosts []Ghost) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, g := range ghosts {
		if _, ok := m.ghosts[g.ID]; ok {
			continue
		}
		g.Design = proto.Clone(g.Design).(*arenav1.Design)
		m.ghosts[g.ID] = g
	}
	return nil
}

func (m *Memory) NearestGhosts(_ context.Context, format arenav1.Format, scenarioID string, r int, excludePlayer string, n int) ([]Ghost, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []Ghost
	for _, g := range m.ghosts {
		if g.Format != format || (scenarioID != "" && g.ScenarioID != scenarioID) || (excludePlayer != "" && g.PlayerID == excludePlayer) {
			continue
		}
		g.Design = proto.Clone(g.Design).(*arenav1.Design)
		out = append(out, g)
	}
	sort.Slice(out, func(i, j int) bool {
		di, dj := abs(out[i].Rating-r), abs(out[j].Rating-r)
		if di != dj {
			return di < dj
		}
		return out[i].ID < out[j].ID
	})
	if len(out) > n {
		out = out[:n]
	}
	return out, nil
}

func (m *Memory) GetGhost(_ context.Context, id string) (Ghost, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	g, ok := m.ghosts[id]
	if !ok {
		return Ghost{}, ErrNotFound
	}
	g.Design = proto.Clone(g.Design).(*arenav1.Design)
	return g, nil
}

func (m *Memory) GetRating(_ context.Context, player string, format arenav1.Format) (int, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	row, ok := m.ratings[ratingKey{player, format}]
	if !ok {
		return rating.Default, 0, nil
	}
	return row.rating, row.games, nil
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}
