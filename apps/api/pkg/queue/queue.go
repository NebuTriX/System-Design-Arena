// Package queue carries ranked simulation jobs from the API to workers. SQS is
// the real implementation; Memory backs tests and running with no AWS.
package queue

import "context"

// Job asks a worker to simulate one thing: a match submission, a Weekly
// Showdown entry or a hack. Exactly one ID is set. The worker loads everything
// else from the store, so jobs stay tiny and stale data is never simulated.
type Job struct {
	SubmissionID string
	EntryID      string
	HackID       string
}

// ID is the job's one ID, for logs.
func (j Job) ID() string {
	return j.SubmissionID + j.EntryID + j.HackID
}

// valid says exactly one ID is set.
func (j Job) valid() bool {
	n := 0
	for _, id := range []string{j.SubmissionID, j.EntryID, j.HackID} {
		if id != "" {
			n++
		}
	}
	return n == 1
}

// Message is a received job plus what is needed to acknowledge it.
type Message struct {
	Job    Job
	handle string
}

// Queue delivers each job at least once. A worker must Ack a message when it
// is done with it; unacked messages are redelivered after a visibility
// timeout, so handlers must be idempotent (the store's StartSimulating guard).
type Queue interface {
	Send(ctx context.Context, j Job) error
	// Receive blocks until at least one message is available, the wait elapses
	// (returning no messages), or ctx is done.
	Receive(ctx context.Context) ([]Message, error)
	Ack(ctx context.Context, m Message) error
}

// Memory is an in-process Queue.
type Memory struct {
	jobs chan Job
}

func NewMemory() *Memory { return &Memory{jobs: make(chan Job, 1024)} }

func (q *Memory) Send(ctx context.Context, j Job) error {
	select {
	case q.jobs <- j:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (q *Memory) Receive(ctx context.Context) ([]Message, error) {
	select {
	case j := <-q.jobs:
		return []Message{{Job: j}}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (q *Memory) Ack(context.Context, Message) error { return nil }
