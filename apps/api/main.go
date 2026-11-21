// Command api is the Go API and WebSocket gateway.
//
// Configuration (environment):
//
//	ADDR             listen address, default :$PORT (Cloud Run) or :8080
//	STATIC_DIR       built apps/play to serve under /play/ (single-container deploy); unset serves the API only
//	DATABASE_URL     Postgres URL; unset uses an in-memory store
//	FIREBASE_PROJECT_ID  Firebase project whose ID tokens sign players in (falls back to GOOGLE_CLOUD_PROJECT); unset means guests only
//	SQS_QUEUE_URL    SQS queue URL; unset uses an in-memory queue
//	VALKEY_URL       Valkey for leaderboards and live showdown events, e.g. redis://localhost:6379/0; unset keeps them in memory
//	CORS_ORIGIN      browser origins allowed to call the API, comma-separated (web dev only); unset disables CORS
//	AWS_ENDPOINT_URL override for LocalStack, e.g. http://localhost:4566
//	PUSH_SEND, VAPID_*, EXPO_ACCESS_TOKEN  push notifications, see pkg/notify.FromEnv
//	SHOWDOWN_DEV_START  dev only: run the current Weekly Showdown from this time ("now" or RFC 3339) instead of Sunday 20:00 IST
//	SHOWDOWN_DEV_BUILD  dev only: its build phase, default 45m
//	SHOWDOWN_DEV_HACK   dev only: its hacking phase, default 15m
//
// With SQS_QUEUE_URL unset the queue is in memory, so a worker runs inside this
// process and a single `go run` is a complete dev environment. With it set, run
// the real worker (engine/worker) separately.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"connectrpc.com/connect"

	"arena/apps/api/gen/arena/v1/arenav1connect"
	"arena/apps/api/internal/server"
	"arena/apps/api/internal/web"
	"arena/apps/api/pkg/ai"
	"arena/apps/api/pkg/auth"
	"arena/apps/api/pkg/leaderboard"
	"arena/apps/api/pkg/live"
	"arena/apps/api/pkg/notify"
	"arena/apps/api/pkg/queue"
	"arena/apps/api/pkg/runner"
	"arena/apps/api/pkg/scenarios"
	"arena/apps/api/pkg/store"
	"arena/content"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("api stopped", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	var st store.Store = store.NewMemory()
	var accounts store.Accounts = store.NewMemoryAccounts()
	if url := os.Getenv("DATABASE_URL"); url != "" {
		pg, err := store.NewPostgres(ctx, url)
		if err != nil {
			return err
		}
		defer pg.Close()
		st, accounts = pg, pg.Accounts()
	}
	// Sign-in (buildathon): Firebase ID tokens when a project is configured.
	var verifier auth.Verifier
	if project := firstSet(os.Getenv("FIREBASE_PROJECT_ID"), os.Getenv("GOOGLE_CLOUD_PROJECT")); project != "" {
		verifier = auth.NewFirebase(project)
		log.Info("firebase sign-in on", "project", project)
	}
	// Seed ghosts from content/ give every scenario opponents before any
	// player has recorded one. Existing ghosts are left alone.
	seeds, err := scenarios.SeedGhosts()
	if err != nil {
		return err
	}
	if err := st.SeedGhosts(ctx, seeds); err != nil {
		return err
	}
	// Gemini (buildathon): with AI_ENABLED unset this is skipped and the API
	// behaves exactly as on main. Bots wrap the store so the worker plays
	// Gemini's designs like any other ghost.
	var bots *ai.Bots
	var coach *ai.Coach
	var redTeam *ai.RedTeam
	var studio *ai.Studio
	if cfg := ai.ConfigFromEnv(); cfg.Enabled {
		model, err := ai.New(ctx, cfg)
		if err != nil {
			return err
		}
		limit := ai.NewCap(cfg.DailyCap)
		bots = ai.NewBots(st, model, limit, log)
		st = bots
		coach, redTeam, studio = ai.NewCoach(model, limit, log), ai.NewRedTeam(model, limit, log), ai.NewStudio(model, limit, log)
		log.Info("gemini on", "fast", cfg.FastModel, "pro", cfg.ProModel, "image", cfg.ImageModel, "vertex", cfg.Vertex || cfg.APIKey == "", "daily_cap", cfg.DailyCap)
	}

	// Leaderboards mirror the ratings in the store; rebuild them now so they
	// match it, whatever a worker missed while the API was down.
	var boards leaderboard.Boards = leaderboard.NewMemory()
	if url := os.Getenv("VALKEY_URL"); url != "" {
		v, err := leaderboard.NewValkey(url)
		if err != nil {
			return err
		}
		defer v.Close()
		boards = v
	}
	rows, err := st.AllRatings(ctx)
	if err != nil {
		return err
	}
	if err := boards.Rebuild(ctx, rows); err != nil {
		return err
	}

	// Workers announce showdown scores and hacks; sockets on any instance hear them.
	var bus live.Bus = live.NewMemory()
	if url := os.Getenv("VALKEY_URL"); url != "" {
		v, err := live.NewValkey(url, log)
		if err != nil {
			return err
		}
		defer v.Close()
		bus = v
	}

	notifier, webPushKey, err := notify.FromEnv(st, log)
	if err != nil {
		return err
	}

	var q queue.Queue = queue.NewMemory()
	if url := os.Getenv("SQS_QUEUE_URL"); url != "" {
		sq, err := queue.NewSQS(ctx, url, os.Getenv("AWS_ENDPOINT_URL"))
		if err != nil {
			return err
		}
		q = sq
	}
	if os.Getenv("SQS_QUEUE_URL") == "" {
		// An in-memory queue can only be drained inside this process.
		log.Warn("no SQS_QUEUE_URL: using an in-memory queue with an in-process worker (dev only)")
		go func() { _ = runner.Loop(ctx, q, runner.Worker{Store: st, Boards: boards, Live: bus, Notify: notifier, Log: log}) }()
	}

	svc := server.New(st, q, boards, log)
	svc.Bus = bus
	svc.Bots, svc.Coach, svc.RedTeamer, svc.Studio = bots, coach, redTeam, studio
	svc.LiveOrigins = server.LiveOrigins(os.Getenv("CORS_ORIGIN"))
	schedule, err := devSchedule()
	if err != nil {
		return err
	}
	if schedule != nil {
		log.Warn("Weekly Showdown schedule overridden (dev only)", "starts", schedule.Starts, "build", schedule.Build, "hack", schedule.Hack)
		svc.Schedule = schedule
	}
	svc.WebPushKey = webPushKey
	// Streak and showdown reminders. Every instance runs this; the store sends each once.
	go notify.Scheduler{
		N:    notifier,
		Week: svc.WeekAt,
		Set: func(w content.Week) string {
			set, _, err := scenarios.Showdown(w)
			if err != nil {
				return ""
			}
			return set.Title
		},
	}.Loop(ctx)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	opts := connect.WithHandlerOptions(connect.WithReadMaxBytes(server.MaxRequestBytes))
	mux.Handle(arenav1connect.NewMatchServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewPreviewServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewDailyServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewProfileServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewClanServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewShowdownServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewNotificationServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewCoachServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewRedTeamServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewSketchServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewShareCardServiceHandler(svc, opts))
	mux.Handle(arenav1connect.NewDefenceServiceHandler(svc, opts))
	mux.HandleFunc("GET "+server.LivePath, svc.LiveSocket)
	if dir := os.Getenv("STATIC_DIR"); dir != "" {
		mux.Handle("/", web.Static(os.DirFS(dir))) // catch-all: the routes above win
	}

	addr := os.Getenv("ADDR")
	if addr == "" {
		addr = ":8080"
		if port := os.Getenv("PORT"); port != "" {
			addr = ":" + port
		}
	}
	srv := &http.Server{Addr: addr, Handler: server.CORS(os.Getenv("CORS_ORIGIN"), auth.Middleware(verifier, accounts, log, mux)), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	log.Info("api listening", "addr", addr)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func firstSet(vs ...string) string {
	for _, v := range vs {
		if v != "" {
			return v
		}
	}
	return ""
}

// devSchedule reads the SHOWDOWN_DEV_* variables; nil when unset.
func devSchedule() (*server.Schedule, error) {
	start := os.Getenv("SHOWDOWN_DEV_START")
	if start == "" {
		return nil, nil
	}
	s := &server.Schedule{Starts: time.Now(), Build: 45 * time.Minute, Hack: 15 * time.Minute}
	if start != "now" {
		t, err := time.Parse(time.RFC3339, start)
		if err != nil {
			return nil, fmt.Errorf("SHOWDOWN_DEV_START: %w", err)
		}
		s.Starts = t
	}
	for env, d := range map[string]*time.Duration{"SHOWDOWN_DEV_BUILD": &s.Build, "SHOWDOWN_DEV_HACK": &s.Hack} {
		if v := os.Getenv(env); v != "" {
			parsed, err := time.ParseDuration(v)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", env, err)
			}
			*d = parsed
		}
	}
	return s, nil
}
