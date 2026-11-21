package store

import (
	"context"
	"errors"
	"sync"

	"github.com/jackc/pgx/v5"
)

// Accounts ties signed-in users (Firebase UIDs) to player IDs. It sits beside
// Store rather than in it so the store's other implementations are untouched.
type Accounts interface {
	// Resolve returns the player ID for uid. A first sign-in claims guest (the
	// ID the browser played as) when no other account holds it, else fresh.
	Resolve(ctx context.Context, uid, email, guest, fresh string) (string, error)
	// Claimed reports whether an account holds this player ID.
	Claimed(ctx context.Context, playerID string) (bool, error)
}

// Accounts returns the Postgres accounts table.
func (p *Postgres) Accounts() Accounts { return pgAccounts{p} }

type pgAccounts struct{ p *Postgres }

func (a pgAccounts) Resolve(ctx context.Context, uid, email, guest, fresh string) (string, error) {
	var id string
	err := a.p.pool.QueryRow(ctx, `SELECT player_id FROM accounts WHERE uid = $1`, uid).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	for _, candidate := range []string{guest, fresh} {
		if candidate == "" {
			continue
		}
		// Racing first sign-ins for the same uid: whichever lands first wins and
		// the other reads it back below.
		tag, err := a.p.pool.Exec(ctx, `INSERT INTO accounts (uid, player_id, email) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, uid, candidate, email)
		if err != nil {
			return "", err
		}
		if tag.RowsAffected() == 1 {
			return candidate, nil
		}
		if err := a.p.pool.QueryRow(ctx, `SELECT player_id FROM accounts WHERE uid = $1`, uid).Scan(&id); err == nil {
			return id, nil
		}
	}
	return "", errors.New("could not create an account")
}

func (a pgAccounts) Claimed(ctx context.Context, playerID string) (bool, error) {
	var ok bool
	err := a.p.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM accounts WHERE player_id = $1)`, playerID).Scan(&ok)
	return ok, err
}

// MemoryAccounts is the in-memory Accounts for dev and tests.
type MemoryAccounts struct {
	mu       sync.Mutex
	byUID    map[string]string
	byPlayer map[string]string
}

func NewMemoryAccounts() *MemoryAccounts {
	return &MemoryAccounts{byUID: map[string]string{}, byPlayer: map[string]string{}}
}

func (m *MemoryAccounts) Resolve(_ context.Context, uid, _, guest, fresh string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if id, ok := m.byUID[uid]; ok {
		return id, nil
	}
	for _, candidate := range []string{guest, fresh} {
		if candidate == "" {
			continue
		}
		if _, taken := m.byPlayer[candidate]; taken {
			continue
		}
		m.byUID[uid], m.byPlayer[candidate] = candidate, uid
		return candidate, nil
	}
	return "", errors.New("could not create an account")
}

func (m *MemoryAccounts) Claimed(_ context.Context, playerID string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.byPlayer[playerID]
	return ok, nil
}
