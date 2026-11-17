package queue

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/sqs"
	"github.com/aws/aws-sdk-go-v2/service/sqs/types"
)

const (
	// Long polling: Receive waits this long for a message before returning
	// empty, which keeps idle workers cheap.
	waitSeconds = 20
	maxMessages = 10
	// A message not acknowledged within this window is redelivered. It must
	// comfortably exceed the longest ranked simulation.
	visibilitySeconds = 60
)

// SQS is the production Queue.
type SQS struct {
	client *sqs.Client
	url    string
}

type body struct {
	SubmissionID string `json:"submission_id,omitempty"`
	EntryID      string `json:"entry_id,omitempty"`
	HackID       string `json:"hack_id,omitempty"`
}

// NewSQS builds a queue on url. Credentials and region come from the standard
// AWS environment; endpoint, if set, points at LocalStack for local dev.
func NewSQS(ctx context.Context, url, endpoint string) (*SQS, error) {
	cfg, err := config.LoadDefaultConfig(ctx)
	if err != nil {
		return nil, fmt.Errorf("load aws config: %w", err)
	}
	client := sqs.NewFromConfig(cfg, func(o *sqs.Options) {
		if endpoint != "" {
			o.BaseEndpoint = aws.String(endpoint)
		}
	})
	return &SQS{client: client, url: url}, nil
}

func (q *SQS) Send(ctx context.Context, j Job) error {
	if !j.valid() {
		return errors.New("queue: a job needs exactly one ID")
	}
	b, err := json.Marshal(body{SubmissionID: j.SubmissionID, EntryID: j.EntryID, HackID: j.HackID})
	if err != nil {
		return err
	}
	_, err = q.client.SendMessage(ctx, &sqs.SendMessageInput{QueueUrl: aws.String(q.url), MessageBody: aws.String(string(b))})
	return err
}

func (q *SQS) Receive(ctx context.Context) ([]Message, error) {
	out, err := q.client.ReceiveMessage(ctx, &sqs.ReceiveMessageInput{
		QueueUrl:            aws.String(q.url),
		MaxNumberOfMessages: maxMessages,
		WaitTimeSeconds:     waitSeconds,
		VisibilityTimeout:   visibilitySeconds,
	})
	if err != nil {
		return nil, err
	}
	msgs := make([]Message, 0, len(out.Messages))
	for _, m := range out.Messages {
		j, err := decode(m)
		if err != nil {
			// A message that cannot be understood will never succeed; drop it
			// instead of letting it redeliver forever.
			_ = q.Ack(ctx, Message{handle: aws.ToString(m.ReceiptHandle)})
			continue
		}
		msgs = append(msgs, Message{Job: j, handle: aws.ToString(m.ReceiptHandle)})
	}
	return msgs, nil
}

func decode(m types.Message) (Job, error) {
	var b body
	if err := json.Unmarshal([]byte(aws.ToString(m.Body)), &b); err != nil {
		return Job{}, err
	}
	j := Job{SubmissionID: b.SubmissionID, EntryID: b.EntryID, HackID: b.HackID}
	if !j.valid() {
		return Job{}, errors.New("a job needs exactly one id")
	}
	return j, nil
}

func (q *SQS) Ack(ctx context.Context, m Message) error {
	_, err := q.client.DeleteMessage(ctx, &sqs.DeleteMessageInput{QueueUrl: aws.String(q.url), ReceiptHandle: aws.String(m.handle)})
	return err
}
