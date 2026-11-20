// Package server implements the Connect RPC services.
package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/pkg/ai"
	"arena/apps/api/pkg/leaderboard"
	"arena/apps/api/pkg/live"
	"arena/apps/api/pkg/queue"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/simconv"
	"arena/apps/api/pkg/store"
	"arena/engine/sim"
)

// Previews run synchronously on the API, so they are held to small designs.
// Ranked runs are bounded only by the simulator's own limits.
const (
	PreviewMaxTicks = 120
	PreviewMaxNodes = 16
	PreviewMaxChaos = 3

	// MaxRequestBytes caps request bodies; designs are small.
	MaxRequestBytes = 1 << 20

	// How long a player has to submit, and the grace after it for a slow
	// network or an auto-submit at zero.
	BlitzTime      = 10 * time.Minute
	QuickBuildTime = 3 * time.Minute
	LateGrace      = 30 * time.Second

	// Matchmaking picks at random among this many ghosts nearest the
	// player's rating, so the same player does not meet the same ghost
	// every time.
	ghostChoices = 5

	// Until auth lands, the caller is named by this header.
	playerHeader  = "X-Player-Id"
	anonymousUser = "anonymous"
)

// Server implements the Connect services and the live showdown socket.
type Server struct {
	Store  store.Store
	Queue  queue.Queue
	Boards leaderboard.Boards
	// Bus carries showdown events to live sockets; in memory unless replaced.
	Bus live.Bus
	// LiveOrigins are the hosts browser sockets may come from (see LiveOrigins).
	LiveOrigins []string
	// Schedule, when set, moves the current showdown (dev only).
	Schedule *Schedule
	// WebPushKey is the VAPID public key browsers subscribe with; empty when
	// web push is off.
	WebPushKey string
	// Bots lets Gemini play as an opponent; nil when AI is off.
	Bots     *ai.Bots
	// Coach and RedTeamer are Gemini's coach and Chaos Master; nil when AI is off.
	Coach     *ai.Coach
	RedTeamer *ai.RedTeam
	// Studio is sketch to design, the share card and voice defence.
	Studio *ai.Studio
	Log      *slog.Logger
	// Now and NewID are replaceable for tests.
	Now   func() time.Time
	NewID func(prefix string) string
}

func New(st store.Store, q queue.Queue, boards leaderboard.Boards, log *slog.Logger) *Server {
	return &Server{Store: st, Queue: q, Boards: boards, Bus: live.NewMemory(), Log: log, Now: time.Now, NewID: randomID}
}

var (
	_ arenav1connect.MatchServiceHandler   = (*Server)(nil)
	_ arenav1connect.PreviewServiceHandler = (*Server)(nil)
)

func randomID(prefix string) string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("server: no entropy: " + err.Error())
	}
	return prefix + "_" + hex.EncodeToString(b[:])
}

func randomSeed() uint64 {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("server: no entropy: " + err.Error())
	}
	var s uint64
	for _, v := range b {
		s = s<<8 | uint64(v)
	}
	return s
}

func randomIndex(n int) int {
	return int(randomSeed() % uint64(n))
}

func matchTime(f arenav1.Format) time.Duration {
	if f == arenav1.Format_FORMAT_QUICK_BUILD {
		return QuickBuildTime
	}
	return BlitzTime
}

func playerOf(h http.Header) string {
	if p := h.Get(playerHeader); p != "" {
		return p
	}
	return anonymousUser
}

// CreateMatch matches the player with a ghost near their rating and plays the
// ghost's scenario (or the one requested) on a fresh seed.
func (s *Server) CreateMatch(ctx context.Context, req *connect.Request[arenav1.CreateMatchRequest]) (*connect.Response[arenav1.CreateMatchResponse], error) {
	format, player := req.Msg.GetFormat(), playerOf(req.Header())
	if tier := req.Msg.GetAiTier(); tier != arenav1.AiTier_AI_TIER_UNSPECIFIED {
		return s.createBotMatch(ctx, format, player, req.Msg.GetScenarioId(), tier)
	}
	current, _, err := s.Store.GetRating(ctx, player, format)
	if err != nil {
		return nil, s.internal(err)
	}
	ghosts, err := s.Store.NearestGhosts(ctx, format, req.Msg.GetScenarioId(), current, player, ghostChoices)
	if err != nil {
		return nil, s.internal(err)
	}
	seed := randomSeed()
	scenarioID := req.Msg.GetScenarioId()
	var opponent *arenav1.Opponent
	if len(ghosts) > 0 {
		g := ghosts[randomIndex(len(ghosts))]
		scenarioID = g.ScenarioID
		opponent = &arenav1.Opponent{GhostId: g.ID, Name: g.Name, Rating: int32(g.Rating)}
	}
	scenario, info, err := scenarios.Pick(format, scenarioID, seed)
	if errors.Is(err, scenarios.ErrUnknown) && opponent != nil && req.Msg.GetScenarioId() == "" {
		// The ghost's scenario has been retired: play without an opponent.
		opponent = nil
		scenario, info, err = scenarios.Pick(format, "", seed)
	}
	switch {
	case errors.Is(err, scenarios.ErrUnknown):
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	case err != nil:
		return nil, s.internal(err)
	}
	match := &arenav1.Match{
		Id: s.NewID("mch"), Format: format, Seed: seed, Scenario: scenario,
		Prices: simconv.PricesToProto(), ScenarioInfo: info,
		Opponent: opponent, PlayerId: player, Deadline: timestamppb.New(s.Now().Add(matchTime(format))),
	}
	if err := s.Store.CreateMatch(ctx, match); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.CreateMatchResponse{Match: match}), nil
}

func (s *Server) GetMatch(ctx context.Context, req *connect.Request[arenav1.GetMatchRequest]) (*connect.Response[arenav1.GetMatchResponse], error) {
	match, err := s.Store.GetMatch(ctx, req.Msg.GetId())
	if err != nil {
		return nil, s.storeErr(err)
	}
	// Prices are server constants, so stores do not keep them.
	match.Prices = simconv.PricesToProto()
	s.botStatus(match.GetOpponent(), false)
	return connect.NewResponse(&arenav1.GetMatchResponse{Match: match}), nil
}

// createBotMatch creates a match against a Gemini bot: the scenario comes from
// the seed (or the request), and Gemini designs in the background while the
// player builds.
func (s *Server) createBotMatch(ctx context.Context, format arenav1.Format, player, scenarioID string, tier arenav1.AiTier) (*connect.Response[arenav1.CreateMatchResponse], error) {
	if s.Bots == nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("Gemini opponents are off on this server"))
	}
	seed := randomSeed()
	scenario, info, err := scenarios.Pick(format, scenarioID, seed)
	switch {
	case errors.Is(err, scenarios.ErrUnknown):
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	case err != nil:
		return nil, s.internal(err)
	}
	match := &arenav1.Match{
		Id: s.NewID("mch"), Format: format, Seed: seed, Scenario: scenario,
		Prices: simconv.PricesToProto(), ScenarioInfo: info,
		PlayerId: player, Deadline: timestamppb.New(s.Now().Add(matchTime(format))),
	}
	opp, err := s.Bots.Start(ctx, match, tier)
	switch {
	case errors.Is(err, ai.ErrCapped):
		return nil, connect.NewError(connect.CodeResourceExhausted, errors.New("you have played Gemini a lot today; play another player instead, or come back tomorrow"))
	case err != nil:
		return nil, s.internal(err)
	}
	match.Opponent = opp
	if err := s.Store.CreateMatch(ctx, match); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.CreateMatchResponse{Match: match}), nil
}

// botStatus fills in a Gemini opponent's live status and, once the match is
// scored (reveal), its notes.
func (s *Server) botStatus(opp *arenav1.Opponent, reveal bool) {
	if s.Bots == nil || opp == nil || !ai.IsBot(opp.GetGhostId()) {
		return
	}
	status, notes, ok := s.Bots.Status(opp.GetGhostId())
	if !ok {
		return
	}
	opp.AiStatus = status
	if reveal {
		opp.AiNotes = notes
	}
}

func (s *Server) SubmitDesign(ctx context.Context, req *connect.Request[arenav1.SubmitDesignRequest]) (*connect.Response[arenav1.SubmitDesignResponse], error) {
	match, err := s.Store.GetMatch(ctx, req.Msg.GetMatchId())
	if err != nil {
		return nil, s.storeErr(err)
	}
	design, err := simconv.DesignFromProto(req.Msg.GetDesign())
	if err == nil {
		err = design.Validate()
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	// Reject an over-budget design now, so the player hears about it at once
	// instead of finding a failed submission later.
	if scenario, err := simconv.ScenarioFromProto(match.GetScenario()); err == nil {
		if cost := sim.Cost(design); scenario.Budget > 0 && cost > scenario.Budget {
			return nil, connect.NewError(connect.CodeInvalidArgument,
				fmt.Errorf("design costs %d, over the budget of %d", cost, scenario.Budget))
		}
	}

	player := playerOf(req.Header())
	sub := &arenav1.Submission{
		Id:        s.NewID("sub"),
		MatchId:   match.GetId(),
		PlayerId:  player,
		Design:    req.Msg.GetDesign(),
		Status:    arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED,
		CreatedAt: timestamppb.New(s.Now()),
		Unrated:   s.unrated(match, player),
	}
	if err := s.Store.CreateSubmission(ctx, sub); err != nil {
		return nil, s.storeErr(err)
	}
	// If this fails the submission stays QUEUED with no job. An outbox or a
	// sweeper that re-enqueues old QUEUED rows is still to be built.
	if err := s.Queue.Send(ctx, queue.Job{SubmissionID: sub.GetId()}); err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("could not queue the simulation, try again"))
	}
	return connect.NewResponse(&arenav1.SubmitDesignResponse{Submission: sub}), nil
}

// unrated says why a submission by player to match would not be rated, or
// UNSPECIFIED when it would. The store turns a second rated submission into a
// retry, which is safe under races.
func (s *Server) unrated(match *arenav1.Match, player string) arenav1.Unrated {
	switch {
	case match.GetOpponent() == nil:
		return arenav1.Unrated_UNRATED_NO_OPPONENT
	case match.GetPlayerId() != player:
		return arenav1.Unrated_UNRATED_NOT_YOURS
	case match.GetDeadline() != nil && s.Now().After(match.GetDeadline().AsTime().Add(LateGrace)):
		return arenav1.Unrated_UNRATED_LATE
	}
	return arenav1.Unrated_UNRATED_UNSPECIFIED
}

func (s *Server) GetRatings(ctx context.Context, req *connect.Request[arenav1.GetRatingsRequest]) (*connect.Response[arenav1.GetRatingsResponse], error) {
	player := playerOf(req.Header())
	res := &arenav1.GetRatingsResponse{}
	for _, f := range []arenav1.Format{arenav1.Format_FORMAT_BLITZ, arenav1.Format_FORMAT_QUICK_BUILD} {
		r, games, err := s.Store.GetRating(ctx, player, f)
		if err != nil {
			return nil, s.internal(err)
		}
		res.Ratings = append(res.Ratings, &arenav1.Rating{Format: f, Rating: int32(r), Games: int32(games)})
	}
	return connect.NewResponse(res), nil
}

func (s *Server) GetSubmission(ctx context.Context, req *connect.Request[arenav1.GetSubmissionRequest]) (*connect.Response[arenav1.GetSubmissionResponse], error) {
	sub, err := s.Store.GetSubmission(ctx, req.Msg.GetId())
	if err != nil {
		return nil, s.storeErr(err)
	}
	s.botStatus(sub.GetShowdown().GetOpponent(), true)
	return connect.NewResponse(&arenav1.GetSubmissionResponse{Submission: sub}), nil
}

func (s *Server) Preview(_ context.Context, req *connect.Request[arenav1.PreviewRequest]) (*connect.Response[arenav1.PreviewResponse], error) {
	design, err := simconv.DesignFromProto(req.Msg.GetDesign())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	scenario, err := simconv.ScenarioFromProto(req.Msg.GetScenario())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	switch {
	case scenario.Ticks > PreviewMaxTicks:
		return nil, tooBig("ticks", scenario.Ticks, PreviewMaxTicks)
	case len(design.Nodes) > PreviewMaxNodes:
		return nil, tooBig("nodes", len(design.Nodes), PreviewMaxNodes)
	case len(scenario.Chaos) > PreviewMaxChaos:
		return nil, tooBig("chaos events", len(scenario.Chaos), PreviewMaxChaos)
	}
	res, err := sim.Run(req.Msg.GetSeed(), scenario, design)
	if err != nil {
		if errors.Is(err, sim.ErrInvalid) {
			return nil, connect.NewError(connect.CodeInvalidArgument, err)
		}
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.PreviewResponse{Result: simconv.ResultToProto(res, scenario, design)}), nil
}

func tooBig(what string, got, max int) error {
	return connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("preview allows at most %d %s, got %d", max, what, got))
}

func (s *Server) storeErr(err error) error {
	if errors.Is(err, store.ErrNotFound) {
		return connect.NewError(connect.CodeNotFound, errors.New("not found"))
	}
	return s.internal(err)
}

// internal logs the cause and returns a generic error, so storage details
// never reach clients.
func (s *Server) internal(err error) error {
	s.Log.Error("internal error", "err", err)
	return connect.NewError(connect.CodeInternal, errors.New("internal error"))
}
