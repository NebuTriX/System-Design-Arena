package runner

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	arenav1 "arena/apps/api/gen/arena/v1"
	"arena/apps/api/pkg/leaderboard"
	"arena/apps/api/pkg/live"
	"arena/apps/api/pkg/notify"
	"arena/apps/api/pkg/players"
	"arena/apps/api/pkg/queue"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/simconv"
	"arena/apps/api/pkg/store"
	"arena/content"
	"arena/engine/sim"
)

// Worker handles every kind of job: match submissions, Weekly Showdown
// entries and hacks.
type Worker struct {
	Store  store.Store
	Boards leaderboard.Boards
	Live   live.Bus
	// Notify sends push notifications (hacks, rivals); nil sends none.
	Notify *notify.Notifier
	Log    *slog.Logger
}

// Handle runs one job. As with Process, nil means the job is finished and may
// be acknowledged; an error means it should be redelivered.
func (w Worker) Handle(ctx context.Context, j queue.Job) error {
	switch {
	case j.EntryID != "":
		return w.entry(ctx, j.EntryID)
	case j.HackID != "":
		return w.hack(ctx, j.HackID)
	}
	if err := Process(ctx, w.Store, w.Boards, w.Log, j.SubmissionID); err != nil {
		return err
	}
	w.rivals(ctx, j.SubmissionID)
	return nil
}

// rivals tells the player's friends whose rating this rated game just passed.
// Keyed by the submission, so a redelivered job tells nobody twice.
func (w Worker) rivals(ctx context.Context, submissionID string) {
	if w.Notify == nil {
		return
	}
	sub, err := w.Store.GetSubmission(ctx, submissionID)
	if err != nil {
		return
	}
	rc := sub.GetShowdown().GetRating()
	if rc == nil || rc.GetAfter() <= rc.GetBefore() {
		return
	}
	friends, err := w.Store.Friends(ctx, sub.GetPlayerId())
	if err != nil || len(friends) == 0 {
		return
	}
	rows, err := w.Store.Ratings(ctx, friends, rc.GetFormat())
	if err != nil {
		w.Log.Warn("rival alerts: ratings", "err", err)
		return
	}
	me, _ := w.Store.GetPlayer(ctx, sub.GetPlayerId())
	name := players.Name(me.Handle, sub.GetPlayerId())
	for _, f := range rows {
		if f.Rating >= int(rc.GetBefore()) && f.Rating < int(rc.GetAfter()) {
			m := notify.RivalPassed(f.PlayerID, submissionID, name, rc.GetFormat(), int(rc.GetAfter()), f.Rating)
			if _, err := w.Notify.Notify(ctx, m); err != nil {
				w.Log.Warn("rival alert", "player", f.PlayerID, "err", err)
			}
		}
	}
}

// showdownScenario is the scenario an entry of a showdown plays, as everyone
// plays it that week.
func showdownScenario(showdownID string, i int) (*arenav1.ShowdownScenario, error) {
	week, err := content.ParseWeek(showdownID)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", sim.ErrInvalid, err)
	}
	_, list, err := scenarios.Showdown(week)
	if err != nil {
		return nil, err
	}
	if i < 0 || i >= len(list) {
		return nil, fmt.Errorf("%w: no scenario %d", sim.ErrInvalid, i)
	}
	return list[i], nil
}

func (w Worker) entry(ctx context.Context, id string) error {
	if err := w.Store.StartEntry(ctx, id); err != nil {
		if errors.Is(err, store.ErrConflict) || errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	}
	e, err := w.Store.GetEntry(ctx, id)
	if err != nil {
		return err
	}
	result, err := w.runEntry(e, 0)
	if errors.Is(err, sim.ErrInvalid) {
		return w.Store.FailEntry(ctx, id, err.Error())
	} else if err != nil {
		return err
	}
	if err := w.Store.CompleteEntry(ctx, id, result); errors.Is(err, store.ErrConflict) {
		return nil
	} else if err != nil {
		return err
	}
	w.publish(ctx, &arenav1.ShowdownEvent{Kind: arenav1.ShowdownEvent_KIND_STANDINGS, ShowdownId: e.ShowdownID, Scenario: int32(e.Scenario)})
	return nil
}

// runEntry runs an entry's design on its scenario, with one extra chaos event
// when chaos is set.
func (w Worker) runEntry(e store.Entry, chaos arenav1.ChaosKind) (*arenav1.SimResult, error) {
	sc, err := showdownScenario(e.ShowdownID, e.Scenario)
	if err != nil {
		return nil, err
	}
	wire := sc.GetScenario()
	if chaos != arenav1.ChaosKind_CHAOS_KIND_UNSPECIFIED {
		wire = scenarios.Hacked(wire, chaos)
	}
	scenario, err := simconv.ScenarioFromProto(wire)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", sim.ErrInvalid, err)
	}
	return run(sc.GetSeed(), scenario, e.Design)
}

// hack runs the target entry with the hacker's extra chaos event. It lands
// when the design held without it and fails with it.
func (w Worker) hack(ctx context.Context, id string) error {
	h, err := w.Store.GetHack(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	if h.Outcome != arenav1.HackOutcome_HACK_OUTCOME_PENDING {
		return nil
	}
	e, err := w.Store.GetEntry(ctx, h.EntryID)
	if err != nil {
		return err
	}
	outcome := arenav1.HackOutcome_HACK_OUTCOME_MISSED
	result, err := w.runEntry(e, h.Chaos)
	switch {
	case errors.Is(err, sim.ErrInvalid):
		w.Log.Warn("hack could not be simulated", "hack", id, "err", err)
		outcome, result = arenav1.HackOutcome_HACK_OUTCOME_VOID, nil
	case err != nil:
		return err
	case e.Held && result.GetFailure() != nil:
		outcome = arenav1.HackOutcome_HACK_OUTCOME_LANDED
	}
	h, err = w.Store.FinishHack(ctx, id, result, outcome)
	if errors.Is(err, store.ErrConflict) {
		return nil
	} else if err != nil {
		return err
	}
	w.publish(ctx, &arenav1.ShowdownEvent{Kind: arenav1.ShowdownEvent_KIND_STANDINGS, ShowdownId: h.ShowdownID, HackId: h.ID, Scenario: int32(h.Scenario)})
	if h.Outcome == arenav1.HackOutcome_HACK_OUTCOME_LANDED {
		ps, err := w.Store.Players(ctx, []string{h.HackerID, h.TargetID})
		if err != nil {
			w.Log.Error("hack alert: players", "hack", id, "err", err)
		}
		ref := func(id string) *arenav1.PlayerRef { return &arenav1.PlayerRef{PlayerId: id, Handle: ps[id].Handle} }
		w.publish(ctx, &arenav1.ShowdownEvent{
			Kind: arenav1.ShowdownEvent_KIND_HACKED, ShowdownId: h.ShowdownID, HackId: h.ID, Scenario: int32(h.Scenario),
			Hacker: ref(h.HackerID), Target: ref(h.TargetID),
		})
		if w.Notify != nil {
			title := fmt.Sprintf("scenario %d", h.Scenario+1)
			if sc, err := showdownScenario(h.ShowdownID, h.Scenario); err == nil {
				title = sc.GetInfo().GetTitle()
			}
			m := notify.Hacked(h.TargetID, h.ID, players.Name(ps[h.HackerID].Handle, h.HackerID), title, h.Chaos, int(result.GetSummary().GetScore()))
			if _, err := w.Notify.Notify(ctx, m); err != nil {
				w.Log.Warn("hack alert", "hack", id, "err", err)
			}
		}
	}
	return nil
}

// publish tells live followers; a lost event only delays their refresh.
func (w Worker) publish(ctx context.Context, ev *arenav1.ShowdownEvent) {
	if w.Live == nil {
		return
	}
	if err := w.Live.Publish(ctx, ev); err != nil {
		w.Log.Warn("live publish failed", "showdown", ev.GetShowdownId(), "err", err)
	}
}
