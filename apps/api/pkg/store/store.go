// Package store persists matches, submissions, ghosts, ratings and Daily
// Outage plays. Postgres is
// the real implementation; Memory backs tests and running the API with no
// database.
package store

import (
	"context"
	"errors"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
)

var (
	ErrNotFound = errors.New("store: not found")
	// ErrConflict means the submission was not in the state the caller expected.
	ErrConflict = errors.New("store: state conflict")
	// ErrTagTaken and ErrNameTaken mean another clan has the tag or name.
	ErrTagTaken  = errors.New("store: clan tag taken")
	ErrNameTaken = errors.New("store: clan name taken")
)

// Ghost is a design players can be matched against: a seed design from
// content/ (PlayerID empty) or a player's rated submission.
type Ghost struct {
	ID         string
	Format     arenav1.Format
	ScenarioID string
	Name       string
	// The rating it plays at: its own player's rating when it was recorded.
	Rating   int
	PlayerID string
	Design   *arenav1.Design
}

// Rated settles a rated submission inside Complete: the player's rating moves
// by Elo against OpponentRating, and the design becomes a ghost at the
// player's rating before the game.
type Rated struct {
	PlayerID       string
	Format         arenav1.Format
	OpponentRating int
	// Elo score: 1 win, 0.5 draw, 0 loss.
	Score float64
	// Its ID, format, scenario, name, player and design; Rating is filled in.
	Ghost Ghost
}

// Completion is everything a scored submission records at once.
type Completion struct {
	Result *arenav1.SimResult
	// Nil when the match has no opponent.
	Showdown *arenav1.Showdown
	// Nil when the submission is not rated. When set, Complete fills in
	// Showdown.Rating, which must then be non-nil.
	Rated *Rated
}

// Store is the persistence the API and the worker share.
type Store interface {
	ShowdownStore
	NotifyStore

	CreateMatch(ctx context.Context, m *arenav1.Match) error
	GetMatch(ctx context.Context, id string) (*arenav1.Match, error)

	// CreateSubmission stores a QUEUED submission. Only one submission per
	// match is rated: if s is marked rated (Unrated unspecified) and another
	// already is, s is stored as a retry and s.Unrated is updated to say so.
	CreateSubmission(ctx context.Context, s *arenav1.Submission) error
	GetSubmission(ctx context.Context, id string) (*arenav1.Submission, error)

	// StartSimulating moves QUEUED to SIMULATING. It returns ErrConflict if the
	// submission is in any other state, so a redelivered job is not run twice.
	StartSimulating(ctx context.Context, id string) error
	// Complete records the authoritative result, the showdown and (when rated)
	// the rating change in one step, and moves SIMULATING to SCORED. It returns
	// ErrConflict in any other state, so a rating is never applied twice.
	Complete(ctx context.Context, id string, c Completion) error
	// Fail records an error and moves to FAILED.
	Fail(ctx context.Context, id string, reason string) error

	// SeedGhosts adds the given ghosts, leaving any that already exist alone.
	SeedGhosts(ctx context.Context, ghosts []Ghost) error
	// NearestGhosts returns up to n ghosts of the format closest to rating,
	// never one recorded by excludePlayer. scenarioID, when set, limits them to
	// that scenario. Ties break by ID, so the result is stable.
	NearestGhosts(ctx context.Context, format arenav1.Format, scenarioID string, rating int, excludePlayer string, n int) ([]Ghost, error)
	GetGhost(ctx context.Context, id string) (Ghost, error)

	// GetRating returns the player's rating and rated games in the format,
	// or the default rating and 0 when they have not played it.
	GetRating(ctx context.Context, playerID string, format arenav1.Format) (rating, games int, err error)

	// OpenDaily records that the player opened the day's Daily Outage at the
	// given time, unless they already had, and returns their play of it.
	OpenDaily(ctx context.Context, playerID, date string, at time.Time) (DailyPlay, error)
	// GetDailyPlay returns the player's play of a day, or ErrNotFound.
	GetDailyPlay(ctx context.Context, playerID, date string) (DailyPlay, error)
	// Diagnose records the player's answer. ErrNotFound if they never opened
	// the day, ErrConflict if they already answered.
	Diagnose(ctx context.Context, playerID, date string, d *arenav1.Diagnosis) error
	// FixDaily records the player's one fix. ErrNotFound if they never opened
	// the day, ErrConflict if they have not answered yet or already tried one.
	FixDaily(ctx context.Context, playerID, date string, f DailyFix) error
	// DailyDays lists the days the player answered, oldest first.
	DailyDays(ctx context.Context, playerID string) ([]DailyDay, error)

	// GetPlayer returns a player's profile row with their clan, or ErrNotFound
	// when they have never claimed a handle.
	GetPlayer(ctx context.Context, playerID string) (Player, error)
	// FindPlayer looks a player up by handle, ignoring case.
	FindPlayer(ctx context.Context, handle string) (Player, error)
	// SavePlayer creates or updates a player's handle (p.Clan is ignored).
	// ErrConflict means another player has the handle.
	SavePlayer(ctx context.Context, p Player) error
	// Players returns the profile rows of the given players that have one.
	Players(ctx context.Context, playerIDs []string) (map[string]Player, error)

	// CreateClan creates a clan with its owner as the only member.
	// ErrTagTaken or ErrNameTaken when another clan has them; ErrConflict when
	// the owner is already in a clan.
	CreateClan(ctx context.Context, c Clan) error
	// GetClan returns a clan by ID or tag (ignoring case), or ErrNotFound.
	GetClan(ctx context.Context, idOrTag string) (Clan, error)
	// SearchClans lists clans whose tag is query or whose name has a word
	// starting with it (all when empty), of type t (any when unspecified), most
	// members first, then by name.
	SearchClans(ctx context.Context, query string, t arenav1.ClanType, n int) ([]Clan, error)
	// ClanMembers lists a clan's members, longest-standing first.
	ClanMembers(ctx context.Context, clanID string) ([]ClanMember, error)
	// JoinClan moves the player into the clan, leaving their current one as
	// LeaveClan does, and returns the clan they left ("" for none). ErrNotFound
	// when the clan does not exist. Joining one's own clan changes nothing.
	JoinClan(ctx context.Context, playerID, clanID string) (left string, err error)
	// LeaveClan takes the player out of their clan and returns its ID ("" when
	// they were in none). An owner who leaves hands the clan to the
	// longest-standing member; the last member to leave deletes it.
	LeaveClan(ctx context.Context, playerID string) (left string, err error)
	// UpdateClan saves a clan's name, type and openness. ErrNameTaken when
	// another clan has the name.
	UpdateClan(ctx context.Context, c Clan) error
	// SetInviteCode replaces a clan's invite code.
	SetInviteCode(ctx context.Context, clanID, code string) error

	// RatingHistory returns the player's rating after each of their last n
	// rated games, oldest first.
	RatingHistory(ctx context.Context, playerID string, n int) ([]RatingPoint, error)
	// BestRuns returns the player's n highest-scoring rated submissions.
	BestRuns(ctx context.Context, playerID string, n int) ([]BestRun, error)
	// AllRatings returns every rating with the player's clan, to rebuild
	// leaderboards.
	AllRatings(ctx context.Context) ([]RatingRow, error)
	// Ratings returns the given players' ratings in a format; players who have
	// not played it are left out.
	Ratings(ctx context.Context, playerIDs []string, format arenav1.Format) ([]RatingRow, error)

	// SendFriendRequest asks to to be friends. When to had already asked from,
	// they become friends instead.
	SendFriendRequest(ctx context.Context, from, to string) (FriendState, error)
	// AnswerFriendRequest accepts or declines from's request to me.
	// ErrNotFound when there is none.
	AnswerFriendRequest(ctx context.Context, me, from string, accept bool) (FriendState, error)
	// RemoveFriend ends a friendship or withdraws me's request to other.
	RemoveFriend(ctx context.Context, me, other string) error
	// FriendStateOf says how me stands with other.
	FriendStateOf(ctx context.Context, me, other string) (FriendState, error)
	// Friends lists me's friends.
	Friends(ctx context.Context, me string) ([]string, error)
	// FriendRequests lists requests to and from me, newest first.
	FriendRequests(ctx context.Context, me string) (incoming, outgoing []Request, err error)
}

// Player is a player who has claimed a handle, with their clan (zero when
// they are in none).
type Player struct {
	ID     string
	Handle string
	Clan   ClanRef
	Joined time.Time
}

// ClanRef names a clan.
type ClanRef struct {
	ID   string
	Tag  string
	Name string
	Type arenav1.ClanType
}

// Clan is a group of players. A player is in at most one.
type Clan struct {
	ClanRef
	// Anyone can join; otherwise joining needs InviteCode.
	Open       bool
	InviteCode string
	OwnerID    string
	// Filled in when read.
	Members int
	Created time.Time
}

// ClanMember is one player in a clan.
type ClanMember struct {
	PlayerID string
	Joined   time.Time
}

// RatingPoint is a player's rating after one rated game.
type RatingPoint struct {
	Format arenav1.Format
	Rating int
	At     time.Time
}

// BestRun is one of a player's rated submissions, by score.
type BestRun struct {
	SubmissionID  string
	Format        arenav1.Format
	ScenarioTitle string
	Score         int
	At            time.Time
}

// RatingRow is one player's rating in one format.
type RatingRow struct {
	PlayerID    string
	Format      arenav1.Format
	Rating      int
	Games       int
	ClanID      string
}

// FriendState is how one player stands with another.
type FriendState int

const (
	NotFriends FriendState = iota
	AreFriends
	RequestSent
	RequestReceived
)

// Request is a friend request from or to the player it is listed for.
type Request struct {
	PlayerID string
	At       time.Time
}

// DailyPlay is one player's play of one Daily Outage day.
type DailyPlay struct {
	PlayerID string
	// YYYY-MM-DD, India time.
	Date     string
	OpenedAt time.Time
	// Nil until the player answers.
	Diagnosis *arenav1.Diagnosis
	// Nil until the player tries a fix.
	Fix *DailyFix
}

// DailyFix is the move a player tried and whether it held. The fixed design
// and its result are rebuilt from the content when needed.
type DailyFix struct {
	MoveID string
	Held   bool
}

// DailyDay is a day the player answered, for streaks.
type DailyDay struct {
	Date string
	// Both steps of the diagnosis were right.
	Solved bool
}
