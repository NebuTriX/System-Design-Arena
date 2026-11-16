// Package runner turns queued submissions into authoritative results. The
// worker and the API's no-AWS dev mode both use it, so there is one code path
// from a design to a ranked result.
package runner

import (
	"context"
	"errors"
	"log/slog"
	"time"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/leaderboard"
	"arena/apps/api/pkg/players"
	"arena/apps/api/pkg/queue"
	"arena/apps/api/pkg/rating"
	"arena/apps/api/pkg/simconv"
	"arena/apps/api/pkg/store"
	"arena/engine/sim"
)

// Process simulates one submission with its match's seed and scenario and
// stores the result. It is safe to call twice for the same submission: the
// second call finds it no longer queued and does nothing.
//
// A nil return means the job is finished (scored, failed for good, or already
// handled) and may be acknowledged. A non-nil return means a transient problem
// (the store is down); the job should be redelivered.
//
// A rated result also moves the player on the leaderboards. That happens after
// the rating is committed, so a failure there is logged, not retried: the
// boards are rebuilt from Postgres when the API starts.
func Process(ctx context.Context, st store.Store, boards leaderboard.Boards, log *slog.Logger, submissionID string) error {
	if err := st.StartSimulating(ctx, submissionID); err != nil {
		if errors.Is(err, store.ErrConflict) || errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	c, err := simulate(ctx, st, submissionID)
	if err != nil {
		if errors.Is(err, sim.ErrInvalid) || errors.Is(err, store.ErrNotFound) {
			return st.Fail(ctx, submissionID, err.Error())
		}
		// Transient. The submission stays SIMULATING; a reaper that re-queues
		// stale SIMULATING rows is still to be built.
		return err
	}
	if err := st.Complete(ctx, submissionID, c); errors.Is(err, store.ErrConflict) {
		return nil // another delivery got there first
	} else if err != nil {
		return err
	}
	if c.Rated != nil {
		if err := rank(ctx, st, boards, c.Rated.PlayerID, c.Rated.Format); err != nil {
			log.Error("leaderboard update failed; the next rebuild repairs it", "submission", submissionID, "err", err)
		}
	}
	return nil
}

// rank puts the player's settled rating on their boards.
func rank(ctx context.Context, st store.Store, boards leaderboard.Boards, player string, format arenav1.Format) error {
	r, _, err := st.GetRating(ctx, player, format)
	if err != nil {
		return err
	}
	p, err := st.GetPlayer(ctx, player)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}
	return boards.Set(ctx, format, player, p.CollegeSlug, r)
}

// simulate runs the player's design and, when the match has an opponent, the
// ghost's design on the same seed and scenario, and decides the showdown.
func simulate(ctx context.Context, st store.Store, submissionID string) (store.Completion, error) {
	sub, err := st.GetSubmission(ctx, submissionID)
	if err != nil {
		return store.Completion{}, err
	}
	match, err := st.GetMatch(ctx, sub.GetMatchId())
	if err != nil {
		return store.Completion{}, err
	}
	scenario, err := simconv.ScenarioFromProto(match.GetScenario())
	if err != nil {
		return store.Completion{}, err
	}
	result, err := run(match.GetSeed(), scenario, sub.GetDesign())
	if err != nil {
		return store.Completion{}, err
	}
	c := store.Completion{Result: result}
	opp := match.GetOpponent()
	if opp == nil {
		return c, nil
	}
	ghost, err := st.GetGhost(ctx, opp.GetGhostId())
	if err != nil {
		return store.Completion{}, err
	}
	ghostResult, err := run(match.GetSeed(), scenario, ghost.Design)
	if err != nil {
		return store.Completion{}, err
	}
	score := rating.Score(int(result.GetSummary().GetScore()), int(ghostResult.GetSummary().GetScore()))
	c.Showdown = &arenav1.Showdown{
		Opponent: opp, OpponentDesign: ghost.Design, OpponentResult: ghostResult, Outcome: outcomeOf(score),
	}
	if sub.GetUnrated() == arenav1.Unrated_UNRATED_UNSPECIFIED {
		// The ghost carries the player's handle as it is now.
		p, err := st.GetPlayer(ctx, sub.GetPlayerId())
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return store.Completion{}, err
		}
		c.Rated = &store.Rated{
			PlayerID: sub.GetPlayerId(), Format: match.GetFormat(), OpponentRating: int(opp.GetRating()), Score: score,
			Ghost: store.Ghost{
				ID: "gst_" + sub.GetId(), Format: match.GetFormat(), ScenarioID: match.GetScenarioInfo().GetId(),
				Name: players.Name(p.Handle, sub.GetPlayerId()), PlayerID: sub.GetPlayerId(), Design: sub.GetDesign(),
			},
		}
	}
	return c, nil
}

func run(seed uint64, scenario sim.Scenario, d *arenav1.Design) (*arenav1.SimResult, error) {
	design, err := simconv.DesignFromProto(d)
	if err != nil {
		return nil, err
	}
	res, err := sim.Run(seed, scenario, design)
	if err != nil {
		return nil, err
	}
	return simconv.ResultToProto(res, scenario, design), nil
}

func outcomeOf(score float64) arenav1.Outcome {
	switch score {
	case 1:
		return arenav1.Outcome_OUTCOME_WIN
	case 0:
		return arenav1.Outcome_OUTCOME_LOSS
	}
	return arenav1.Outcome_OUTCOME_DRAW
}

// Loop receives jobs until ctx is done, processing each and acknowledging the
// ones that finished. It returns ctx's error.
func Loop(ctx context.Context, q queue.Queue, st store.Store, boards leaderboard.Boards, log *slog.Logger) error {
	for {
		msgs, err := q.Receive(ctx)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			log.Error("receive failed", "err", err)
			select {
			case <-time.After(time.Second):
			case <-ctx.Done():
				return ctx.Err()
			}
			continue
		}
		for _, m := range msgs {
			if err := Process(ctx, st, boards, log, m.Job.SubmissionID); err != nil {
				log.Error("job failed, leaving for redelivery", "submission", m.Job.SubmissionID, "err", err)
				continue
			}
			if err := q.Ack(ctx, m); err != nil {
				log.Error("ack failed", "submission", m.Job.SubmissionID, "err", err)
			}
		}
	}
}
