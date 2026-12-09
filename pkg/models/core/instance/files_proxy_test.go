package instance

import (
	"context"
	"testing"
	"time"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
)

func TestResolveNodeAgentTokenDoesNotFallbackToHardcodedSecret(t *testing.T) {
	op := &operator{}
	if tok := op.resolveNodeAgentToken(context.Background(), "node-missing"); tok != "" {
		t.Fatalf("expected empty token when neither cache nor agentToken is configured, got %q", tok)
	}
	forged, err := volume.SignFileTicket("dev-agent-token", volume.FileTicketClaims{
		Tenant:      "t1",
		Instance:    "srv-1",
		InstanceUID: "uid-1",
		NodeName:    "node-missing",
		Action:      "list",
		ExpiresAt:   time.Now().Add(time.Minute).Unix(),
	})
	if err != nil {
		t.Fatalf("SignFileTicket: %v", err)
	}
	if _, err := volume.VerifyFileTicket(op.resolveNodeAgentToken(context.Background(), "node-missing"), forged, time.Now()); err == nil {
		t.Fatal("expected forged dev-agent-token file ticket to be rejected")
	}
}
