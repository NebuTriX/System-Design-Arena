package queue

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"
)

func TestMemory(t *testing.T) {
	contract(t, NewMemory())
}

// Runs the same contract against SQS (ElasticMQ locally) when it is available:
//
//	docker compose up -d sqs
//	ARENA_TEST_SQS_URL=http://localhost:9324/000000000000/arena-simulations \
//	AWS_ENDPOINT_URL=http://localhost:9324 AWS_REGION=ap-south-1 \
//	AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test go test arena/apps/api/pkg/queue
func TestSQS(t *testing.T) {
	url := os.Getenv("ARENA_TEST_SQS_URL")
	if url == "" {
		t.Skip("ARENA_TEST_SQS_URL not set")
	}
	q, err := NewSQS(context.Background(), url, os.Getenv("AWS_ENDPOINT_URL"))
	if err != nil {
		t.Fatal(err)
	}
	contract(t, q)
}

func contract(t *testing.T, q Queue) {
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	// Unique ids so leftovers from earlier runs on a shared queue are ignored.
	prefix := fmt.Sprintf("run-%d", time.Now().UnixNano())
	// Every kind of job comes back as it was sent.
	want := map[Job]bool{{SubmissionID: prefix + "-sub"}: false, {EntryID: prefix + "-ent"}: false, {HackID: prefix + "-hck"}: false}
	for j := range want {
		if err := q.Send(ctx, j); err != nil {
			t.Fatal(err)
		}
	}
	for found := 0; found < len(want); {
		msgs, err := q.Receive(ctx)
		if err != nil {
			t.Fatalf("receive (found %d of %d): %v", found, len(want), err)
		}
		for _, m := range msgs {
			if seen, ours := want[m.Job]; ours && !seen {
				want[m.Job] = true
				found++
			}
			if err := q.Ack(ctx, m); err != nil {
				t.Fatalf("ack: %v", err)
			}
		}
	}
}
