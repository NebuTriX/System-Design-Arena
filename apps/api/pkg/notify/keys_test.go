package notify

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"testing"
)

// browserKeys makes the keys a browser's push subscription carries.
func browserKeys(t *testing.T) struct{ P256dh, Auth string } {
	t.Helper()
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	secret := make([]byte, 16)
	if _, err := rand.Read(secret); err != nil {
		t.Fatal(err)
	}
	enc := base64.RawURLEncoding
	return struct{ P256dh, Auth string }{enc.EncodeToString(k.PublicKey().Bytes()), enc.EncodeToString(secret)}
}
