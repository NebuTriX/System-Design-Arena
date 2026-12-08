// Package wire reads and writes the simulator's messages from
// proto/arena/v1/sim.proto (SimRequest, SimResult, Scenario, Design, Prices) as
// proto JSON. TinyGo cannot build protobuf-go, so the structs mirror the
// messages by hand: lowerCamelCase field names, enums as their names, 64-bit
// integers as strings, zero values omitted. The mappings match
// apps/api/pkg/simconv; wire_test.go checks every enum name against sim.proto.
//
// Used by engine/wasm (the TinyGo build) and by content (the Reddit game's
// daily calendar), which both hand these messages to TypeScript.
package wire

import (
	"encoding/json"
	"fmt"
	"strconv"

	"arena/engine/sim"
)

type wireRequest struct {
	Seed     string        `json:"seed"`
	Scenario *wireScenario `json:"scenario"`
	Design   *wireDesign   `json:"design"`
}

type wireScenario struct {
	Ticks     int      `json:"ticks"`
	BaseRPS   int      `json:"baseRps"`
	PeakRPS   int      `json:"peakRps"`
	JitterPct int      `json:"jitterPct"`
	Chaos     []string `json:"chaos,omitempty"`
	WritePct  int      `json:"writePct"`
	Budget    int      `json:"budget"`
	Shape     string   `json:"shape,omitempty"`

	CDNHitPct         int  `json:"cdnHitPct,omitempty"`
	CacheHitPct       int  `json:"cacheHitPct,omitempty"`
	StrongConsistency bool `json:"strongConsistency,omitempty"`
}

type wireNode struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	Replicas int    `json:"replicas"`
}

type wireEdge struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type wireResilience struct {
	Failover       bool `json:"failover"`
	RetryBackoff   bool `json:"retryBackoff"`
	CircuitBreaker bool `json:"circuitBreaker"`
}

type wireDesign struct {
	Nodes      []wireNode      `json:"nodes"`
	Edges      []wireEdge      `json:"edges"`
	Resilience *wireResilience `json:"resilience"`
}

type wireResult struct {
	Seed    string       `json:"seed,omitempty"`
	Events  []wireEvent  `json:"events,omitempty"`
	Ticks   []wireTick   `json:"ticks,omitempty"`
	Failure *wireFailure `json:"failure,omitempty"`
	Summary wireSummary  `json:"summary"`
	Review  wireReview   `json:"review"`
}

type wireEvent struct {
	Kind      string `json:"kind,omitempty"`
	StartTick int    `json:"startTick,omitempty"`
	Duration  int    `json:"duration,omitempty"`
	TargetID  string `json:"targetId,omitempty"`
	Magnitude int    `json:"magnitude,omitempty"`
}

type wireNodeTick struct {
	ID      string `json:"id,omitempty"`
	Load    int    `json:"load,omitempty"`
	Served  int    `json:"served,omitempty"`
	Dropped int    `json:"dropped,omitempty"`
	UtilPct int    `json:"utilPct,omitempty"`
	Health  string `json:"health,omitempty"`
	Backlog int    `json:"backlog,omitempty"`
}

type wireLinkTick struct {
	Sent int `json:"sent,omitempty"`
	Shed int `json:"shed,omitempty"`
}

type wireTick struct {
	T            int            `json:"t,omitempty"`
	Offered      int            `json:"offered,omitempty"`
	Retried      int            `json:"retried,omitempty"`
	Completed    int            `json:"completed,omitempty"`
	Dropped      int            `json:"dropped,omitempty"`
	AvgLatencyMs int            `json:"avgLatencyMs,omitempty"`
	Nodes        []wireNodeTick `json:"nodes,omitempty"`
	Links        []wireLinkTick `json:"links,omitempty"`
}

type wireFailure struct {
	Tick   int    `json:"tick,omitempty"`
	NodeID string `json:"nodeId,omitempty"`
	Reason string `json:"reason,omitempty"`
}

type wireSummary struct {
	Offered              int64 `json:"offered,omitempty,string"`
	Completed            int64 `json:"completed,omitempty,string"`
	Dropped              int64 `json:"dropped,omitempty,string"`
	Retries              int64 `json:"retries,omitempty,string"`
	AvailabilityPermille int   `json:"availabilityPermille,omitempty"`
	AvgLatencyMs         int   `json:"avgLatencyMs,omitempty"`
	Score                int   `json:"score,omitempty"`
	ReliabilityPoints    int   `json:"reliabilityPoints,omitempty"`
	LatencyPoints        int   `json:"latencyPoints,omitempty"`
	EfficiencyPoints     int   `json:"efficiencyPoints,omitempty"`
	Cost                 int   `json:"cost,omitempty"`
	Budget               int   `json:"budget,omitempty"`
	Unsafe               int64 `json:"unsafe,omitempty,string"`
	Unfinished           int64 `json:"unfinished,omitempty,string"`
}

type wireReviewItem struct {
	Code   string `json:"code,omitempty"`
	NodeID string `json:"nodeId,omitempty"`
	Tick   int    `json:"tick,omitempty"`
	Chaos  string `json:"chaos,omitempty"`
	Value  int    `json:"value,omitempty"`
}

type wireReview struct {
	Headline  wireReviewItem   `json:"headline"`
	Decisions []wireReviewItem `json:"decisions,omitempty"`
	Tip       string           `json:"tip,omitempty"`
}

// Enum names, in the same order as simconv. Slices, not maps, so nothing
// depends on map iteration order.
var kindNames = []struct {
	wire string
	sim  sim.Kind
}{
	{"COMPONENT_KIND_CLIENT", sim.KindClient},
	{"COMPONENT_KIND_CDN", sim.KindCDN},
	{"COMPONENT_KIND_LOAD_BALANCER", sim.KindLoadBalancer},
	{"COMPONENT_KIND_APP_SERVER", sim.KindAppServer},
	{"COMPONENT_KIND_CACHE", sim.KindCache},
	{"COMPONENT_KIND_SQL_DB", sim.KindSQLDB},
	{"COMPONENT_KIND_NOSQL_DB", sim.KindNoSQLDB},
	{"COMPONENT_KIND_QUEUE", sim.KindQueue},
}

var chaosNames = []struct {
	wire string
	sim  sim.ChaosKind
}{
	{"CHAOS_KIND_TRAFFIC_SPIKE", sim.ChaosTrafficSpike},
	{"CHAOS_KIND_NODE_CRASH", sim.ChaosNodeCrash},
	{"CHAOS_KIND_DB_PRIMARY_FAILURE", sim.ChaosDBFailure},
	{"CHAOS_KIND_CACHE_FLUSH", sim.ChaosCacheFlush},
	{"CHAOS_KIND_HOT_KEY", sim.ChaosHotKey},
	{"CHAOS_KIND_SLOW_DEPENDENCY", sim.ChaosSlowDependency},
}

var shapeNames = []struct {
	wire string
	sim  sim.Shape
}{
	{"TRAFFIC_SHAPE_RAMP", sim.ShapeRamp},
	{"TRAFFIC_SHAPE_WAVE", sim.ShapeWave},
	{"TRAFFIC_SHAPE_BURST", sim.ShapeBurst},
	{"TRAFFIC_SHAPE_PLATEAU", sim.ShapePlateau},
}

var reviewNames = []struct {
	wire string
	sim  sim.ReviewCode
}{
	{"REVIEW_CODE_HELD", sim.ReviewHeld},
	{"REVIEW_CODE_FELL_TO_TRAFFIC", sim.ReviewFellToTraffic},
	{"REVIEW_CODE_FELL_TO_CHAOS", sim.ReviewFellToChaos},
	{"REVIEW_CODE_NO_CDN", sim.ReviewNoCDN},
	{"REVIEW_CODE_NO_CACHE", sim.ReviewNoCache},
	{"REVIEW_CODE_NO_LOAD_BALANCER", sim.ReviewNoLoadBalancer},
	{"REVIEW_CODE_DB_NO_REPLICA", sim.ReviewDBNoReplica},
	{"REVIEW_CODE_NO_FAILOVER", sim.ReviewNoFailover},
	{"REVIEW_CODE_NO_BREAKER", sim.ReviewNoBreaker},
	{"REVIEW_CODE_RETRY_STORM", sim.ReviewRetryStorm},
	{"REVIEW_CODE_APP_SATURATED", sim.ReviewAppSaturated},
	{"REVIEW_CODE_OVERSPENT", sim.ReviewOverspent},
	{"REVIEW_CODE_UNSAFE_WRITES", sim.ReviewUnsafeWrites},
	{"REVIEW_CODE_QUEUE_BACKLOG", sim.ReviewQueueBacklog},
	{"REVIEW_CODE_PRIMARY_WRITES", sim.ReviewPrimaryWrites},
	{"REVIEW_CODE_FAILOVER_PAID_OFF", sim.ReviewFailoverPaidOff},
	{"REVIEW_CODE_BREAKER_PAID_OFF", sim.ReviewBreakerPaidOff},
	{"REVIEW_CODE_CHEAP_AND_STEADY", sim.ReviewCheapAndSteady},
	{"REVIEW_CODE_TIP_REPLAY_FAILURE", sim.ReviewTipReplayFailure},
	{"REVIEW_CODE_TIP_TRY_CHEAPER", sim.ReviewTipTryCheaper},
	{"REVIEW_CODE_TIP_PERFECT", sim.ReviewTipPerfect},
}

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", sim.ErrInvalid, fmt.Sprintf(format, args...))
}

// DecodeRequest parses a SimRequest and converts it to simulator input.
func DecodeRequest(data []byte) (uint64, sim.Scenario, sim.Design, error) {
	var req wireRequest
	if err := json.Unmarshal(data, &req); err != nil {
		return 0, sim.Scenario{}, sim.Design{}, invalid("request is not valid JSON: %v", err)
	}
	seed, err := strconv.ParseUint(req.Seed, 10, 64)
	if err != nil {
		return 0, sim.Scenario{}, sim.Design{}, invalid("seed %q is not a uint64 string", req.Seed)
	}
	if req.Scenario == nil {
		return 0, sim.Scenario{}, sim.Design{}, invalid("scenario is missing")
	}
	if req.Design == nil {
		return 0, sim.Scenario{}, sim.Design{}, invalid("design is missing")
	}
	s := sim.Scenario{
		Ticks: req.Scenario.Ticks, BaseRPS: req.Scenario.BaseRPS, PeakRPS: req.Scenario.PeakRPS,
		JitterPct: req.Scenario.JitterPct, WritePct: req.Scenario.WritePct, Budget: req.Scenario.Budget,
		CDNHitPct: req.Scenario.CDNHitPct, CacheHitPct: req.Scenario.CacheHitPct,
		StrongConsistency: req.Scenario.StrongConsistency,
	}
	// Unspecified (or absent) reads as a ramp, as in simconv.
	if req.Scenario.Shape != "" && req.Scenario.Shape != "TRAFFIC_SHAPE_UNSPECIFIED" {
		found := false
		for _, m := range shapeNames {
			if m.wire == req.Scenario.Shape {
				s.Shape, found = m.sim, true
				break
			}
		}
		if !found {
			return 0, sim.Scenario{}, sim.Design{}, invalid("unknown traffic shape %q", req.Scenario.Shape)
		}
	}
	for _, c := range req.Scenario.Chaos {
		k, ok := chaosFromWire(c)
		if !ok {
			return 0, sim.Scenario{}, sim.Design{}, invalid("unknown chaos kind %q", c)
		}
		s.Chaos = append(s.Chaos, k)
	}
	d := sim.Design{
		Nodes: make([]sim.Node, 0, len(req.Design.Nodes)),
		Edges: make([]sim.Edge, 0, len(req.Design.Edges)),
	}
	if r := req.Design.Resilience; r != nil {
		d.Resilience = sim.Resilience{Failover: r.Failover, RetryBackoff: r.RetryBackoff, CircuitBreaker: r.CircuitBreaker}
	}
	for _, n := range req.Design.Nodes {
		k, ok := kindFromWire(n.Kind)
		if !ok {
			return 0, sim.Scenario{}, sim.Design{}, invalid("node %q has unknown component kind %q", n.ID, n.Kind)
		}
		d.Nodes = append(d.Nodes, sim.Node{ID: n.ID, Kind: k, Replicas: n.Replicas})
	}
	for _, e := range req.Design.Edges {
		d.Edges = append(d.Edges, sim.Edge{From: e.From, To: e.To})
	}
	return seed, s, d, nil
}

// EncodeResult converts a run to SimResult proto JSON, review included.
func EncodeResult(r sim.Result, s sim.Scenario, d sim.Design) ([]byte, error) {
	out := wireResult{
		Seed:  strconv.FormatUint(r.Seed, 10),
		Ticks: make([]wireTick, 0, len(r.Ticks)),
		Summary: wireSummary{
			Offered: int64(r.Summary.Offered), Completed: int64(r.Summary.Completed),
			Dropped: int64(r.Summary.Dropped), Retries: int64(r.Summary.Retries),
			AvailabilityPermille: r.Summary.AvailabilityPermille, AvgLatencyMs: r.Summary.AvgLatencyMs,
			Score: r.Summary.Score, ReliabilityPoints: r.Summary.ReliabilityPts,
			LatencyPoints: r.Summary.LatencyPts, EfficiencyPoints: r.Summary.EfficiencyPts,
			Cost: r.Summary.Cost, Budget: r.Summary.Budget,
			Unsafe: int64(r.Summary.Unsafe), Unfinished: int64(r.Summary.Unfinished),
		},
		Review: reviewToWire(sim.BuildReview(r, s, d)),
	}
	if r.Seed == 0 {
		out.Seed = ""
	}
	for _, e := range r.Events {
		out.Events = append(out.Events, wireEvent{
			Kind: chaosToWire(e.Kind), StartTick: e.StartTick, Duration: e.Duration,
			TargetID: e.TargetID, Magnitude: e.Magnitude,
		})
	}
	for _, t := range r.Ticks {
		wt := wireTick{
			T: t.T, Offered: t.Offered, Retried: t.Retried, Completed: t.Completed,
			Dropped: t.Dropped, AvgLatencyMs: t.AvgLatencyMs,
			Nodes: make([]wireNodeTick, 0, len(t.Nodes)),
			Links: make([]wireLinkTick, 0, len(t.Links)),
		}
		for _, n := range t.Nodes {
			wt.Nodes = append(wt.Nodes, wireNodeTick{
				ID: n.ID, Load: n.Load, Served: n.Served, Dropped: n.Dropped,
				UtilPct: n.UtilPct, Health: healthToWire(n.Health), Backlog: n.Backlog,
			})
		}
		for _, l := range t.Links {
			wt.Links = append(wt.Links, wireLinkTick{Sent: l.Sent, Shed: l.Shed})
		}
		out.Ticks = append(out.Ticks, wt)
	}
	if f := r.Failure; f != nil {
		out.Failure = &wireFailure{Tick: f.Tick, NodeID: f.NodeID, Reason: reasonToWire(f.Reason)}
	}
	return json.Marshal(out)
}

type wireComponentPrice struct {
	Kind       string `json:"kind,omitempty"`
	PerReplica int    `json:"perReplica,omitempty"`
	Capacity   int    `json:"capacity,omitempty"`
	LatencyMs  int    `json:"latencyMs,omitempty"`
	HitPct     int    `json:"hitPct,omitempty"`

	WritesOnPrimary bool `json:"writesOnPrimary,omitempty"`
}

type wirePrices struct {
	Components     []wireComponentPrice `json:"components,omitempty"`
	Failover       int                  `json:"failover,omitempty"`
	RetryBackoff   int                  `json:"retryBackoff,omitempty"`
	CircuitBreaker int                  `json:"circuitBreaker,omitempty"`
}

// EncodePrices is arena.v1.Prices in proto JSON, in simconv.PricesToProto's
// component order.
func EncodePrices() ([]byte, error) {
	var out wirePrices
	for _, m := range kindNames {
		capacity, latency, hit := sim.SpecOf(m.sim)
		out.Components = append(out.Components, wireComponentPrice{
			Kind: m.wire, PerReplica: sim.PriceOf(m.sim), Capacity: capacity, LatencyMs: latency, HitPct: hit,
			WritesOnPrimary: sim.WritesOnPrimary(m.sim),
		})
	}
	out.Failover, out.RetryBackoff, out.CircuitBreaker = sim.ResiliencePrices()
	return json.Marshal(out)
}

// MarshalScenario is arena.v1.Scenario in proto JSON.
func MarshalScenario(s sim.Scenario) ([]byte, error) {
	out := wireScenario{
		Ticks: s.Ticks, BaseRPS: s.BaseRPS, PeakRPS: s.PeakRPS, JitterPct: s.JitterPct,
		WritePct: s.WritePct, Budget: s.Budget,
		CDNHitPct: s.CDNHitPct, CacheHitPct: s.CacheHitPct, StrongConsistency: s.StrongConsistency,
	}
	for _, m := range shapeNames {
		if m.sim == s.Shape {
			out.Shape = m.wire
		}
	}
	for _, k := range s.Chaos {
		out.Chaos = append(out.Chaos, chaosToWire(k))
	}
	return json.Marshal(out)
}

// MarshalDesign is arena.v1.Design in proto JSON, without layout.
func MarshalDesign(d sim.Design) ([]byte, error) {
	out := wireDesign{
		Nodes: make([]wireNode, 0, len(d.Nodes)),
		Edges: make([]wireEdge, 0, len(d.Edges)),
		Resilience: &wireResilience{
			Failover: d.Resilience.Failover, RetryBackoff: d.Resilience.RetryBackoff, CircuitBreaker: d.Resilience.CircuitBreaker,
		},
	}
	for _, n := range d.Nodes {
		kind := ""
		for _, m := range kindNames {
			if m.sim == n.Kind {
				kind = m.wire
			}
		}
		out.Nodes = append(out.Nodes, wireNode{ID: n.ID, Kind: kind, Replicas: n.Replicas})
	}
	for _, e := range d.Edges {
		out.Edges = append(out.Edges, wireEdge{From: e.From, To: e.To})
	}
	return json.Marshal(out)
}

func kindFromWire(s string) (sim.Kind, bool) {
	for _, m := range kindNames {
		if m.wire == s {
			return m.sim, true
		}
	}
	return "", false
}

func chaosFromWire(s string) (sim.ChaosKind, bool) {
	for _, m := range chaosNames {
		if m.wire == s {
			return m.sim, true
		}
	}
	return "", false
}

func chaosToWire(k sim.ChaosKind) string {
	for _, m := range chaosNames {
		if m.sim == k {
			return m.wire
		}
	}
	return "" // unspecified: omitted
}

func reviewCodeToWire(c sim.ReviewCode) string {
	for _, m := range reviewNames {
		if m.sim == c {
			return m.wire
		}
	}
	return ""
}

func reviewItemToWire(it sim.ReviewItem) wireReviewItem {
	return wireReviewItem{
		Code: reviewCodeToWire(it.Code), NodeID: it.NodeID, Tick: it.Tick,
		Chaos: chaosToWire(it.Chaos), Value: it.Value,
	}
}

func reviewToWire(rv sim.Review) wireReview {
	out := wireReview{Headline: reviewItemToWire(rv.Headline), Tip: reviewCodeToWire(rv.Tip)}
	for _, d := range rv.Decisions {
		out.Decisions = append(out.Decisions, reviewItemToWire(d))
	}
	return out
}

func healthToWire(h sim.Health) string {
	switch h {
	case sim.HealthOK:
		return "HEALTH_OK"
	case sim.HealthWarn:
		return "HEALTH_WARN"
	case sim.HealthFail:
		return "HEALTH_FAIL"
	}
	return ""
}

func reasonToWire(r string) string {
	switch r {
	case sim.ReasonOverload:
		return "FAILURE_REASON_OVERLOAD"
	case sim.ReasonDeadEnd:
		return "FAILURE_REASON_DEAD_END"
	}
	return ""
}
