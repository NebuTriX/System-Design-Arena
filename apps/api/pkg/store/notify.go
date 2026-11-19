package store

import (
	"context"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
)

// Device is somewhere a player's notifications go: a browser's push
// subscription or a phone's Expo push token.
type Device struct {
	// The Expo token or the web push endpoint; unique across players.
	Address  string
	PlayerID string
	Kind     arenav1.DeviceKind
	// Web push only.
	P256dh string
	Auth   string
}

// NotifyStore is the notifications part of Store.
type NotifyStore interface {
	// SaveDevice registers a device for its player. An address registered by
	// another player moves to this one.
	SaveDevice(ctx context.Context, d Device) error
	// DeleteDevice removes a device. With playerID set, only that player's.
	DeleteDevice(ctx context.Context, playerID, address string) error
	// Devices lists a player's devices.
	Devices(ctx context.Context, playerID string) ([]Device, error)
	// PlayersWithDevices lists every player who has a device, in ID order.
	PlayersWithDevices(ctx context.Context) ([]string, error)

	// NotificationsOff lists the kinds a player switched off.
	NotificationsOff(ctx context.Context, playerID string) (map[arenav1.NotificationKind]bool, error)
	SetNotification(ctx context.Context, playerID string, kind arenav1.NotificationKind, enabled bool) error
	// ClaimNotification records that a notification is being sent, and says
	// false when it already was, so each goes out once.
	ClaimNotification(ctx context.Context, playerID string, kind arenav1.NotificationKind, key string, at time.Time) (bool, error)

	// StreaksAtRisk lists players with a device who answered the Daily Outage
	// on yesterday but not yet on today (both YYYY-MM-DD), in ID order.
	StreaksAtRisk(ctx context.Context, yesterday, today string) ([]string, error)
}
