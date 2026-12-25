# Envoy L4 Ingress Gateway Deployment Example

This directory provides a reference setup for self-hosted TCP/UDP L4 Envoy edge nodes wired to `controller-manager`'s built-in xDS v3 + MetricsService gRPC control plane.

## 1. Enable xDS on `controller-manager`

Set these environment variables on `controller-manager` (or in `config.yaml` under `gateway.envoy`):

```sh
GP_GATEWAY_ENVOY_XDS_ADDR=0.0.0.0:18000
GP_GATEWAY_ENVOY_XDS_TOKEN=replace-with-random-secret
```

Alternatively, generate a dedicated per-gateway JWT from **平台管理 -> 网络接入 -> 签发/重置接入凭证**.
Expose port `18000/tcp` internally to your Envoy gateway nodes (for example over VPC intranet or WireGuard/Tailscale). Never expose the xDS port or token to players.

## 2. Create the `Gateway` Resource in GamePanel

In **平台管理 -> 网络接入 -> 添加接入**:
- **接入名称**: `edge-shanghai-1` (must match `GATEWAY_NAME` / Envoy `node.id`)
- **接入方式**: `Envoy 边缘转发` (`envoy`)
- **公网连接地址**: `play-sh.example.com` (or VIP `203.0.113.10`)
- **端口范围**: `20000` – `40000`
- **可选参数**: `connectTimeout=5s`, `udpIdleTimeout=60s`

Then bind your private compute nodes' **网络接入** field to `edge-shanghai-1`.

## 3. Host Kernel UDP Buffer Tuning (Recommended for High-PPS UDP Games)

```sh
sudo sysctl -w net.core.rmem_max=16777216 net.core.wmem_max=16777216 net.core.rmem_default=262144 net.core.wmem_default=262144
```

## 4. Start Envoy on the Edge Host

```sh
GATEWAY_NAME=edge-shanghai-1 \
XDS_HOST=controlplane-internal.example.com \
XDS_PORT=18000 \
GP_GATEWAY_ENVOY_XDS_TOKEN=replace-with-random-secret \
docker compose up -d
```

For active/standby VIP failover across two edge machines, run `keepalived` with `keepalived.conf` alongside Envoy on both hosts using the same `GATEWAY_NAME`.

## 5. Co-Host Desktop Public Relay on the Same Gateway (Optional)

To let the same regional gateway also serve **GamePanel Desktop** rooms behind home NAT (reverse-tunnel TCP/UDP relay):

1. In **平台管理 -> 网络接入 -> 接入设置**, enable **桌面端公网中继** on this `Gateway` and configure a non-overlapping port range (for example Envoy `20000–30000`, Relay `30001–39999`) plus endpoint `ws://<gateway-address>:18443/relay/v1/connect` (or `wss://...` behind TLS).
2. Click **签发/重置接入凭证** in the console: a single per-gateway JWT authenticates **both** Envoy xDS and `relay-server` (via `POST /apis/core.gamepanel.io/v1/gateways/<name>/relay-verify`), and the modal outputs one combined startup command—no `GP_RELAY_SECRET` needs to be distributed to edge hosts.
3. Or start both Envoy and `relay-server` via Docker Compose using the same per-gateway token:

```sh
GATEWAY_NAME=edge-shanghai-1 \
XDS_HOST=controlplane-internal.example.com \
XDS_PORT=18000 \
GP_RELAY_CONTROL_PLANE_URL=http://controlplane-internal.example.com:28080 \
GP_GATEWAY_ENVOY_XDS_TOKEN=<per-gateway-jwt-from-console> \
docker compose --profile relay up -d
```

Open `18443/tcp` (tunnel control) and `30001-39999/tcp+udp` (relay public ports) in your cloud security group / firewall.
