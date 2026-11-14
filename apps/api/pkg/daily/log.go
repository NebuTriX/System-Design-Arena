package daily

import (
	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/engine/sim"
)

// Thresholds for the incident log. A jump or fall is a change of at least
// jumpPct percent in one tick, and at least minJump requests so quiet parts
// stay quiet. A node logs a jump or fall at most once every quietTicks ticks.
const (
	jumpPct    = 30
	fallPct    = 30
	minJump    = 50
	quietTicks = 4
	slowMs     = 200
	calmMs     = 150
	maxLines   = 80
)

// Log reads an incident log from an outage's metrics. It looks only at the
// ticks, never the events, so it shows symptoms and leaves the cause to the
// player. Lines are in tick order, then node order.
func Log(r sim.Result) []*arenav1.LogLine {
	var out []*arenav1.LogLine
	add := func(t int, code arenav1.LogCode, node string, value int) {
		if len(out) < maxLines {
			out = append(out, &arenav1.LogLine{Tick: int32(t), Code: code, NodeId: node, Value: int32(value)})
		}
	}
	lastNote := map[string]int{} // node ID -> tick of its last jump or fall line
	noted := func(node string, t int) bool {
		last, ok := lastNote[node]
		return ok && t-last < quietTicks
	}
	slow := false
	for i, tick := range r.Ticks {
		if i == 0 {
			continue
		}
		prev := r.Ticks[i-1]
		if prev.Offered >= minJump && grew(prev.Offered, tick.Offered) && !noted("", tick.T) {
			add(tick.T, arenav1.LogCode_LOG_CODE_TRAFFIC_JUMP, "", pctChange(prev.Offered, tick.Offered))
			lastNote[""] = tick.T
		}
		switch {
		case !slow && tick.AvgLatencyMs >= slowMs:
			slow = true
			add(tick.T, arenav1.LogCode_LOG_CODE_SLOW, "", tick.AvgLatencyMs)
		case slow && tick.AvgLatencyMs < calmMs:
			slow = false
		}
		for k, n := range tick.Nodes {
			if k >= len(prev.Nodes) {
				break
			}
			p := prev.Nodes[k]
			switch {
			case n.Health == sim.HealthFail && p.Health != sim.HealthFail:
				add(tick.T, arenav1.LogCode_LOG_CODE_DROPPING, n.ID, pct(n.Dropped, n.Load))
			case n.Health == sim.HealthWarn && p.Health == sim.HealthOK:
				add(tick.T, arenav1.LogCode_LOG_CODE_HOT, n.ID, n.UtilPct)
			case n.Health == sim.HealthOK && p.Health != sim.HealthOK:
				add(tick.T, arenav1.LogCode_LOG_CODE_RECOVERED, n.ID, 0)
			}
			if noted(n.ID, tick.T) {
				continue
			}
			switch {
			case p.Load >= minJump && grew(p.Load, n.Load):
				add(tick.T, arenav1.LogCode_LOG_CODE_LOAD_JUMP, n.ID, pctChange(p.Load, n.Load))
				lastNote[n.ID] = tick.T
			case p.Served >= minJump && n.Load*100 >= p.Load*90 && (p.Served-n.Served)*100 >= p.Served*fallPct:
				add(tick.T, arenav1.LogCode_LOG_CODE_SERVED_FELL, n.ID, pct(p.Served-n.Served, p.Served))
				lastNote[n.ID] = tick.T
			}
		}
	}
	return out
}

func grew(before, after int) bool {
	return after-before >= minJump && (after-before)*100 >= before*jumpPct
}

func pct(part, whole int) int {
	if whole <= 0 {
		return 0
	}
	return part * 100 / whole
}

func pctChange(before, after int) int { return pct(after-before, before) }
