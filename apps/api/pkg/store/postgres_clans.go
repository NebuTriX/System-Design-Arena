package store

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	arenav1 "arena/apps/api/gen/arena/v1"
)

const clanColumns = `c.id, c.tag, c.name, c.type, c.open, c.invite_code, c.owner_id, c.created_at,
	(SELECT count(*) FROM clan_members m WHERE m.clan_id = c.id)
	FROM clans c`

func scanClan(row pgx.Row) (Clan, error) {
	var (
		c  Clan
		ct int16
	)
	err := row.Scan(&c.ID, &c.Tag, &c.Name, &ct, &c.Open, &c.InviteCode, &c.OwnerID, &c.Created, &c.Members)
	if errors.Is(err, pgx.ErrNoRows) {
		return Clan{}, ErrNotFound
	}
	c.Type = arenav1.ClanType(ct)
	return c, err
}

// clanTaken turns a unique violation on clans into which field was taken.
func clanTaken(err error) error {
	var pe *pgconn.PgError
	if errors.As(err, &pe) && pe.Code == pgUniqueViolation {
		switch pe.ConstraintName {
		case "clans_tag_idx":
			return ErrTagTaken
		case "clans_name_idx":
			return ErrNameTaken
		}
	}
	return err
}

func (p *Postgres) CreateClan(ctx context.Context, c Clan) error {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op
	_, err = tx.Exec(ctx,
		`INSERT INTO clans (id, tag, name, type, open, invite_code, owner_id) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		c.ID, c.Tag, c.Name, int16(c.Type), c.Open, c.InviteCode, c.OwnerID)
	if err != nil {
		return clanTaken(err)
	}
	_, err = tx.Exec(ctx, `INSERT INTO clan_members (player_id, clan_id) VALUES ($1, $2)`, c.OwnerID, c.ID)
	if pgCode(err) == pgUniqueViolation {
		return ErrConflict // already in a clan
	} else if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (p *Postgres) GetClan(ctx context.Context, idOrTag string) (Clan, error) {
	return scanClan(p.pool.QueryRow(ctx, `SELECT `+clanColumns+` WHERE c.id = $1 OR c.tag = upper($1)`, idOrTag))
}

func (p *Postgres) SearchClans(ctx context.Context, query string, t arenav1.ClanType, n int) ([]Clan, error) {
	q := strings.ToLower(strings.TrimSpace(query))
	rows, err := p.pool.Query(ctx, `SELECT * FROM (SELECT `+clanColumns+`
		 WHERE ($1 = '' OR c.tag = upper($1) OR lower(c.name) LIKE $2 || '%' OR lower(c.name) LIKE '% ' || $2 || '%')
		   AND ($3 = 0 OR c.type = $3)) found
		 ORDER BY 9 DESC, 3 LIMIT $4`,
		q, likeEscape(q), int16(t), n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Clan
	for rows.Next() {
		c, err := scanClan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (p *Postgres) ClanMembers(ctx context.Context, clanID string) ([]ClanMember, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT player_id, joined_at FROM clan_members WHERE clan_id = $1 ORDER BY joined_at, player_id`, clanID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ClanMember
	for rows.Next() {
		var m ClanMember
		if err := rows.Scan(&m.PlayerID, &m.Joined); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// leaveClan takes the player out of their clan inside tx, handing the clan on
// or deleting it, and returns its ID ("" when they were in none). The clan's
// row is locked first, so members leaving at the same time take turns.
func leaveClan(ctx context.Context, tx pgx.Tx, player string) (string, error) {
	var clanID string
	err := tx.QueryRow(ctx, `SELECT clan_id FROM clan_members WHERE player_id = $1`, player).Scan(&clanID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	} else if err != nil {
		return "", err
	}
	var owner string
	if err := tx.QueryRow(ctx, `SELECT owner_id FROM clans WHERE id = $1 FOR UPDATE`, clanID).Scan(&owner); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM clan_members WHERE player_id = $1`, player); err != nil {
		return "", err
	}
	if owner != player {
		return clanID, nil
	}
	var next string
	err = tx.QueryRow(ctx,
		`SELECT player_id FROM clan_members WHERE clan_id = $1 ORDER BY joined_at, player_id LIMIT 1`, clanID).Scan(&next)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		_, err = tx.Exec(ctx, `DELETE FROM clans WHERE id = $1`, clanID)
	case err == nil:
		_, err = tx.Exec(ctx, `UPDATE clans SET owner_id = $2 WHERE id = $1`, clanID, next)
	}
	return clanID, err
}

func (p *Postgres) JoinClan(ctx context.Context, player, clanID string) (string, error) {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op
	var current string
	err = tx.QueryRow(ctx, `SELECT clan_id FROM clan_members WHERE player_id = $1`, player).Scan(&current)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	if current == clanID {
		return "", nil
	}
	left, err := leaveClan(ctx, tx, player)
	if err != nil {
		return "", err
	}
	var one int
	err = tx.QueryRow(ctx, `SELECT 1 FROM clans WHERE id = $1 FOR UPDATE`, clanID).Scan(&one)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	} else if err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO clan_members (player_id, clan_id) VALUES ($1, $2)`, player, clanID); err != nil {
		return "", err
	}
	return left, tx.Commit(ctx)
}

func (p *Postgres) LeaveClan(ctx context.Context, player string) (string, error) {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op
	left, err := leaveClan(ctx, tx, player)
	if err != nil {
		return "", err
	}
	return left, tx.Commit(ctx)
}

func (p *Postgres) UpdateClan(ctx context.Context, c Clan) error {
	tag, err := p.pool.Exec(ctx, `UPDATE clans SET name = $2, type = $3, open = $4 WHERE id = $1`,
		c.ID, c.Name, int16(c.Type), c.Open)
	if err != nil {
		return clanTaken(err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (p *Postgres) SetInviteCode(ctx context.Context, clanID, code string) error {
	tag, err := p.pool.Exec(ctx, `UPDATE clans SET invite_code = $2 WHERE id = $1`, clanID, code)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
