package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	arenav1 "arena/apps/api/gen/arena/v1"
)

const playerColumns = `player_id, handle, coalesce(college_name, ''), coalesce(college_slug, ''), created_at`

func scanPlayer(row pgx.Row) (Player, error) {
	var p Player
	err := row.Scan(&p.ID, &p.Handle, &p.CollegeName, &p.CollegeSlug, &p.Joined)
	if errors.Is(err, pgx.ErrNoRows) {
		return Player{}, ErrNotFound
	}
	return p, err
}

func (p *Postgres) GetPlayer(ctx context.Context, id string) (Player, error) {
	return scanPlayer(p.pool.QueryRow(ctx, `SELECT `+playerColumns+` FROM players WHERE player_id = $1`, id))
}

func (p *Postgres) FindPlayer(ctx context.Context, handle string) (Player, error) {
	return scanPlayer(p.pool.QueryRow(ctx, `SELECT `+playerColumns+` FROM players WHERE lower(handle) = lower($1)`, handle))
}

func nullable(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func (p *Postgres) SavePlayer(ctx context.Context, pl Player) error {
	_, err := p.pool.Exec(ctx,
		`INSERT INTO players (player_id, handle, college_name, college_slug) VALUES ($1, $2, $3, $4)
		 ON CONFLICT (player_id) DO UPDATE SET handle = $2, college_name = $3, college_slug = $4, updated_at = now()`,
		pl.ID, pl.Handle, nullable(pl.CollegeName), nullable(pl.CollegeSlug))
	if pgCode(err) == pgUniqueViolation {
		return ErrConflict
	}
	return err
}

func (p *Postgres) Players(ctx context.Context, ids []string) (map[string]Player, error) {
	rows, err := p.pool.Query(ctx, `SELECT `+playerColumns+` FROM players WHERE player_id = ANY($1)`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Player{}
	for rows.Next() {
		pl, err := scanPlayer(rows)
		if err != nil {
			return nil, err
		}
		out[pl.ID] = pl
	}
	return out, rows.Err()
}

// collegeQuery groups players by college, naming each as its first player typed it.
const collegeQuery = `SELECT (array_agg(college_name ORDER BY created_at, player_id))[1], college_slug, count(*)
	FROM players WHERE college_slug IS NOT NULL`

func scanColleges(rows pgx.Rows) ([]College, error) {
	defer rows.Close()
	var out []College
	for rows.Next() {
		var c College
		if err := rows.Scan(&c.Name, &c.Slug, &c.Players); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (p *Postgres) SearchColleges(ctx context.Context, query string, n int) ([]College, error) {
	q := strings.ToLower(strings.TrimSpace(query))
	// A word of the name starts with q: the start of the name, or after a space.
	rows, err := p.pool.Query(ctx, collegeQuery+`
		 AND ($1 = '' OR lower(college_name) LIKE $2 || '%' OR lower(college_name) LIKE '% ' || $2 || '%')
		 GROUP BY college_slug ORDER BY count(*) DESC, 1 LIMIT $3`,
		q, likeEscape(q), n)
	if err != nil {
		return nil, err
	}
	return scanColleges(rows)
}

// likeEscape stops LIKE treating % and _ in a search as wildcards.
func likeEscape(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}

func (p *Postgres) GetCollege(ctx context.Context, slug string) (College, error) {
	rows, err := p.pool.Query(ctx, collegeQuery+` AND college_slug = $1 GROUP BY college_slug`, slug)
	if err != nil {
		return College{}, err
	}
	cs, err := scanColleges(rows)
	if err != nil {
		return College{}, err
	}
	if len(cs) == 0 {
		return College{}, ErrNotFound
	}
	return cs[0], nil
}

func (p *Postgres) RatingHistory(ctx context.Context, player string, n int) ([]RatingPoint, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT format, rating, played_at FROM (
		   SELECT format, rating, played_at, submission_id FROM rating_history WHERE player_id = $1
		   ORDER BY played_at DESC, submission_id DESC LIMIT $2
		 ) last ORDER BY played_at, submission_id`, player, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RatingPoint
	for rows.Next() {
		var (
			pt     RatingPoint
			format int16
		)
		if err := rows.Scan(&format, &pt.Rating, &pt.At); err != nil {
			return nil, err
		}
		pt.Format = arenav1.Format(format)
		out = append(out, pt)
	}
	return out, rows.Err()
}

func (p *Postgres) BestRuns(ctx context.Context, player string, n int) ([]BestRun, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT s.id, m.format, coalesce(m.scenario_info ->> 'title', ''), s.score, s.created_at
		 FROM submissions s JOIN matches m ON m.id = s.match_id
		 WHERE s.player_id = $1 AND s.unrated = 0 AND s.score IS NOT NULL
		 ORDER BY s.score DESC, s.id LIMIT $2`, player, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []BestRun
	for rows.Next() {
		var (
			b      BestRun
			format int16
		)
		if err := rows.Scan(&b.SubmissionID, &format, &b.ScenarioTitle, &b.Score, &b.At); err != nil {
			return nil, err
		}
		b.Format = arenav1.Format(format)
		out = append(out, b)
	}
	return out, rows.Err()
}

func scanRatings(rows pgx.Rows) ([]RatingRow, error) {
	defer rows.Close()
	var out []RatingRow
	for rows.Next() {
		var (
			r      RatingRow
			format int16
		)
		if err := rows.Scan(&r.PlayerID, &format, &r.Rating, &r.Games, &r.CollegeSlug); err != nil {
			return nil, err
		}
		r.Format = arenav1.Format(format)
		out = append(out, r)
	}
	return out, rows.Err()
}

const ratingColumns = `r.player_id, r.format, r.rating, r.games, coalesce(pl.college_slug, '')
	FROM ratings r LEFT JOIN players pl ON pl.player_id = r.player_id`

func (p *Postgres) AllRatings(ctx context.Context) ([]RatingRow, error) {
	rows, err := p.pool.Query(ctx, `SELECT `+ratingColumns+` ORDER BY r.player_id, r.format`)
	if err != nil {
		return nil, err
	}
	return scanRatings(rows)
}

func (p *Postgres) Ratings(ctx context.Context, ids []string, format arenav1.Format) ([]RatingRow, error) {
	rows, err := p.pool.Query(ctx, `SELECT `+ratingColumns+` WHERE r.player_id = ANY($1) AND r.format = $2`, ids, int16(format))
	if err != nil {
		return nil, err
	}
	return scanRatings(rows)
}

func orderPair(x, y string) (string, string) {
	if x < y {
		return x, y
	}
	return y, x
}

type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func friendState(ctx context.Context, q querier, me, other string) (FriendState, error) {
	a, b := orderPair(me, other)
	var friends, sent, received bool
	err := q.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM friends WHERE a = $1 AND b = $2),
		        EXISTS (SELECT 1 FROM friend_requests WHERE from_id = $3 AND to_id = $4),
		        EXISTS (SELECT 1 FROM friend_requests WHERE from_id = $4 AND to_id = $3)`,
		a, b, me, other).Scan(&friends, &sent, &received)
	switch {
	case err != nil:
		return NotFriends, err
	case friends:
		return AreFriends, nil
	case sent:
		return RequestSent, nil
	case received:
		return RequestReceived, nil
	}
	return NotFriends, nil
}

func (p *Postgres) FriendStateOf(ctx context.Context, me, other string) (FriendState, error) {
	return friendState(ctx, p.pool, me, other)
}

func (p *Postgres) SendFriendRequest(ctx context.Context, from, to string) (FriendState, error) {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return NotFriends, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op
	// Serialise the pair so two crossing requests become one friendship.
	a, b := orderPair(from, to)
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1 || '|' || $2))`, a, b); err != nil {
		return NotFriends, err
	}
	state, err := friendState(ctx, tx, from, to)
	if err != nil {
		return NotFriends, err
	}
	switch state {
	case AreFriends, RequestSent:
		return state, nil
	case RequestReceived:
		if _, err := tx.Exec(ctx, `DELETE FROM friend_requests WHERE from_id = $1 AND to_id = $2`, to, from); err != nil {
			return NotFriends, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO friends (a, b) VALUES ($1, $2) ON CONFLICT DO NOTHING`, a, b); err != nil {
			return NotFriends, err
		}
		state = AreFriends
	default:
		if _, err := tx.Exec(ctx, `INSERT INTO friend_requests (from_id, to_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, from, to); err != nil {
			return NotFriends, err
		}
		state = RequestSent
	}
	return state, tx.Commit(ctx)
}

func (p *Postgres) AnswerFriendRequest(ctx context.Context, me, from string, accept bool) (FriendState, error) {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return NotFriends, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op
	tag, err := tx.Exec(ctx, `DELETE FROM friend_requests WHERE from_id = $1 AND to_id = $2`, from, me)
	if err != nil {
		return NotFriends, err
	}
	if tag.RowsAffected() == 0 {
		return NotFriends, ErrNotFound
	}
	state := NotFriends
	if accept {
		a, b := orderPair(me, from)
		if _, err := tx.Exec(ctx, `INSERT INTO friends (a, b) VALUES ($1, $2) ON CONFLICT DO NOTHING`, a, b); err != nil {
			return NotFriends, err
		}
		state = AreFriends
	}
	return state, tx.Commit(ctx)
}

func (p *Postgres) RemoveFriend(ctx context.Context, me, other string) error {
	a, b := orderPair(me, other)
	_, err := p.pool.Exec(ctx,
		`WITH f AS (DELETE FROM friends WHERE a = $1 AND b = $2)
		 DELETE FROM friend_requests WHERE from_id = $3 AND to_id = $4`, a, b, me, other)
	return err
}

func (p *Postgres) Friends(ctx context.Context, me string) ([]string, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT CASE WHEN a = $1 THEN b ELSE a END AS other FROM friends WHERE a = $1 OR b = $1 ORDER BY other`, me)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func (p *Postgres) FriendRequests(ctx context.Context, me string) ([]Request, []Request, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT from_id, to_id, created_at FROM friend_requests WHERE from_id = $1 OR to_id = $1
		 ORDER BY created_at DESC, from_id, to_id`, me)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var in, out []Request
	for rows.Next() {
		var (
			from, to string
			at       time.Time
		)
		if err := rows.Scan(&from, &to, &at); err != nil {
			return nil, nil, err
		}
		if to == me {
			in = append(in, Request{PlayerID: from, At: at})
		} else {
			out = append(out, Request{PlayerID: to, At: at})
		}
	}
	return in, out, rows.Err()
}
