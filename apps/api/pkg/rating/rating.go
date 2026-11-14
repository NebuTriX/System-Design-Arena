// Package rating is the server's Elo. It mirrors packages/core/src/rating.ts,
// which clients use to preview changes; the server's numbers are the record.
package rating

import "math"

const (
	Default = 1200
	K       = 32
	// Scores within this many points (of 1000) are a draw.
	DrawMargin = 5
)

// Expected is the chance of beating opponent, from 0 to 1.
func Expected(rating, opponent int) float64 {
	return 1 / (1 + math.Pow(10, float64(opponent-rating)/400))
}

// Next is the rating after a game; score is 1 for a win, 0.5 a draw, 0 a loss.
// It rounds halves up like JavaScript's Math.round, so it matches the client.
func Next(rating, opponent int, score float64) int {
	return int(math.Floor(float64(rating) + K*(score-Expected(rating, opponent)) + 0.5))
}

// Score turns two simulator scores into an Elo score for the first player.
func Score(player, opponent int) float64 {
	switch d := player - opponent; {
	case d > DrawMargin:
		return 1
	case d < -DrawMargin:
		return 0
	}
	return 0.5
}
