package mail

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

type resendSender struct {
	endpoint  string
	apiKey    string
	fromEmail string
	fromName  string
	client    *http.Client
}

type resendPayload struct {
	From    string   `json:"from"`
	To      []string `json:"to"`
	Subject string   `json:"subject"`
	HTML    string   `json:"html,omitempty"`
	Text    string   `json:"text,omitempty"`
}

type resendErrorBody struct {
	Message string `json:"message"`
	Name    string `json:"name"`
}

func newResendSender(cfg *config.MailConfig) Sender {
	return &resendSender{
		endpoint:  cfg.ResendEndpoint,
		apiKey:    cfg.ResendAPIKey,
		fromEmail: cfg.FromEmail,
		fromName:  cfg.FromName,
		client:    &http.Client{Timeout: defaultSendTimeout},
	}
}

func (s *resendSender) Send(ctx context.Context, msg Message) error {
	if err := validateMessage(msg); err != nil {
		return err
	}
	bodyBytes, err := json.Marshal(resendPayload{
		From:    formatFromAddress(s.fromName, s.fromEmail),
		To:      []string{strings.TrimSpace(msg.To)},
		Subject: msg.Subject,
		HTML:    msg.HTML,
		Text:    msg.Text,
	})
	if err != nil {
		return fmt.Errorf("encode resend request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return fmt.Errorf("build resend request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+s.apiKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := s.client.Do(req)
	if err != nil {
		return fmt.Errorf("resend API request failed: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return nil
	}
	var errBody resendErrorBody
	if json.Unmarshal(raw, &errBody) == nil && strings.TrimSpace(errBody.Message) != "" {
		return fmt.Errorf("resend API HTTP %d: %s", resp.StatusCode, strings.TrimSpace(errBody.Message))
	}
	return fmt.Errorf("resend API HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
}
