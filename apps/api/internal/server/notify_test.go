package server

import (
	"context"
	"sync"
	"testing"

	"connectrpc.com/connect"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/notify"
	"arena/apps/api/pkg/store"
)

// pushes records notifications instead of sending them.
type pushes struct {
	mu   sync.Mutex
	sent []notify.Message
}

func (p *pushes) Send(_ context.Context, _ store.Device, m notify.Message) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.sent = append(p.sent, m)
	return nil
}

func (p *pushes) to(player string, kind arenav1.NotificationKind) []notify.Message {
	p.mu.Lock()
	defer p.mu.Unlock()
	var out []notify.Message
	for _, m := range p.sent {
		if m.PlayerID == player && m.Kind == kind {
			out = append(out, m)
		}
	}
	return out
}

func (e *env) register(t *testing.T, player, token string) {
	t.Helper()
	_, err := e.notes.RegisterDevice(context.Background(), asPlayer(player, &arenav1.RegisterDeviceRequest{
		Kind: arenav1.DeviceKind_DEVICE_KIND_EXPO, ExpoToken: token,
	}))
	if err != nil {
		t.Fatal(err)
	}
}

func TestNotificationSettings(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	res, err := e.notes.GetNotificationSettings(ctx, asPlayer("ana", &arenav1.GetNotificationSettingsRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Msg.GetSettings()) != len(notify.Kinds) || res.Msg.GetDevices() != 0 || res.Msg.GetWebPushKey() != "" {
		t.Fatalf("defaults %v", res.Msg)
	}
	for _, s := range res.Msg.GetSettings() {
		if !s.GetEnabled() {
			t.Fatalf("%v is off by default", s.GetKind())
		}
	}
	up, err := e.notes.UpdateNotificationSetting(ctx, asPlayer("ana", &arenav1.UpdateNotificationSettingRequest{
		Kind: arenav1.NotificationKind_NOTIFICATION_KIND_RIVAL_PASSED, Enabled: false,
	}))
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range up.Msg.GetSettings() {
		if s.GetEnabled() == (s.GetKind() == arenav1.NotificationKind_NOTIFICATION_KIND_RIVAL_PASSED) {
			t.Fatalf("after switching rivals off: %v", up.Msg.GetSettings())
		}
	}
	if _, err := e.notes.UpdateNotificationSetting(ctx, asPlayer("ana", &arenav1.UpdateNotificationSettingRequest{})); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("unknown kind: %v", err)
	}

	bad := []*arenav1.RegisterDeviceRequest{
		{Kind: arenav1.DeviceKind_DEVICE_KIND_EXPO, ExpoToken: "not-a-token"},
		{Kind: arenav1.DeviceKind_DEVICE_KIND_UNSPECIFIED},
	}
	for _, r := range bad {
		if _, err := e.notes.RegisterDevice(ctx, asPlayer("ana", r)); code(err) != connect.CodeInvalidArgument {
			t.Fatalf("register %v: %v", r, err)
		}
	}
	web := &arenav1.RegisterDeviceRequest{Kind: arenav1.DeviceKind_DEVICE_KIND_WEB_PUSH, Web: &arenav1.WebPushSubscription{Endpoint: "https://push.example/x", P256Dh: "k", Auth: "a"}}
	if _, err := e.notes.RegisterDevice(ctx, asPlayer("ana", web)); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("web push without a key: %v", err)
	}
	e.svc.WebPushKey = "BPublicKey"
	if _, err := e.notes.RegisterDevice(ctx, asPlayer("ana", web)); err != nil {
		t.Fatal(err)
	}
	e.register(t, "ana", "ExponentPushToken[ana]")
	res, _ = e.notes.GetNotificationSettings(ctx, asPlayer("ana", &arenav1.GetNotificationSettingsRequest{}))
	if res.Msg.GetDevices() != 2 || res.Msg.GetWebPushKey() != "BPublicKey" {
		t.Fatalf("after registering: %v", res.Msg)
	}
	// Someone else cannot remove ana's device.
	_, _ = e.notes.UnregisterDevice(ctx, asPlayer("bo", &arenav1.UnregisterDeviceRequest{Address: "ExponentPushToken[ana]"}))
	_, _ = e.notes.UnregisterDevice(ctx, asPlayer("ana", &arenav1.UnregisterDeviceRequest{Address: "https://push.example/x"}))
	res, _ = e.notes.GetNotificationSettings(ctx, asPlayer("ana", &arenav1.GetNotificationSettingsRequest{}))
	if res.Msg.GetDevices() != 1 {
		t.Fatalf("devices after unregistering %d, want 1", res.Msg.GetDevices())
	}
}

func TestHackedPlayersAreNotified(t *testing.T) {
	e := newEnv(t)
	s := e.schedule()
	e.clock = s.Starts
	list := e.showdown(t, "ana").GetShowdown().GetScenarios()
	i, good, lands, _ := hackable(t, list)
	ana := e.enter(t, "ana", i, good)
	e.enter(t, "bo", i, weakDesign())
	e.register(t, "ana", "ExponentPushToken[ana]")

	e.clock = s.Starts.Add(s.Build)
	if _, err := e.sd.Hack(context.Background(), asPlayer("bo", &arenav1.HackRequest{EntryId: ana.GetId(), Chaos: lands})); err != nil {
		t.Fatal(err)
	}
	e.drain(t)
	got := e.pushes.to("ana", arenav1.NotificationKind_NOTIFICATION_KIND_HACKED)
	if len(got) != 1 || got[0].Path != "/showdown" {
		t.Fatalf("hack alerts %+v", got)
	}
}

func TestFriendsHearWhenTheyArePassed(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	e.claim(t, "player-1", "climber")
	e.claim(t, "friend", "friend_h")
	if _, err := e.store.SendFriendRequest(ctx, "player-1", "friend"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.store.SendFriendRequest(ctx, "friend", "player-1"); err != nil {
		t.Fatal(err)
	}
	e.register(t, "friend", "ExponentPushToken[friend]")
	// The friend wins a rated game, so they sit above the climber's start.
	fm := e.createMatchFor(t, "friend", arenav1.Format_FORMAT_QUICK_BUILD)
	e.submitAs(t, "friend", fm.GetId(), goodDesign())
	e.drain(t)
	theirs := e.ratings(t, "friend")[arenav1.Format_FORMAT_QUICK_BUILD].GetRating()

	alerts := func() []notify.Message { return e.pushes.to("friend", arenav1.NotificationKind_NOTIFICATION_KIND_RIVAL_PASSED) }
	for i := 0; i < 10 && e.ratings(t, "player-1")[arenav1.Format_FORMAT_QUICK_BUILD].GetRating() <= theirs; i++ {
		m := e.createMatch(t)
		e.submit(t, m.GetId(), goodDesign())
		e.drain(t)
	}
	mine := e.ratings(t, "player-1")[arenav1.Format_FORMAT_QUICK_BUILD].GetRating()
	if mine <= theirs {
		t.Fatalf("the good design never climbed past the friend's %d (now %d)", theirs, mine)
	}
	got := alerts()
	if len(got) != 1 || got[0].Title != "climber passed you in Quick Build" {
		t.Fatalf("rival alerts %+v (friend %d, climber %d)", got, theirs, mine)
	}
	// More games above them tell them nothing new.
	m := e.createMatch(t)
	e.submit(t, m.GetId(), goodDesign())
	e.drain(t)
	if len(alerts()) != 1 {
		t.Fatalf("%d rival alerts after staying ahead, want 1", len(alerts()))
	}
}
