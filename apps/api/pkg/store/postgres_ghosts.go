package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/rating"
)

func insertGhost(ctx context.Context, tx pgx.Tx, g Ghost) error {
	design, err := protojson.Marshal(g.Design)
	if err != nil {
		return err
	}
	var player *string
	if g.PlayerID != "" {
		player = &g.PlayerID
	}
	_, err = tx.Exec(ctx,
		`INSERT INTO ghosts (id, format, scenario_id, name, rating, player_id, design) VALUES ($1, $2, $3, $4, $5, $6, $7)
		 ON CONFLICT (id) DO NOTHING`,
		g.ID, int16(g.Format), g.ScenarioID, g.Name, g.Rating, player, design)
	return err
}

func (p *Postgres) SeedGhosts(ctx context.Context, ghosts []Ghost) error {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op
	for _, g := range ghosts {
		if err := insertGhost(ctx, tx, g); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

const ghostColumns = `id, format, scenario_id, name, rating, player_id, design`

func scanGhost(row pgx.Row) (Ghost, error) {
	var (
		g      Ghost
		format int16
		player *string
		design []byte
	)
	if err := row.Scan(&g.ID, &format, &g.ScenarioID, &g.Name, &g.Rating, &player, &design); err != nil {
		return Ghost{}, err
	}
	g.Format = arenav1.Format(format)
	if player != nil {
		g.PlayerID = *player
	}
	g.Design = &arenav1.Design{}
	if err := protojson.Unmarshal(design, g.Design); err != nil {
		return Ghost{}, err
	}
	return g, nil
}

func (p *Postgres) NearestGhosts(ctx context.Context, format arenav1.Format, scenarioID string, r int, excludePlayer string, n int) ([]Ghost, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT `+ghostColumns+` FROM ghosts
		 WHERE format = $1 AND ($2 = '' OR scenario_id = $2) AND ($4 = '' OR player_id IS DISTINCT FROM $4)
		 ORDER BY abs(rating - $3), id LIMIT $5`,
		int16(format), scenarioID, r, excludePlayer, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Ghost
	for rows.Next() {
		g, err := scanGhost(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

func (p *Postgres) GetGhost(ctx context.Context, id string) (Ghost, error) {
	g, err := scanGhost(p.pool.QueryRow(ctx, `SELECT `+ghostColumns+` FROM ghosts WHERE id = $1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Ghost{}, ErrNotFound
	}
	return g, err
}

func (p *Postgres) GetRating(ctx context.Context, player string, format arenav1.Format) (int, int, error) {
	var r, games int
	err := p.pool.QueryRow(ctx, `SELECT rating, games FROM ratings WHERE player_id = $1 AND format = $2`, player, int16(format)).Scan(&r, &games)
	if errors.Is(err, pgx.ErrNoRows) {
		return rating.Default, 0, nil
	}
	return r, games, err
}
