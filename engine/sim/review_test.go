package sim

import "testing"

func reviewHas(rv Review, c ReviewCode) bool {
	for _, it := range append([]ReviewItem{rv.Headline}, rv.Decisions...) {
		if it.Code == c {
			return true
		}
	}
	return rv.Tip == c
}

// The review suggests a CDN or a cache only where the scenario's traffic is
// cacheable enough for it to matter.
func TestReviewSuggestsCachingOnlyWhereItHelps(t *testing.T) {
	d := Design{
		Nodes: []Node{node("client", KindClient, 1), node("app", KindAppServer, 1), node("db", KindSQLDB, 1)},
		Edges: []Edge{{"client", "app"}, {"app", "db"}},
	}
	review := func(sc Scenario) Review {
		r := mustRun(t, 1, sc, d)
		if r.Failure == nil {
			t.Fatalf("the bare design should fail at %d rps", sc.PeakRPS)
		}
		return BuildReview(r, sc, d)
	}
	usual := flat(600, 20)
	usual.WritePct = 10
	if rv := review(usual); !reviewHas(rv, ReviewNoCDN) || !reviewHas(rv, ReviewNoCache) {
		t.Fatalf("cacheable traffic: want a CDN and a cache suggested, got %+v", rv)
	}
	personal := usual
	personal.WritePct = 45
	personal.CDNHitPct, personal.CacheHitPct = 5, 40 // a cache answers 22% of requests
	if rv := review(personal); reviewHas(rv, ReviewNoCDN) || reviewHas(rv, ReviewNoCache) {
		t.Fatalf("barely cacheable traffic: want no CDN or cache suggested, got %+v", rv)
	}
}
