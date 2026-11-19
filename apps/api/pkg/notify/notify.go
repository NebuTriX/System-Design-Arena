// Package notify sends push notifications: web push to browsers and Expo push
// to phones. A notification goes to every device of its player, once (the
// store records what was sent), and only if the player has not switched its
// kind off. Sending is best effort: a failure is logged, never retried.
package notify

import (
	"context"
	"errors"
	"log/slog"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
)

// Kinds lists every kind in the order settings show them.
var Kinds = []arenav1.NotificationKind{
	arenav1.NotificationKind_NOTIFICATION_KIND_STREAK_AT_RISK,
	arenav1.NotificationKind_NOTIFICATION_KIND_SHOWDOWN_STARTING,
	arenav1.NotificationKind_NOTIFICATION_KIND_HACKED,
	arenav1.NotificationKind_NOTIFICATION_KIND_RIVAL_PASSED,
}

// Message is one notification to one player.
type Message struct {
	PlayerID string
	Kind     arenav1.NotificationKind
	// What it is about (a day, a hack, a submission); a player gets each
	// kind and key once.
	Key   string
	Title string
	Body  string
	// An app path such as /daily; web and mobile open it on tap.
	Path string
}

// ErrGone means the device no longer accepts notifications and should be
// forgotten.
var ErrGone = errors.New("notify: device is gone")

// Sender delivers to one kind of device.
type Sender interface {
	Send(ctx context.Context, d store.Device, m Message) error
}

// Notifier sends messages to players' devices.
type Notifier struct {
	Store store.Store
	// By device kind; a kind without a sender is skipped.
	Senders map[arenav1.DeviceKind]Sender
	Log     *slog.Logger
	Now     func() time.Time
}

// sendTimeout bounds one device's delivery.
const sendTimeout = 10 * time.Second

// Notify sends m to its player's devices unless they turned its kind off or
// already got it. It returns how many devices took it.
func (n *Notifier) Notify(ctx context.Context, m Message) (int, error) {
	if n == nil {
		return 0, nil
	}
	off, err := n.Store.NotificationsOff(ctx, m.PlayerID)
	if err != nil || off[m.Kind] {
		return 0, err
	}
	devices, err := n.Store.Devices(ctx, m.PlayerID)
	if err != nil || len(devices) == 0 {
		return 0, err
	}
	first, err := n.Store.ClaimNotification(ctx, m.PlayerID, m.Kind, m.Key, n.now())
	if err != nil || !first {
		return 0, err
	}
	sent := 0
	for _, d := range devices {
		s := n.Senders[d.Kind]
		if s == nil {
			continue
		}
		dctx, cancel := context.WithTimeout(ctx, sendTimeout)
		err := s.Send(dctx, d, m)
		cancel()
		switch {
		case errors.Is(err, ErrGone):
			if err := n.Store.DeleteDevice(ctx, d.PlayerID, d.Address); err != nil {
				n.Log.Warn("forget gone device", "player", d.PlayerID, "err", err)
			}
		case err != nil:
			n.Log.Warn("push failed", "player", d.PlayerID, "kind", m.Kind, "device", d.Kind, "err", err)
		default:
			sent++
		}
	}
	return sent, nil
}

func (n *Notifier) now() time.Time {
	if n.Now != nil {
		return n.Now()
	}
	return time.Now()
}

// LogSender only logs, for development without push credentials.
type LogSender struct{ Log *slog.Logger }

func (s LogSender) Send(_ context.Context, d store.Device, m Message) error {
	s.Log.Info("push (logged, not sent)", "player", d.PlayerID, "device", d.Kind, "kind", m.Kind, "title", m.Title, "body", m.Body, "path", m.Path)
	return nil
}
