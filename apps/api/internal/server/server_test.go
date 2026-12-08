package server

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/pkg/leaderboard"
	"arena/apps/api/pkg/live"
	"arena/apps/api/pkg/notify"
	"arena/apps/api/pkg/queue"
	"arena/apps/api/pkg/runner"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/simconv"
	"arena/apps/api/pkg/store"
	"arena/engine/sim"
)

type env struct {
	match   arenav1connect.MatchServiceClient
	preview arenav1connect.PreviewServiceClient
	daily   arenav1connect.DailyServiceClient
	profile arenav1connect.ProfileServiceClient
	clans   arenav1connect.ClanServiceClient
	sd      arenav1connect.ShowdownServiceClient
	notes   arenav1connect.NotificationServiceClient
	pushes  *pushes
	svc     *Server
	bus     *live.Memory
	url     string
	store   *store.Memory
	queue   *queue.Memory
	boards  *leaderboard.Memory
	log     *slog.Logger
	// The server's clock; tests move it to cross deadlines.
	clock time.Time
}

func (e *env) now() time.Time { return e.clock }

func newEnv(t *testing.T) *env {
	t.Helper()
	st, q := store.NewMemory(), queue.NewMemory()
	seeds, err := scenarios.SeedGhosts()
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SeedGhosts(context.Background(), seeds); err != nil {
		t.Fatal(err)
	}
	e := &env{
		store: st, queue: q, boards: leaderboard.NewMemory(), clock: time.Unix(1_700_000_000, 0),
		log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	svc := New(st, q, e.boards, e.log)
	svc.Now = e.now
	e.svc, e.bus = svc, live.NewMemory()
	svc.Bus = e.bus
	mux := http.NewServeMux()
	mux.Handle(arenav1connect.NewMatchServiceHandler(svc))
	mux.Handle(arenav1connect.NewPreviewServiceHandler(svc))
	mux.Handle(arenav1connect.NewDailyServiceHandler(svc))
	mux.Handle(arenav1connect.NewProfileServiceHandler(svc))
	mux.Handle(arenav1connect.NewClanServiceHandler(svc))
	mux.Handle(arenav1connect.NewShowdownServiceHandler(svc))
	mux.Handle(arenav1connect.NewNotificationServiceHandler(svc))
	mux.HandleFunc("GET "+LivePath, svc.LiveSocket)
	ts := httptest.NewServer(mux)
	e.url = ts.URL
	t.Cleanup(ts.Close)
	e.match = arenav1connect.NewMatchServiceClient(ts.Client(), ts.URL)
	e.preview = arenav1connect.NewPreviewServiceClient(ts.Client(), ts.URL)
	e.daily = arenav1connect.NewDailyServiceClient(ts.Client(), ts.URL)
	e.profile = arenav1connect.NewProfileServiceClient(ts.Client(), ts.URL)
	e.clans = arenav1connect.NewClanServiceClient(ts.Client(), ts.URL)
	e.sd = arenav1connect.NewShowdownServiceClient(ts.Client(), ts.URL)
	e.notes = arenav1connect.NewNotificationServiceClient(ts.Client(), ts.URL)
	e.pushes = &pushes{}
	return e
}

func goodDesign() *arenav1.Design {
	return &arenav1.Design{
		Nodes: []*arenav1.Node{
			{Id: "client", Kind: arenav1.ComponentKind_COMPONENT_KIND_CLIENT, Replicas: 1},
			{Id: "lb", Kind: arenav1.ComponentKind_COMPONENT_KIND_LOAD_BALANCER, Replicas: 1},
			{Id: "app", Kind: arenav1.ComponentKind_COMPONENT_KIND_APP_SERVER, Replicas: 4},
			{Id: "cache", Kind: arenav1.ComponentKind_COMPONENT_KIND_CACHE, Replicas: 1},
			{Id: "db", Kind: arenav1.ComponentKind_COMPONENT_KIND_SQL_DB, Replicas: 2},
		},
		Edges: []*arenav1.Edge{
			{From: "client", To: "lb"}, {From: "lb", To: "app"},
			{From: "app", To: "cache"}, {From: "cache", To: "db"},
		},
		Resilience: &arenav1.Resilience{Failover: true, CircuitBreaker: true},
	}
}

func code(err error) connect.Code { return connect.CodeOf(err) }

// fixtureScenario is the Quick Build scenario createMatch plays, so goodDesign
// always fits its budget whatever the catalog holds.
const fixtureScenario = "launch-day"

func (e *env) createMatch(t *testing.T) *arenav1.Match {
	t.Helper()
	return e.createMatchIn(t, "player-1", arenav1.Format_FORMAT_QUICK_BUILD, fixtureScenario)
}

func (e *env) createMatchFor(t *testing.T, player string, f arenav1.Format) *arenav1.Match {
	t.Helper()
	return e.createMatchIn(t, player, f, "")
}

func (e *env) createMatchIn(t *testing.T, player string, f arenav1.Format, scenario string) *arenav1.Match {
	t.Helper()
	req := connect.NewRequest(&arenav1.CreateMatchRequest{Format: f, ScenarioId: scenario})
	req.Header().Set("X-Player-Id", player)
	res, err := e.match.CreateMatch(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.GetMatch()
}

func (e *env) submit(t *testing.T, matchID string, d *arenav1.Design) *arenav1.Submission {
	t.Helper()
	return e.submitAs(t, "player-1", matchID, d)
}

func (e *env) submitAs(t *testing.T, player, matchID string, d *arenav1.Design) *arenav1.Submission {
	t.Helper()
	req := connect.NewRequest(&arenav1.SubmitDesignRequest{MatchId: matchID, Design: d})
	req.Header().Set("X-Player-Id", player)
	res, err := e.match.SubmitDesign(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.GetSubmission()
}

func (e *env) drain(t *testing.T) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	msgs, err := e.queue.Receive(ctx)
	if err != nil {
		t.Fatalf("no job queued: %v", err)
	}
	for _, m := range msgs {
		if err := e.worker().Handle(ctx, m.Job); err != nil {
			t.Fatal(err)
		}
	}
}

func (e *env) worker() runner.Worker {
	n := &notify.Notifier{Store: e.store, Log: e.log, Now: e.now, Senders: map[arenav1.DeviceKind]notify.Sender{
		arenav1.DeviceKind_DEVICE_KIND_EXPO: e.pushes, arenav1.DeviceKind_DEVICE_KIND_WEB_PUSH: e.pushes,
	}}
	return runner.Worker{Store: e.store, Boards: e.boards, Live: e.bus, Notify: n, Log: e.log}
}

func (e *env) get(t *testing.T, id string) *arenav1.Submission {
	t.Helper()
	res, err := e.match.GetSubmission(context.Background(), connect.NewRequest(&arenav1.GetSubmissionRequest{Id: id}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg.GetSubmission()
}

func TestCreateMatch(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	if m.GetId() == "" || m.GetScenario().GetTicks() == 0 || len(m.GetScenario().GetChaos()) == 0 {
		t.Fatalf("incomplete match: %v", m)
	}
	got, err := e.match.GetMatch(context.Background(), connect.NewRequest(&arenav1.GetMatchRequest{Id: m.GetId()}))
	if err != nil || !proto.Equal(got.Msg.GetMatch(), m) {
		t.Fatalf("GetMatch: err %v, got %v, want %v", err, got.Msg.GetMatch(), m)
	}
	if _, err := e.match.GetMatch(context.Background(), connect.NewRequest(&arenav1.GetMatchRequest{Id: "missing"})); code(err) != connect.CodeNotFound {
		t.Fatalf("missing match: code %v, want NotFound", code(err))
	}
	if _, err := e.match.CreateMatch(context.Background(), connect.NewRequest(&arenav1.CreateMatchRequest{})); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("unspecified format: code %v, want InvalidArgument", code(err))
	}
	if m.GetScenarioInfo().GetTitle() == "" {
		t.Fatalf("match has no scenario info: %v", m)
	}
}

func TestCreateMatchForAScenario(t *testing.T) {
	e := newEnv(t)
	res, err := e.match.CreateMatch(context.Background(), connect.NewRequest(&arenav1.CreateMatchRequest{
		Format: arenav1.Format_FORMAT_BLITZ, ScenarioId: "chat",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Msg.GetMatch().GetScenarioInfo().GetId(); got != "chat" {
		t.Fatalf("scenario %q, want chat", got)
	}
	// A Quick Build scenario cannot be played as Blitz.
	_, err = e.match.CreateMatch(context.Background(), connect.NewRequest(&arenav1.CreateMatchRequest{
		Format: arenav1.Format_FORMAT_BLITZ, ScenarioId: "ledger",
	}))
	if code(err) != connect.CodeInvalidArgument {
		t.Fatalf("wrong-format scenario: code %v, want InvalidArgument", code(err))
	}
}

// Stores do not keep prices; GetMatch must still return them.
func TestGetMatchCarriesPrices(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	stored, _ := e.store.GetMatch(context.Background(), m.GetId())
	stored.Prices = nil
	bare := proto.Clone(stored).(*arenav1.Match)
	bare.Id = "mch_without_prices"
	if err := e.store.CreateMatch(context.Background(), bare); err != nil {
		t.Fatal(err)
	}
	got, err := e.match.GetMatch(context.Background(), connect.NewRequest(&arenav1.GetMatchRequest{Id: bare.GetId()}))
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Msg.GetMatch().GetPrices().GetComponents()) == 0 {
		t.Fatal("GetMatch returned no prices")
	}
}

// The ranked path end to end: submit, worker runs it, and the stored result is
// exactly what the engine produces for the match's seed and scenario.
func TestSubmitDesignEndToEnd(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	sub := e.submit(t, m.GetId(), goodDesign())
	if sub.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED || sub.GetPlayerId() != "player-1" {
		t.Fatalf("new submission: status %v player %q", sub.GetStatus(), sub.GetPlayerId())
	}
	if got := e.get(t, sub.GetId()); got.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED || got.GetResult() != nil {
		t.Fatalf("before the worker runs: status %v result %v", got.GetStatus(), got.GetResult())
	}

	e.drain(t)

	got := e.get(t, sub.GetId())
	if got.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_SCORED || got.GetResult() == nil {
		t.Fatalf("after the worker runs: status %v error %q", got.GetStatus(), got.GetError())
	}
	design, _ := simconv.DesignFromProto(goodDesign())
	scenario, _ := simconv.ScenarioFromProto(m.GetScenario())
	direct, err := sim.Run(m.GetSeed(), scenario, design)
	if err != nil {
		t.Fatal(err)
	}
	if want := simconv.ResultToProto(direct, scenario, design); !proto.Equal(got.GetResult(), want) {
		t.Fatal("stored result differs from a direct engine run with the match seed")
	}
}

// Two players submitting the same design to the same match must score the
// same, which is what makes a match fair.
func TestSameDesignSameMatchSameResult(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	a := e.submit(t, m.GetId(), goodDesign())
	b := e.submit(t, m.GetId(), goodDesign())
	e.drain(t)
	e.drain(t)
	if !proto.Equal(e.get(t, a.GetId()).GetResult(), e.get(t, b.GetId()).GetResult()) {
		t.Fatal("identical submissions to one match scored differently")
	}
}

func TestSubmitDesignValidation(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	cyclic := goodDesign()
	cyclic.Edges = append(cyclic.Edges, &arenav1.Edge{From: "db", To: "app"})
	noClient := goodDesign()
	noClient.Nodes = noClient.Nodes[1:]
	unknownKind := goodDesign()
	unknownKind.Nodes[2].Kind = arenav1.ComponentKind_COMPONENT_KIND_UNSPECIFIED

	for name, d := range map[string]*arenav1.Design{"cycle": cyclic, "no client": noClient, "unknown kind": unknownKind, "missing": nil} {
		_, err := e.match.SubmitDesign(context.Background(), connect.NewRequest(&arenav1.SubmitDesignRequest{MatchId: m.GetId(), Design: d}))
		if code(err) != connect.CodeInvalidArgument {
			t.Errorf("%s: code %v, want InvalidArgument", name, code(err))
		}
	}
	_, err := e.match.SubmitDesign(context.Background(), connect.NewRequest(&arenav1.SubmitDesignRequest{MatchId: "missing", Design: goodDesign()}))
	if code(err) != connect.CodeNotFound {
		t.Errorf("unknown match: code %v, want NotFound", code(err))
	}
	// Nothing invalid may reach the queue.
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if msgs, _ := e.queue.Receive(ctx); len(msgs) != 0 {
		t.Fatal("a rejected design was queued")
	}
}

func TestQuickBuildHasABudgetAndRejectsOverspending(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	if m.GetScenario().GetBudget() == 0 || m.GetScenario().GetWritePct() == 0 {
		t.Fatalf("Quick Build should set a budget and a write share: %v", m.GetScenario())
	}
	// The good design fits; widening the app tier past the budget does not.
	if cost := sim.Cost(mustDesign(t, goodDesign())); int32(cost) > m.GetScenario().GetBudget() {
		t.Fatalf("goodDesign costs %d, over the budget of %d; fix the fixture", cost, m.GetScenario().GetBudget())
	}
	dear := goodDesign()
	dear.Nodes[2].Replicas = 10
	req := connect.NewRequest(&arenav1.SubmitDesignRequest{MatchId: m.GetId(), Design: dear})
	if _, err := e.match.SubmitDesign(context.Background(), req); code(err) != connect.CodeInvalidArgument {
		t.Fatalf("over-budget submit: code %v, want InvalidArgument", code(err))
	}
	// Receive blocks on an empty queue, so give it a moment and expect nothing.
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	if msgs, _ := e.queue.Receive(ctx); len(msgs) != 0 {
		t.Fatal("an over-budget design was queued")
	}
}

func TestScoredResultCarriesAReview(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	sub := e.submit(t, m.GetId(), goodDesign())
	e.drain(t)
	res := e.get(t, sub.GetId()).GetResult()
	if res.GetReview().GetHeadline().GetCode() == arenav1.ReviewCode_REVIEW_CODE_UNSPECIFIED {
		t.Fatal("scored result has no review headline")
	}
	if n := len(res.GetReview().GetDecisions()); n > 3 {
		t.Fatalf("%d review decisions, want at most 3", n)
	}
	if res.GetSummary().GetBudget() != m.GetScenario().GetBudget() || res.GetSummary().GetCost() == 0 {
		t.Fatalf("summary should carry cost and budget: %v", res.GetSummary())
	}
}

func mustDesign(t *testing.T, d *arenav1.Design) sim.Design {
	t.Helper()
	out, err := simconv.DesignFromProto(d)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestPreviewMatchesTheEngine(t *testing.T) {
	e := newEnv(t)
	scenario := &arenav1.Scenario{Ticks: 60, BaseRps: 300, PeakRps: 900, JitterPct: 8, Chaos: []arenav1.ChaosKind{arenav1.ChaosKind_CHAOS_KIND_DB_PRIMARY_FAILURE}}
	res, err := e.preview.Preview(context.Background(), connect.NewRequest(&arenav1.PreviewRequest{Seed: 99, Scenario: scenario, Design: goodDesign()}))
	if err != nil {
		t.Fatal(err)
	}
	design, _ := simconv.DesignFromProto(goodDesign())
	sc, _ := simconv.ScenarioFromProto(scenario)
	direct, _ := sim.Run(99, sc, design)
	if !proto.Equal(res.Msg.GetResult(), simconv.ResultToProto(direct, sc, design)) {
		t.Fatal("preview differs from a direct engine run")
	}
}

func TestPreviewLimits(t *testing.T) {
	e := newEnv(t)
	call := func(s *arenav1.Scenario, d *arenav1.Design) error {
		_, err := e.preview.Preview(context.Background(), connect.NewRequest(&arenav1.PreviewRequest{Seed: 1, Scenario: s, Design: d}))
		return err
	}
	ok := &arenav1.Scenario{Ticks: 30, BaseRps: 100, PeakRps: 100}
	if err := call(ok, goodDesign()); err != nil {
		t.Fatalf("within limits: %v", err)
	}
	long := &arenav1.Scenario{Ticks: PreviewMaxTicks + 1, BaseRps: 100, PeakRps: 100}
	if code(call(long, goodDesign())) != connect.CodeInvalidArgument {
		t.Error("too many ticks was accepted")
	}
	chaotic := &arenav1.Scenario{Ticks: 30, BaseRps: 100, PeakRps: 100, Chaos: make([]arenav1.ChaosKind, PreviewMaxChaos+1)}
	for i := range chaotic.Chaos {
		chaotic.Chaos[i] = arenav1.ChaosKind_CHAOS_KIND_HOT_KEY
	}
	if code(call(chaotic, goodDesign())) != connect.CodeInvalidArgument {
		t.Error("too many chaos events was accepted")
	}
	big := goodDesign()
	for i := 0; i < PreviewMaxNodes; i++ {
		big.Nodes = append(big.Nodes, &arenav1.Node{Id: "x" + string(rune('a'+i)), Kind: arenav1.ComponentKind_COMPONENT_KIND_CACHE, Replicas: 1})
	}
	if code(call(ok, big)) != connect.CodeInvalidArgument {
		t.Error("too many nodes was accepted")
	}
	if code(call(nil, goodDesign())) != connect.CodeInvalidArgument {
		t.Error("missing scenario was accepted")
	}
	if code(call(ok, nil)) != connect.CodeInvalidArgument {
		t.Error("missing design was accepted")
	}
}

func TestRunnerIsIdempotentAndFailsBadJobs(t *testing.T) {
	e := newEnv(t)
	m := e.createMatch(t)
	sub := e.submit(t, m.GetId(), goodDesign())
	ctx := context.Background()
	if err := runner.Process(ctx, e.store, e.boards, e.log, sub.GetId()); err != nil {
		t.Fatal(err)
	}
	first := e.get(t, sub.GetId())
	// A redelivered job changes nothing.
	if err := runner.Process(ctx, e.store, e.boards, e.log, sub.GetId()); err != nil {
		t.Fatal(err)
	}
	if !proto.Equal(first, e.get(t, sub.GetId())) {
		t.Fatal("reprocessing changed a scored submission")
	}
	// A job for an unknown submission is finished, not retried forever.
	if err := runner.Process(ctx, e.store, e.boards, e.log, "ghost"); err != nil {
		t.Fatalf("unknown submission: %v", err)
	}

	// A match whose scenario the engine rejects fails the submission.
	bad := &arenav1.Match{Id: "bad-match", Format: arenav1.Format_FORMAT_QUICK_BUILD, Seed: 1, Scenario: &arenav1.Scenario{Ticks: 0}}
	if err := e.store.CreateMatch(ctx, bad); err != nil {
		t.Fatal(err)
	}
	failing := &arenav1.Submission{Id: "failing", MatchId: "bad-match", Design: goodDesign(), Status: arenav1.SubmissionStatus_SUBMISSION_STATUS_QUEUED}
	if err := e.store.CreateSubmission(ctx, failing); err != nil {
		t.Fatal(err)
	}
	if err := runner.Process(ctx, e.store, e.boards, e.log, "failing"); err != nil {
		t.Fatal(err)
	}
	if got := e.get(t, "failing"); got.GetStatus() != arenav1.SubmissionStatus_SUBMISSION_STATUS_FAILED || got.GetError() == "" {
		t.Fatalf("bad scenario: status %v error %q, want FAILED with a reason", got.GetStatus(), got.GetError())
	}
}
