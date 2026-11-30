package server

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/pkg/daily"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/simconv"
	"arena/apps/api/pkg/store"
	"arena/content"
)

var _ arenav1connect.DailyServiceHandler = (*Server)(nil)

// GetDaily returns today's puzzle and opens it for the caller, which starts
// their clock.
func (s *Server) GetDaily(ctx context.Context, req *connect.Request[arenav1.GetDailyRequest]) (*connect.Response[arenav1.GetDailyResponse], error) {
	player, now := playerOf(req.Header()), s.Now()
	day := content.DayOf(now)
	p, err := puzzleFor(day)
	if err != nil {
		return nil, s.internal(err)
	}
	row, err := s.Store.OpenDaily(ctx, player, day.Date, now)
	if err != nil {
		return nil, s.internal(err)
	}
	raw, err := p.Outage()
	if err != nil {
		return nil, s.internal(err)
	}
	full := simconv.ResultToProto(raw, p.Sim(), p.Design.Sim())
	puzzle :=&arenav1.DailyPuzzle{
		Number: int32(day.Number), Date: day.Date, Title: p.Title, Brief: p.Brief,
		Tier: scenarios.TierToProto(p.Tier), Design: simconv.DesignToProto(p.Design.Sim()),
		Scenario: daily.Scenario(p), Evidence: daily.Evidence(full), Log: daily.Log(raw),
		Moves: daily.Moves(p), Prices: simconv.PricesFor(p.Sim()),
	}
	for _, c := range p.Causes {
		puzzle.Causes = append(puzzle.Causes, simconv.ChaosKindToProto(c))
	}
	play, err := playOf(p, row, full)
	if err != nil {
		return nil, s.internal(err)
	}
	streak, err := s.streak(ctx, player, day.Date)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.GetDailyResponse{Puzzle: puzzle, Play: play, Streak: streak}), nil
}

func (s *Server) GetStreak(ctx context.Context, req *connect.Request[arenav1.GetStreakRequest]) (*connect.Response[arenav1.GetStreakResponse], error) {
	player := playerOf(req.Header())
	today := content.DayOf(s.Now()).Date
	streak, err := s.streak(ctx, player, today)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.GetStreakResponse{
		Streak: streak, Today: today, PlayedToday: streak.GetLastDate() == today,
	}), nil
}

// Diagnose grades the caller's answer for a day they opened, once.
func (s *Server) Diagnose(ctx context.Context, req *connect.Request[arenav1.DiagnoseRequest]) (*connect.Response[arenav1.DiagnoseResponse], error) {
	player, now := playerOf(req.Header()), s.Now()
	day, p, row, err := s.openedDay(ctx, player, req.Msg.GetDate())
	if err != nil {
		return nil, err
	}
	full, err := outage(p)
	if err != nil {
		return nil, s.internal(err)
	}
	d := daily.Grade(p.Answer, req.Msg.GetPartId(), req.Msg.GetCause(), row.OpenedAt, now)
	switch err := s.Store.Diagnose(ctx, player, day.Date, d); {
	case errors.Is(err, store.ErrConflict):
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("today's outage is already answered"))
	case err != nil:
		return nil, s.storeErr(err)
	}
	row.Diagnosis = d
	return playResponse(s, ctx, player, p, row, full, func(play *arenav1.DailyPlay, st *arenav1.Streak) *arenav1.DiagnoseResponse {
		return &arenav1.DiagnoseResponse{Play: play, Streak: st}
	})
}

// Fix runs the caller's one move on the outage's seed, after they diagnosed it.
func (s *Server) Fix(ctx context.Context, req *connect.Request[arenav1.FixRequest]) (*connect.Response[arenav1.FixResponse], error) {
	player := playerOf(req.Header())
	day, p, row, err := s.openedDay(ctx, player, req.Msg.GetDate())
	if err != nil {
		return nil, err
	}
	if row.Diagnosis == nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("diagnose the outage before fixing it"))
	}
	m, ok := content.FindMove(p.Design.Sim(), req.Msg.GetMoveId())
	if !ok {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("no move %q for this design", req.Msg.GetMoveId()))
	}
	_, r, err := p.Try(m)
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	fix := store.DailyFix{MoveID: m.ID, Held: content.Held(r)}
	switch err := s.Store.FixDaily(ctx, player, day.Date, fix); {
	case errors.Is(err, store.ErrConflict):
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("today's fix is already tried"))
	case err != nil:
		return nil, s.storeErr(err)
	}
	row.Fix = &fix
	full, err := outage(p)
	if err != nil {
		return nil, s.internal(err)
	}
	return playResponse(s, ctx, player, p, row, full, func(play *arenav1.DailyPlay, st *arenav1.Streak) *arenav1.FixResponse {
		return &arenav1.FixResponse{Play: play, Streak: st}
	})
}

// openedDay loads the puzzle and the caller's play for a date they opened.
func (s *Server) openedDay(ctx context.Context, player, date string) (content.Day, content.Puzzle, store.DailyPlay, error) {
	day, err := content.ParseDay(date)
	if err != nil {
		return content.Day{}, content.Puzzle{}, store.DailyPlay{}, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("date %q: %w", date, err))
	}
	p, err := puzzleFor(day)
	if err != nil {
		return content.Day{}, content.Puzzle{}, store.DailyPlay{}, s.internal(err)
	}
	row, err := s.Store.GetDailyPlay(ctx, player, day.Date)
	if errors.Is(err, store.ErrNotFound) {
		return content.Day{}, content.Puzzle{}, store.DailyPlay{}, connect.NewError(connect.CodeFailedPrecondition, errors.New("open the day's outage first"))
	}
	if err != nil {
		return content.Day{}, content.Puzzle{}, store.DailyPlay{}, s.internal(err)
	}
	return day, p, row, nil
}

// playResponse wraps the caller's play and streak in a handler's response.
func playResponse[T any](s *Server, ctx context.Context, player string, p content.Puzzle, row store.DailyPlay, full *arenav1.SimResult, wrap func(*arenav1.DailyPlay, *arenav1.Streak) *T) (*connect.Response[T], error) {
	play, err := playOf(p, row, full)
	if err != nil {
		return nil, s.internal(err)
	}
	streak, err := s.streak(ctx, player, content.DayOf(s.Now()).Date)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(wrap(play, streak)), nil
}

func (s *Server) streak(ctx context.Context, player, today string) (*arenav1.Streak, error) {
	days, err := s.Store.DailyDays(ctx, player)
	if err != nil {
		return nil, err
	}
	return daily.Streak(days, today), nil
}

func puzzleFor(day content.Day) (content.Puzzle, error) {
	cat, err := content.Default()
	if err != nil {
		return content.Puzzle{}, err
	}
	return cat.PuzzleFor(day), nil
}

// outage is the puzzle's full outage in wire form.
func outage(p content.Puzzle) (*arenav1.SimResult, error) {
	r, err := p.Outage()
	if err != nil {
		return nil, err
	}
	return simconv.ResultToProto(r, p.Sim(), p.Design.Sim()), nil
}

// playOf builds what the caller sees of their play: the answer, explanation
// and full outage only once they have diagnosed, and the fix once tried.
func playOf(p content.Puzzle, row store.DailyPlay, full *arenav1.SimResult) (*arenav1.DailyPlay, error) {
	play := &arenav1.DailyPlay{
		Date:     row.Date,
		Deadline: timestamppb.New(row.OpenedAt.Add(daily.DiagnoseTime)),
	}
	if row.Diagnosis == nil {
		return play, nil
	}
	play.Diagnosis, play.Explain, play.Outage = row.Diagnosis, p.Explain, full
	if row.Fix == nil {
		return play, nil
	}
	m, ok := content.FindMove(p.Design.Sim(), row.Fix.MoveID)
	if !ok {
		return nil, fmt.Errorf("daily %s: stored move %q no longer applies", row.Date, row.Fix.MoveID)
	}
	d, r, err := p.Try(m)
	if err != nil {
		return nil, err
	}
	play.Fix = &arenav1.Fix{
		MoveId: m.ID, Design: simconv.DesignToProto(d),
		Result: simconv.ResultToProto(r, p.Sim(), d), Held: content.Held(r), Note: p.FixNote,
	}
	for _, f := range p.FixingMoves() {
		play.Fix.FixingMoveIds = append(play.Fix.FixingMoveIds, f.ID)
	}
	return play, nil
}
