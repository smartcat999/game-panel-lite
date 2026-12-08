export type QuestStatus = "unlocked" | "locked";

export interface MapTarget {
  /** Exact horizontal percentage (0-100) on Klei's 4000x4000 island map */
  x: number;
  /** Exact vertical percentage (0-100) on Klei's 4000x4000 island map */
  y: number;
  /** Optional short label (e.g. "先拿矿镐") */
  label?: string;
  /** Distinguish prerequisite tools (like Day 6 pickaxe) from main targets */
  kind?: "tool" | "target";
}

export interface DayQuest {
  day: number;
  dateLabel: string;
  status: QuestStatus;
  target: string;
  reward: string;
  note: string;
  /** Real official Klei reward skin icon from dontstarve.wiki.gg */
  rewardImage: string | null;
  /** Exact verified (x%, y%) targets on the full 4000x4000 Klei island map */
  targets: MapTarget[];
}

export interface KleiLink {
  id: string;
  title: string;
  tag: string;
  url: string;
}

export const EVENT_CONFIG = {
  id: "finders-feast-2026",
  periodLabel: "2026 冬季",
  totalDays: 31,
  unlockedDays: 7,
  latestDay: 7,
  officialUrl: "https://findersfeast.klei.com/",
  transactionsUrl: "https://accounts.klei.com/account/transactions",
  radarScriptUrl: "/tools/dst-finders-feast-radar.user.js",
  bgmUrl: "/audio/dst/events/finders-feast-2026/bgm.mp3",
  officialScene: "/images/tools/dst/events/finders-feast-2026/hero-scene.jpg",
  fullMapImage: "/images/tools/dst/events/finders-feast-2026/full-map.jpg",
};

const UNLOCKED_DAYS: DayQuest[] = [
  {
    day: 1,
    dateLabel: "12月1日",
    status: "unlocked",
    target: "点齐沙滩上的 11 个木箱",
    reward: "礼品包装木甲",
    note: "全部集中在地图最上方海岸线，最右侧灌木和棕榈树影下各有 1 个木箱容易漏点。",
    rewardImage: "/images/tools/dst/events/finders-feast-2026/skins/day1-skin.png",
    targets: [
      { x: 1.6, y: 16.7 },
      { x: 3.4, y: 19.3 },
      { x: 20.4, y: 17.0 },
      { x: 30.3, y: 19.6 },
      { x: 38.8, y: 18.6 },
      { x: 57.5, y: 18.0 },
      { x: 58.8, y: 17.2 },
      { x: 73.6, y: 17.6 },
      { x: 88.4, y: 17.7 },
      { x: 92.2, y: 18.4 },
      { x: 99.6, y: 16.4 },
    ],
  },
  {
    day: 2,
    dateLabel: "12月2日",
    status: "unlocked",
    target: "找齐 16 丛红浆果",
    reward: "尤尔节日背包",
    note: "分布在草地、灌木与雪地交界处，按编号从左到右逐片扫图不易漏点。",
    rewardImage: "/images/tools/dst/events/finders-feast-2026/skins/day2-skin.png",
    targets: [
      { x: 3.2, y: 61.3 },
      { x: 4.0, y: 50.3 },
      { x: 16.6, y: 87.2 },
      { x: 21.3, y: 27.8 },
      { x: 32.0, y: 35.2 },
      { x: 35.0, y: 93.7 },
      { x: 39.2, y: 75.8 },
      { x: 57.7, y: 36.9 },
      { x: 63.8, y: 64.1 },
      { x: 69.3, y: 26.8 },
      { x: 82.6, y: 57.2 },
      { x: 84.3, y: 93.2 },
      { x: 86.1, y: 36.6 },
      { x: 89.4, y: 88.5 },
      { x: 95.1, y: 34.3 },
      { x: 96.4, y: 23.7 },
    ],
  },
  {
    day: 3,
    dateLabel: "12月3日",
    status: "unlocked",
    target: "把 7 枚鸟蛋放回 7 个空鸟巢",
    reward: "槲寄生飞弹",
    note: "左上角礼盒横幅下方藏有 1 枚蛋，先点散落的鸟蛋，再点下方 7 个空鸟巢放回即可。",
    rewardImage: "/images/tools/dst/events/finders-feast-2026/skins/day3-skin.png",
    targets: [
      { x: 6.2, y: 22.6, label: "左上鸟巢" },
      { x: 23.4, y: 77.1, label: "左下鸟巢" },
      { x: 36.0, y: 16.5, label: "上中鸟巢" },
      { x: 39.8, y: 38.1, label: "中左鸟巢" },
      { x: 69.6, y: 68.7, label: "右下鸟巢" },
      { x: 73.2, y: 29.2, label: "右上鸟巢" },
      { x: 74.0, y: 52.3, label: "中右鸟巢" },
    ],
  },
  {
    day: 4,
    dateLabel: "12月4日",
    status: "unlocked",
    target: "把 9 只探头的兔子点回洞里",
    reward: "节日毛刷",
    note: "有 2 只兔子躲在雪松树干旁，点齐全部 9 只后去左上角礼盒领取。",
    rewardImage: "/images/tools/dst/events/finders-feast-2026/skins/day4-skin.png",
    targets: [
      { x: 14.4, y: 56.1 },
      { x: 15.9, y: 21.6 },
      { x: 16.6, y: 28.7 },
      { x: 33.6, y: 45.4 },
      { x: 35.8, y: 36.9 },
      { x: 49.3, y: 63.1 },
      { x: 52.3, y: 24.6 },
      { x: 71.2, y: 57.7 },
      { x: 88.7, y: 46.5 },
    ],
  },
  {
    day: 5,
    dateLabel: "12月5日",
    status: "unlocked",
    target: "5 栋姜饼屋，每栋敲门 3 下",
    reward: "600 科雷点数",
    note: "全部 5 栋姜饼屋都集中在地图左上雪原，每栋屋门需连续点满 3 次触发反馈。",
    rewardImage: "/images/tools/dst/events/finders-feast-2026/skins/day5-skin.png",
    targets: [
      { x: 2.7, y: 30.6 },
      { x: 7.7, y: 26.8 },
      { x: 19.5, y: 25.9 },
      { x: 24.4, y: 23.0 },
      { x: 27.7, y: 32.3 },
    ],
  },
  {
    day: 6,
    dateLabel: "12月6日",
    status: "unlocked",
    target: "先点右侧秋林矿镐（94%, 42%），再挖 12 块金矿",
    reward: "拐杖糖营火",
    note: "必须先点地图右侧秋林空地上的红色标注矿镐拿在手里，再逐一敲击 12 块带金色矿脉的岩石。",
    rewardImage: "/images/tools/dst/events/finders-feast-2026/skins/day6-skin.png",
    targets: [
      { x: 94.0, y: 42.0, label: "先拿矿镐", kind: "tool" },
      { x: 11.5, y: 84.4 },
      { x: 20.3, y: 20.0 },
      { x: 21.5, y: 41.4 },
      { x: 23.5, y: 42.4 },
      { x: 39.5, y: 84.8 },
      { x: 57.5, y: 27.4 },
      { x: 73.5, y: 61.4 },
      { x: 75.5, y: 32.4 },
      { x: 75.5, y: 64.4 },
      { x: 77.0, y: 63.4 },
      { x: 92.1, y: 72.4 },
      { x: 94.5, y: 35.4 },
    ],
  },
  {
    day: 7,
    dateLabel: "12月7日",
    status: "unlocked",
    target: "逐一点开全图 15 根横躺的空心倒木，找出里面的蜘蛛",
    reward: "礼物制图桌",
    note: "蜘蛛随机藏在地图上 15 根横躺倒木中的某一根里，按编号逐一点击查看即可触发领奖。",
    rewardImage: "/images/tools/dst/events/finders-feast-2026/skins/day7-skin.png",
    targets: [
      { x: 11.0, y: 93.2 },
      { x: 12.0, y: 63.2 },
      { x: 16.7, y: 79.2 },
      { x: 26.0, y: 39.2 },
      { x: 35.0, y: 83.0 },
      { x: 37.0, y: 56.2 },
      { x: 44.0, y: 44.2 },
      { x: 55.0, y: 22.2 },
      { x: 59.0, y: 57.2 },
      { x: 61.0, y: 38.2 },
      { x: 68.0, y: 90.2 },
      { x: 78.0, y: 24.2 },
      { x: 83.0, y: 68.4 },
      { x: 94.0, y: 47.7 },
      { x: 97.0, y: 75.2 },
    ],
  },
];

function buildMonthQuests(): DayQuest[] {
  const locked: DayQuest[] = [];
  for (let d = 8; d <= EVENT_CONFIG.totalDays; d++) {
    locked.push({
      day: d,
      dateLabel: `12月${d}日`,
      status: "locked",
      target: "等待官方解锁",
      reward: "待公布",
      note: `12 月 ${d} 日官方解锁后，这里会第一时间更新点位与交互地图。`,
      rewardImage: null,
      targets: [],
    });
  }
  return [...UNLOCKED_DAYS, ...locked];
}

export const DAY_QUESTS: DayQuest[] = buildMonthQuests();

export const KLEI_LINKS: KleiLink[] = [
  { id: "feast", title: "寻宝盛宴活动页", tag: "每日主线", url: "https://findersfeast.klei.com/" },
  { id: "transactions", title: "科雷官方领奖记录", tag: "记录", url: "https://accounts.klei.com/account/transactions" },
  { id: "rewards", title: "科雷点数兑换皮肤", tag: "兑换中心", url: "https://accounts.klei.com/account/rewards" },
  { id: "newhome", title: "祝贺新家点数礼链", tag: "点数", url: "https://accounts.klei.com/link/CongratsNewhome" },
  { id: "anniv", title: "周年隐藏点数礼链", tag: "点数", url: "https://accounts.klei.com/link/4e19872e-5277-9ed6-6527-63901d70d90b" },
  { id: "points", title: "gimmepointsplz 补给链", tag: "点数", url: "https://accounts.klei.com/link/gimmepointsplz" },
  { id: "spool", title: "gimmesomespool 线轴链", tag: "线轴", url: "https://accounts.klei.com/link/gimmesomespool" },
  { id: "oni", title: "缺氧 2026 更新联动点数", tag: "联动", url: "https://accounts.klei.com/link/OxygenNotIncludedFreeUpdate2026" },
];
