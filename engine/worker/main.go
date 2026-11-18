// Command worker reads simulation jobs from SQS, runs them with sim and
// stores the authoritative result.
//
// Configuration (environment): DATABASE_URL, SQS_QUEUE_URL and VALKEY_URL are
// required; AWS_ENDPOINT_URL points at an SQS emulator for local dev.
package main

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"arena/apps/api/pkg/leaderboard"
	"arena/apps/api/pkg/live"
	"arena/apps/api/pkg/notify"
	"arena/apps/api/pkg/queue"
	"arena/apps/api/pkg/runner"
	"arena/apps/api/pkg/store"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("worker stopped", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dbURL, queueURL, valkeyURL := os.Getenv("DATABASE_URL"), os.Getenv("SQS_QUEUE_URL"), os.Getenv("VALKEY_URL")
	if dbURL == "" || queueURL == "" || valkeyURL == "" {
		return errors.New("DATABASE_URL, SQS_QUEUE_URL and VALKEY_URL are required")
	}
	st, err := store.NewPostgres(ctx, dbURL)
	if err != nil {
		return err
	}
	defer st.Close()
	q, err := queue.NewSQS(ctx, queueURL, os.Getenv("AWS_ENDPOINT_URL"))
	if err != nil {
		return err
	}

	// Rated results move players on the leaderboards the API reads.
	boards, err := leaderboard.NewValkey(valkeyURL)
	if err != nil {
		return err
	}
	defer boards.Close()
	// Showdown scores and hacks are announced to the API's live sockets.
	bus, err := live.NewValkey(valkeyURL, log)
	if err != nil {
		return err
	}
	defer bus.Close()

	// Hack and rival alerts are sent from here.
	notifier, _, err := notify.FromEnv(st, log)
	if err != nil {
		return err
	}

	log.Info("worker started")
	if err := runner.Loop(ctx, q, runner.Worker{Store: st, Boards: boards, Live: bus, Notify: notifier, Log: log}); !errors.Is(err, context.Canceled) {
		return err
	}
	return nil
}
