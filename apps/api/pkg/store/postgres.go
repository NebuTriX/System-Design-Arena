package store

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/timestamppb"

	arenav1 "arena/apps/api/gen/arena/v1"
)

//go:embed migrations/*.sql
var migrationFiles embed.FS

// migrationLockID is an arbitrary advisory-lock key so that several instances
// starting at once apply migrations one at a time.
const migrationLockID = 727274

// Postgres is the production Store.
type Postgres struct {
	pool *pgxpool.Pool
}

// NewPostgres connects and applies any pending migrations.
func NewPostgres(ctx context.Context, url string) (*Postgres, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("connect to postgres: %w", err)
	}
	p := &Postgres{pool: pool}
	if err := p.migrate(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return p, nil
}

func (p *Postgres) Close() { p.pool.Close() }

func (p *Postgres) migrate(ctx context.Context) error {
	entries, err := migrationFiles.ReadDir("migrations")
	if err != nil {
		return err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	sort.Strings(names)

	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // rollback after commit is a no-op

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, migrationLockID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`); err != nil {
		return err
	}
	for _, name := range names {
		var applied bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version = $1)`, name).Scan(&applied); err != nil {
			return err
		}
		if applied {
			continue
		}
		sql, err := migrationFiles.ReadFile("migrations/" + name)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(sql)); err != nil {
			return fmt.Errorf("migration %s: %w", name, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations (version) VALUES ($1)`, name); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

const (
	pgUniqueViolation     = "23505"
	pgForeignKeyViolation = "23503"
)

func pgCode(err error) string {
	var pe *pgconn.PgError
	if errors.As(err, &pe) {
		return pe.Code
	}
	return ""
}

func (p *Postgres) CreateMatch(ctx context.Context, m *arenav1.Match) error {
	scenario, err := protojson.Marshal(m.GetScenario())
	if err != nil {
		return err
	}
	var info []byte
	if m.GetScenarioInfo() != nil {
		if info, err = protojson.Marshal(m.GetScenarioInfo()); err != nil {
			return err
		}
	}
	_, err = p.pool.Exec(ctx,
		`INSERT INTO matches (id, format, seed, scenario, scenario_info) VALUES ($1, $2, $3, $4, $5)`,
		m.GetId(), int16(m.GetFormat()), int64(m.GetSeed()), scenario, info)
	if pgCode(err) == pgUniqueViolation {
		return ErrConflict
	}
	return err
}

func (p *Postgres) GetMatch(ctx context.Context, id string) (*arenav1.Match, error) {
	var (
		format   int16
		seed     int64
		scenario []byte
		info     []byte
	)
	err := p.pool.QueryRow(ctx, `SELECT format, seed, scenario, scenario_info FROM matches WHERE id = $1`, id).
		Scan(&format, &seed, &scenario, &info)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	m := &arenav1.Match{Id: id, Format: arenav1.Format(format), Seed: uint64(seed), Scenario: &arenav1.Scenario{}}
	if err := protojson.Unmarshal(scenario, m.Scenario); err != nil {
		return nil, err
	}
	if info != nil {
		m.ScenarioInfo = &arenav1.ScenarioInfo{}
		if err := protojson.Unmarshal(info, m.ScenarioInfo); err != nil {
			return nil, err
		}
	}
	return m, nil
}

func (p *Postgres) CreateSubmission(ctx context.Context, s *arenav1.Submission) error {
	design, err := protojson.Marshal(s.GetDesign())
	if err != nil {
		return err
	}
	_, err = p.pool.Exec(ctx,
		`INSERT INTO submissions (id, match_id, player_id, design, status, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
		s.GetId(), s.GetMatchId(), s.GetPlayerId(), design, int16(s.GetStatus()), s.GetCreatedAt().AsTime())
	switch pgCode(err) {
	case pgUniqueViolation:
		return ErrConflict
	case pgForeignKeyViolation:
		return ErrNotFound
	}
	return err
}

func (p *Postgres) GetSubmission(ctx context.Context, id string) (*arenav1.Submission, error) {
	var (
		s       = &arenav1.Submission{Id: id, Design: &arenav1.Design{}}
		status  int16
		design  []byte
		result  []byte
		msg     *string
		created time.Time
	)
	err := p.pool.QueryRow(ctx,
		`SELECT match_id, player_id, design, status, result, error, created_at FROM submissions WHERE id = $1`, id).
		Scan(&s.MatchId, &s.PlayerId, &design, &status, &result, &msg, &created)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	s.Status = arenav1.SubmissionStatus(status)
	s.CreatedAt = timestamppb.New(created)
	if err := protojson.Unmarshal(design, s.Design); err != nil {
		return nil, err
	}
	if result != nil {
		s.Result = &arenav1.SimResult{}
		if err := protojson.Unmarshal(result, s.Result); err != nil {
			return nil, err
		}
	}
	if msg != nil {
		s.Error = *msg
	}
	return s, nil
}

// transition moves a submission between two states in one conditional UPDATE,
// so concurrent workers cannot both win. result and errMsg are stored as given
// (nil leaves the column NULL).
func (p *Postgres) transition(ctx context.Context, id string, from, to arenav1.SubmissionStatus, result []byte, errMsg *string) error {
	tag, err := p.pool.Exec(ctx,
		`UPDATE submissions SET status = $3, result = $4, error = $5, updated_at = now() WHERE id = $1 AND status = $2`,
		id, int16(from), int16(to), result, errMsg)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 1 {
		return nil
	}
	var exists bool
	if err := p.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM submissions WHERE id = $1)`, id).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return ErrNotFound
	}
	return ErrConflict
}

func (p *Postgres) StartSimulating(ctx context.Context, id string) error {
	return p.transition(ctx, id, arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, nil, nil)
}

func (p *Postgres) Complete(ctx context.Context, id string, result *arenav1.SimResult) error {
	body, err := protojson.Marshal(result)
	if err != nil {
		return err
	}
	return p.transition(ctx, id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED, body, nil)
}

func (p *Postgres) Fail(ctx context.Context, id string, reason string) error {
	return p.transition(ctx, id, arenav1.SubmissionStatus_SUBMISSION_STATUS_SIMULATING, arenav1.SubmissionStatus_SUBMISSION_STATUS_FAILED, nil, &reason)
}
