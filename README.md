<div align="center">
  <img src="https://gamepanel.site/icon.svg" width="56" height="56" alt="GamePanel" />
  <h1>GamePanel</h1>
  <p><strong>Open-Source Multiplayer Game Server Manager</strong></p>
  <p>Host 42 popular multiplayer games effortlessly — double-click on PC (Desktop) or self-host 24/7 on Linux &amp; NAS in 3 containers (Lite).</p>
  <p>
    <strong>English</strong> · <a href="README_ZH.md">简体中文</a>
  </p>
  <p>
    <a href="https://gamepanel.site/en"><strong>Website</strong></a> ·
    <a href="https://dev.gamepanel.site/login?demo=1">Live Demo</a> ·
    <a href="https://gamepanel.site/en/docs">Documentation</a> ·
    <a href="https://gamepanel.site/en/changelog">Changelog</a> ·
    <a href="#community--license">Community</a>
  </p>
  <p>
    <a href="https://github.com/smartcat999/game-panel-lite/releases"><img alt="Release" src="https://img.shields.io/github/v/tag/smartcat999/game-panel-lite?sort=semver&label=Release&color=2B3AE8"></a>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/smartcat999/game-panel-lite?label=License&color=475569"></a>
    <img alt="Games" src="https://img.shields.io/badge/Games-42-475569">
    <img alt="Platforms" src="https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux-475569">
  </p>
</div>

<p align="center">
  <img src="https://gamepanel.site/docs/screenshots/lite-servers-home.png" alt="GamePanel Console Overview" width="96%" />
</p>

## Editions

| Edition | Platform | Highlights |
| :--- | :--- | :--- |
| **GamePanel Desktop** | Windows / macOS | Zero Docker, zero login — double-click to host directly on your gaming PC |
| **GamePanel Lite** | Linux / NAS / VPS | Lightweight 3-container Docker Compose stack for 24/7 browser & mobile management |

> Both editions are free, open-source, and share compatible world save backup formats for seamless migration.

## Key Features

- **42 Games Out of the Box**: Pre-configured templates for Palworld, Don't Starve Together (Master + Caves), Minecraft (Paper / Purpur / Fabric / Forge / NeoForge / Bedrock), Terraria / tModLoader, Counter-Strike 2, Counter-Strike 1.6 (HLDS), Project Zomboid, Valheim, Satisfactory, Rust, 7 Days to Die, Enshrouded, and any custom Docker image.
- **Visual Config & Presets**: Form-based gameplay multipliers, presets, and automated config rendering — no manual `.ini` or `.lua` editing required.
- **Built-In Mod & Plugin Stores**: One-click Modrinth, Steam Workshop, Thunderstore, and CS 1.6 (`Metamod-R`, `AMX Mod X`, `YaPB`) installation across 31 games with automatic version matching and mod config editing.
- **Smart Networking & Safe Backups**: Auto-detects LAN, Tailscale, EasyTier, ZeroTier, Radmin VPN, and public IPv6 with one-click Windows Firewall port allow; includes scheduled snapshots, one-click rollback, local Steam save import, and S3-compatible backups.
- **Lightweight 3-Container Self-Hosting**: Single `gamepanel-lite` Go binary bundles control plane, agent, artifact syncer, in-memory cache, embedded NATS JetStream, embedded local S3 storage, and 7-day metrics alongside `web` and `postgres:16-alpine`.

## Quick Start

### Desktop App (Windows & macOS)

- **Windows (x64)**: [GamePanel-Desktop-windows-amd64.exe](https://gamepanel.site/downloads/desktop/latest/GamePanel-Desktop-windows-amd64.exe)
- **macOS (Apple Silicon)**: [GamePanel-Desktop-darwin-arm64.dmg](https://gamepanel.site/downloads/desktop/latest/GamePanel-Desktop-darwin-arm64.dmg)

See [GitHub Releases](https://github.com/smartcat999/game-panel-lite/releases) for checksums and release notes (public builds are currently unsigned: on Windows SmartScreen click **More info → Run anyway**; on macOS right-click → **Open**).

### Self-Hosted Server (GamePanel Lite)

```bash
curl -fsSL https://raw.githubusercontent.com/smartcat999/game-panel-lite/main/install.sh | bash
```

Once started, open `http://<server-ip>:3000`. Users in mainland China can use the domestic mirror installer (`curl -fsSL https://gamepanel.site/install.sh | bash`). See the full [Linux / NAS Deploy Guide](https://gamepanel.site/en/docs/quick-start/lite-deploy).

<details>
<summary>Forgot your Lite admin password?</summary>

```bash
docker exec gamepanel-lite gamepanel-lite reset-password --user admin
```

</details>

## Community & License

<table>
  <tr>
    <td align="center" width="220">
      <a href="https://qm.qq.com/q/ASqCbfQyUU">
        <img src="assets/qr-qq.png" width="148" height="148" alt="GamePanel QQ Group QR Code" />
      </a>
      <br />
      <strong><a href="https://qm.qq.com/q/ASqCbfQyUU">QQ Group (Chinese)</a></strong><br />
      <sub>Group ID: <code>1139230527</code></sub>
    </td>
    <td align="center" width="220">
      <img src="assets/qr-feishu.png" width="148" height="148" alt="GamePanel Feishu / Lark Group QR Code" />
      <br />
      <strong>Feishu / Lark Group</strong><br />
      <sub>Open-source &amp; self-hosting chat</sub>
    </td>
  </tr>
</table>

- **Discussions & Q&A**: [GitHub Discussions](https://github.com/smartcat999/game-panel-lite/discussions)
- **Bug Reports & Feature Requests**: [GitHub Issues](https://github.com/smartcat999/game-panel-lite/issues)
- **License**: [Apache-2.0](LICENSE)
