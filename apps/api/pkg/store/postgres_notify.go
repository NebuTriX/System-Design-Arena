package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	arenav1 "arena/apps/api/gen/arena/v1"
)

func (p *Postgres) SaveDevice(ctx context.Context, d Device) error {
	_, err := p.pool.Exec(ctx,
		`INSERT INTO push_devices (address, player_id, kind, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (address) DO UPDATE SET player_id = $2, kind = $3, p256dh = $4, auth = $5`,
		d.Address, d.PlayerID, int16(d.Kind), d.P256dh, d.Auth)
	return err
}

func (p *Postgres) DeleteDevice(ctx context.Context, playerID, address string) error {
	_, err := p.pool.Exec(ctx, `DELETE FROM push_devices WHERE address = $1 AND ($2 = '' OR player_id = $2)`, address, playerID)
	return err
}

func (p *Postgres) Devices(ctx context.Context, playerID string) ([]Device, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT address, player_id, kind, p256dh, auth FROM push_devices WHERE player_id = $1 ORDER BY created_at, address`, playerID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Device, error) {
		var d Device
		var kind int16
		err := r.Scan(&d.Address, &d.PlayerID, &kind, &d.P256dh, &d.Auth)
		d.Kind = arenav1.DeviceKind(kind)
		return d, err
	})
}

func (p *Postgres) PlayersWithDevices(ctx context.Context) ([]string, error) {
	rows, err := p.pool.Query(ctx, `SELECT DISTINCT player_id FROM push_devices ORDER BY player_id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func (p *Postgres) NotificationsOff(ctx context.Context, playerID string) (map[arenav1.NotificationKind]bool, error) {
	rows, err := p.pool.Query(ctx, `SELECT kind FROM notification_prefs WHERE player_id = $1 AND NOT enabled`, playerID)
	if err != nil {
		return nil, err
	}
	kinds, err := pgx.CollectRows(rows, pgx.RowTo[int16])
	if err != nil {
		return nil, err
	}
	off := map[arenav1.NotificationKind]bool{}
	for _, k := range kinds {
		off[arenav1.NotificationKind(k)] = true
	}
	return off, nil
}

func (p *Postgres) SetNotification(ctx context.Context, playerID string, kind arenav1.NotificationKind, enabled bool) error {
	_, err := p.pool.Exec(ctx,
		`INSERT INTO notification_prefs (player_id, kind, enabled) VALUES ($1, $2, $3)
		 ON CONFLICT (player_id, kind) DO UPDATE SET enabled = $3`,
		playerID, int16(kind), enabled)
	return err
}

func (p *Postgres) ClaimNotification(ctx context.Context, playerID string, kind arenav1.NotificationKind, key string, at time.Time) (bool, error) {
	tag, err := p.pool.Exec(ctx,
		`INSERT INTO notifications_sent (player_id, kind, key, sent_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
		playerID, int16(kind), key, at)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

func (p *Postgres) StreaksAtRisk(ctx context.Context, yesterday, today string) ([]string, error) {
	rows, err := p.pool.Query(ctx,
		`SELECT DISTINCT d.player_id FROM push_devices d
		 JOIN daily_plays y ON y.player_id = d.player_id AND y.day = $1::date AND y.diagnosis IS NOT NULL
		 WHERE NOT EXISTS (
		   SELECT 1 FROM daily_plays t WHERE t.player_id = d.player_id AND t.day = $2::date AND t.diagnosis IS NOT NULL)
		 ORDER BY d.player_id`,
		yesterday, today)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
