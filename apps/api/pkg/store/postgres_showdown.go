package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/encoding/protojson"

	arenav1 "arena/apps/api/gen/arena/v1"
)

const entryColumns = `id, showdown_id, scenario, player_id, design, status, result, error, created_at, coalesce(hacked_by, ''), coalesce(hacked_score, 0)`

func scanEntry(row pgx.Row) (Entry, error) {
	var (
		e        Entry
		scenario int16
		status   int16
		design   []byte
		result   []byte
	)
	err := row.Scan(&e.ID, &e.ShowdownID, &scenario, &e.PlayerID, &design, &status, &result, &e.Error, &e.CreatedAt, &e.HackedBy, &e.HackedScore)
	if errors.Is(err, pgx.ErrNoRows) {
		return Entry{}, ErrNotFound
	}
	if err != nil {
		return Entry{}, err
	}
	e.Scenario, e.Status = int(scenario), arenav1.SubmissionStatus(status)
	e.Design = &arenav1.Design{}
	if err := protojson.Unmarshal(design, e.Design); err != nil {
		return Entry{}, err
	}
	if result != nil {
		r := &arenav1.SimResult{}
		if err := protojson.Unmarshal(result, r); err != nil {
			return Entry{}, err
		}
		e.scored(r)
	}
	return e, nil
}

func (p *Postgres) CreateEntry(ctx context.Context, e Entry) error {
	design, err := protojson.Marshal(e.Design)
	if err != nil {
		return err
	}
	_, err = p.pool.Exec(ctx,
		`INSERT INTO showdown_entries (id, showdown_id, scenario, player_id, design, status, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		e.ID, e.ShowdownID, int16(e.Scenario), e.PlayerID, design, int16(e.Status), e.CreatedAt)
	if pgCode(err) == pgUniqueViolation {
		return ErrConflict
	}
	return err
}

func (p *Postgres) GetEntry(ctx context.Context, id string) (Entry, error) {
	return scanEntry(p.pool.QueryRow(ctx, `SELECT `+entryColumns+` FROM showdown_entries WHERE id = $1`, id))
}

// moveEntry changes an entry's status in one conditional UPDATE, setting the
// other columns given.
func (p *Postgres) moveEntry(ctx context.Context, id string, from, to arenav1.SubmissionStatus, set string, args ...any) error {
	sql := `UPDATE showdown_entries SET status = $3, updated_at = now()` + set + ` WHERE id = $1 AND status = $2`
	tag, err := p.pool.Exec(ctx, sql, append([]any{id, int16(from), int16(to)}, args...)...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 1 {
		return nil
	}
	var exists bool
	if err := p.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM showdown_entries WHERE id = $1)`, id).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return ErrNotFound
	}
	return ErrConflict
}

func (p *Postgres) StartEntry(ctx context.Context, id string) error {
	return p.moveEntry(ctx, id, arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, "")
}

func (p *Postgres) CompleteEntry(ctx context.Context, id string, result *arenav1.SimResult) error {
	body, err := protojson.Marshal(result)
	if err != nil {
		return err
	}
	return p.moveEntry(ctx, id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED,
		`, result = $4, score = $5, held = $6`, body, result.GetSummary().GetScore(), result.GetFailure() == nil)
}

func (p *Postgres) FailEntry(ctx context.Context, id string, reason string) error {
	return p.moveEntry(ctx, id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_FAILED,
		`, error = $4`, reason)
}

func (p *Postgres) PlayerEntries(ctx context.Context, showdownID, playerID string) ([]Entry, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT DISTINCT ON (scenario) `+entryColumns+` FROM showdown_entries
		 WHERE showdown_id = $1 AND player_id = $2
		 ORDER BY scenario, (status = $3) DESC, created_at DESC, id DESC`,
		showdownID, playerID, int16(arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Entry
	for rows.Next() {
		e, err := scanEntry(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func (p *Postgres) CountedScores(ctx context.Context, showdownID string) ([]Entry, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT DISTINCT ON (player_id, scenario) id, player_id, scenario, score, held, created_at, coalesce(hacked_by, ''), coalesce(hacked_score, 0)
		 FROM showdown_entries WHERE showdown_id = $1 AND status = $2
		 ORDER BY player_id, scenario, created_at DESC, id DESC`,
		showdownID, int16(arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Entry
	for rows.Next() {
		e := Entry{ShowdownID: showdownID, Status: arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED}
		var scenario int16
		if err := rows.Scan(&e.ID, &e.PlayerID, &scenario, &e.Score, &e.Held, &e.CreatedAt, &e.HackedBy, &e.HackedScore); err != nil {
			return nil, err
		}
		e.Scenario = int(scenario)
		out = append(out, e)
	}
	return out, rows.Err()
}

const hackColumns = `id, showdown_id, entry_id, scenario, hacker_id, target_id, chaos, outcome, result, created_at`

func scanHack(row pgx.Row) (Hack, error) {
	var (
		h                         Hack
		scenario, chaos, outcome  int16
		result                    []byte
	)
	err := row.Scan(&h.ID, &h.ShowdownID, &h.EntryID, &scenario, &h.HackerID, &h.TargetID, &chaos, &outcome, &result, &h.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Hack{}, ErrNotFound
	}
	if err != nil {
		return Hack{}, err
	}
	h.Scenario, h.Chaos, h.Outcome = int(scenario), arenav1.ChaosKind(chaos), arenav1.HackOutcome(outcome)
	if result != nil {
		h.Result = &arenav1.SimResult{}
		if err := protojson.Unmarshal(result, h.Result); err != nil {
			return Hack{}, err
		}
	}
	return h, nil
}

func (p *Postgres) CreateHack(ctx context.Context, h Hack) error {
	_, err := p.pool.Exec(ctx,
		`INSERT INTO showdown_hacks (id, showdown_id, entry_id, scenario, hacker_id, target_id, chaos, outcome, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		h.ID, h.ShowdownID, h.EntryID, int16(h.Scenario), h.HackerID, h.TargetID, int16(h.Chaos), int16(h.Outcome), h.CreatedAt)
	switch pgCode(err) {
	case pgUniqueViolation:
		return ErrConflict
	case pgForeignKeyViolation:
		return ErrNotFound
	}
	return err
}

func (p *Postgres) GetHack(ctx context.Context, id string) (Hack, error) {
	return scanHack(p.pool.QueryRow(ctx, `SELECT `+hackColumns+` FROM showdown_hacks WHERE id = $1`, id))
}

// FinishHack locks the hack, then (for a landed one) the entry, so two hacks
// landing on one entry at once take turns and only the first counts.
func (p *Postgres) FinishHack(ctx context.Context, id string, result *arenav1.SimResult, outcome arenav1.HackOutcome) (Hack, error) {
	body, err := marshalOptional(result)
	if err != nil {
		return Hack{}, err
	}
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return Hack{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op

	h, err := scanHack(tx.QueryRow(ctx, `SELECT `+hackColumns+` FROM showdown_hacks WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return Hack{}, err
	}
	if h.Outcome != arenav1.HackOutcome_HACK_OUTCOME_PENDING {
		return Hack{}, ErrConflict
	}
	if outcome == arenav1.HackOutcome_HACK_OUTCOME_LANDED {
		var hackedBy *string
		if err := tx.QueryRow(ctx, `SELECT hacked_by FROM showdown_entries WHERE id = $1 FOR UPDATE`, h.EntryID).Scan(&hackedBy); err != nil {
			return Hack{}, err
		}
		if hackedBy != nil {
			outcome = arenav1.HackOutcome_HACK_OUTCOME_BEATEN
		} else if _, err := tx.Exec(ctx,
			`UPDATE showdown_entries SET hacked_by = $2, hacked_score = $3, updated_at = now() WHERE id = $1`,
			h.EntryID, id, result.GetSummary().GetScore()); err != nil {
			return Hack{}, err
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE showdown_hacks SET outcome = $2, result = $3, updated_at = now() WHERE id = $1`,
		id, int16(outcome), body); err != nil {
		return Hack{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Hack{}, err
	}
	h.Outcome, h.Result = outcome, result
	return h, nil
}

func (p *Postgres) Hacks(ctx context.Context, showdownID string, f HackFilter) ([]Hack, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT `+hackColumns+` FROM showdown_hacks
		 WHERE showdown_id = $1 AND ($2 = '' OR hacker_id = $2) AND ($3 = '' OR target_id = $3)
		 ORDER BY created_at DESC, id DESC`,
		showdownID, f.HackerID, f.TargetID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Hack
	for rows.Next() {
		h, err := scanHack(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, h)
	}
	return out, rows.Err()
}
