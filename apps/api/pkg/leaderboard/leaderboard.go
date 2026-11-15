// Package leaderboard ranks players by rating, globally and per college, in
// each format. Postgres is the source of truth for ratings; boards mirror them
// and can be rebuilt from it at any time. Valkey (sorted sets) is the real
// implementation; Memory backs tests and running the API with nothing else.
package leaderboard

import (
	"context"
	"sort"
	"strconv"
	"sync"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
)

// Key names one board: a format, and a college slug or "" for the global board.
type Key struct {
	Format  arenav1.Format
	College string
}

func (k Key) name() string {
	base := "arena:lb:" + strconv.Itoa(int(k.Format))
	if k.College == "" {
		return base + ":global"
	}
	return base + ":college:" + k.College
}

// Entry is a player's place on a board. Players on the same rating share a
// rank: 1 plus the number of players rated higher.
type Entry struct {
	PlayerID string
	Rating   int
	Rank     int
}

// Boards is the leaderboard store.
type Boards interface {
	// Set records a player's rating on the format's global board and, when
	// college is not empty, on that college's board.
	Set(ctx context.Context, format arenav1.Format, playerID, college string, rating int) error
	// Move takes a player off one college's boards and onto another's, with
	// their rating in each format they have played. Either college may be "".
	Move(ctx context.Context, playerID, from, to string, ratings map[arenav1.Format]int) error
	// Top returns the board's first n entries, and how many players it has.
	Top(ctx context.Context, k Key, n int) ([]Entry, int, error)
	// Rank returns the player's entry, or false when they are not on the board.
	Rank(ctx context.Context, k Key, playerID string) (Entry, bool, error)
	// Rebuild replaces every board with the given ratings.
	Rebuild(ctx context.Context, rows []store.RatingRow) error
}

// ranked turns scores sorted from highest into entries with shared ranks.
func ranked(players []string, ratings []int) []Entry {
	out := make([]Entry, len(players))
	for i := range players {
		rank := i + 1
		if i > 0 && ratings[i] == ratings[i-1] {
			rank = out[i-1].Rank
		}
		out[i] = Entry{PlayerID: players[i], Rating: ratings[i], Rank: rank}
	}
	return out
}

// Memory is an in-process Boards.
type Memory struct {
	mu     sync.Mutex
	boards map[Key]map[string]int
}

func NewMemory() *Memory { return &Memory{boards: map[Key]map[string]int{}} }

// set must be called with mu held.
func (m *Memory) set(k Key, player string, rating int) {
	b, ok := m.boards[k]
	if !ok {
		b = map[string]int{}
		m.boards[k] = b
	}
	b[player] = rating
}

func (m *Memory) Set(_ context.Context, format arenav1.Format, player, college string, rating int) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.set(Key{Format: format}, player, rating)
	if college != "" {
		m.set(Key{Format: format, College: college}, player, rating)
	}
	return nil
}

func (m *Memory) Move(_ context.Context, player, from, to string, ratings map[arenav1.Format]int) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for f, r := range ratings {
		if from != "" {
			delete(m.boards[Key{Format: f, College: from}], player)
		}
		if to != "" {
			m.set(Key{Format: f, College: to}, player, r)
		}
	}
	return nil
}

// sorted must be called with mu held. Ties break by player ID, as Valkey's do
// (it orders equal scores by member, reversed for a descending range).
func (m *Memory) sorted(k Key) ([]string, []int) {
	b := m.boards[k]
	players := make([]string, 0, len(b))
	for p := range b {
		players = append(players, p)
	}
	sort.Slice(players, func(i, j int) bool {
		if b[players[i]] != b[players[j]] {
			return b[players[i]] > b[players[j]]
		}
		return players[i] > players[j]
	})
	ratings := make([]int, len(players))
	for i, p := range players {
		ratings[i] = b[p]
	}
	return players, ratings
}

func (m *Memory) Top(_ context.Context, k Key, n int) ([]Entry, int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	players, ratings := m.sorted(k)
	total := len(players)
	if len(players) > n {
		players, ratings = players[:n], ratings[:n]
	}
	return ranked(players, ratings), total, nil
}

func (m *Memory) Rank(_ context.Context, k Key, player string) (Entry, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b := m.boards[k]
	r, ok := b[player]
	if !ok {
		return Entry{}, false, nil
	}
	higher := 0
	for _, other := range b {
		if other > r {
			higher++
		}
	}
	return Entry{PlayerID: player, Rating: r, Rank: higher + 1}, true, nil
}

func (m *Memory) Rebuild(_ context.Context, rows []store.RatingRow) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.boards = map[Key]map[string]int{}
	for _, r := range rows {
		m.set(Key{Format: r.Format}, r.PlayerID, r.Rating)
		if r.CollegeSlug != "" {
			m.set(Key{Format: r.Format, College: r.CollegeSlug}, r.PlayerID, r.Rating)
		}
	}
	return nil
}
