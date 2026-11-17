package server

import (
	"context"
	"errors"
	"sort"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/pkg/players"
	"arena/apps/api/pkg/store"
)

var _ arenav1connect.ClanServiceHandler = (*Server)(nil)

const clanHits = 20

// Invite codes avoid letters and digits that look alike.
const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

func inviteCode() string {
	n := randomSeed()
	b := make([]byte, 8)
	for i := range b {
		b[i] = codeAlphabet[n%uint64(len(codeAlphabet))]
		n /= uint64(len(codeAlphabet))
	}
	return string(b)
}

func clanOf(c store.Clan, owner *arenav1.PlayerRef) *arenav1.Clan {
	return &arenav1.Clan{
		Ref: clanRefOf(c.ClanRef), Open: c.Open, Members: int32(c.Members), Owner: owner, Created: timestamppb.New(c.Created),
	}
}

// claimed loads the caller, who must have claimed a handle to use clans.
func (s *Server) claimed(ctx context.Context, id string) (store.Player, error) {
	p, err := s.Store.GetPlayer(ctx, id)
	if errors.Is(err, store.ErrNotFound) || (err == nil && p.Handle == "") {
		return store.Player{}, connect.NewError(connect.CodeFailedPrecondition, errors.New("claim a handle first"))
	}
	if err != nil {
		return store.Player{}, s.internal(err)
	}
	return p, nil
}

// clan loads a clan by ID or tag.
func (s *Server) clan(ctx context.Context, idOrTag string) (store.Clan, error) {
	c, err := s.Store.GetClan(ctx, idOrTag)
	if errors.Is(err, store.ErrNotFound) {
		return store.Clan{}, connect.NewError(connect.CodeNotFound, errors.New("no such clan"))
	}
	if err != nil {
		return store.Clan{}, s.internal(err)
	}
	return c, nil
}

// owned loads a clan the caller owns.
func (s *Server) owned(ctx context.Context, caller, clanID string) (store.Clan, error) {
	c, err := s.clan(ctx, clanID)
	if err != nil {
		return store.Clan{}, err
	}
	if c.OwnerID != caller {
		return store.Clan{}, connect.NewError(connect.CodePermissionDenied, errors.New("only the clan's owner can do that"))
	}
	return c, nil
}

func takenError(err error) error {
	switch {
	case errors.Is(err, store.ErrTagTaken):
		return connect.NewError(connect.CodeAlreadyExists, errors.New("that tag is taken"))
	case errors.Is(err, store.ErrNameTaken):
		return connect.NewError(connect.CodeAlreadyExists, errors.New("that name is taken"))
	}
	return nil
}

func checkClanType(t arenav1.ClanType) error {
	if _, ok := arenav1.ClanType_name[int32(t)]; !ok || t == arenav1.ClanType_CLAN_TYPE_UNSPECIFIED {
		return connect.NewError(connect.CodeInvalidArgument, errors.New("pick what kind of clan it is"))
	}
	return nil
}

// moveBoards takes the player from one clan's boards to another's.
func (s *Server) moveBoards(ctx context.Context, player, from, to string) {
	if from == to {
		return
	}
	played := map[arenav1.Format]int{}
	for _, f := range ratedFormats {
		r, games, err := s.Store.GetRating(ctx, player, f)
		if err != nil {
			s.Log.Error("leaderboard move skipped; the next rebuild repairs it", "player", player, "err", err)
			return
		}
		if games > 0 {
			played[f] = r
		}
	}
	if err := s.Boards.Move(ctx, player, from, to, played); err != nil {
		s.Log.Error("leaderboard move failed; the next rebuild repairs it", "player", player, "err", err)
	}
}

func (s *Server) CreateClan(ctx context.Context, req *connect.Request[arenav1.CreateClanRequest]) (*connect.Response[arenav1.CreateClanResponse], error) {
	caller := playerOf(req.Header())
	p, err := s.claimed(ctx, caller)
	if err != nil {
		return nil, err
	}
	name, err := players.ClanName(req.Msg.GetName())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	tag, err := players.Tag(req.Msg.GetTag())
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	if err := checkClanType(req.Msg.GetType()); err != nil {
		return nil, err
	}
	if p.Clan.ID != "" {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("leave your clan before starting one"))
	}
	c := store.Clan{
		ClanRef: store.ClanRef{ID: s.NewID("cln"), Tag: tag, Name: name, Type: req.Msg.GetType()},
		Open:    req.Msg.GetOpen(), InviteCode: inviteCode(), OwnerID: caller,
	}
	switch err := s.Store.CreateClan(ctx, c); {
	case takenError(err) != nil:
		return nil, takenError(err)
	case errors.Is(err, store.ErrConflict):
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("leave your clan before starting one"))
	case err != nil:
		return nil, s.internal(err)
	}
	s.moveBoards(ctx, caller, "", c.ID)
	saved, err := s.Store.GetClan(ctx, c.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	res := &arenav1.CreateClanResponse{Clan: clanOf(saved, refOf(p))}
	if !saved.Open {
		res.InviteCode = saved.InviteCode
	}
	return connect.NewResponse(res), nil
}

func (s *Server) GetClan(ctx context.Context, req *connect.Request[arenav1.GetClanRequest]) (*connect.Response[arenav1.GetClanResponse], error) {
	caller := playerOf(req.Header())
	c, err := s.clan(ctx, req.Msg.GetClan())
	if err != nil {
		return nil, err
	}
	members, err := s.Store.ClanMembers(ctx, c.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	ids := make([]string, len(members))
	for i, m := range members {
		ids[i] = m.PlayerID
	}
	refs, err := s.refs(ctx, ids)
	if err != nil {
		return nil, s.internal(err)
	}
	res := &arenav1.GetClanResponse{Clan: clanOf(c, refs[c.OwnerID])}
	blitz := map[string]int{}
	for _, m := range members {
		ratings, err := s.ratings(ctx, m.PlayerID)
		if err != nil {
			return nil, s.internal(err)
		}
		for _, r := range ratings {
			if r.GetFormat() == arenav1.Format_FORMAT_BLITZ {
				blitz[m.PlayerID] = int(r.GetRating())
			}
		}
		res.Members = append(res.Members, &arenav1.ClanMember{
			Player: refs[m.PlayerID], Ratings: ratings, Joined: timestamppb.New(m.Joined), Owner: m.PlayerID == c.OwnerID,
		})
		if m.PlayerID == caller {
			res.Member = true
		}
	}
	sort.SliceStable(res.Members, func(i, j int) bool {
		return blitz[res.Members[i].GetPlayer().GetPlayerId()] > blitz[res.Members[j].GetPlayer().GetPlayerId()]
	})
	if c.OwnerID == caller && !c.Open {
		res.InviteCode = c.InviteCode
	}
	return connect.NewResponse(res), nil
}

func (s *Server) SearchClans(ctx context.Context, req *connect.Request[arenav1.SearchClansRequest]) (*connect.Response[arenav1.SearchClansResponse], error) {
	found, err := s.Store.SearchClans(ctx, req.Msg.GetQuery(), req.Msg.GetType(), clanHits)
	if err != nil {
		return nil, s.internal(err)
	}
	owners := make([]string, len(found))
	for i, c := range found {
		owners[i] = c.OwnerID
	}
	refs, err := s.refs(ctx, owners)
	if err != nil {
		return nil, s.internal(err)
	}
	res := &arenav1.SearchClansResponse{}
	for _, c := range found {
		res.Clans = append(res.Clans, clanOf(c, refs[c.OwnerID]))
	}
	return connect.NewResponse(res), nil
}

func (s *Server) JoinClan(ctx context.Context, req *connect.Request[arenav1.JoinClanRequest]) (*connect.Response[arenav1.JoinClanResponse], error) {
	caller := playerOf(req.Header())
	if _, err := s.claimed(ctx, caller); err != nil {
		return nil, err
	}
	c, err := s.clan(ctx, req.Msg.GetClanId())
	if err != nil {
		return nil, err
	}
	if !c.Open && req.Msg.GetInviteCode() != c.InviteCode {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("that invite code is not right"))
	}
	left, err := s.Store.JoinClan(ctx, caller, c.ID)
	if errors.Is(err, store.ErrNotFound) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("no such clan"))
	}
	if err != nil {
		return nil, s.internal(err)
	}
	// Rejoining one's own clan leaves nothing, and putting them back is harmless.
	s.moveBoards(ctx, caller, left, c.ID)
	me, err := s.me(ctx, caller)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.JoinClanResponse{Me: me}), nil
}

func (s *Server) LeaveClan(ctx context.Context, req *connect.Request[arenav1.LeaveClanRequest]) (*connect.Response[arenav1.LeaveClanResponse], error) {
	caller := playerOf(req.Header())
	left, err := s.Store.LeaveClan(ctx, caller)
	if err != nil {
		return nil, s.internal(err)
	}
	s.moveBoards(ctx, caller, left, "")
	me, err := s.me(ctx, caller)
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.LeaveClanResponse{Me: me}), nil
}

func (s *Server) UpdateClan(ctx context.Context, req *connect.Request[arenav1.UpdateClanRequest]) (*connect.Response[arenav1.UpdateClanResponse], error) {
	caller := playerOf(req.Header())
	c, err := s.owned(ctx, caller, req.Msg.GetClanId())
	if err != nil {
		return nil, err
	}
	if c.Name, err = players.ClanName(req.Msg.GetName()); err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	if err := checkClanType(req.Msg.GetType()); err != nil {
		return nil, err
	}
	c.Type, c.Open = req.Msg.GetType(), req.Msg.GetOpen()
	switch err := s.Store.UpdateClan(ctx, c); {
	case takenError(err) != nil:
		return nil, takenError(err)
	case err != nil:
		return nil, s.internal(err)
	}
	saved, err := s.Store.GetClan(ctx, c.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	refs, err := s.refs(ctx, []string{saved.OwnerID})
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.UpdateClanResponse{Clan: clanOf(saved, refs[saved.OwnerID])}), nil
}

func (s *Server) RotateInviteCode(ctx context.Context, req *connect.Request[arenav1.RotateInviteCodeRequest]) (*connect.Response[arenav1.RotateInviteCodeResponse], error) {
	caller := playerOf(req.Header())
	c, err := s.owned(ctx, caller, req.Msg.GetClanId())
	if err != nil {
		return nil, err
	}
	code := inviteCode()
	if err := s.Store.SetInviteCode(ctx, c.ID, code); err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.RotateInviteCodeResponse{InviteCode: code}), nil
}

func (s *Server) RemoveMember(ctx context.Context, req *connect.Request[arenav1.RemoveMemberRequest]) (*connect.Response[arenav1.RemoveMemberResponse], error) {
	caller := playerOf(req.Header())
	c, err := s.owned(ctx, caller, req.Msg.GetClanId())
	if err != nil {
		return nil, err
	}
	p, err := s.Store.FindPlayer(ctx, req.Msg.GetHandle())
	if errors.Is(err, store.ErrNotFound) || (err == nil && p.Clan.ID != c.ID) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("no member with that handle"))
	}
	if err != nil {
		return nil, s.internal(err)
	}
	if p.ID == caller {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("to go, leave the clan instead"))
	}
	left, err := s.Store.LeaveClan(ctx, p.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	s.moveBoards(ctx, p.ID, left, "")
	return connect.NewResponse(&arenav1.RemoveMemberResponse{}), nil
}
