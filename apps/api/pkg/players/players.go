// Package players holds the rules for handles and clans, and the name a
// player shows to others.
package players

import (
	"errors"
	"strings"
	"unicode"
)

const (
	MinHandle   = 3
	MaxHandle   = 20
	MinClanName = 3
	MaxClanName = 40
	MinTag      = 2
	MaxTag      = 5
)

// Handles nobody may claim, compared ignoring case.
var reserved = map[string]bool{
	"admin": true, "arena": true, "anonymous": true, "ghost": true, "me": true,
	"moderator": true, "practice": true, "staff": true, "support": true, "system": true,
}

var (
	ErrHandle   = errors.New("a handle is 3 to 20 letters, digits or underscores")
	ErrClanName = errors.New("a clan name is 3 to 40 characters with letters or digits")
	ErrTag      = errors.New("a clan tag is 2 to 5 letters or digits")
)

// CheckHandle reports whether a handle may be claimed.
func CheckHandle(h string) error {
	if len(h) < MinHandle || len(h) > MaxHandle {
		return ErrHandle
	}
	for _, r := range h {
		if r > unicode.MaxASCII || !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_') {
			return ErrHandle
		}
	}
	if reserved[strings.ToLower(h)] {
		return errors.New("that handle is reserved")
	}
	return nil
}

// ClanName tidies a clan name (single spaces, no ends) and checks it.
func ClanName(name string) (string, error) {
	tidy := strings.Join(strings.Fields(name), " ")
	n := len([]rune(tidy))
	if n < MinClanName || n > MaxClanName || !strings.ContainsFunc(tidy, func(r rune) bool {
		return unicode.IsLetter(r) || unicode.IsDigit(r)
	}) {
		return "", ErrClanName
	}
	return tidy, nil
}

// Tag upper-cases a clan tag and checks it: 2 to 5 ASCII letters or digits.
func Tag(tag string) (string, error) {
	t := strings.ToUpper(strings.TrimSpace(tag))
	if len(t) < MinTag || len(t) > MaxTag {
		return "", ErrTag
	}
	for _, r := range t {
		if !(r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			return "", ErrTag
		}
	}
	return t, nil
}

// Name is what others see for a player: their handle, or "Player" and the end
// of their ID until they claim one.
func Name(handle, playerID string) string {
	if handle != "" {
		return handle
	}
	tail := playerID
	if len(tail) > 4 {
		tail = tail[len(tail)-4:]
	}
	return "Player " + tail
}
