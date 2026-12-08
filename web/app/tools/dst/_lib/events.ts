export interface DstEventNode {
  /** Period-scoped unique ID matching route segment under /tools/dst/events/<id> */
  id: string;
  slug: string;
  seasonTag: string;
  shortDate: string;
  dateRange: string;
  year: string;
  periodLabel: string;
  monthLabel: string;
  /** ISO date bounds (YYYY-MM-DD) for active / archive lifecycle display */
  startsAt: string;
  endsAt: string;
  title: string;
  subtitle: string;
  themeLabel: string;
  status: "live" | "archive" | "upcoming";
  href: string | null;
  highlight: string;
  accentColor: string;
  arcColor: string;
  /** Camera angle preset on the 3D origami puppet hub stage */
  camPreset: { x: number; y: number; z: number; lookX: number };
}

/** Short alias target for /tools/dst/finders-feast -> always points to the latest edition */
export const LATEST_FINDERS_FEAST_HREF = "/tools/dst/events/finders-feast-2026";

export const DST_EVENT_TIMELINE: DstEventNode[] = [
  {
    id: "finders-feast-2026",
    slug: "finders-feast",
    seasonTag: "冬",
    shortDate: "12月",
    dateRange: "2026.12.01 — 12.31",
    year: "2026",
    periodLabel: "2026 冬季",
    monthLabel: "12 月 · 进行中",
    startsAt: "2026-12-01",
    endsAt: "2027-02-28",
    title: "冬日寻宝盛宴",
    subtitle: "Finder's Feast 整月 31 日寻宝点位、限定皮肤与科雷官方福利",
    themeLabel: "3D 雪原营火孤岛 · 运镜漫游",
    status: "live",
    href: LATEST_FINDERS_FEAST_HREF,
    highlight: "已更新至第 7 日（礼物制图桌）· 含交互全图点位与 PC 精准雷达",
    accentColor: "#e6a43c",
    arcColor: "#6fb3d2",
    camPreset: { x: -0.25, y: 1.55, z: 8.6, lookX: -0.05 },
  },
  {
    id: "hallowed-nights-2026",
    slug: "hallowed-nights",
    seasonTag: "秋",
    shortDate: "10月",
    dateRange: "2026.10.20 — 11.10",
    year: "2026",
    periodLabel: "2026 秋季",
    monthLabel: "10 月 · 往期档",
    startsAt: "2026-10-20",
    endsAt: "2026-11-10",
    title: "万圣之夜庆典",
    subtitle: "疯狂科学家实验台、万圣糖果袋与暗影南瓜灯皮肤合集",
    themeLabel: "3D 哥特实验室 · 药剂冒泡特效",
    status: "archive",
    href: null,
    highlight: "独立 3D 万圣实验室专题模板预留",
    accentColor: "#9c6ade",
    arcColor: "#9c6ade",
    camPreset: { x: 0.45, y: 1.65, z: 8.5, lookX: 0.12 },
  },
  {
    id: "midsummer-cawnival-2026",
    slug: "midsummer-cawnival",
    seasonTag: "夏",
    shortDate: "06月",
    dateRange: "2026.06.05 — 06.30",
    year: "2026",
    periodLabel: "2026 夏季",
    monthLabel: "06 月 · 往期档",
    startsAt: "2026-06-05",
    endsAt: "2026-06-30",
    title: "仲夏鸦年华",
    subtitle: "乌鸦嘉年华小游戏攻略、奖票兑换表与夏夜游园皮肤",
    themeLabel: "3D 旋转彩灯摩天轮 · 仲夏游园",
    status: "archive",
    href: null,
    highlight: "独立 3D 游园摩天轮专题模板预留",
    accentColor: "#e6a43c",
    arcColor: "#e6a43c",
    camPreset: { x: -0.45, y: 1.6, z: 8.5, lookX: -0.1 },
  },
  {
    id: "lunar-new-year-2027",
    slug: "lunar-new-year",
    seasonTag: "春",
    shortDate: "01月",
    dateRange: "2027.01 — 02",
    year: "2027",
    periodLabel: "2027 新春",
    monthLabel: "即将开启",
    startsAt: "2027-01-20",
    endsAt: "2027-02-28",
    title: "农历新年 · 岁末庆典",
    subtitle: "神龛祭祀攻略、新春舞龙灯笼与年度限定生肖皮肤",
    themeLabel: "3D 剪纸花灯长廊 · 烟花粒子",
    status: "upcoming",
    href: null,
    highlight: "活动上线后自动解锁独立 3D 花灯专题页",
    accentColor: "#d44332",
    arcColor: "#d44332",
    camPreset: { x: 0.2, y: 1.75, z: 8.9, lookX: 0.04 },
  },
];
