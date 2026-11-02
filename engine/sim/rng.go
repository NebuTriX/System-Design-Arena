package sim

// rng is splitmix64. It is used instead of math/rand/v2 so the stream is
// pinned by this file alone: identical across Go versions, architectures and
// TinyGo, which is what keeps preview and ranked runs byte-identical.
type rng struct{ state uint64 }

// Each source of randomness gets its own stream so that adding draws to one
// (for example chaos events later) never shifts another (traffic).
const (
	streamTraffic uint64 = 1
	streamChaos   uint64 = 2
)

func newRNG(seed, stream uint64) *rng {
	return &rng{state: seed ^ (stream * 0x9e3779b97f4a7c15)}
}

func (r *rng) next() uint64 {
	r.state += 0x9e3779b97f4a7c15
	z := r.state
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
	z = (z ^ (z >> 27)) * 0x94d049bb133111eb
	return z ^ (z >> 31)
}

// intn returns a value in [0, n). n must be positive.
func (r *rng) intn(n int) int {
	return int(r.next() % uint64(n))
}
