package store

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"

	arenav1 "arena/apps/api/gen/arena/v1"
)

func (p *Postgres) OpenDaily(ctx context.Context, player, date string, at time.Time) (DailyPlay, error) {
	if _, err := p.pool.Exec(ctx,
		`INSERT INTO daily_plays (player_id, day, opened_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
		player, date, at); err != nil {
		return DailyPlay{}, err
	}
	return p.GetDailyPlay(ctx, player, date)
}

func (p *Postgres) GetDailyPlay(ctx context.Context, player, date string) (DailyPlay, error) {
	var (
		out       = DailyPlay{PlayerID: player, Date: date}
		diagnosis []byte
		move      *string
		held      *bool
	)
	err := p.pool.QueryRow(ctx,
		`SELECT opened_at, diagnosis, fix_move, fix_held FROM daily_plays WHERE player_id = $1 AND day = $2`,
		player, date).Scan(&out.OpenedAt, &diagnosis, &move, &held)
	if errors.Is(err, pgx.ErrNoRows) {
		return DailyPlay{}, ErrNotFound
	}
	if err != nil {
		return DailyPlay{}, err
	}
	if diagnosis != nil {
		out.Diagnosis = &arenav1.Diagnosis{}
		if err := protojson.Unmarshal(diagnosis, out.Diagnosis); err != nil {
			return DailyPlay{}, err
		}
	}
	if move != nil {
		out.Fix = &DailyFix{MoveID: *move, Held: held != nil && *held}
	}
	return out, nil
}

// changed turns an UPDATE that touched no row into ErrNotFound when the row
// is missing, and ErrConflict when it was in the wrong state.
func (p *Postgres) changed(ctx context.Context, n int64, player, date string) error {
	if n > 0 {
		return nil
	}
	if _, err := p.GetDailyPlay(ctx, player, date); err != nil {
		return err
	}
	return ErrConflict
}

func (p *Postgres) Diagnose(ctx context.Context, player, date string, d *arenav1.Diagnosis) error {
	raw, err := protojson.Marshal(d)
	if err != nil {
		return err
	}
	tag, err := p.pool.Exec(ctx,
		`UPDATE daily_plays SET diagnosis = $3, solved = $4, diagnosed_at = now()
		 WHERE player_id = $1 AND day = $2 AND diagnosis IS NULL`,
		player, date, raw, d.GetPartCorrect() && d.GetCauseCorrect())
	if err != nil {
		return err
	}
	return p.changed(ctx, tag.RowsAffected(), player, date)
}

func (p *Postgres) FixDaily(ctx context.Context, player, date string, f DailyFix) error {
	tag, err := p.pool.Exec(ctx,
		`UPDATE daily_plays SET fix_move = $3, fix_held = $4, fixed_at = now()
		 WHERE player_id = $1 AND day = $2 AND diagnosis IS NOT NULL AND fix_move IS NULL`,
		player, date, f.MoveID, f.Held)
	if err != nil {
		return err
	}
	return p.changed(ctx, tag.RowsAffected(), player, date)
}

func (p *Postgres) DailyDays(ctx context.Context, player string) ([]DailyDay, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT to_char(day, 'YYYY-MM-DD'), solved FROM daily_plays
		 WHERE player_id = $1 AND diagnosis IS NOT NULL ORDER BY day`, player)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DailyDay
	for rows.Next() {
		var d DailyDay
		if err := rows.Scan(&d.Date, &d.Solved); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}
