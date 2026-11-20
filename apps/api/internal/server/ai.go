package server

import (
	"context"
	"errors"

	"connectrpc.com/connect"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
)

var (
	_ arenav1connect.CoachServiceHandler   = (*Server)(nil)
	_ arenav1connect.RedTeamServiceHandler = (*Server)(nil)
)

var errAIOff = connect.NewError(connect.CodeFailedPrecondition, errors.New("Gemini is off on this server"))

// scored loads a scored submission and its match.
func (s *Server) scored(ctx context.Context, id string) (*arenav1.Submission, *arenav1.Match, error) {
	sub, err := s.Store.GetSubmission(ctx, id)
	if err != nil {
		return nil, nil, s.storeErr(err)
	}
	if sub.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED {
		return nil, nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("the run is not scored yet"))
	}
	match, err := s.Store.GetMatch(ctx, sub.GetMatchId())
	if err != nil {
		return nil, nil, s.storeErr(err)
	}
	return sub, match, nil
}

func (s *Server) GetCoaching(ctx context.Context, req *connect.Request[arenav1.GetCoachingRequest]) (*connect.Response[arenav1.GetCoachingResponse], error) {
	if s.Coach == nil {
		return nil, errAIOff
	}
	sub, match, err := s.scored(ctx, req.Msg.GetSubmissionId())
	if err != nil {
		return nil, err
	}
	c, err := s.Coach.Coaching(ctx, sub, match)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.GetCoachingResponse{Coaching: c}), nil
}

func (s *Server) RedTeam(ctx context.Context, req *connect.Request[arenav1.RedTeamRequest]) (*connect.Response[arenav1.RedTeamResponse], error) {
	if s.RedTeamer == nil {
		return nil, errAIOff
	}
	sub, match, err := s.scored(ctx, req.Msg.GetSubmissionId())
	if err != nil {
		return nil, err
	}
	r, err := s.RedTeamer.Attack(ctx, sub, match)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(r), nil
}
