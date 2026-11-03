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
	"arena/apps/api/pkg/queue"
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
func Process(ctx context.Context, st store.Store, submissionID string) error {
	if err := st.StartSimulating(ctx, submissionID); err != nil {
		if errors.Is(err, store.ErrConflict) || errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	result, err := simulate(ctx, st, submissionID)
	if err != nil {
		if errors.Is(err, sim.ErrInvalid) || errors.Is(err, store.ErrNotFound) {
			return st.Fail(ctx, submissionID, err.Error())
		}
		// Transient. The submission stays SIMULATING; a reaper that re-queues
		// stale SIMULATING rows is still to be built.
		return err
	}
	return st.Complete(ctx, submissionID, result)
}

func simulate(ctx context.Context, st store.Store, submissionID string) (*arenav1.SimResult, error) {
	sub, err := st.GetSubmission(ctx, submissionID)
	if err != nil {
		return nil, err
	}
	match, err := st.GetMatch(ctx, sub.GetMatchId())
	if err != nil {
		return nil, err
	}
	design, err := simconv.DesignFromProto(sub.GetDesign())
	if err != nil {
		return nil, err
	}
	scenario, err := simconv.ScenarioFromProto(match.GetScenario())
	if err != nil {
		return nil, err
	}
	res, err := sim.Run(match.GetSeed(), scenario, design)
	if err != nil {
		return nil, err
	}
	return simconv.ResultToProto(res, scenario, design), nil
}

// Loop receives jobs until ctx is done, processing each and acknowledging the
// ones that finished. It returns ctx's error.
func Loop(ctx context.Context, q queue.Queue, st store.Store, log *slog.Logger) error {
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
			if err := Process(ctx, st, m.Job.SubmissionID); err != nil {
				log.Error("job failed, leaving for redelivery", "submission", m.Job.SubmissionID, "err", err)
				continue
			}
			if err := q.Ack(ctx, m); err != nil {
				log.Error("ack failed", "submission", m.Job.SubmissionID, "err", err)
			}
		}
	}
}
