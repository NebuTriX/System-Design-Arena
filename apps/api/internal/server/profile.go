package server

import (
	"context"
	"errors"
	"sort"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/pkg/daily"
	"arena/apps/api/pkg/leaderboard"
	"arena/apps/api/pkg/players"
	"arena/apps/api/pkg/store"
	"arena/content"
)

var _ arenav1connect.ProfileServiceHandler = (*Server)(nil)

// Sizes of the lists a profile and a board show.
const (
	historyPoints = 200
	bestRuns      = 5
	boardSize     = 50
	collegeHits   = 10
	heatmapDays   = 365
)

var ratedFormats = []arenav1.Format{arenav1.Format_FORMAT_BLITZ, arenav1.Format_FORMAT_QUICK_BUILD}

// player loads a player's profile row; one who never claimed a handle has an
// empty row with just their ID.
func (s *Server) player(ctx context.Context, id string) (store.Player, error) {
	p, err := s.Store.GetPlayer(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		return store.Player{ID: id}, nil
	}
	return p, err
}

func refOf(p store.Player) *arenav1.PlayerRef {
	ref := &arenav1.PlayerRef{PlayerId: p.ID, Handle: p.Handle}
	if p.CollegeSlug != "" {
		ref.College = &arenav1.College{Name: p.CollegeName, Slug: p.CollegeSlug}
	}
	return ref
}

// refs names each of the given players, claimed handle or not.
func (s *Server) refs(ctx context.Context, ids []string) (map[string]*arenav1.PlayerRef, error) {
	rows, err := s.Store.Players(ctx, ids)
	if err != nil {
		return nil, err
	}
	out := make(map[string]*arenav1.PlayerRef, len(ids))
	for _, id := range ids {
		p, ok := rows[id]
		if !ok {
			p = store.Player{ID: id}
		}
		out[id] = refOf(p)
	}
	return out, nil
}

func (s *Server) ratings(ctx context.Context, player string) ([]*arenav1.Rating, error) {
	var out []*arenav1.Rating
	for _, f := range ratedFormats {
		r, games, err := s.Store.GetRating(ctx, player, f)
		if err != nil {
			return nil, err
		}
		out = append(out, &arenav1.Rating{Format: f, Rating: int32(r), Games: int32(games)})
	}
	return out, nil
}

func (s *Server) me(ctx context.Context, id string) (*arenav1.Me, error) {
	p, err := s.player(ctx, id)
	if err != nil {
		return nil, err
	}
	ratings, err := s.ratings(ctx, id)
	if err != nil {
		return nil, err
	}
	incoming, _, err := s.Store.FriendRequests(ctx, id)
	if err != nil {
		return nil, err
	}
	return &arenav1.Me{Player: refOf(p), Ratings: ratings, IncomingRequests: int32(len(incoming))}, nil
}

func (s *Server) GetMe(ctx context.Context, req *connect.Request[arenav1.GetMeRequest]) (*connect.Response[arenav1.GetMeResponse], error) {
	me, err := s.me(ctx, playerOf(req.Header()))
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.GetMeResponse{Me: me}), nil
}

// UpdateProfile claims or changes the caller's handle and college, and moves
// them between college boards when the college changes.
func (s *Server) UpdateProfile(ctx context.Context, req *connect.Request[arenav1.UpdateProfileRequest]) (*connect.Response[arenav1.UpdateProfileResponse], error) {
	id := playerOf(req.Header())
	if id == anonymousUser {
		return nil, connect.NewError(connect.CodeUnauthenticated, errors.New("no player ID"))
	}
	if err := players.CheckHandle(req.Msg.GetHandle()); err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	name, slug, err := players.College(req.Msg.GetCollege())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	old, err := s.player(ctx, id)
	if err != nil {
		return nil, s.internal(err)
	}
	// A college others already joined keeps the name it was first typed with,
	// unless the caller is its only player and is fixing the spelling.
	if slug != "" {
		c, err := s.Store.GetCollege(ctx, slug)
		switch {
		case err == nil && !(c.Players == 1 && old.CollegeSlug == slug):
			name = c.Name
		case err != nil && !errors.Is(err, store.ErrNotFound):
			return nil, s.internal(err)
		}
	}
	p := store.Player{ID: id, Handle: req.Msg.GetHandle(), CollegeName: name, CollegeSlug: slug}
	switch err := s.Store.SavePlayer(ctx, p); {
	case errors.Is(err, store.ErrConflict):
		return nil, connect.NewError(connect.CodeAlreadyExists, errors.New("that handle is taken"))
	case err != nil:
		return nil, s.internal(err)
	}
	if old.CollegeSlug != slug {
		played := map[arenav1.Format]int{}
		for _, f := range ratedFormats {
			r, games, err := s.Store.GetRating(ctx, id, f)
			if err != nil {
				return nil, s.internal(err)
			}
			if games > 0 {
				played[f] = r
			}
		}
		if err := s.Boards.Move(ctx, id, old.CollegeSlug, slug, played); err != nil {
			s.Log.Error("leaderboard move failed; the next rebuild repairs it", "player", id, "err", err)
		}
	}
	me, err := s.me(ctx, id)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.UpdateProfileResponse{Me: me}), nil
}

// lookup finds a player by handle, or by player ID for one who never claimed a
// handle but has played.
func (s *Server) lookup(ctx context.Context, handleOrID string) (store.Player, error) {
	p, err := s.Store.FindPlayer(ctx, handleOrID)
	if !errors.Is(err, store.ErrNotFound) {
		return p, err
	}
	if p, err := s.Store.GetPlayer(ctx, handleOrID); err == nil {
		return p, nil
	}
	rows, err := s.Store.Ratings(ctx, []string{handleOrID}, arenav1.Format_FORMAT_BLITZ)
	if err != nil {
		return store.Player{}, err
	}
	more, err := s.Store.Ratings(ctx, []string{handleOrID}, arenav1.Format_FORMAT_QUICK_BUILD)
	if err != nil {
		return store.Player{}, err
	}
	if len(rows)+len(more) == 0 {
		return store.Player{}, store.ErrNotFound
	}
	return store.Player{ID: handleOrID}, nil
}

var friendStates = map[store.FriendState]arenav1.FriendState{
	store.NotFriends:      arenav1.FriendState_FRIEND_STATE_NONE,
	store.AreFriends:      arenav1.FriendState_FRIEND_STATE_FRIENDS,
	store.RequestSent:     arenav1.FriendState_FRIEND_STATE_REQUEST_SENT,
	store.RequestReceived: arenav1.FriendState_FRIEND_STATE_REQUEST_RECEIVED,
}

func (s *Server) GetProfile(ctx context.Context, req *connect.Request[arenav1.GetProfileRequest]) (*connect.Response[arenav1.GetProfileResponse], error) {
	caller := playerOf(req.Header())
	p, err := s.lookup(ctx, req.Msg.GetHandle())
	if errors.Is(err, store.ErrNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("no such player"))
	}
	if err != nil {
		return nil, s.internal(err)
	}
	prof := &arenav1.Profile{Player: refOf(p)}
	if !p.Joined.IsZero() {
		prof.Joined = timestamppb.New(p.Joined)
	}
	if prof.Ratings, err = s.ratings(ctx, p.ID); err != nil {
		return nil, s.internal(err)
	}
	history, err := s.Store.RatingHistory(ctx, p.ID, historyPoints)
	if err != nil {
		return nil, s.internal(err)
	}
	for _, h := range history {
		prof.History = append(prof.History, &arenav1.RatingPoint{Format: h.Format, Rating: int32(h.Rating), At: timestamppb.New(h.At)})
	}
	best, err := s.Store.BestRuns(ctx, p.ID, bestRuns)
	if err != nil {
		return nil, s.internal(err)
	}
	for _, b := range best {
		prof.Best = append(prof.Best, &arenav1.BestRun{
			SubmissionId: b.SubmissionID, Format: b.Format, ScenarioTitle: b.ScenarioTitle, Score: int32(b.Score), At: timestamppb.New(b.At),
		})
	}
	days, err := s.Store.DailyDays(ctx, p.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	now := s.Now()
	today := content.DayOf(now).Date
	prof.Streak = daily.Streak(days, today)
	since := content.DayOf(now.AddDate(0, 0, -heatmapDays)).Date
	for _, d := range days {
		if d.Date > since {
			prof.Days = append(prof.Days, &arenav1.DayMark{Date: d.Date, Solved: d.Solved})
		}
	}
	if caller == p.ID {
		prof.Friend = arenav1.FriendState_FRIEND_STATE_SELF
	} else {
		state, err := s.Store.FriendStateOf(ctx, caller, p.ID)
		if err != nil {
			return nil, s.internal(err)
		}
		prof.Friend = friendStates[state]
	}
	return connect.NewResponse(&arenav1.GetProfileResponse{Profile: prof}), nil
}

func (s *Server) SearchColleges(ctx context.Context, req *connect.Request[arenav1.SearchCollegesRequest]) (*connect.Response[arenav1.SearchCollegesResponse], error) {
	cs, err := s.Store.SearchColleges(ctx, req.Msg.GetQuery(), collegeHits)
	if err != nil {
		return nil, s.internal(err)
	}
	res := &arenav1.SearchCollegesResponse{}
	for _, c := range cs {
		res.Colleges = append(res.Colleges, &arenav1.College{Name: c.Name, Slug: c.Slug, Players: int32(c.Players)})
	}
	return connect.NewResponse(res), nil
}

// GetLeaderboard ranks a board. The global and college boards come from the
// leaderboard store; the friends board is small, so it is ranked here from the
// ratings in Postgres.
func (s *Server) GetLeaderboard(ctx context.Context, req *connect.Request[arenav1.GetLeaderboardRequest]) (*connect.Response[arenav1.GetLeaderboardResponse], error) {
	caller := playerOf(req.Header())
	format := req.Msg.GetFormat()
	if format != arenav1.Format_FORMAT_BLITZ && format != arenav1.Format_FORMAT_QUICK_BUILD {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("pick Blitz or Quick Build"))
	}
	res := &arenav1.GetLeaderboardResponse{}
	var (
		entries []leaderboard.Entry
		mine    *leaderboard.Entry
		err     error
	)
	switch req.Msg.GetBoard() {
	case arenav1.Board_BOARD_FRIENDS:
		entries, mine, err = s.friendsBoard(ctx, caller, format)
		res.Total = int32(len(entries))
		if len(entries) > boardSize {
			entries = entries[:boardSize]
		}
	case arenav1.Board_BOARD_COLLEGE:
		slug := req.Msg.GetCollegeSlug()
		if slug == "" {
			p, err := s.player(ctx, caller)
			if err != nil {
				return nil, s.internal(err)
			}
			slug = p.CollegeSlug
		}
		if slug == "" {
			return connect.NewResponse(res), nil // no college chosen: an empty board
		}
		c, err := s.Store.GetCollege(ctx, slug)
		if errors.Is(err, store.ErrNotFound) {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("no such college"))
		}
		if err != nil {
			return nil, s.internal(err)
		}
		res.College = &arenav1.College{Name: c.Name, Slug: c.Slug, Players: int32(c.Players)}
		entries, mine, res.Total, err = s.storedBoard(ctx, leaderboard.Key{Format: format, College: slug}, caller)
		if err != nil {
			return nil, s.internal(err)
		}
	case arenav1.Board_BOARD_GLOBAL:
		entries, mine, res.Total, err = s.storedBoard(ctx, leaderboard.Key{Format: format}, caller)
	default:
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("pick a board"))
	}
	if err != nil {
		return nil, s.internal(err)
	}

	ids := make([]string, 0, len(entries)+1)
	for _, e := range entries {
		ids = append(ids, e.PlayerID)
	}
	if mine != nil {
		ids = append(ids, caller)
	}
	refs, err := s.refs(ctx, ids)
	if err != nil {
		return nil, s.internal(err)
	}
	rows, err := s.Store.Ratings(ctx, ids, format)
	if err != nil {
		return nil, s.internal(err)
	}
	games := make(map[string]int, len(rows))
	for _, r := range rows {
		games[r.PlayerID] = r.Games
	}
	entry := func(e leaderboard.Entry) *arenav1.LeaderboardEntry {
		return &arenav1.LeaderboardEntry{Rank: int32(e.Rank), Player: refs[e.PlayerID], Rating: int32(e.Rating), Games: int32(games[e.PlayerID])}
	}
	for _, e := range entries {
		res.Entries = append(res.Entries, entry(e))
	}
	if mine != nil {
		res.Me = entry(*mine)
	}
	return connect.NewResponse(res), nil
}

func (s *Server) storedBoard(ctx context.Context, k leaderboard.Key, caller string) ([]leaderboard.Entry, *leaderboard.Entry, int32, error) {
	top, total, err := s.Boards.Top(ctx, k, boardSize)
	if err != nil {
		return nil, nil, 0, err
	}
	e, ok, err := s.Boards.Rank(ctx, k, caller)
	if err != nil || !ok {
		return top, nil, int32(total), err
	}
	return top, &e, int32(total), nil
}

// friendsBoard ranks the caller and their friends who have played the format,
// with the same shared ranks and tie order as the stored boards.
func (s *Server) friendsBoard(ctx context.Context, caller string, format arenav1.Format) ([]leaderboard.Entry, *leaderboard.Entry, error) {
	friends, err := s.Store.Friends(ctx, caller)
	if err != nil {
		return nil, nil, err
	}
	rows, err := s.Store.Ratings(ctx, append(friends, caller), format)
	if err != nil {
		return nil, nil, err
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Rating != rows[j].Rating {
			return rows[i].Rating > rows[j].Rating
		}
		return rows[i].PlayerID > rows[j].PlayerID
	})
	var (
		out  []leaderboard.Entry
		mine *leaderboard.Entry
	)
	for i, r := range rows {
		e := leaderboard.Entry{PlayerID: r.PlayerID, Rating: r.Rating, Rank: i + 1}
		if i > 0 && r.Rating == rows[i-1].Rating {
			e.Rank = out[i-1].Rank
		}
		out = append(out, e)
		if r.PlayerID == caller {
			mine = &out[len(out)-1]
		}
	}
	if mine != nil {
		m := *mine
		mine = &m
	}
	return out, mine, nil
}

func (s *Server) ListFriends(ctx context.Context, req *connect.Request[arenav1.ListFriendsRequest]) (*connect.Response[arenav1.ListFriendsResponse], error) {
	me := playerOf(req.Header())
	friends, err := s.Store.Friends(ctx, me)
	if err != nil {
		return nil, s.internal(err)
	}
	in, out, err := s.Store.FriendRequests(ctx, me)
	if err != nil {
		return nil, s.internal(err)
	}
	ids := append([]string(nil), friends...)
	for _, r := range append(append([]store.Request(nil), in...), out...) {
		ids = append(ids, r.PlayerID)
	}
	refs, err := s.refs(ctx, ids)
	if err != nil {
		return nil, s.internal(err)
	}
	res := &arenav1.ListFriendsResponse{}
	for _, id := range friends {
		res.Friends = append(res.Friends, refs[id])
	}
	for _, r := range in {
		res.Incoming = append(res.Incoming, &arenav1.FriendRequest{Player: refs[r.PlayerID], At: timestamppb.New(r.At)})
	}
	for _, r := range out {
		res.Outgoing = append(res.Outgoing, &arenav1.FriendRequest{Player: refs[r.PlayerID], At: timestamppb.New(r.At)})
	}
	return connect.NewResponse(res), nil
}

// other resolves the player a friend action is about. Only players with a
// handle can befriend, since a request has to say who it is from.
func (s *Server) other(ctx context.Context, me, handle string) (store.Player, error) {
	if p, err := s.Store.GetPlayer(ctx, me); errors.Is(err, store.ErrNotFound) || (err == nil && p.Handle == "") {
		return store.Player{}, connect.NewError(connect.CodeFailedPrecondition, errors.New("claim a handle first"))
	} else if err != nil {
		return store.Player{}, s.internal(err)
	}
	p, err := s.Store.FindPlayer(ctx, handle)
	if errors.Is(err, store.ErrNotFound) {
		return store.Player{}, connect.NewError(connect.CodeNotFound, errors.New("no player with that handle"))
	}
	if err != nil {
		return store.Player{}, s.internal(err)
	}
	if p.ID == me {
		return store.Player{}, connect.NewError(connect.CodeInvalidArgument, errors.New("that is you"))
	}
	return p, nil
}

func (s *Server) SendFriendRequest(ctx context.Context, req *connect.Request[arenav1.SendFriendRequestRequest]) (*connect.Response[arenav1.SendFriendRequestResponse], error) {
	me := playerOf(req.Header())
	p, err := s.other(ctx, me, req.Msg.GetHandle())
	if err != nil {
		return nil, err
	}
	state, err := s.Store.SendFriendRequest(ctx, me, p.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.SendFriendRequestResponse{State: friendStates[state]}), nil
}

func (s *Server) AnswerFriendRequest(ctx context.Context, req *connect.Request[arenav1.AnswerFriendRequestRequest]) (*connect.Response[arenav1.AnswerFriendRequestResponse], error) {
	me := playerOf(req.Header())
	p, err := s.other(ctx, me, req.Msg.GetHandle())
	if err != nil {
		return nil, err
	}
	state, err := s.Store.AnswerFriendRequest(ctx, me, p.ID, req.Msg.GetAccept())
	if errors.Is(err, store.ErrNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("no request from that player"))
	}
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.AnswerFriendRequestResponse{State: friendStates[state]}), nil
}

func (s *Server) RemoveFriend(ctx context.Context, req *connect.Request[arenav1.RemoveFriendRequest]) (*connect.Response[arenav1.RemoveFriendResponse], error) {
	me := playerOf(req.Header())
	p, err := s.other(ctx, me, req.Msg.GetHandle())
	if err != nil {
		return nil, err
	}
	if err := s.Store.RemoveFriend(ctx, me, p.ID); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.RemoveFriendResponse{}), nil
}
