package sim

// Fingerprint is a 64-bit FNV-1a hash over every field of the Result. It lets
// two builds of the simulator (native Go on the server, TinyGo WASM in the
// browser) prove they produced the same result without shipping the result.
func (r Result) Fingerprint() uint64 {
	h := fnv{state: 0xcbf29ce484222325}
	h.u64(r.Seed)
	h.int(len(r.Events))
	for _, e := range r.Events {
		h.str(string(e.Kind))
		h.int(e.StartTick)
		h.int(e.Duration)
		h.str(e.TargetID)
		h.int(e.Magnitude)
	}
	h.int(len(r.Ticks))
	for _, t := range r.Ticks {
		h.int(t.T)
		h.int(t.Offered)
		h.int(t.Retried)
		h.int(t.Completed)
		h.int(t.Dropped)
		h.int(t.AvgLatencyMs)
		h.int(len(t.Nodes))
		for _, n := range t.Nodes {
			h.str(n.ID)
			h.int(n.Load)
			h.int(n.Served)
			h.int(n.Dropped)
			h.int(n.UtilPct)
			h.str(string(n.Health))
			h.int(n.Backlog)
		}
		h.int(len(t.Links))
		for _, l := range t.Links {
			h.int(l.Sent)
			h.int(l.Shed)
		}
	}
	if r.Failure == nil {
		h.int(0)
	} else {
		h.int(1)
		h.int(r.Failure.Tick)
		h.str(r.Failure.NodeID)
		h.str(r.Failure.Reason)
	}
	s := r.Summary
	for _, v := range []int{
		s.Offered, s.Completed, s.Dropped, s.Retries, s.AvailabilityPermille, s.AvgLatencyMs, s.Score,
		s.ReliabilityPts, s.LatencyPts, s.EfficiencyPts, s.Cost, s.Budget, s.Unsafe, s.Unfinished,
	} {
		h.int(v)
	}
	return h.state
}

type fnv struct{ state uint64 }

func (h *fnv) byte(b byte) {
	h.state ^= uint64(b)
	h.state *= 0x100000001b3
}

func (h *fnv) u64(v uint64) {
	for i := 0; i < 8; i++ {
		h.byte(byte(v >> (8 * i)))
	}
}

func (h *fnv) int(v int) { h.u64(uint64(int64(v))) }

// str hashes the length first so adjacent strings cannot run together.
func (h *fnv) str(s string) {
	h.int(len(s))
	for i := 0; i < len(s); i++ {
		h.byte(s[i])
	}
}
