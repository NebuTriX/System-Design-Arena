package notify

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
	"arena/content"
)

var discard = slog.New(slog.NewTextHandler(io.Discard, nil))

// recorder keeps what it was asked to send; addresses in gone answer ErrGone.
type recorder struct {
	mu   sync.Mutex
	sent []Message
	gone map[string]bool
}

func (r *recorder) Send(_ context.Context, d store.Device, m Message) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.gone[d.Address] {
		return ErrGone
	}
	r.sent = append(r.sent, m)
	return nil
}

func setup(t *testing.T) (*Notifier, *recorder, *store.Memory) {
	t.Helper()
	st := store.NewMemory()
	rec := &recorder{gone: map[string]bool{}}
	n := &Notifier{Store: st, Log: discard, Senders: map[arenav1.DeviceKind]Sender{
		arenav1.DeviceKind_DEVICE_KIND_EXPO: rec, arenav1.DeviceKind_DEVICE_KIND_WEB_PUSH: rec,
	}}
	return n, rec, st
}

func device(t *testing.T, st store.Store, player, address string, kind arenav1.DeviceKind) {
	t.Helper()
	if err := st.SaveDevice(context.Background(), store.Device{Address: address, PlayerID: player, Kind: kind}); err != nil {
		t.Fatal(err)
	}
}

func TestNotifySendsOnceToEveryDevice(t *testing.T) {
	ctx := context.Background()
	n, rec, st := setup(t)
	device(t, st, "ana", "ExponentPushToken[a]", arenav1.DeviceKind_DEVICE_KIND_EXPO)
	device(t, st, "ana", "https://push.example/a", arenav1.DeviceKind_DEVICE_KIND_WEB_PUSH)
	m := StreakAtRisk("ana", "2026-11-19")
	if got, err := n.Notify(ctx, m); err != nil || got != 2 {
		t.Fatalf("first: %d sent, %v", got, err)
	}
	if got, _ := n.Notify(ctx, m); got != 0 {
		t.Fatalf("second: %d sent, want 0", got)
	}
	if got, _ := n.Notify(ctx, StreakAtRisk("ana", "2026-11-20")); got != 2 {
		t.Fatalf("next day: %d sent", got)
	}
	if got, _ := n.Notify(ctx, StreakAtRisk("nobody", "2026-11-19")); got != 0 {
		t.Fatalf("a player without devices: %d sent", got)
	}
	if len(rec.sent) != 4 {
		t.Fatalf("%d sends recorded", len(rec.sent))
	}
}

func TestNotifyRespectsSettingsAndForgetsGoneDevices(t *testing.T) {
	ctx := context.Background()
	n, rec, st := setup(t)
	device(t, st, "ana", "ExponentPushToken[a]", arenav1.DeviceKind_DEVICE_KIND_EXPO)
	device(t, st, "ana", "ExponentPushToken[old]", arenav1.DeviceKind_DEVICE_KIND_EXPO)
	rec.gone["ExponentPushToken[old]"] = true
	if err := st.SetNotification(ctx, "ana", arenav1.NotificationKind_NOTIFICATION_KIND_HACKED, false); err != nil {
		t.Fatal(err)
	}
	if got, _ := n.Notify(ctx, Hacked("ana", "hck_1", "bo", "Sale catalogue", arenav1.ChaosKind_CHAOS_KIND_HOT_KEY, 300)); got != 0 {
		t.Fatalf("switched-off kind sent to %d devices", got)
	}
	if got, _ := n.Notify(ctx, RivalPassed("ana", "sub_1", "bo", arenav1.Format_FORMAT_BLITZ, 1250, 1240)); got != 1 {
		t.Fatalf("rival alert sent to %d devices, want 1", got)
	}
	left, _ := st.Devices(ctx, "ana")
	if len(left) != 1 || left[0].Address != "ExponentPushToken[a]" {
		t.Fatalf("devices after a gone one: %+v", left)
	}
	if rec.sent[0].Title != "bo passed you in Blitz" {
		t.Fatalf("title %q", rec.sent[0].Title)
	}
}

func TestSchedulerSendsRemindersInTheirWindows(t *testing.T) {
	ctx := context.Background()
	n, rec, st := setup(t)
	device(t, st, "streaky", "ExponentPushToken[s]", arenav1.DeviceKind_DEVICE_KIND_EXPO)
	device(t, st, "done", "ExponentPushToken[d]", arenav1.DeviceKind_DEVICE_KIND_EXPO)
	at := time.Date(2026, 11, 18, 12, 0, 0, 0, ist)
	for _, p := range []struct{ player, day string }{{"streaky", "2026-11-18"}, {"done", "2026-11-18"}, {"done", "2026-11-19"}} {
		if _, err := st.OpenDaily(ctx, p.player, p.day, at); err != nil {
			t.Fatal(err)
		}
		if err := st.Diagnose(ctx, p.player, p.day, &arenav1.Diagnosis{}); err != nil {
			t.Fatal(err)
		}
	}
	starts := time.Date(2026, 11, 22, 20, 0, 0, 0, ist)
	s := Scheduler{N: n, Week: func(time.Time) content.Week {
		return content.Week{Date: "2026-11-22", Number: 1, Starts: starts}
	}, Set: func(content.Week) string { return "Festival Sale Night" }}

	s.Due(ctx, time.Date(2026, 11, 19, 19, 59, 0, 0, ist))
	if len(rec.sent) != 0 {
		t.Fatalf("before 20:00: %d sent", len(rec.sent))
	}
	s.Due(ctx, time.Date(2026, 11, 19, 20, 0, 0, 0, ist))
	s.Due(ctx, time.Date(2026, 11, 19, 21, 0, 0, 0, ist))
	if len(rec.sent) != 1 || rec.sent[0].PlayerID != "streaky" || rec.sent[0].Path != "/daily" {
		t.Fatalf("streak reminders %+v", rec.sent)
	}

	rec.sent = nil
	s.Due(ctx, starts.Add(-16*time.Minute))
	if len(rec.sent) != 0 {
		t.Fatalf("too early for the showdown: %+v", rec.sent)
	}
	s.Due(ctx, starts.Add(-15*time.Minute))
	s.Due(ctx, starts.Add(-time.Minute))
	if len(rec.sent) != 2 {
		t.Fatalf("showdown reminders %d, want one per player", len(rec.sent))
	}
	if want := "⚡ The Weekly Showdown starts in 15 minutes"; rec.sent[0].Title != want {
		t.Fatalf("title %q, want %q", rec.sent[0].Title, want)
	}
}

func TestExpoSender(t *testing.T) {
	var got []expoMessage
	answer := `{"data":[{"status":"ok","id":"x"}]}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" {
			t.Errorf("auth header %q", r.Header.Get("Authorization"))
		}
		_ = json.NewDecoder(r.Body).Decode(&got)
		_, _ = io.WriteString(w, answer)
	}))
	defer srv.Close()
	e := Expo{URL: srv.URL, AccessToken: "tok"}
	d := store.Device{Address: "ExponentPushToken[a]"}
	m := Message{Title: "t", Body: "b", Path: "/daily"}
	if err := e.Send(context.Background(), d, m); err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].To != d.Address || got[0].Data["path"] != "/daily" {
		t.Fatalf("sent %+v", got)
	}
	answer = `{"data":[{"status":"error","message":"gone","details":{"error":"DeviceNotRegistered"}}]}`
	if err := e.Send(context.Background(), d, m); err != ErrGone {
		t.Fatalf("unregistered device: %v", err)
	}
}

func TestWebPushSender(t *testing.T) {
	private, public, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	status := http.StatusCreated
	var auth string
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		w.WriteHeader(status)
	}))
	defer srv.Close()
	// A browser subscription's keys: any valid P-256 point and 16 random bytes.
	sub := browserKeys(t)
	w := WebPush{PublicKey: public, PrivateKey: private, Subject: "mailto:test@example.com", Client: srv.Client()}
	d := store.Device{Address: srv.URL + "/push/abc", P256dh: sub.P256dh, Auth: sub.Auth}
	if err := w.Send(context.Background(), d, Message{Title: "t", Path: "/"}); err != nil {
		t.Fatal(err)
	}
	if auth == "" {
		t.Fatal("no VAPID authorization header")
	}
	status = http.StatusGone
	if err := w.Send(context.Background(), d, Message{Title: "t"}); err != ErrGone {
		t.Fatalf("expired subscription: %v", err)
	}
}
