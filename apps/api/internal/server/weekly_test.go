package server

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/coder/websocket"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/showdown"
	"arena/apps/api/pkg/simconv"
	"arena/content"
	"arena/engine/sim"
)

// The test showdown starts an hour after the env's clock, with a 45-minute
// build and a 15-minute hacking phase.
func (e *env) schedule() *Schedule {
	s := &Schedule{Starts: e.clock.Add(time.Hour), Build: 45 * time.Minute, Hack: 15 * time.Minute}
	e.svc.Schedule = s
	return s
}

func asPlayer[T any](player string, msg *T) *connect.Request[T] {
	req := connect.NewRequest(msg)
	req.Header().Set("X-Player-Id", player)
	return req
}

func (e *env) showdown(t *testing.T, player string) *arenav1.GetShowdownResponse {
	t.Helper()
	res, err := e.sd.GetShowdown(context.Background(), asPlayer(player, &arenav1.GetShowdownRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

func (e *env) enter(t *testing.T, player string, scenario int, d *arenav1.Design) *arenav1.Entry {
	t.Helper()
	res, err := e.sd.SubmitEntry(context.Background(), asPlayer(player, &arenav1.SubmitEntryRequest{Scenario: int32(scenario), Design: d}))
	if err != nil {
		t.Fatalf("%s enters scenario %d: %v", player, scenario, err)
	}
	e.drain(t)
	return res.Msg.GetEntry()
}

func (e *env) standings(t *testing.T, player, clan string) *arenav1.GetStandingsResponse {
	t.Helper()
	res, err := e.sd.GetStandings(context.Background(), asPlayer(player, &arenav1.GetStandingsRequest{ClanId: clan}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

// directRun is what the engine says for a design on a showdown scenario, with
// extra chaos when given.
func directRun(t *testing.T, sc *arenav1.ShowdownScenario, d *arenav1.Design, chaos arenav1.ChaosKind) sim.Result {
	t.Helper()
	wire := sc.GetScenario()
	if chaos != arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED {
		wire = scenarios.Hacked(wire, chaos)
	}
	scenario, err := simconv.ScenarioFromProto(wire)
	if err != nil {
		t.Fatal(err)
	}
	design, err := simconv.DesignFromProto(d)
	if err != nil {
		t.Fatal(err)
	}
	res, err := sim.Run(sc.GetSeed(), scenario, design)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

// hackable finds, among the seed ghosts' designs, a scenario and an
// affordable design that holds there, a chaos event that breaks it and one
// that does not.
func hackable(t *testing.T, list []*arenav1.ShowdownScenario) (scenario int, d *arenav1.Design, lands, misses arenav1.ChaosKind) {
	t.Helper()
	ghosts, err := scenarios.SeedGhosts()
	if err != nil {
		t.Fatal(err)
	}
	for i, sc := range list {
		for _, g := range ghosts {
			design, _ := simconv.DesignFromProto(g.Design)
			if sim.Cost(design) > int(sc.GetScenario().GetBudget()) || directRun(t, sc, g.Design, 0).Failure != nil {
				continue
			}
			lands, misses = 0, 0
			for k := arenav1.ChaosKind(1); k <= arenav1.ChaosKind_CHAOS_KIND_SLOW_DEPENDENCY; k++ {
				if directRun(t, sc, g.Design, k).Failure != nil {
					lands = k
				} else {
					misses = k
				}
			}
			if lands != 0 && misses != 0 {
				return i, g.Design, lands, misses
			}
		}
	}
	t.Fatal("no seed ghost design both survives and falls to a hack in this showdown; pick test designs by hand")
	return
}

// weakDesign fails under any real load.
func weakDesign() *arenav1.Design {
	return &arenav1.Design{
		Nodes: []*arenav1.Node{
			{Id: "client", Kind: arenav1.ComponentKind_COMPONENT_KIND_CLIENT, Replicas: 1},
			{Id: "app", Kind: arenav1.ComponentKind_COMPONENT_KIND_APP_SERVER, Replicas: 1},
			{Id: "db", Kind: arenav1.ComponentKind_COMPONENT_KIND_SQL_DB, Replicas: 1},
		},
		Edges: []*arenav1.Edge{{From: "client", To: "app"}, {From: "app", To: "db"}},
	}
}

func TestShowdownPhases(t *testing.T) {
	e := newEnv(t)
	s := e.schedule()
	sd := e.showdown(t, "ana").GetShowdown()
	if sd.GetPhase() != arenav1.ShowdownPhase_SHOWDOWN_PHASE_UPCOMING || len(sd.GetScenarios()) != 0 || sd.GetTitle() == "" {
		t.Fatalf("before the start: phase %v, %d scenarios, title %q", sd.GetPhase(), len(sd.GetScenarios()), sd.GetTitle())
	}
	_, err := e.sd.SubmitEntry(context.Background(), asPlayer("ana", &arenav1.SubmitEntryRequest{Design: weakDesign()}))
	if code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("entry before the start: %v", err)
	}

	e.clock = s.Starts
	sd = e.showdown(t, "ana").GetShowdown()
	if sd.GetPhase() != arenav1.ShowdownPhase_SHOWDOWN_PHASE_BUILD || len(sd.GetScenarios()) != showdown.Scenarios {
		t.Fatalf("at the start: phase %v, %d scenarios", sd.GetPhase(), len(sd.GetScenarios()))
	}
	week, err := content.ParseWeek(sd.GetId())
	if err != nil {
		t.Fatal(err)
	}
	cat, _ := content.Default()
	set := cat.ShowdownFor(week)
	for i, sc := range sd.GetScenarios() {
		if sc.GetSeed() != set.ScenarioSeed(week.Number, i) || sc.GetInfo().GetId() != set.Scenarios[i].ID {
			t.Fatalf("scenario %d: seed %d id %q", i, sc.GetSeed(), sc.GetInfo().GetId())
		}
	}

	e.clock = s.Starts.Add(s.Build)
	if p := e.showdown(t, "ana").GetShowdown().GetPhase(); p != arenav1.ShowdownPhase_SHOWDOWN_PHASE_HACK {
		t.Fatalf("after the build: %v", p)
	}
	// A design sent as the build ends still gets in.
	e.enter(t, "ana", 0, weakDesign())
	e.clock = s.Starts.Add(s.Build + LateGrace)
	_, err = e.sd.SubmitEntry(context.Background(), asPlayer("ana", &arenav1.SubmitEntryRequest{Design: weakDesign()}))
	if code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("entry in the hacking phase: %v", err)
	}
	e.clock = s.Starts.Add(s.Build + s.Hack)
	if p := e.showdown(t, "ana").GetShowdown().GetPhase(); p != arenav1.ShowdownPhase_SHOWDOWN_PHASE_FINISHED {
		t.Fatalf("at the end: %v", p)
	}
}

func TestShowdownStandings(t *testing.T) {
	e := newEnv(t)
	s := e.schedule()
	e.clock = s.Starts
	list := e.showdown(t, "ana").GetShowdown().GetScenarios()
	i, good, _, _ := hackable(t, list)

	// The last scored design counts, not the best.
	e.enter(t, "ana", i, good)
	e.clock = e.clock.Add(time.Minute)
	weak := e.enter(t, "ana", i, weakDesign())
	e.clock = e.clock.Add(time.Minute)
	bo := e.enter(t, "bo", i, good)

	want := directRun(t, list[i], weakDesign(), 0)
	if got := weak.GetId(); got == "" {
		t.Fatal("no entry id")
	}
	got, err := e.sd.GetEntry(context.Background(), asPlayer("ana", &arenav1.GetEntryRequest{Id: weak.GetId()}))
	if err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(got.Msg.GetEntry().GetResult(), simconv.ResultToProto(want, mustScenario(t, list[i]), mustDesign(t, weakDesign()))) {
		t.Fatal("the entry's result differs from a direct engine run on the showdown seed")
	}

	st := e.standings(t, "ana", "")
	if st.GetTotal() != 2 || len(st.GetStandings()) != 2 {
		t.Fatalf("%d standings", st.GetTotal())
	}
	first, second := st.GetStandings()[0], st.GetStandings()[1]
	if first.GetPlayer().GetPlayerId() != "bo" || first.GetRank() != 1 || second.GetPlayer().GetPlayerId() != "ana" {
		t.Fatalf("order: %v then %v", first.GetPlayer().GetPlayerId(), second.GetPlayer().GetPlayerId())
	}
	if int(second.GetScores()[i]) != want.Summary.Score || second.GetTotal() != int32(want.Summary.Score) {
		t.Fatalf("ana's counted score %v, want the last design's %d", second.GetScores(), want.Summary.Score)
	}
	if st.GetMe().GetPlayer().GetPlayerId() != "ana" || st.GetMe().GetRank() != 2 {
		t.Fatalf("me %v", st.GetMe())
	}

	// Designs stay private until the hacking phase.
	theirs, err := e.sd.GetPlayerEntries(context.Background(), asPlayer("ana", &arenav1.GetPlayerEntriesRequest{Player: "bo"}))
	if err != nil {
		t.Fatal(err)
	}
	if len(theirs.Msg.GetEntries()) != 1 || theirs.Msg.GetEntries()[0].GetDesign() != nil {
		t.Fatalf("bo's entries seen by ana in the build: %v", theirs.Msg.GetEntries())
	}
	e.clock = s.Starts.Add(s.Build)
	revealed, err := e.sd.GetEntry(context.Background(), asPlayer("ana", &arenav1.GetEntryRequest{Id: bo.GetId()}))
	if err != nil || revealed.Msg.GetEntry().GetDesign() == nil {
		t.Fatalf("bo's design in the hacking phase: %v, %v", revealed, err)
	}

	// Clans rank by their members.
	e.claim(t, "ana", "ana_h")
	c := e.createClan(t, "ana", "Ana Club", "ANA", true)
	clanOnly := e.standings(t, "bo", c.GetRef().GetId())
	if clanOnly.GetTotal() != 1 || clanOnly.GetStandings()[0].GetPlayer().GetPlayerId() != "ana" {
		t.Fatalf("clan standings %v", clanOnly.GetStandings())
	}
	if cl := e.standings(t, "bo", "").GetClans(); len(cl) != 1 || cl[0].GetClan().GetTag() != "ANA" || cl[0].GetTotal() != second.GetTotal() {
		t.Fatalf("clan ranking %v", cl)
	}
}

func mustScenario(t *testing.T, sc *arenav1.ShowdownScenario) sim.Scenario {
	t.Helper()
	s, err := simconv.ScenarioFromProto(sc.GetScenario())
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestHacks(t *testing.T) {
	e := newEnv(t)
	s := e.schedule()
	e.clock = s.Starts
	list := e.showdown(t, "ana").GetShowdown().GetScenarios()
	i, good, lands, misses := hackable(t, list)

	ana := e.enter(t, "ana", i, good)
	weak := e.enter(t, "bo", i, weakDesign())
	e.enter(t, "cy", i, good)
	hack := func(player, entry string, k arenav1.ChaosKind) (*arenav1.Hack, error) {
		res, err := e.sd.Hack(context.Background(), asPlayer(player, &arenav1.HackRequest{EntryId: entry, Chaos: k}))
		if err != nil {
			return nil, err
		}
		return res.Msg.GetHack(), nil
	}
	if _, err := hack("bo", ana.GetId(), lands); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("hack in the build: %v", err)
	}

	e.clock = s.Starts.Add(s.Build)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	events, _ := e.bus.Subscribe(ctx, ana.GetShowdownId())
	checks := []struct {
		name   string
		player string
		entry  string
		chaos  arenav1.ChaosKind
		want   connect.Code
	}{
		{"own design", "ana", ana.GetId(), lands, connect.CodeInvalidArgument},
		{"no chaos", "bo", ana.GetId(), 0, connect.CodeInvalidArgument},
		{"not in the showdown", "drive-by", ana.GetId(), lands, connect.CodePermissionDenied},
		{"a design that already failed", "ana", weak.GetId(), lands, connect.CodeFailedPrecondition},
	}
	for _, c := range checks {
		if _, err := hack(c.player, c.entry, c.chaos); code(err) != c.want {
			t.Fatalf("%s: %v, want %v", c.name, err, c.want)
		}
	}

	missed, err := hack("cy", ana.GetId(), misses)
	if err != nil {
		t.Fatal(err)
	}
	e.drain(t)
	landed, err := hack("bo", ana.GetId(), lands)
	if err != nil {
		t.Fatal(err)
	}
	e.drain(t)
	if _, err := hack("bo", ana.GetId(), misses); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("hacking a hacked design: %v", err)
	}
	if _, err := hack("cy", ana.GetId(), lands); code(err) != connect.CodeFailedPrecondition {
		t.Fatalf("second hack on a hacked design: %v", err)
	}

	got := func(id string) *arenav1.Hack {
		res, err := e.sd.GetHack(context.Background(), connect.NewRequest(&arenav1.GetHackRequest{Id: id}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.GetHack()
	}
	if o := got(missed.GetId()).GetOutcome(); o != arenav1.HackOutcome_HACK_OUTCOME_MISSED {
		t.Fatalf("missed hack: %v", o)
	}
	l := got(landed.GetId())
	if l.GetOutcome() != arenav1.HackOutcome_HACK_OUTCOME_LANDED || l.GetResult().GetFailure() == nil {
		t.Fatalf("landed hack: %v", l.GetOutcome())
	}
	direct := directRun(t, list[i], good, lands)
	if int(l.GetResult().GetSummary().GetScore()) != direct.Summary.Score {
		t.Fatal("the hack's result differs from a direct engine run with the extra chaos")
	}

	byPlayer := map[string]*arenav1.Standing{}
	for _, st := range e.standings(t, "ana", "").GetStandings() {
		byPlayer[st.GetPlayer().GetPlayerId()] = st
	}
	if a := byPlayer["ana"]; !a.GetHacked()[i] || int(a.GetScores()[i]) != direct.Summary.Score {
		t.Fatalf("ana after the hack: %v", a)
	}
	if b := byPlayer["bo"]; b.GetHackPoints() != showdown.LandedPoints {
		t.Fatalf("bo's hack points %d", b.GetHackPoints())
	}
	if c := byPlayer["cy"]; c.GetHackPoints() != showdown.MissedPoints {
		t.Fatalf("cy's hack points %d", c.GetHackPoints())
	}
	if hacked := e.showdown(t, "ana").GetHacked(); len(hacked) != 1 || hacked[0].GetHacker().GetPlayerId() != "bo" {
		t.Fatalf("ana's hacked list %v", hacked)
	}

	// Live followers hear the scores and the landed hack.
	var alert *arenav1.ShowdownEvent
	for len(events) > 0 {
		if ev := <-events; ev.GetKind() == arenav1.ShowdownEvent_KIND_HACKED {
			alert = ev
		}
	}
	if alert.GetTarget().GetPlayerId() != "ana" || alert.GetHacker().GetPlayerId() != "bo" || alert.GetHackId() != landed.GetId() {
		t.Fatalf("hack alert %v", alert)
	}
}

func TestLiveSocket(t *testing.T) {
	e := newEnv(t)
	s := e.schedule()
	id := s.week().Date
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, _, err := websocket.Dial(ctx, "ws"+e.url[len("http"):]+LivePath+"1999-01-01", nil); err == nil {
		t.Fatal("a socket for a showdown that does not exist opened")
	}
	conn, _, err := websocket.Dial(ctx, "ws"+e.url[len("http"):]+LivePath+id, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow() //nolint:errcheck
	sent := &arenav1.ShowdownEvent{Kind: arenav1.ShowdownEvent_KIND_STANDINGS, ShowdownId: id, Scenario: 2}
	// The socket subscribes just after the handshake; publish until it hears.
	got := make(chan []byte, 1)
	go func() {
		_, b, err := conn.Read(ctx)
		if err == nil {
			got <- b
		}
	}()
	for {
		_ = e.bus.Publish(ctx, sent)
		select {
		case b := <-got:
			ev := &arenav1.ShowdownEvent{}
			if err := protojson.Unmarshal(b, ev); err != nil || !proto.Equal(ev, sent) {
				t.Fatalf("socket sent %s (%v)", b, err)
			}
			return
		case <-time.After(20 * time.Millisecond):
		case <-ctx.Done():
			t.Fatal("no event on the socket")
		}
	}
}
