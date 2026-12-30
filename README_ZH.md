<div align="center">
  <img src="https://gamepanel.site/icon.svg" width="56" height="56" alt="GamePanel" />
  <h1>GamePanel</h1>
  <p><strong>开源多人联机游戏服务器管理面板</strong></p>
  <p>支持 42 款热门游戏，提供桌面直连（Desktop）与 7×24 自托管（Lite）两种形态。</p>
  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong>
  </p>
  <p>
    <a href="https://gamepanel.site"><strong>官网</strong></a> ·
    <a href="https://dev.gamepanel.site/login?demo=1">在线体验</a> ·
    <a href="https://gamepanel.site/docs">使用文档</a> ·
    <a href="https://gamepanel.site/changelog">更新日志</a> ·
    <a href="#社区与协议">交流群</a>
  </p>
  <p>
    <a href="https://github.com/smartcat999/game-panel-lite/releases"><img alt="Release" src="https://img.shields.io/github/v/tag/smartcat999/game-panel-lite?sort=semver&label=Release&color=2B3AE8"></a>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/smartcat999/game-panel-lite?label=License&color=475569"></a>
    <img alt="Games" src="https://img.shields.io/badge/Games-42-475569">
    <img alt="Platforms" src="https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux-475569">
  </p>
</div>

<p align="center">
  <img src="https://gamepanel.site/docs/screenshots/lite-servers-home.png" alt="GamePanel 控制台总览" width="96%" />
</p>

## 产品形态

| 版本 | 适用环境 | 核心特点 |
| :--- | :--- | :--- |
| **GamePanel Desktop** | Windows / macOS | 免 Docker、免登录，下载即用，适合本机临时开房 |
| **GamePanel Lite** | Linux / NAS / 云服务器 | 3 容器轻量部署，Web 与移动端随时管理，适合 7×24 长期服 |

> 两种形态均免费开源，世界存档可直接互通迁移。

## 核心能力

- **42 款游戏开箱即用**：内置幻兽帕鲁、饥荒联机版、Minecraft、泰拉瑞亚 / tModLoader、反恐精英 2、反恐精英 1.6（HLDS）、僵尸毁灭工程、英灵神殿等热门游戏模板，另支持任意自定义 Docker 镜像；桌面端自动扫描本机 Steam 游戏库。
- **中文可视化配置**：参数滑块、开荒预设、热门模组配置中文翻译与配置文件渲染一体化，无需手动编辑 `.ini` / `.lua`。
- **创意工坊与模组管理**：31 款游戏内置模组与插件市场，支持免代理搜索安装 Steam 创意工坊、Modrinth、Thunderstore 及 CS 1.6（Metamod-R / AMX Mod X / YaPB）插件。
- **网络识别与存档保障**：自动探测局域网 / IPv6 / 常见异地组网地址并支持 Windows 一键放行防火墙；提供定时备份、一键回档、本机 Steam 存档导入与 S3 云端留底。

## 快速开始

### 桌面版（Desktop）

- **Windows (x64)**：[GamePanel-Desktop-windows-amd64.exe](https://gamepanel.site/downloads/desktop/latest/GamePanel-Desktop-windows-amd64.exe)
- **macOS (Apple Silicon)**：[GamePanel-Desktop-darwin-arm64.dmg](https://gamepanel.site/downloads/desktop/latest/GamePanel-Desktop-darwin-arm64.dmg)

更多架构与校验文件见 [GitHub Releases](https://github.com/smartcat999/game-panel-lite/releases)（个人开源版本未购买商业签名，Windows 首次运行点「仍要运行」，macOS 右键「打开」）。

### 长期服版（Lite）

```bash
curl -fsSL https://gamepanel.site/install.sh | bash
```

安装完成后访问 `http://<服务器IP>:3000`。海外主机可使用 [GitHub 源安装脚本](https://raw.githubusercontent.com/smartcat999/game-panel-lite/main/install.sh)，详细步骤与 NAS 部署见 [官方文档](https://gamepanel.site/docs/quick-start/lite-deploy)。

<details>
<summary>忘记 Lite 管理员密码？</summary>

```bash
docker exec gamepanel-lite gamepanel-lite reset-password --user admin
```

</details>

## 社区与协议

<table>
  <tr>
    <td align="center" width="220">
      <a href="https://qm.qq.com/q/ASqCbfQyUU">
        <img src="assets/qr-qq.png" width="148" height="148" alt="GamePanel QQ 交流群二维码" />
      </a>
      <br />
      <strong><a href="https://qm.qq.com/q/ASqCbfQyUU">QQ 交流群（点击加群）</a></strong><br />
      <sub>群号：<code>1139230527</code></sub>
    </td>
    <td align="center" width="220">
      <img src="assets/qr-feishu.png" width="148" height="148" alt="GamePanel 飞书交流群二维码" />
      <br />
      <strong>飞书交流群</strong><br />
      <sub>开源与自托管交流</sub>
    </td>
  </tr>
</table>

- **问题与建议**：[GitHub Issues](https://github.com/smartcat999/game-panel-lite/issues)
- **开源协议**：[Apache-2.0](LICENSE)
