package server

import (
	"context"
	"errors"
	"strings"

	"connectrpc.com/connect"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/pkg/ai"
)

var (
	_ arenav1connect.CoachServiceHandler     = (*Server)(nil)
	_ arenav1connect.RedTeamServiceHandler   = (*Server)(nil)
	_ arenav1connect.SketchServiceHandler    = (*Server)(nil)
	_ arenav1connect.ShareCardServiceHandler = (*Server)(nil)
	_ arenav1connect.DefenceServiceHandler   = (*Server)(nil)
)

// Uploads (a sketch photo, a voice answer) stay well under MaxRequestBytes;
// the web app shrinks photos and caps recordings to fit.
const maxUpload = 900 << 10

var errCapped = connect.NewError(connect.CodeResourceExhausted, errors.New("you have used Gemini a lot today; come back tomorrow"))

func (s *Server) aiErr(err error) error {
	if errors.Is(err, ai.ErrCapped) {
		return errCapped
	}
	s.Log.Warn("gemini request failed", "err", err)
	return connect.NewError(connect.CodeUnavailable, errors.New("Gemini is busy right now, try again in a moment"))
}

func (s *Server) SketchToDesign(ctx context.Context, req *connect.Request[arenav1.SketchToDesignRequest]) (*connect.Response[arenav1.SketchToDesignResponse], error) {
	if s.Studio == nil {
		return nil, errAIOff
	}
	img := req.Msg.GetImage()
	mime := req.Msg.GetMimeType()
	switch {
	case len(img) == 0 || len(img) > maxUpload:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("send one photo under 900 KB"))
	case !strings.HasPrefix(mime, "image/"):
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("the sketch must be an image"))
	}
	out, err := s.Studio.Sketch(ctx, playerOf(req.Header()), ai.Blob{Data: img, MIME: mime}, req.Msg.GetFormat())
	if err != nil {
		return nil, s.aiErr(err)
	}
	return connect.NewResponse(out), nil
}

func (s *Server) GetShareCard(ctx context.Context, req *connect.Request[arenav1.GetShareCardRequest]) (*connect.Response[arenav1.GetShareCardResponse], error) {
	if s.Studio == nil {
		return nil, errAIOff
	}
	sub, match, err := s.scored(ctx, req.Msg.GetSubmissionId())
	if err != nil {
		return nil, err
	}
	out, err := s.Studio.ShareCard(ctx, sub, match)
	if err != nil {
		return nil, s.aiErr(err)
	}
	return connect.NewResponse(out), nil
}

func (s *Server) Defend(ctx context.Context, req *connect.Request[arenav1.DefendRequest]) (*connect.Response[arenav1.DefendResponse], error) {
	if s.Studio == nil {
		return nil, errAIOff
	}
	audio, mime := req.Msg.GetAudio(), req.Msg.GetMimeType()
	switch {
	case len(audio) == 0 || len(audio) > maxUpload:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("send one recording under 900 KB (about a minute)"))
	case !strings.HasPrefix(mime, "audio/"):
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("the answer must be audio"))
	case len(req.Msg.GetHistory()) > 7:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("the interview is over: six questions at most"))
	}
	sub, match, err := s.scored(ctx, req.Msg.GetSubmissionId())
	if err != nil {
		return nil, err
	}
	out, err := s.Studio.Defend(ctx, sub, match, ai.Blob{Data: audio, MIME: mime}, req.Msg.GetHistory())
	if err != nil {
		return nil, s.aiErr(err)
	}
	return connect.NewResponse(out), nil
}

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
