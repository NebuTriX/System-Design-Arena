// Package players holds the rules for handles and colleges, and the name a
// player shows to others.
package players

import (
	"errors"
	"strings"
	"unicode"
)

const (
	MinHandle  = 3
	MaxHandle  = 20
	MaxCollege = 80
)

// Handles nobody may claim, compared ignoring case.
var reserved = map[string]bool{
	"admin": true, "arena": true, "anonymous": true, "ghost": true, "me": true,
	"moderator": true, "practice": true, "staff": true, "support": true, "system": true,
}

var ErrHandle = errors.New("a handle is 3 to 20 letters, digits or underscores")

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

// College tidies a typed college name and returns it with its slug: lowercase
// letters and digits, words joined by dashes. Names with the same words share
// a slug, so "IIT  Bombay" and "iit bombay" are one college. An empty name has
// an empty slug.
func College(name string) (tidy, slug string, err error) {
	tidy = strings.Join(strings.Fields(name), " ")
	if len(tidy) > MaxCollege {
		return "", "", errors.New("a college name is at most 80 characters")
	}
	words := strings.FieldsFunc(strings.ToLower(tidy), func(r rune) bool {
		return !(unicode.IsLetter(r) || unicode.IsDigit(r))
	})
	if tidy != "" && len(words) == 0 {
		return "", "", errors.New("a college name needs letters or digits")
	}
	return tidy, strings.Join(words, "-"), nil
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
