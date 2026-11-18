package server

import (
	"context"
	"errors"
	"fmt"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/pkg/queue"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/showdown"
	"arena/apps/api/pkg/simconv"
	"arena/apps/api/pkg/store"
	"arena/content"
	"arena/engine/sim"
)

var _ arenav1connect.ShowdownServiceHandler = (*Server)(nil)

const (
	standingsDefault = 50
	standingsMax     = 200
	clansShown       = 20
)

// Schedule moves the current showdown to another time, for trying it out in
// dev without waiting for Sunday evening. Production leaves it nil.
type Schedule struct {
	Starts time.Time
	Build  time.Duration
	Hack   time.Duration
}

// week is the overridden showdown: the Sunday on or after Starts, at Starts.
func (o *Schedule) week() content.Week {
	w := content.WeekOf(o.Starts)
	w.Starts, w.HackStarts, w.Ends = o.Starts, o.Starts.Add(o.Build), o.Starts.Add(o.Build+o.Hack)
	return w
}

// showdownWeek is the showdown with this ID, or the one players are looking
// at now when id is empty.
func (s *Server) showdownWeek(id string) (content.Week, error) {
	if o := s.Schedule; o != nil && (id == "" || id == o.week().Date) {
		return o.week(), nil
	}
	if id == "" {
		return content.WeekOf(s.Now()), nil
	}
	w, err := content.ParseWeek(id)
	if err != nil {
		return content.Week{}, connect.NewError(connect.CodeNotFound, fmt.Errorf("no showdown %q", id))
	}
	return w, nil
}

// WeekAt is the showdown players are looking at at now, honouring Schedule.
func (s *Server) WeekAt(now time.Time) content.Week {
	if o := s.Schedule; o != nil {
		return o.week()
	}
	return content.WeekOf(now)
}

func (s *Server) phase(w content.Week) arenav1.ShowdownPhase {
	switch now := s.Now(); {
	case now.Before(w.Starts):
		return arenav1.ShowdownPhase_SHOWDOWN_PHASE_UPCOMING
	case now.Before(w.HackStarts):
		return arenav1.ShowdownPhase_SHOWDOWN_PHASE_BUILD
	case now.Before(w.Ends):
		return arenav1.ShowdownPhase_SHOWDOWN_PHASE_HACK
	}
	return arenav1.ShowdownPhase_SHOWDOWN_PHASE_FINISHED
}

// revealed says whether everyone may see the showdown's designs.
func revealed(p arenav1.ShowdownPhase) bool {
	return p == arenav1.ShowdownPhase_SHOWDOWN_PHASE_HACK || p == arenav1.ShowdownPhase_SHOWDOWN_PHASE_FINISHED
}

func entryProto(e store.Entry, player *arenav1.PlayerRef, withDesign bool) *arenav1.Entry {
	out := &arenav1.Entry{
		Id: e.ID, ShowdownId: e.ShowdownID, Scenario: int32(e.Scenario), Player: player, Status: e.Status,
		Result: e.Result, Error: e.Error, CreatedAt: timestamppb.New(e.CreatedAt),
		HackedBy: e.HackedBy, HackedScore: int32(e.HackedScore),
	}
	if withDesign {
		out.Design = e.Design
	}
	return out
}

func hackProto(h store.Hack, refs map[string]*arenav1.PlayerRef) *arenav1.Hack {
	return &arenav1.Hack{
		Id: h.ID, ShowdownId: h.ShowdownID, EntryId: h.EntryID, Scenario: int32(h.Scenario),
		Hacker: refs[h.HackerID], Target: refs[h.TargetID], Chaos: h.Chaos, Outcome: h.Outcome, Result: h.Result,
		CreatedAt: timestamppb.New(h.CreatedAt),
	}
}

// hackRefs names everyone in the hacks.
func (s *Server) hackRefs(ctx context.Context, hs ...[]store.Hack) (map[string]*arenav1.PlayerRef, error) {
	var ids []string
	for _, list := range hs {
		for _, h := range list {
			ids = append(ids, h.HackerID, h.TargetID)
		}
	}
	return s.refs(ctx, ids)
}

func (s *Server) GetShowdown(ctx context.Context, req *connect.Request[arenav1.GetShowdownRequest]) (*connect.Response[arenav1.GetShowdownResponse], error) {
	w, err := s.showdownWeek(req.Msg.GetId())
	if err != nil {
		return nil, err
	}
	set, list, err := scenarios.Showdown(w)
	if err != nil {
		return nil, s.internal(err)
	}
	phase := s.phase(w)
	sd := &arenav1.WeeklyShowdown{
		Id: w.Date, Number: int32(w.Number), Title: set.Title, Brief: set.Brief,
		Starts: timestamppb.New(w.Starts), HackStarts: timestamppb.New(w.HackStarts), Ends: timestamppb.New(w.Ends),
		Phase: phase, Prices: simconv.PricesToProto(),
	}
	if phase != arenav1.ShowdownPhase_SHOWDOWN_PHASE_UPCOMING {
		sd.Scenarios = list
	}
	res := &arenav1.GetShowdownResponse{
		Showdown: sd, ClanCounted: showdown.ClanCounted,
		HackPoints: &arenav1.HackPoints{Landed: showdown.LandedPoints, Missed: showdown.MissedPoints},
	}
	caller := playerOf(req.Header())
	mine, err := s.Store.PlayerEntries(ctx, w.Date, caller)
	if err != nil {
		return nil, s.internal(err)
	}
	hacks, err := s.Store.Hacks(ctx, w.Date, store.HackFilter{HackerID: caller})
	if err != nil {
		return nil, s.internal(err)
	}
	against, err := s.Store.Hacks(ctx, w.Date, store.HackFilter{TargetID: caller})
	if err != nil {
		return nil, s.internal(err)
	}
	refs, err := s.hackRefs(ctx, hacks, against, []store.Hack{{HackerID: caller, TargetID: caller}})
	if err != nil {
		return nil, s.internal(err)
	}
	for _, e := range mine {
		res.Entries = append(res.Entries, entryProto(e, refs[caller], true))
	}
	for _, h := range hacks {
		res.Hacks = append(res.Hacks, hackProto(h, refs))
	}
	for _, h := range against {
		if h.Outcome == arenav1.HackOutcome_HACK_OUTCOME_LANDED {
			res.Hacked = append(res.Hacked, hackProto(h, refs))
		}
	}
	return connect.NewResponse(res), nil
}

func (s *Server) SubmitEntry(ctx context.Context, req *connect.Request[arenav1.SubmitEntryRequest]) (*connect.Response[arenav1.SubmitEntryResponse], error) {
	w, err := s.showdownWeek(req.Msg.GetShowdownId())
	if err != nil {
		return nil, err
	}
	// The grace covers a slow network or an auto-submit as the build ends.
	if now := s.Now(); now.Before(w.Starts) || !now.Before(w.HackStarts.Add(LateGrace)) {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("designs can only be submitted while the showdown is in its build phase"))
	}
	_, list, err := scenarios.Showdown(w)
	if err != nil {
		return nil, s.internal(err)
	}
	i := int(req.Msg.GetScenario())
	if i < 0 || i >= len(list) {
		return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("no scenario %d", i))
	}
	design, err := simconv.DesignFromProto(req.Msg.GetDesign())
	if err == nil {
		err = design.Validate()
	}
	if err != nil {
		return nil, connect.NewError(connect.CodeInvalidArgument, err)
	}
	if budget := list[i].GetScenario().GetBudget(); budget > 0 {
		if cost := sim.Cost(design); cost > int(budget) {
			return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("design costs %d, over the budget of %d", cost, budget))
		}
	}
	caller := playerOf(req.Header())
	e := store.Entry{
		ID: s.NewID("ent"), ShowdownID: w.Date, Scenario: i, PlayerID: caller, Design: req.Msg.GetDesign(),
		Status: arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED, CreatedAt: s.Now(),
	}
	if err := s.Store.CreateEntry(ctx, e); err != nil {
		return nil, s.internal(err)
	}
	if err := s.Queue.Send(ctx, queue.Job{EntryID: e.ID}); err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("could not queue the simulation, try again"))
	}
	refs, err := s.refs(ctx, []string{caller})
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.SubmitEntryResponse{Entry: entryProto(e, refs[caller], true)}), nil
}

func (s *Server) GetEntry(ctx context.Context, req *connect.Request[arenav1.GetEntryRequest]) (*connect.Response[arenav1.GetEntryResponse], error) {
	e, err := s.Store.GetEntry(ctx, req.Msg.GetId())
	if err != nil {
		return nil, s.storeErr(err)
	}
	w, err := s.showdownWeek(e.ShowdownID)
	if err != nil {
		return nil, s.internal(err)
	}
	refs, err := s.refs(ctx, []string{e.PlayerID})
	if err != nil {
		return nil, s.internal(err)
	}
	own := e.PlayerID == playerOf(req.Header())
	return connect.NewResponse(&arenav1.GetEntryResponse{Entry: entryProto(e, refs[e.PlayerID], own || revealed(s.phase(w)))}), nil
}

// standings ranks a showdown and names everyone in it.
func (s *Server) standings(ctx context.Context, showdownID string) ([]showdown.Standing, map[string]store.Player, error) {
	entries, err := s.Store.CountedScores(ctx, showdownID)
	if err != nil {
		return nil, nil, err
	}
	hacks, err := s.Store.Hacks(ctx, showdownID, store.HackFilter{})
	if err != nil {
		return nil, nil, err
	}
	seen := map[string]bool{}
	var ids []string
	for _, e := range entries {
		if !seen[e.PlayerID] {
			seen[e.PlayerID] = true
			ids = append(ids, e.PlayerID)
		}
	}
	players, err := s.Store.Players(ctx, ids)
	if err != nil {
		return nil, nil, err
	}
	clans := map[string]string{}
	for id, p := range players {
		clans[id] = p.Clan.ID
	}
	return showdown.Standings(entries, hacks, clans), players, nil
}

func standingProto(st showdown.Standing, players map[string]store.Player) *arenav1.Standing {
	p, ok := players[st.PlayerID]
	if !ok {
		p = store.Player{ID: st.PlayerID}
	}
	out := &arenav1.Standing{
		Rank: int32(st.Rank), Player: refOf(p), Total: int32(st.Total), HackPoints: int32(st.HackPoints),
		FinishedAt: timestamppb.New(st.FinishedAt),
	}
	for i := range st.Scores {
		out.Scores = append(out.Scores, int32(st.Scores[i]))
		out.Hacked = append(out.Hacked, st.Hacked[i])
	}
	return out
}

func (s *Server) GetStandings(ctx context.Context, req *connect.Request[arenav1.GetStandingsRequest]) (*connect.Response[arenav1.GetStandingsResponse], error) {
	w, err := s.showdownWeek(req.Msg.GetShowdownId())
	if err != nil {
		return nil, err
	}
	all, players, err := s.standings(ctx, w.Date)
	if err != nil {
		return nil, s.internal(err)
	}
	limit := int(req.Msg.GetLimit())
	if limit <= 0 {
		limit = standingsDefault
	}
	limit = min(limit, standingsMax)
	caller, clan := playerOf(req.Header()), req.Msg.GetClanId()
	res := &arenav1.GetStandingsResponse{}
	for _, st := range all {
		if clan != "" && st.ClanID != clan {
			continue
		}
		res.Total++
		if st.PlayerID == caller {
			res.Me = standingProto(st, players)
		}
		if len(res.Standings) < limit {
			res.Standings = append(res.Standings, standingProto(st, players))
		}
	}
	refs := map[string]store.ClanRef{}
	for _, p := range players {
		refs[p.Clan.ID] = p.Clan
	}
	for _, c := range showdown.Clans(all) {
		if len(res.Clans) == clansShown {
			break
		}
		res.Clans = append(res.Clans, &arenav1.ClanStanding{
			Rank: int32(c.Rank), Clan: clanRefOf(refs[c.ClanID]), Total: int32(c.Total), Players: int32(c.Players),
		})
	}
	return connect.NewResponse(res), nil
}

func (s *Server) GetPlayerEntries(ctx context.Context, req *connect.Request[arenav1.GetPlayerEntriesRequest]) (*connect.Response[arenav1.GetPlayerEntriesResponse], error) {
	w, err := s.showdownWeek(req.Msg.GetShowdownId())
	if err != nil {
		return nil, err
	}
	p, err := s.Store.FindPlayer(ctx, req.Msg.GetPlayer())
	if errors.Is(err, store.ErrNotFound) {
		p, err = s.player(ctx, req.Msg.GetPlayer())
	}
	if err != nil {
		return nil, s.internal(err)
	}
	entries, err := s.Store.PlayerEntries(ctx, w.Date, p.ID)
	if err != nil {
		return nil, s.internal(err)
	}
	show := p.ID == playerOf(req.Header()) || revealed(s.phase(w))
	res := &arenav1.GetPlayerEntriesResponse{Player: refOf(p)}
	for _, e := range entries {
		if e.Status == arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED || p.ID == playerOf(req.Header()) {
			res.Entries = append(res.Entries, entryProto(e, res.Player, show))
		}
	}
	return connect.NewResponse(res), nil
}

func (s *Server) Hack(ctx context.Context, req *connect.Request[arenav1.HackRequest]) (*connect.Response[arenav1.HackResponse], error) {
	chaos := req.Msg.GetChaos()
	if _, ok := arenav1.ChaosKind_name[int32(chaos)]; !ok || chaos == arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("pick a chaos event to throw"))
	}
	e, err := s.Store.GetEntry(ctx, req.Msg.GetEntryId())
	if err != nil {
		return nil, s.storeErr(err)
	}
	w, err := s.showdownWeek(e.ShowdownID)
	if err != nil {
		return nil, s.internal(err)
	}
	if s.phase(w) != arenav1.ShowdownPhase_SHOWDOWN_PHASE_HACK {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("hacks are only open during the hacking phase"))
	}
	caller := playerOf(req.Header())
	if e.PlayerID == caller {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("you cannot hack your own design"))
	}
	// Only players in the showdown hack, so nobody drops in just to throw chaos.
	mine, err := s.Store.PlayerEntries(ctx, w.Date, caller)
	if err != nil {
		return nil, s.internal(err)
	}
	if !anyScored(mine) {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("only players with a scored design in this showdown can hack"))
	}
	// The target must be the design that counts for that scenario.
	theirs, err := s.Store.PlayerEntries(ctx, w.Date, e.PlayerID)
	if err != nil {
		return nil, s.internal(err)
	}
	if !counts(theirs, e) {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("that design no longer counts; hack the player's current one"))
	}
	switch {
	case e.HackedBy != "":
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("someone already hacked this design"))
	case !e.Held:
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("this design already failed, so there is nothing left to break"))
	}
	h := store.Hack{
		ID: s.NewID("hck"), ShowdownID: w.Date, EntryID: e.ID, Scenario: e.Scenario, HackerID: caller, TargetID: e.PlayerID,
		Chaos: chaos, Outcome: arenav1.HackOutcome_HACK_OUTCOME_PENDING, CreatedAt: s.Now(),
	}
	if err := s.Store.CreateHack(ctx, h); errors.Is(err, store.ErrConflict) {
		return nil, connect.NewError(connect.CodeAlreadyExists, errors.New("you already hacked this design"))
	} else if err != nil {
		return nil, s.internal(err)
	}
	if err := s.Queue.Send(ctx, queue.Job{HackID: h.ID}); err != nil {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("could not queue the hack, try again"))
	}
	refs, err := s.hackRefs(ctx, []store.Hack{h})
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.HackResponse{Hack: hackProto(h, refs)}), nil
}

func anyScored(es []store.Entry) bool {
	for _, e := range es {
		if e.Status == arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED {
			return true
		}
	}
	return false
}

// counts says whether e is the entry that counts for its scenario.
func counts(counted []store.Entry, e store.Entry) bool {
	for _, c := range counted {
		if c.Scenario == e.Scenario {
			return c.ID == e.ID && c.Status == arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED
		}
	}
	return false
}

func (s *Server) GetHack(ctx context.Context, req *connect.Request[arenav1.GetHackRequest]) (*connect.Response[arenav1.GetHackResponse], error) {
	h, err := s.Store.GetHack(ctx, req.Msg.GetId())
	if err != nil {
		return nil, s.storeErr(err)
	}
	refs, err := s.hackRefs(ctx, []store.Hack{h})
	if err != nil {
		return nil, s.internal(err)
	}
	return connect.NewResponse(&arenav1.GetHackResponse{Hack: hackProto(h, refs)}), nil
}
