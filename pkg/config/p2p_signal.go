package config

import (
	"fmt"
	"os"
	"strings"
	"time"

	corev1 "github.com/smartcat999/game-panel-cloud/pkg/apis/core/v1"
)

// P2PSignalConfig holds unified settings for the standalone p2p-signal-exporter data-plane sidecar.
type P2PSignalConfig struct {
	ListenAddr      string        `yaml:"listenAddr" mapstructure:"listenAddr" env:"GP_P2P_EXPORTER_LISTEN"`
	NodeName        string        `yaml:"nodeName" mapstructure:"nodeName" env:"GP_P2P_NODE_NAME"`
	Address         string        `yaml:"address" mapstructure:"address" env:"GP_P2P_ADDRESS"`
	SignalPort      int           `yaml:"signalPort" mapstructure:"signalPort" env:"GP_P2P_SIGNAL_PORT"`
	RPCAddr         string        `yaml:"rpcAddr" mapstructure:"rpcAddr" env:"GP_P2P_RPC_ADDR"`
	CLIPath         string        `yaml:"cliPath" mapstructure:"cliPath" env:"GP_P2P_CLI_PATH"`
	CorePath        string        `yaml:"corePath" mapstructure:"corePath" env:"GP_P2P_CORE_PATH"`
	ManageEngine    bool          `yaml:"manageEngine" mapstructure:"manageEngine" env:"GP_P2P_MANAGE_ENGINE"`
	HubSecret       string        `yaml:"hubSecret" mapstructure:"hubSecret" env:"GP_P2P_HUB_SECRET"`
	RelayWhitelist  string        `yaml:"relayWhitelist" mapstructure:"relayWhitelist" env:"GP_P2P_RELAY_WHITELIST"`
	SystemdUnit     string        `yaml:"systemdUnit" mapstructure:"systemdUnit" env:"GP_P2P_SYSTEMD_UNIT"`
	BWLimitMB       int64         `yaml:"bwLimitMB" mapstructure:"bwLimitMB" env:"GP_P2P_BW_LIMIT_MB"`
	Interval        time.Duration `yaml:"interval" mapstructure:"interval" env:"GP_P2P_INTERVAL"`
	ControlPlaneURL string        `yaml:"controlPlaneURL" mapstructure:"controlPlaneURL" env:"GP_P2P_CONTROL_PLANE_URL"`
	GatewayName     string        `yaml:"gatewayName" mapstructure:"gatewayName" env:"GP_P2P_GATEWAY_NAME"`
	GatewayToken    string        `yaml:"gatewayToken" mapstructure:"gatewayToken" env:"GP_P2P_GATEWAY_TOKEN"`
	FeishuWebhook   string        `yaml:"feishuWebhook" mapstructure:"feishuWebhook" env:"GP_P2P_FEISHU_WEBHOOK"`
}

func (c *P2PSignalConfig) Default() {
	c.ListenAddr = strings.TrimSpace(c.ListenAddr)
	if c.ListenAddr == "" {
		c.ListenAddr = "127.0.0.1:19101"
	}
	c.NodeName = strings.TrimSpace(c.NodeName)
	if c.NodeName == "" {
		if host, err := os.Hostname(); err == nil {
			c.NodeName = strings.TrimSpace(host)
		}
	}
	c.Address = strings.TrimSpace(c.Address)
	if c.SignalPort <= 0 {
		c.SignalPort = int(corev1.DefaultGatewayP2PPort)
	}
	c.RPCAddr = strings.TrimSpace(c.RPCAddr)
	if c.RPCAddr == "" {
		c.RPCAddr = "127.0.0.1:15888"
	}
	c.CLIPath = strings.TrimSpace(c.CLIPath)
	if c.CLIPath == "" {
		c.CLIPath = "easytier-cli"
	}
	c.CorePath = strings.TrimSpace(c.CorePath)
	if c.CorePath == "" {
		c.CorePath = "easytier-core"
	}
	c.HubSecret = strings.TrimSpace(c.HubSecret)
	c.RelayWhitelist = strings.TrimSpace(c.RelayWhitelist)
	if c.RelayWhitelist == "" {
		c.RelayWhitelist = "gp-*"
	}
	c.SystemdUnit = strings.TrimSpace(c.SystemdUnit)
	if c.SystemdUnit == "" {
		c.SystemdUnit = "gamepanel-easytier-signal"
	}
	if c.BWLimitMB <= 0 {
		c.BWLimitMB = 10
	}
	if c.Interval <= 0 {
		c.Interval = 15 * time.Second
	}
	c.ControlPlaneURL = strings.TrimRight(strings.TrimSpace(c.ControlPlaneURL), "/")
	c.GatewayName = strings.TrimSpace(c.GatewayName)
	c.GatewayToken = strings.TrimSpace(c.GatewayToken)
	c.FeishuWebhook = strings.TrimSpace(c.FeishuWebhook)
}

func (c *P2PSignalConfig) Validate() error {
	if c.SignalPort < 1 || c.SignalPort > 65535 {
		return fmt.Errorf("p2pSignal.signalPort %d must be in [1, 65535]", c.SignalPort)
	}
	if c.Interval <= 0 {
		return fmt.Errorf("p2pSignal.interval must be positive")
	}
	return nil
}
