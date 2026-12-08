// ==UserScript==
// @name         饥荒联机版 Finder's Feast 寻宝高亮雷达（GamePanel Cloud）
// @namespace    https://dev.gamepanel.site/tools/dst-finders-feast
// @version      2.2.3
// @description  纯前端按日精准高亮辅助：独立浮层渲染（点击地图元素不消失）、极简悬浮工具条按 D1-D7 精准标注编号与定位，缩小视野不变形，零凭证读取。
// @author       GamePanel Cloud
// @match        https://findersfeast.klei.com/*
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  const VERSION = "2.2.3";
  const STYLE_ID = "gp-ff-radar-style";
  const HUD_ID = "gp-ff-radar-hud";
  const OVERLAY_ID = "gp-ff-radar-overlay";

  const DAY_RULES = {
    1: {
      day: 1,
      title: "11 个沙滩木箱",
      reward: "礼品包装木甲",
      tip: "敲碎顶部沙滩 11 个木箱，最右侧树影下易漏点。",
      keywords: ["splinters", "wooden", "crate", "beach", "木箱", "沙滩", "木片", "碎片"],
      hashes: ["D71124E4ABF1FD2DB398CDC0C17975E581C55537BC68984114C095CE"],
      coords: [
        [1.6, 16.7], [3.4, 19.3], [20.4, 17.0], [30.3, 19.6], [38.8, 18.6],
        [57.5, 18.0], [58.8, 17.2], [73.6, 17.6], [88.4, 17.7], [92.2, 18.4],
        [99.6, 16.4],
      ],
    },
    2: {
      day: 2,
      title: "16 丛红浆果",
      reward: "尤尔节日背包",
      tip: "采摘全图 16 丛红浆果，草地与雪地交界处较多。",
      keywords: ["sixteen", "berr", "bush", "十六", "浆果"],
      hashes: [
        "DC2CEB0FAD33",
        "A3EB41CCD2A6C321599148577CAA84C9C400EEA603E218E59F4582C4",
      ],
      coords: [
        [3.2, 61.3], [4.0, 50.3], [16.6, 87.2], [21.3, 27.8], [32.0, 35.2],
        [35.0, 93.7], [39.2, 75.8], [57.7, 36.9], [63.8, 64.1], [69.3, 26.8],
        [82.6, 57.2], [84.3, 93.2], [86.1, 36.6], [89.4, 88.5], [95.1, 34.3],
        [96.4, 23.7],
      ],
    },
    3: {
      day: 3,
      title: "7 枚鸟蛋与空巢",
      reward: "槲寄生飞弹",
      tip: "先点鸟蛋再点空巢归位，左上横幅下藏有 1 枚。",
      keywords: ["fragile", "nest", "egg", "鸟巢", "蛋", "脆弱"],
      hashes: [
        "B95A37699890",
        "8583FA9A45FC",
        "D3FE5E17BC23EAE1E173FD993E83E91E5375C9D577FFE94C4F0D4CE6",
      ],
      coords: [
        [6.2, 22.6], [23.4, 77.1], [36.0, 16.5], [39.8, 38.1],
        [69.6, 68.7], [73.2, 29.2], [74.0, 52.3],
      ],
    },
    4: {
      day: 4,
      title: "9 只探头兔子",
      reward: "节日毛刷",
      tip: "点回全图 9 只探头兔子进洞，雪松旁容易遮挡。",
      keywords: ["long eared", "rabbit", "bunny", "burrow", "兔子", "长耳", "洞"],
      hashes: [
        "EB3DE215",
        "0AC3B47B6F383E329C8626432181E94C1F371D83033E39B9EDEDF3D5",
        "24C94383ADBFF286084C94CA792E4E94556E25C6FCF558255EBBBB23",
      ],
      coords: [
        [14.4, 56.1], [15.9, 21.6], [16.6, 28.7], [33.6, 45.4], [35.8, 36.9],
        [49.3, 63.1], [52.3, 24.6], [71.2, 57.7], [88.7, 46.5],
      ],
    },
    5: {
      day: 5,
      title: "5 座姜饼屋",
      reward: "+600 科雷点数",
      tip: "集中在左上雪原，每座屋门需连点 3 次。",
      keywords: ["gumdrop", "gingerbread", "knock", "door", "姜饼", "敲", "糖果屋"],
      ids: ["262845689", "467357027", "632878983", "363738432", "526993748"],
      hashes: [
        "5BA8861AA7F09F1C574A330F18D16D59E9341D78CB5B5B2820DF1D18",
        "91D710176ABC2523F906AB52A7B09687D85C876642871A3FB677D13C",
        "33EC4C790D5D247C47EB100911F9369AD62FD8D9B38583F2854308AA",
        "D16C5185674BD4370543116B1E688CC9CD2E94F21919396FE88832D3",
      ],
      coords: [
        [2.7, 30.6], [7.7, 26.8], [19.5, 25.9], [24.4, 23.0], [27.7, 32.3],
      ],
    },
    6: {
      day: 6,
      title: "矿镐 + 12 块金矿",
      reward: "拐杖糖营火",
      tip: "先点右侧秋林红标矿镐（94%, 42%），再挖 12 块金矿。",
      keywords: ["glittering", "gold", "pickaxe", "tool", "mine", "矿", "工具", "闪光", "鹤嘴锄"],
      toolIds: ["25735478534"],
      toolCoords: [[94.0, 42.0]],
      hashes: [
        "3B46838A7FFD2937FB4DF536ACCDE1B22E9F08688F9853890A979224",
        "BF417195A8AD14B77BEA6F794B29F3EAA6C7AC455B35FD10D8ACD12F",
        "E9B5E512F9C304BBB73F15FD38DC5154150574F0CAC8BD67D6FAC1BC",
        "837FCF5CE4A536479945F8041DB5DFF2DF6AE164D5D65FD7405BA8E4",
        "5935285F0050940AE0D2BDE8DC30A72693EC6D7821B21715D1EB4DF6",
        "5DFEFD120466FE8FF8430D314BE295FAFE8A1274CBB5EA63AA914EF2",
      ],
      coords: [
        [11.5, 84.4], [20.3, 20.0], [21.5, 41.4], [23.5, 42.4],
        [39.5, 84.8], [57.5, 27.4], [73.5, 61.4], [75.5, 32.4],
        [75.5, 64.4], [77.0, 63.4], [92.1, 72.4], [94.5, 35.4],
      ],
    },
    7: {
      day: 7,
      title: "15 根空心倒木",
      reward: "礼物制图桌",
      tip: "逐一点开全图 15 根空心倒木，找出蜘蛛即领奖。",
      keywords: ["sideways from the fall", "stood tall", "dark inside", "横躺在地", "黑漆漆", "高高耸立", "倒木"],
      hashes: [
        "B18AA679DD74B3AF8DE1146461CB75968E2091FB29F8C3A458ABA7E3",
        "F7AC881665A835D244E87F25AC41A1B4B1945E4D8CBCB00E2B5FD2D8",
        "62DEE3DC378E60FB153E4B0ABB557132402F45113F22E444EEAF47E2",
        "2BE35C88AE6E8F712069F80A12A5518ECDA3B1A0AE671D465A0963D6",
      ],
      coords: [
        [11.0, 93.2], [12.0, 63.2], [16.7, 79.2], [26.0, 39.2], [35.0, 83.0],
        [37.0, 56.2], [44.0, 44.2], [55.0, 22.2], [59.0, 57.2], [61.0, 38.2],
        [68.0, 90.2], [78.0, 24.2], [83.0, 68.4], [94.0, 47.7], [97.0, 75.2],
      ],
    },
  };

  const LATEST_DAY = 7;
  let activeDay = LATEST_DAY; // 1..7 or "all"
  let highlightOn = true;
  let zoomOut = false;
  let collapsed = false;
  let focusIndex = -1;
  let currentMatches = [];
  let refreshTimer = null;
  let dynamicObserver = null;
  let observedDynamicRoot = null;

  function ensureStyle() {
    const existing = document.getElementById(STYLE_ID);
    if (existing && existing.dataset.gpVersion === VERSION) return;
    if (existing) existing.remove();
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.dataset.gpVersion = VERSION;
    style.textContent = `
      #${OVERLAY_ID} {
        position: absolute;
        inset: 0;
        pointer-events: none;
        z-index: 9000;
        overflow: visible;
      }
      .gp-ff-box {
        position: absolute;
        box-sizing: border-box;
        pointer-events: none;
        border: 3px solid #f0a529;
        background: rgba(240, 165, 41, 0.12);
        box-shadow: 0 0 0 3px rgba(240, 165, 41, 0.25), 0 0 18px rgba(240, 165, 41, 0.8);
        border-radius: 10px;
      }
      .gp-ff-box.gp-box-tool {
        border: 4px solid #ef4444;
        background: rgba(239, 68, 68, 0.16);
        box-shadow: 0 0 0 5px rgba(239, 68, 68, 0.34), 0 0 24px rgba(239, 68, 68, 0.92);
      }
      .gp-ff-box.gp-box-focus {
        border: 4px solid #ffffff;
        background: rgba(240, 165, 41, 0.24);
        box-shadow: 0 0 0 6px rgba(240, 165, 41, 0.55), 0 0 28px rgba(240, 165, 41, 0.98);
        z-index: 10;
      }
      .gp-ff-badge {
        position: absolute;
        top: -14px;
        left: 50%;
        transform: translateX(-50%);
        pointer-events: none;
        padding: 2px 8px;
        border-radius: 6px;
        background: #f0a529;
        color: #14120e;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
        font-size: 11.5px;
        font-weight: 800;
        line-height: 1.3;
        white-space: nowrap;
        box-shadow: 0 3px 8px rgba(0, 0, 0, 0.65);
        border: 1.5px solid #fffbeb;
      }
      .gp-ff-box.gp-box-tool .gp-ff-badge {
        background: #dc2626;
        color: #ffffff;
        border-color: #fef08a;
      }
      .gp-ff-box.gp-box-focus .gp-ff-badge {
        background: #ffffff;
        color: #14120e;
        border-color: #f0a529;
        transform: translateX(-50%) scale(1.12);
      }

      /* Restrained Product-Grade Floating HUD (Matte Surface, Unified Radius 12/8/6, Single Accent) */
      #${HUD_ID}, #${HUD_ID} * {
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif;
      }
      #${HUD_ID} {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 999999;
        width: 280px;
        text-align: left;
        background: #14181f;
        color: #e8edf5;
        border: 1px solid #2a3240;
        border-radius: 12px;
        box-shadow: 0 8px 16px rgba(0, 0, 0, 0.48);
        font-size: 12px;
        line-height: 1.4;
        overflow: hidden;
      }
      #${HUD_ID} button {
        appearance: none;
        -webkit-appearance: none;
        margin: 0;
        padding: 0;
        border: none;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
        white-space: nowrap;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 140ms ease, color 140ms ease, border-color 140ms ease, transform 100ms ease;
      }
      #${HUD_ID} button:active {
        transform: scale(0.97);
      }
      #${HUD_ID} button:focus-visible {
        outline: 2px solid #f0a529;
        outline-offset: 1px;
      }

      /* Header */
      #${HUD_ID} .gp-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        height: 40px;
        padding: 0 10px 0 12px;
        border-bottom: 1px solid #222936;
      }
      #${HUD_ID} .gp-brand {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
      }
      #${HUD_ID} .gp-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #f0a529;
        flex-shrink: 0;
      }
      #${HUD_ID} .gp-dot.gp-off {
        background: #525d70;
      }
      #${HUD_ID} .gp-title {
        font-size: 12.5px;
        font-weight: 700;
        color: #f3f6fb;
      }
      #${HUD_ID} .gp-head-right {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      /* Native-feeling Switch Control */
      #${HUD_ID} .gp-switch {
        height: 24px;
        padding: 0 4px 0 7px;
        gap: 6px;
        border-radius: 6px;
        background: #1c222d;
        border: 1px solid #2c3545;
        font-size: 11px;
        font-weight: 600;
        color: #9aa7bc;
      }
      #${HUD_ID} .gp-switch:hover {
        border-color: #3d485d;
        color: #d6dfec;
      }
      #${HUD_ID} .gp-switch.gp-on {
        color: #f4d08a;
        border-color: rgba(240, 165, 41, 0.45);
        background: rgba(240, 165, 41, 0.1);
      }
      #${HUD_ID} .gp-track {
        position: relative;
        width: 24px;
        height: 14px;
        border-radius: 999px;
        background: #364154;
        transition: background 150ms ease;
      }
      #${HUD_ID} .gp-switch.gp-on .gp-track {
        background: #f0a529;
      }
      #${HUD_ID} .gp-knob {
        position: absolute;
        top: 2px;
        left: 2px;
        width: 10px;
        height: 10px;
        border-radius: 999px;
        background: #ffffff;
        transition: transform 150ms ease;
      }
      #${HUD_ID} .gp-switch.gp-on .gp-knob {
        transform: translateX(10px);
      }

      #${HUD_ID} .gp-min-btn {
        width: 24px;
        height: 24px;
        border-radius: 6px;
        background: #1c222d;
        border: 1px solid #2c3545;
        color: #9aa7bc;
        font-size: 14px;
        line-height: 1;
      }
      #${HUD_ID} .gp-min-btn:hover {
        background: #252d3b;
        color: #ffffff;
      }

      /* Body */
      #${HUD_ID} .gp-body {
        padding: 10px 12px 11px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      #${HUD_ID}.gp-collapsed .gp-body {
        display: none;
      }
      #${HUD_ID}.gp-collapsed .gp-head {
        border-bottom: none;
      }

      /* Single-Row 8-Segment Day Tab Bar */
      #${HUD_ID} .gp-day-bar {
        display: grid;
        grid-template-columns: repeat(8, 1fr);
        gap: 2px;
        padding: 3px;
        border-radius: 8px;
        background: #0d1016;
        border: 1px solid #222936;
      }
      #${HUD_ID} .gp-day-btn {
        height: 24px;
        border-radius: 6px;
        font-size: 11px;
        font-weight: 600;
        color: #8c99ae;
      }
      #${HUD_ID} .gp-day-btn:hover {
        color: #e8edf5;
        background: #1c222d;
      }
      #${HUD_ID} .gp-day-btn.gp-active {
        background: #f0a529;
        color: #14120e;
        font-weight: 700;
      }

      /* Crisp Single-Row Action Bar (Max 2 Chars Per Label, Zero Wrap) */
      #${HUD_ID} .gp-actions {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      #${HUD_ID} .gp-btn-step {
        width: 30px;
        height: 30px;
        border-radius: 6px;
        background: #1c222d;
        border: 1px solid #2c3545;
        color: #d6dfec;
        font-size: 15px;
        flex-shrink: 0;
      }
      #${HUD_ID} .gp-btn-step:hover {
        background: #262f3e;
        color: #ffffff;
      }
      #${HUD_ID} .gp-btn-primary {
        flex: 1;
        height: 30px;
        padding: 0 10px;
        gap: 6px;
        border-radius: 6px;
        background: #f0a529;
        color: #14120e;
        font-size: 12px;
        font-weight: 700;
      }
      #${HUD_ID} .gp-btn-primary:hover {
        background: #f5b444;
      }
      #${HUD_ID} .gp-counter {
        min-width: 34px;
        text-align: left;
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        opacity: 0.78;
      }
      #${HUD_ID} .gp-btn-sec {
        height: 30px;
        padding: 0 10px;
        border-radius: 6px;
        background: #1c222d;
        border: 1px solid #2c3545;
        color: #d6dfec;
        font-size: 11.5px;
        font-weight: 600;
        flex-shrink: 0;
      }
      #${HUD_ID} .gp-btn-sec:hover {
        background: #262f3e;
        color: #ffffff;
      }
      #${HUD_ID} .gp-btn-sec.gp-active-sec {
        background: rgba(240, 165, 41, 0.14);
        border-color: rgba(240, 165, 41, 0.5);
        color: #f4d08a;
      }

      /* Clean Hairline Info Section (Fixed Height -> Zero Vertical Shift Across D1-D7) */
      #${HUD_ID} .gp-meta {
        padding-top: 9px;
        border-top: 1px solid #222936;
        text-align: left;
      }
      #${HUD_ID} .gp-meta-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        height: 18px;
        margin-bottom: 4px;
      }
      #${HUD_ID} .gp-reward {
        font-size: 12px;
        font-weight: 700;
        color: #f3f6fb;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #${HUD_ID} .gp-sub {
        font-size: 11px;
        color: #8c99ae;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        flex-shrink: 0;
      }
      #${HUD_ID} .gp-tip {
        height: 34px;
        font-size: 11px;
        line-height: 17px;
        color: #a6b2c6;
        overflow: hidden;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
      }

      /* Quiet Footer (Fixed Single Line) */
      #${HUD_ID} .gp-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        height: 24px;
        padding-top: 8px;
        border-top: 1px solid #222936;
        font-size: 11px;
        color: #8c99ae;
      }
      #${HUD_ID} #gp-ff-count {
        min-width: 0;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #${HUD_ID} .gp-foot-links {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-shrink: 0;
      }
      #${HUD_ID} .gp-foot a {
        color: #f0a529;
        text-decoration: none;
        font-weight: 600;
      }
      #${HUD_ID} .gp-foot a.gp-link-muted {
        color: #b7c3d6;
        font-weight: 500;
      }
      #${HUD_ID} .gp-foot a:hover {
        text-decoration: underline;
      }

      @media (prefers-reduced-motion: reduce) {
        #${HUD_ID} *, #${HUD_ID} button {
          transition: none !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function getMapContainer() {
    return document.getElementById("container") || document.getElementById("openmap");
  }

  function ensureOverlay() {
    const container = getMapContainer();
    if (!container) return null;
    let overlay = document.getElementById(OVERLAY_ID);
    if (!overlay || overlay.parentElement !== container) {
      if (overlay) overlay.remove();
      overlay = document.createElement("div");
      overlay.id = OVERLAY_ID;
      container.appendChild(overlay);
    }
    return overlay;
  }

  function getDynamicNodes() {
    return Array.from(document.querySelectorAll("#dynamic-elements .dynamic-element")).filter((el) => {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 4 && rect.height > 4;
    });
  }

  function getElementRectPct(el, containerRect) {
    if (containerRect && containerRect.width > 0 && containerRect.height > 0) {
      const er = el.getBoundingClientRect();
      if (er.width > 0 && er.height > 0) {
        const left = ((er.left - containerRect.left) / containerRect.width) * 100;
        const top = ((er.top - containerRect.top) / containerRect.height) * 100;
        const width = (er.width / containerRect.width) * 100;
        const height = (er.height / containerRect.height) * 100;
        return {
          left,
          top,
          width,
          height,
          cx: left + width / 2,
          cy: top + height / 2,
        };
      }
    }
    return null;
  }

  function getBgImageText(el) {
    return (el.style.backgroundImage || window.getComputedStyle(el).backgroundImage || "").toUpperCase();
  }

  function matchDayNodes(day) {
    const container = getMapContainer();
    if (!container) return [];
    const containerRect = container.getBoundingClientRect();
    if (!containerRect.width || !containerRect.height) return [];

    const allNodes = getDynamicNodes();
    if (!allNodes.length) return [];

    const enriched = allNodes
      .map((el) => ({ el, rect: getElementRectPct(el, containerRect), bg: getBgImageText(el) }))
      .filter((item) => item.rect !== null);

    if (day === "all") {
      return enriched.map((item, idx) => ({
        el: item.el,
        rect: item.rect,
        kind: "target",
        label: `#${idx + 1}`,
      }));
    }

    const rule = DAY_RULES[day];
    if (!rule) return [];

    const matched = [];
    const seen = new Set();

    if (rule.toolIds || rule.toolCoords) {
      for (const item of enriched) {
        const idHit = rule.toolIds && rule.toolIds.includes(item.el.id);
        const coordHit =
          rule.toolCoords &&
          rule.toolCoords.some(([tx, ty]) => Math.hypot(item.rect.cx - tx, item.rect.cy - ty) <= 2.3);
        if ((idHit || coordHit) && !seen.has(item.el)) {
          seen.add(item.el);
          matched.push({ el: item.el, rect: item.rect, kind: "tool", label: "⛏ 矿镐" });
        }
      }
    }

    for (const item of enriched) {
      if (seen.has(item.el)) continue;
      const idHit = rule.ids && rule.ids.includes(item.el.id);
      const hashHit = rule.hashes && rule.hashes.some((h) => item.bg.includes(h.toUpperCase()));
      if (idHit || hashHit) {
        seen.add(item.el);
        matched.push({ el: item.el, rect: item.rect, kind: "target", label: "" });
      }
    }

    const coords = rule.coords || [];
    for (const [tx, ty] of coords) {
      const alreadyCovered = matched.some(
        (m) => m.kind !== "tool" && Math.hypot(m.rect.cx - tx, m.rect.cy - ty) <= 2.6
      );
      if (alreadyCovered) continue;

      let best = null;
      let bestDist = 2.5;
      for (const item of enriched) {
        if (seen.has(item.el)) continue;
        const d = Math.hypot(item.rect.cx - tx, item.rect.cy - ty);
        if (d < bestDist) {
          bestDist = d;
          best = item;
        }
      }
      if (best) {
        seen.add(best.el);
        matched.push({ el: best.el, rect: best.rect, kind: "target", label: "" });
      }
    }

    const tools = matched.filter((m) => m.kind === "tool");
    const targets = matched.filter((m) => m.kind !== "tool");
    targets.sort((a, b) => a.rect.cx - b.rect.cx || a.rect.cy - b.rect.cy);
    targets.forEach((item, idx) => {
      item.label = `D${day} #${idx + 1}`;
    });

    return [...tools, ...targets];
  }

  function updateHudMeta(totalDynamicCount) {
    const rule = activeDay === "all" ? null : DAY_RULES[activeDay];
    const rewardEl = document.getElementById("gp-ff-reward");
    const subEl = document.getElementById("gp-ff-sub");
    const tipEl = document.getElementById("gp-ff-tip");
    const countEl = document.getElementById("gp-ff-count");
    const switchBtn = document.getElementById("gp-ff-hl-btn");
    const dotEl = document.getElementById("gp-ff-dot");
    const counterEl = document.getElementById("gp-ff-counter");
    const zoomBtn = document.getElementById("gp-ff-zoom-btn");

    if (switchBtn) {
      switchBtn.classList.toggle("gp-on", highlightOn);
      switchBtn.setAttribute("aria-pressed", String(highlightOn));
    }
    if (dotEl) {
      dotEl.classList.toggle("gp-off", !highlightOn);
    }

    if (zoomBtn) {
      zoomBtn.textContent = zoomOut ? "还原" : "缩小";
      zoomBtn.classList.toggle("gp-active-sec", zoomOut);
    }

    if (counterEl) {
      counterEl.textContent =
        currentMatches.length > 0
          ? `${focusIndex >= 0 ? focusIndex + 1 : 0}/${currentMatches.length}`
          : "";
    }

    document.querySelectorAll(`#${HUD_ID} .gp-day-btn`).forEach((btn) => {
      const val = btn.getAttribute("data-day");
      btn.classList.toggle("gp-active", String(activeDay) === val);
    });

    if (rewardEl && subEl && tipEl) {
      if (rule) {
        rewardEl.textContent = rule.reward;
        subEl.textContent = `D${rule.day} · ${rule.title}`;
        tipEl.textContent = rule.tip;
      } else {
        rewardEl.textContent = "全图模式";
        subEl.textContent = "全部互动元素";
        tipEl.textContent = "高亮所有可点击元素，用于排查新解锁日期。";
      }
    }

    if (countEl) {
      if (!totalDynamicCount) {
        countEl.textContent = "等待加载…";
      } else if (zoomOut) {
        countEl.textContent = "预览中 · 点击前先还原";
      } else if (!highlightOn) {
        countEl.textContent = `已关闭 · 共 ${currentMatches.length} 处`;
      } else {
        countEl.textContent = `已标注 ${currentMatches.length} 处`;
      }
    }
  }

  function renderOverlay() {
    ensureStyle();
    const overlay = ensureOverlay();
    const totalDynamic = document.querySelectorAll("#dynamic-elements .dynamic-element").length;
    currentMatches = matchDayNodes(activeDay);

    if (focusIndex >= currentMatches.length) {
      focusIndex = currentMatches.length ? 0 : -1;
    }

    if (overlay) {
      overlay.innerHTML = "";
      if (highlightOn && currentMatches.length) {
        const frag = document.createDocumentFragment();
        currentMatches.forEach((item, idx) => {
          const box = document.createElement("div");
          box.className =
            "gp-ff-box" +
            (item.kind === "tool" ? " gp-box-tool" : "") +
            (idx === focusIndex ? " gp-box-focus" : "");
          box.style.left = `${item.rect.left}%`;
          box.style.top = `${item.rect.top}%`;
          box.style.width = `${item.rect.width}%`;
          box.style.height = `${item.rect.height}%`;
          box.dataset.gpIdx = String(idx);

          if (activeDay !== "all") {
            const badge = document.createElement("span");
            badge.className = "gp-ff-badge";
            badge.textContent = item.label;
            box.appendChild(badge);
          }

          frag.appendChild(box);
        });
        overlay.appendChild(frag);
      }
    }

    updateHudMeta(totalDynamic);
  }

  function scheduleRefresh(delayMs = 80) {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      attachDynamicObserver();
      renderOverlay();
    }, delayMs);
  }

  function attachDynamicObserver() {
    const dyn = document.getElementById("dynamic-elements");
    if (!dyn || dyn === observedDynamicRoot) return;
    if (dynamicObserver) dynamicObserver.disconnect();
    observedDynamicRoot = dyn;
    dynamicObserver = new MutationObserver(() => {
      if (highlightOn) scheduleRefresh(70);
    });
    dynamicObserver.observe(dyn, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class"],
    });
  }

  function selectDay(day, resetFocus = true) {
    activeDay = day;
    if (resetFocus) focusIndex = -1;
    renderOverlay();
  }

  function setZoom(enabled) {
    zoomOut = enabled;
    const container = getMapContainer();
    if (container) {
      container.style.zoom = zoomOut ? "58%" : "100%";
      document.body.style.zoom = "100%";
    } else {
      document.body.style.zoom = zoomOut ? "58%" : "100%";
    }
    updateHudMeta(document.querySelectorAll("#dynamic-elements .dynamic-element").length);
    scheduleRefresh(120);
  }

  function stepFocus(delta) {
    // Klei hit-tests clicks using native 100% map coordinates; auto-restore before centering!
    if (zoomOut) {
      setZoom(false);
    }
    if (!highlightOn) {
      highlightOn = true;
    }
    renderOverlay();
    if (!currentMatches.length) return;

    if (focusIndex < 0) {
      focusIndex = delta > 0 ? 0 : currentMatches.length - 1;
    } else {
      focusIndex = (focusIndex + delta + currentMatches.length) % currentMatches.length;
    }
    renderOverlay();

    const targetBox = document.querySelector(`#${OVERLAY_ID} [data-gp-idx="${focusIndex}"]`);
    const targetEl = targetBox || currentMatches[focusIndex]?.el;
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    }
  }

  function toggleZoom() {
    setZoom(!zoomOut);
  }

  function getScrollText() {
    const scrollContainer = document.getElementById("scroll-line-container");
    if (!scrollContainer) return "";
    return (
      (scrollContainer.getAttribute("data-lines") || "") +
      " " +
      (scrollContainer.textContent || "")
    )
      .trim()
      .toLowerCase();
  }

  function detectDayFromText(raw) {
    if (!raw) return null;
    for (const dayStr of Object.keys(DAY_RULES)) {
      const rule = DAY_RULES[dayStr];
      if (rule.keywords.some((kw) => raw.includes(kw.toLowerCase()))) {
        return rule.day;
      }
    }
    return null;
  }

  function watchPageLifecycle() {
    let lastScrollKey = "";

    const syncScroll = (force = false) => {
      const raw = getScrollText();
      if (!force && raw === lastScrollKey) return;
      lastScrollKey = raw;
      const detected = detectDayFromText(raw);
      if (detected) {
        selectDay(detected, detected !== activeDay);
      } else if (force) {
        selectDay(activeDay || LATEST_DAY, false);
      }
    };

    const scrollObserver = new MutationObserver(() => {
      attachDynamicObserver();
      syncScroll(false);
    });
    const scrollHost = document.getElementById("openscroll") || document.body;
    scrollObserver.observe(scrollHost, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-lines", "class"],
    });

    document.addEventListener(
      "click",
      (e) => {
        if (e.target && e.target.closest && e.target.closest(`#${HUD_ID}`)) return;
        if (!highlightOn) return;
        scheduleRefresh(140);
        setTimeout(() => {
          if (highlightOn) renderOverlay();
        }, 650);
      },
      true
    );

    setInterval(() => {
      if (document.hidden) return;
      attachDynamicObserver();
      if (!highlightOn) return;
      const overlay = document.getElementById(OVERLAY_ID);
      const renderedCount = overlay ? overlay.childElementCount : 0;
      const dynCount = document.querySelectorAll("#dynamic-elements .dynamic-element").length;
      if (dynCount > 0 && (!overlay || renderedCount === 0)) {
        renderOverlay();
      }
    }, 1000);

    attachDynamicObserver();
    syncScroll(true);
    setTimeout(() => {
      attachDynamicObserver();
      syncScroll(true);
    }, 800);
    setTimeout(() => {
      attachDynamicObserver();
      if (highlightOn) renderOverlay();
    }, 2000);
  }

  function mountHud() {
    const existingHud = document.getElementById(HUD_ID);
    if (existingHud) {
      if (existingHud.dataset.gpVersion === VERSION) return;
      existingHud.remove();
    }
    ensureStyle();
    const hud = document.createElement("div");
    hud.id = HUD_ID;
    hud.dataset.gpVersion = VERSION;
    hud.innerHTML = `
      <div class="gp-head">
        <div class="gp-brand">
          <span class="gp-dot" id="gp-ff-dot"></span>
          <span class="gp-title">寻宝雷达</span>
        </div>
        <div class="gp-head-right">
          <button type="button" id="gp-ff-hl-btn" class="gp-switch gp-on" aria-pressed="true" title="开关地图标注">
            <span>标注</span>
            <span class="gp-track"><span class="gp-knob"></span></span>
          </button>
          <button type="button" id="gp-ff-min-btn" class="gp-min-btn" title="收起/展开">−</button>
        </div>
      </div>

      <div class="gp-body" id="gp-ff-body">
        <div class="gp-day-bar">
          <button type="button" class="gp-day-btn" data-day="1">D1</button>
          <button type="button" class="gp-day-btn" data-day="2">D2</button>
          <button type="button" class="gp-day-btn" data-day="3">D3</button>
          <button type="button" class="gp-day-btn" data-day="4">D4</button>
          <button type="button" class="gp-day-btn" data-day="5">D5</button>
          <button type="button" class="gp-day-btn" data-day="6">D6</button>
          <button type="button" class="gp-day-btn" data-day="7">D7</button>
          <button type="button" class="gp-day-btn" data-day="all">全</button>
        </div>

        <div class="gp-actions">
          <button type="button" id="gp-ff-prev-btn" class="gp-btn-step" title="上一个">‹</button>
          <button type="button" id="gp-ff-next-btn" class="gp-btn-primary">
            <span>定位</span>
            <span class="gp-counter" id="gp-ff-counter"></span>
          </button>
          <button type="button" id="gp-ff-zoom-btn" class="gp-btn-sec" title="切换地图缩放">缩小</button>
          <button type="button" id="gp-ff-refresh-btn" class="gp-btn-step" title="刷新标注">↻</button>
        </div>

        <div class="gp-meta">
          <div class="gp-meta-row">
            <span class="gp-reward" id="gp-ff-reward"></span>
            <span class="gp-sub" id="gp-ff-sub"></span>
          </div>
          <div class="gp-tip" id="gp-ff-tip"></div>
        </div>

        <div class="gp-foot">
          <span id="gp-ff-count">等待加载…</span>
          <div class="gp-foot-links">
            <a class="gp-link-muted" href="https://accounts.klei.com/account/transactions" target="_blank" rel="noreferrer">领奖记录 ↗</a>
            <a href="https://dev.gamepanel.site/tools/dst/finders-feast" target="_blank" rel="noreferrer">点位图 ↗</a>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(hud);

    hud.querySelectorAll(".gp-day-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const raw = btn.getAttribute("data-day");
        const nextDay = raw === "all" ? "all" : Number(raw);
        highlightOn = true;
        selectDay(nextDay, true);
      });
    });

    document.getElementById("gp-ff-hl-btn").addEventListener("click", () => {
      highlightOn = !highlightOn;
      renderOverlay();
    });
    document.getElementById("gp-ff-prev-btn").addEventListener("click", () => stepFocus(-1));
    document.getElementById("gp-ff-next-btn").addEventListener("click", () => stepFocus(1));
    document.getElementById("gp-ff-zoom-btn").addEventListener("click", toggleZoom);
    document.getElementById("gp-ff-refresh-btn").addEventListener("click", renderOverlay);
    document.getElementById("gp-ff-min-btn").addEventListener("click", (e) => {
      collapsed = !collapsed;
      hud.classList.toggle("gp-collapsed", collapsed);
      e.currentTarget.textContent = collapsed ? "+" : "−";
    });

    watchPageLifecycle();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountHud);
  } else {
    mountHud();
  }
})();
