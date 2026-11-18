package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"

	webpush "github.com/SherClockHolmes/webpush-go"

	"arena/apps/api/pkg/store"
)

// ExpoURL is Expo's push API.
const ExpoURL = "https://exp.host/--/api/v2/push/send"

// Expo sends through Expo's push service to the mobile app.
type Expo struct {
	// URL defaults to ExpoURL; tests point it elsewhere.
	URL string
	// AccessToken is optional (Expo's enhanced push security).
	AccessToken string
	Client      *http.Client
}

type expoMessage struct {
	To    string            `json:"to"`
	Title string            `json:"title"`
	Body  string            `json:"body"`
	Sound string            `json:"sound,omitempty"`
	Data  map[string]string `json:"data,omitempty"`
}

type expoTicket struct {
	Status  string `json:"status"`
	Message string `json:"message"`
	Details struct {
		Error string `json:"error"`
	} `json:"details"`
}

func (e Expo) Send(ctx context.Context, d store.Device, m Message) error {
	body, err := json.Marshal([]expoMessage{{To: d.Address, Title: m.Title, Body: m.Body, Sound: "default", Data: map[string]string{"path": m.Path}}})
	if err != nil {
		return err
	}
	url := e.URL
	if url == "" {
		url = ExpoURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if e.AccessToken != "" {
		req.Header.Set("Authorization", "Bearer "+e.AccessToken)
	}
	client := e.Client
	if client == nil {
		client = http.DefaultClient
	}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<16))
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("expo push: %s: %s", res.Status, raw)
	}
	var out struct {
		Data []expoTicket `json:"data"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return fmt.Errorf("expo push: %w", err)
	}
	if len(out.Data) == 1 && out.Data[0].Status == "error" {
		if out.Data[0].Details.Error == "DeviceNotRegistered" {
			return ErrGone
		}
		return fmt.Errorf("expo push: %s", out.Data[0].Message)
	}
	return nil
}

// WebPush sends to browsers with VAPID keys (generate a pair with
// `go run arena/apps/api/cmd/vapid`).
type WebPush struct {
	PublicKey  string
	PrivateKey string
	// A mailto: or https: contact for push services.
	Subject string
	Client  *http.Client
}

// payload is what the service worker reads.
type payload struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Path  string `json:"path"`
	Tag   string `json:"tag"`
}

func (w WebPush) Send(ctx context.Context, d store.Device, m Message) error {
	body, err := json.Marshal(payload{Title: m.Title, Body: m.Body, Path: m.Path, Tag: m.Kind.String()})
	if err != nil {
		return err
	}
	opts := &webpush.Options{
		Subscriber: w.Subject, VAPIDPublicKey: w.PublicKey, VAPIDPrivateKey: w.PrivateKey,
		TTL: 60 * 60, Urgency: webpush.UrgencyNormal,
	}
	if w.Client != nil {
		opts.HTTPClient = w.Client
	}
	res, err := webpush.SendNotificationWithContext(ctx, body,
		&webpush.Subscription{Endpoint: d.Address, Keys: webpush.Keys{P256dh: d.P256dh, Auth: d.Auth}}, opts)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone:
		return ErrGone
	case res.StatusCode >= 300:
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<12))
		return fmt.Errorf("web push: %s: %s", res.Status, raw)
	}
	return nil
}
