package instance

import (
	"context"
	"fmt"
	"net"
	"strconv"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/infra/volume"
	"github.com/smartcat999/game-panel-cloud/pkg/models"
)

// ResolveFileTicketTarget authorizes a same-origin file request carrying a signed ticket and returns
// the node-agent host:port that must serve it. The ticket is verified with the hosting node's token
// and must name this tenant, instance, instance UID and node; the agent re-validates the full binding.
func (o *operator) ResolveFileTicketTarget(ctx context.Context, tenant, name, ticket string) (string, error) {
	if strings.TrimSpace(ticket) == "" {
		return "", fmt.Errorf("%w: file ticket is required", models.ErrUnauthorized)
	}
	inst, err := o.db.Get(ctx, tenant, name)
	if err != nil {
		return "", err
	}
	nodeName := strings.TrimSpace(inst.Spec.NodeName)
	if nodeName == "" {
		return "", fmt.Errorf("%w: instance %s/%s is not scheduled", models.ErrForbidden, tenant, name)
	}
	claims, err := volume.VerifyFileTicket(o.resolveNodeAgentToken(ctx, nodeName), ticket, o.now())
	if err != nil {
		return "", fmt.Errorf("%w: %v", models.ErrUnauthorized, err)
	}
	if claims.Tenant != tenant || claims.Instance != name || claims.NodeName != nodeName ||
		claims.InstanceUID == "" || claims.InstanceUID != inst.Metadata.UID {
		return "", fmt.Errorf("%w: file ticket does not match instance %s/%s on node %s", models.ErrForbidden, tenant, name, nodeName)
	}
	host, isLocal, err := o.resolveTargetNode(ctx, inst)
	if err != nil {
		return "", err
	}
	if isLocal || host == "" {
		host = net.JoinHostPort("127.0.0.1", strconv.Itoa(o.agentPort))
	}
	return host, nil
}
