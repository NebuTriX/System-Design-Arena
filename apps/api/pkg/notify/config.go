package notify

import (
	"fmt"
	"log/slog"
	"net/http"
	"os"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/store"
)

// FromEnv builds a Notifier from the environment, for the API and the worker:
//
//	PUSH_SEND           "live" sends for real; anything else (the default) only logs
//	VAPID_PUBLIC_KEY    web push keys (`go run arena/apps/api/cmd/vapid`); without them
//	VAPID_PRIVATE_KEY   browsers cannot subscribe
//	VAPID_SUBJECT       contact for push services, default mailto:push@localhost
//	EXPO_ACCESS_TOKEN   optional, for Expo's enhanced push security
//
// It also returns the VAPID public key browsers subscribe with ("" when unset).
func FromEnv(st store.Store, log *slog.Logger) (*Notifier, string, error) {
	public, private := os.Getenv("VAPID_PUBLIC_KEY"), os.Getenv("VAPID_PRIVATE_KEY")
	if (public == "") != (private == "") {
		return nil, "", fmt.Errorf("set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither")
	}
	n := &Notifier{Store: st, Log: log, Senders: map[arenav1.DeviceKind]Sender{}}
	if os.Getenv("PUSH_SEND") != "live" {
		logged := LogSender{Log: log}
		n.Senders[arenav1.DeviceKind_DEVICE_KIND_EXPO] = logged
		n.Senders[arenav1.DeviceKind_DEVICE_KIND_WEB_PUSH] = logged
		return n, public, nil
	}
	client := &http.Client{Timeout: sendTimeout}
	n.Senders[arenav1.DeviceKind_DEVICE_KIND_EXPO] = Expo{AccessToken: os.Getenv("EXPO_ACCESS_TOKEN"), Client: client}
	if public != "" {
		subject := os.Getenv("VAPID_SUBJECT")
		if subject == "" {
			subject = "mailto:push@localhost"
		}
		n.Senders[arenav1.DeviceKind_DEVICE_KIND_WEB_PUSH] = WebPush{PublicKey: public, PrivateKey: private, Subject: subject, Client: client}
	}
	return n, public, nil
}

