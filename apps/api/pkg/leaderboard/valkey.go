package leaderboard

import (
	"context"
	"fmt"
	"strconv"

	"github.com/valkey-io/valkey-go"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
)

// keyPattern matches every board, for clearing ones a rebuild no longer has.
const keyPattern = "arena:lb:*"

// Valkey keeps each board as a sorted set of player IDs scored by rating.
type Valkey struct {
	c valkey.Client
}

// NewValkey connects to a Valkey URL such as redis://localhost:6379/0.
func NewValkey(url string) (*Valkey, error) {
	opt, err := valkey.ParseURL(url)
	if err != nil {
		return nil, err
	}
	c, err := valkey.NewClient(opt)
	if err != nil {
		return nil, err
	}
	return &Valkey{c: c}, nil
}

func (v *Valkey) Close() { v.c.Close() }

func (v *Valkey) zadd(k Key, player string, rating int) valkey.Completed {
	return v.c.B().Zadd().Key(k.name()).ScoreMember().ScoreMember(float64(rating), player).Build()
}

// all runs commands in one round trip and returns the first error.
func (v *Valkey) all(ctx context.Context, cmds valkey.Commands) error {
	for _, r := range v.c.DoMulti(ctx, cmds...) {
		if err := r.Error(); err != nil {
			return err
		}
	}
	return nil
}

func (v *Valkey) Set(ctx context.Context, format arenav1.Format, player, college string, rating int) error {
	cmds := valkey.Commands{v.zadd(Key{Format: format}, player, rating)}
	if college != "" {
		cmds = append(cmds, v.zadd(Key{Format: format, College: college}, player, rating))
	}
	return v.all(ctx, cmds)
}

func (v *Valkey) Move(ctx context.Context, player, from, to string, ratings map[arenav1.Format]int) error {
	var cmds valkey.Commands
	for f, r := range ratings {
		if from != "" {
			cmds = append(cmds, v.c.B().Zrem().Key(Key{Format: f, College: from}.name()).Member(player).Build())
		}
		if to != "" {
			cmds = append(cmds, v.zadd(Key{Format: f, College: to}, player, r))
		}
	}
	if len(cmds) == 0 {
		return nil
	}
	return v.all(ctx, cmds)
}

func (v *Valkey) Top(ctx context.Context, k Key, n int) ([]Entry, int, error) {
	res := v.c.DoMulti(ctx,
		v.c.B().Zrange().Key(k.name()).Min("0").Max(strconv.Itoa(n-1)).Rev().Withscores().Build(),
		v.c.B().Zcard().Key(k.name()).Build(),
	)
	scores, err := res[0].AsZScores()
	if err != nil {
		return nil, 0, err
	}
	total, err := res[1].AsInt64()
	if err != nil {
		return nil, 0, err
	}
	players := make([]string, len(scores))
	ratings := make([]int, len(scores))
	for i, s := range scores {
		players[i], ratings[i] = s.Member, int(s.Score)
	}
	return ranked(players, ratings), int(total), nil
}

func (v *Valkey) Rank(ctx context.Context, k Key, player string) (Entry, bool, error) {
	score, err := v.c.Do(ctx, v.c.B().Zscore().Key(k.name()).Member(player).Build()).AsFloat64()
	if valkey.IsValkeyNil(err) {
		return Entry{}, false, nil
	}
	if err != nil {
		return Entry{}, false, err
	}
	higher, err := v.c.Do(ctx, v.c.B().Zcount().Key(k.name()).Min("("+strconv.Itoa(int(score))).Max("+inf").Build()).AsInt64()
	if err != nil {
		return Entry{}, false, err
	}
	return Entry{PlayerID: player, Rating: int(score), Rank: int(higher) + 1}, true, nil
}

// Rebuild writes every board under a temporary name, swaps each into place
// with RENAME (atomic, so readers never see a half-built board) and deletes
// boards that no longer have anyone on them.
func (v *Valkey) Rebuild(ctx context.Context, rows []store.RatingRow) error {
	boards := map[string][]store.RatingRow{}
	for _, r := range rows {
		k := Key{Format: r.Format}.name()
		boards[k] = append(boards[k], r)
		if r.CollegeSlug != "" {
			k := Key{Format: r.Format, College: r.CollegeSlug}.name()
			boards[k] = append(boards[k], r)
		}
	}
	old, err := v.keys(ctx)
	if err != nil {
		return err
	}
	var cmds valkey.Commands
	for name, members := range boards {
		tmp := "arena:rebuild:" + name
		add := v.c.B().Zadd().Key(tmp).ScoreMember()
		for _, m := range members {
			add = add.ScoreMember(float64(m.Rating), m.PlayerID)
		}
		cmds = append(cmds,
			v.c.B().Del().Key(tmp).Build(),
			add.Build(),
			v.c.B().Rename().Key(tmp).Newkey(name).Build(),
		)
	}
	for _, name := range old {
		if _, kept := boards[name]; !kept {
			cmds = append(cmds, v.c.B().Del().Key(name).Build())
		}
	}
	if len(cmds) == 0 {
		return nil
	}
	if err := v.all(ctx, cmds); err != nil {
		return fmt.Errorf("leaderboard: rebuild: %w", err)
	}
	return nil
}

// keys lists every board with SCAN, which unlike KEYS does not block Valkey.
func (v *Valkey) keys(ctx context.Context) ([]string, error) {
	var (
		out    []string
		cursor uint64
	)
	for {
		entry, err := v.c.Do(ctx, v.c.B().Scan().Cursor(cursor).Match(keyPattern).Count(500).Build()).AsScanEntry()
		if err != nil {
			return nil, err
		}
		out = append(out, entry.Elements...)
		cursor = entry.Cursor
		if cursor == 0 {
			return out, nil
		}
	}
}
