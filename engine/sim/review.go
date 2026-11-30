package sim

import "sort"

// ReviewCode names one finding in a post-match review. The engine decides
// what happened; apps own the wording.
type ReviewCode string

const (
	// Headline: what happened.
	ReviewHeld          ReviewCode = "held"
	ReviewFellToTraffic ReviewCode = "fell_to_traffic"
	ReviewFellToChaos   ReviewCode = "fell_to_chaos"

	// Decisions that cost points.
	ReviewNoCDN          ReviewCode = "no_cdn"
	ReviewNoCache        ReviewCode = "no_cache"
	ReviewNoLoadBalancer ReviewCode = "no_load_balancer"
	ReviewDBNoReplica    ReviewCode = "db_no_replica"
	ReviewNoFailover     ReviewCode = "no_failover"
	ReviewNoBreaker      ReviewCode = "no_breaker"
	ReviewRetryStorm     ReviewCode = "retry_storm"
	ReviewAppSaturated   ReviewCode = "app_saturated"
	ReviewOverspent      ReviewCode = "overspent"
	// Value is the share of all requests that were unsafe writes, in percent.
	ReviewUnsafeWrites ReviewCode = "unsafe_writes"
	// Value is how many writes were still queued when the run ended.
	ReviewQueueBacklog ReviewCode = "queue_backlog"
	// Value is how many ticks the SQL primary refused writes.
	ReviewPrimaryWrites ReviewCode = "primary_writes"

	// Decisions that paid off.
	ReviewFailoverPaidOff ReviewCode = "failover_paid_off"
	ReviewBreakerPaidOff  ReviewCode = "breaker_paid_off"
	ReviewCheapAndSteady  ReviewCode = "cheap_and_steady"

	// Tips for when no single decision stands out.
	ReviewTipReplayFailure ReviewCode = "tip_replay_failure"
	ReviewTipTryCheaper    ReviewCode = "tip_try_cheaper"
	ReviewTipPerfect       ReviewCode = "tip_perfect"
)

// ReviewItem is one finding. Value is a number the text can quote: a
// percentage, a count or a tick, depending on the code.
type ReviewItem struct {
	Code   ReviewCode
	NodeID string
	Tick   int
	Chaos  ChaosKind
	Value  int
}

// Review explains a result: a headline, up to maxDecisions decisions ranked by
// importance, and what to try next.
type Review struct {
	Headline  ReviewItem
	Decisions []ReviewItem
	Tip       ReviewCode
}

const (
	maxDecisions    = 3
	satUtilPct      = 100
	cacheUtilPct    = 85
	retryStormPct   = 8
	cheapEfficiency = 40
	steadyScore     = 800
	// A CDN or cache is only suggested when it would answer at least this
	// share of all requests in the scenario (its hit rate on the reads).
	usefulHitPct = 25
	// A SQL primary that refused writes on this many ticks is worth a mention.
	primaryWriteTicks = 3
)

// fullestQueue is the queue holding the most writes at the end of the run.
func fullestQueue(r Result) string {
	if len(r.Ticks) == 0 {
		return ""
	}
	best, id := 0, ""
	for _, n := range r.Ticks[len(r.Ticks)-1].Nodes {
		if n.Backlog > best {
			best, id = n.Backlog, n.ID
		}
	}
	return id
}

// worthCaching reports whether a part of kind k (a CDN or cache) would answer
// enough of the scenario's traffic to be worth suggesting.
func worthCaching(s Scenario, k Kind) bool {
	return s.HitPct(k)*(100-s.WritePct)/100 >= usefulHitPct
}

type finding struct {
	item   ReviewItem
	weight int
}

// BuildReview derives the review from a finished run. It is a pure function of
// its arguments, so it is as deterministic as the run itself.
func BuildReview(r Result, s Scenario, d Design) Review {
	var rv Review
	rv.Headline = headline(r)

	has := func(k Kind) bool { return replicasOf(d, k) > 0 }
	events := map[ChaosKind]ChaosEvent{}
	for _, e := range r.Events {
		if _, seen := events[e.Kind]; !seen {
			events[e.Kind] = e
		}
	}
	failed := r.Failure != nil
	sum := r.Summary
	dbReplicas := max(replicasOf(d, KindSQLDB), replicasOf(d, KindNoSQLDB))

	var fs []finding
	add := func(w int, it ReviewItem) { fs = append(fs, finding{item: it, weight: w}) }

	if !has(KindCDN) && worthCaching(s, KindCDN) && (failed || sum.Score < steadyScore) {
		add(90, ReviewItem{Code: ReviewNoCDN})
	}
	if !has(KindCache) && worthCaching(s, KindCache) {
		if id, util := hottest(r, func(n Node) bool { return n.Kind == KindSQLDB || n.Kind == KindNoSQLDB }, d); util >= cacheUtilPct {
			add(80, ReviewItem{Code: ReviewNoCache, NodeID: id, Value: util})
		}
	}
	if replicasOf(d, KindAppServer) > 1 && !has(KindLoadBalancer) {
		add(60, ReviewItem{Code: ReviewNoLoadBalancer, NodeID: firstOf(d, KindAppServer)})
	}
	if id, util := hottest(r, func(n Node) bool { return n.Kind == KindAppServer }, d); util >= satUtilPct {
		add(70, ReviewItem{Code: ReviewAppSaturated, NodeID: id, Value: util})
	}
	if e, ok := events[ChaosDBFailure]; ok && e.TargetID != "" {
		switch {
		case dbReplicas < 2:
			add(85, ReviewItem{Code: ReviewDBNoReplica, NodeID: e.TargetID, Chaos: e.Kind, Tick: e.StartTick})
		case !d.Resilience.Failover:
			add(85, ReviewItem{Code: ReviewNoFailover, NodeID: e.TargetID, Chaos: e.Kind, Tick: e.StartTick})
		}
	}
	if e, ok := events[ChaosNodeCrash]; ok && e.TargetID != "" && !d.Resilience.Failover {
		add(75, ReviewItem{Code: ReviewNoFailover, NodeID: e.TargetID, Chaos: e.Kind, Tick: e.StartTick})
	}
	if !d.Resilience.CircuitBreaker && failed {
		for _, k := range []ChaosKind{ChaosDBFailure, ChaosSlowDependency} {
			if e, ok := events[k]; ok && e.TargetID != "" {
				add(65, ReviewItem{Code: ReviewNoBreaker, NodeID: e.TargetID, Chaos: e.Kind, Tick: e.StartTick})
				break
			}
		}
	}
	if d.Resilience.RetryBackoff && failed && sum.Offered > 0 && sum.Retries*100/sum.Offered >= retryStormPct {
		add(72, ReviewItem{Code: ReviewRetryStorm, Value: sum.Retries * 100 / sum.Offered})
	}
	if sum.Budget > 0 && sum.Cost*100 >= sum.Budget*95 && failed {
		add(40, ReviewItem{Code: ReviewOverspent, Value: sum.Cost})
	}
	if sum.Unsafe > 0 && sum.Offered > 0 {
		add(95, ReviewItem{Code: ReviewUnsafeWrites, NodeID: firstOf(d, KindNoSQLDB), Value: max(sum.Unsafe*100/sum.Offered, 1)})
	}
	if sum.Unfinished > 0 {
		add(87, ReviewItem{Code: ReviewQueueBacklog, NodeID: fullestQueue(r), Value: sum.Unfinished})
	}
	if r.writeBoundTicks >= primaryWriteTicks && (failed || sum.Score < steadyScore) {
		add(78, ReviewItem{Code: ReviewPrimaryWrites, NodeID: r.writeBound, Value: r.writeBoundTicks})
	}

	// Wins: failover that shortened an event, a breaker on a run that held.
	for _, e := range r.Events {
		if d.Resilience.Failover && (e.Kind == ChaosNodeCrash || e.Kind == ChaosDBFailure) &&
			e.TargetID != "" && e.Duration <= failoverTicks && chaosDurations[e.Kind] > failoverTicks {
			add(50, ReviewItem{Code: ReviewFailoverPaidOff, NodeID: e.TargetID, Chaos: e.Kind, Tick: e.StartTick, Value: chaosDurations[e.Kind] - e.Duration})
			break
		}
	}
	if d.Resilience.CircuitBreaker && !failed {
		for _, k := range []ChaosKind{ChaosDBFailure, ChaosSlowDependency} {
			if e, ok := events[k]; ok && e.TargetID != "" {
				add(45, ReviewItem{Code: ReviewBreakerPaidOff, NodeID: e.TargetID, Chaos: e.Kind, Tick: e.StartTick})
				break
			}
		}
	}
	if !failed && sum.Budget > 0 && sum.EfficiencyPts >= cheapEfficiency {
		add(30, ReviewItem{Code: ReviewCheapAndSteady, Value: sum.EfficiencyPts})
	}

	// Heaviest first; ties keep the order they were added in. A review that
	// is all penalties is hard to hear, so when something paid off it gets the
	// last slot, after the heaviest penalties.
	sort.SliceStable(fs, func(i, j int) bool { return fs[i].weight > fs[j].weight })
	var wins, losses []ReviewItem
	for _, f := range fs {
		if isWin(f.item.Code) {
			wins = append(wins, f.item)
		} else {
			losses = append(losses, f.item)
		}
	}
	if len(wins) > 0 {
		losses = losses[:min(len(losses), maxDecisions-1)]
		rv.Decisions = append(append(rv.Decisions, losses...), wins[0])
	} else {
		rv.Decisions = losses[:min(len(losses), maxDecisions)]
	}

	// The tip is the heaviest penalty, never a win.
	topLoss := ReviewCode("")
	if len(rv.Decisions) > 0 && !isWin(rv.Decisions[0].Code) {
		topLoss = rv.Decisions[0].Code
	}
	switch {
	case failed && topLoss != "":
		rv.Tip = topLoss
	case failed:
		rv.Tip = ReviewTipReplayFailure
	case sum.Score >= 990:
		rv.Tip = ReviewTipPerfect
	case sum.Budget > 0 && sum.EfficiencyPts < cheapEfficiency:
		rv.Tip = ReviewTipTryCheaper
	case topLoss != "":
		rv.Tip = topLoss
	default:
		rv.Tip = ReviewTipPerfect
	}
	return rv
}

func isWin(c ReviewCode) bool {
	switch c {
	case ReviewFailoverPaidOff, ReviewBreakerPaidOff, ReviewCheapAndSteady:
		return true
	}
	return false
}

// headline says whether the design held and, if not, what it fell to.
func headline(r Result) ReviewItem {
	f := r.Failure
	if f == nil {
		return ReviewItem{Code: ReviewHeld, Value: r.Summary.Score}
	}
	// Prefer an event that was running at the failure tick and hit the node
	// that failed, then any event that was running.
	var active *ChaosEvent
	for i := range r.Events {
		e := &r.Events[i]
		if f.Tick < e.StartTick || f.Tick >= e.StartTick+e.Duration {
			continue
		}
		if e.TargetID == f.NodeID {
			active = e
			break
		}
		if active == nil {
			active = e
		}
	}
	if active == nil {
		return ReviewItem{Code: ReviewFellToTraffic, NodeID: f.NodeID, Tick: f.Tick}
	}
	return ReviewItem{Code: ReviewFellToChaos, NodeID: f.NodeID, Tick: f.Tick, Chaos: active.Kind}
}

func replicasOf(d Design, k Kind) int {
	total := 0
	for _, n := range d.Nodes {
		if n.Kind == k {
			total += n.Replicas
		}
	}
	return total
}

func firstOf(d Design, k Kind) string {
	for _, n := range d.Nodes {
		if n.Kind == k {
			return n.ID
		}
	}
	return ""
}

// hottest returns the matching node with the highest utilisation over the run.
func hottest(r Result, match func(Node) bool, d Design) (string, int) {
	best, id := 0, ""
	for _, n := range d.Nodes {
		if !match(n) {
			continue
		}
		for _, t := range r.Ticks {
			for _, nt := range t.Nodes {
				if nt.ID == n.ID && nt.UtilPct > best {
					best, id = nt.UtilPct, n.ID
				}
			}
		}
	}
	return id, best
}
