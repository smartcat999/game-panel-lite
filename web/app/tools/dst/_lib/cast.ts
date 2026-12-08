export interface DstSurvivorDef {
  id: string;
  name: string;
  sprite: string;
  variants?: string[];
  height: number;
  loreTap: string;
  stokesFire?: boolean;
  fearlessOfDark?: boolean;
}

/**
 * Complete 18-character official Don't Starve Together playable survivor roster.
 */
export const DST_SURVIVOR_CATALOG: DstSurvivorDef[] = [
  {
    id: "wilson",
    name: "威尔逊",
    sprite: "/images/tools/dst/cast/wilson-merrymaker-in-game.png",
    variants: [
      "/images/tools/dst/cast/wilson-merrymaker-in-game.png",
      "/images/tools/dst/cast/wilson-original-in-game.png",
      "/images/tools/dst/cast/wilson-snowfallen-in-game.png",
    ],
    height: 2.65,
    loreTap: "威尔逊 · 双击可切换官方皮肤",
  },
  {
    id: "willow",
    name: "薇洛",
    sprite: "/images/tools/dst/cast/willow-snowfallen-in-game.png",
    variants: [
      "/images/tools/dst/cast/willow-snowfallen-in-game.png",
      "/images/tools/dst/cast/willow-original-in-game.png",
      "/images/tools/dst/cast/willow-merrymaker-in-game.png",
    ],
    height: 2.48,
    loreTap: "纵火狂薇洛 · 拖近篝火可让火焰旺燃",
    stokesFire: true,
  },
  {
    id: "wolfgang",
    name: "沃尔夫冈",
    sprite: "/images/tools/dst/cast/wolfgang-original-in-game.png",
    height: 2.68,
    loreTap: "大力士沃尔夫冈 · 吃饱就所向披靡",
  },
  {
    id: "wendy",
    name: "温蒂",
    sprite: "/images/tools/dst/cast/wendy-original-in-game.png",
    variants: [
      "/images/tools/dst/cast/wendy-original-in-game.png",
      "/images/tools/dst/cast/wendy-snowfallen-in-game.png",
    ],
    height: 2.45,
    loreTap: "温蒂 · 无惧黑夜，阿比盖尔寸步不离",
    fearlessOfDark: true,
  },
  {
    id: "wx78",
    name: "WX-78",
    sprite: "/images/tools/dst/cast/wx-78-original-in-game.png",
    height: 2.55,
    loreTap: "WX-78 · 电路过载迸发蓝金电弧",
  },
  {
    id: "wickerbottom",
    name: "薇克巴顿",
    sprite: "/images/tools/dst/cast/wickerbottom-original-in-game.png",
    height: 2.58,
    loreTap: "薇克巴顿 · 翻开《世界鸟类图鉴》",
  },
  {
    id: "woodie",
    name: "伍迪",
    sprite: "/images/tools/dst/cast/woodie-original-in-game.png",
    height: 2.62,
    loreTap: "伍迪 · 紧握露西斧，满月小心月岛诅咒",
  },
  {
    id: "wes",
    name: "韦斯",
    sprite: "/images/tools/dst/cast/wes-original-in-game.png",
    height: 2.5,
    loreTap: "韦斯 · 默剧演员一言不发，只比划着空气墙",
  },
  {
    id: "maxwell",
    name: "麦斯威尔",
    sprite: "/images/tools/dst/cast/maxwell-original-in-game.png",
    height: 2.7,
    loreTap: "麦斯威尔 · 翻开暗影法典共鸣暗影",
    fearlessOfDark: true,
  },
  {
    id: "wigfrid",
    name: "薇格弗德",
    sprite: "/images/tools/dst/cast/wigfrid-original-in-game.png",
    height: 2.56,
    loreTap: "女武神薇格弗德 · 高唱战斗歌剧！",
    fearlessOfDark: true,
  },
  {
    id: "webber",
    name: "韦伯",
    sprite: "/images/tools/dst/cast/webber-original-in-game.png",
    height: 2.25,
    loreTap: "韦伯 · 住在蜘蛛肚子里的小男孩",
    fearlessOfDark: true,
  },
  {
    id: "winona",
    name: "薇诺娜",
    sprite: "/images/tools/dst/cast/winona-original-in-game.png",
    height: 2.56,
    loreTap: "工程师薇诺娜 · 查理的姐姐，黑夜自带一次免伤",
    fearlessOfDark: true,
  },
  {
    id: "warly",
    name: "沃利",
    sprite: "/images/tools/dst/cast/warly-original-in-game.png",
    height: 2.62,
    loreTap: "大厨沃利 · 便携烹饪锅飘出阵阵香气",
  },
  {
    id: "wortox",
    name: "沃托克斯",
    sprite: "/images/tools/dst/cast/wortox-original-in-game.png",
    height: 2.6,
    loreTap: "沃托克斯 · 恶魔小鬼咯咯笑着收集灵魂",
    fearlessOfDark: true,
  },
  {
    id: "wormwood",
    name: "沃姆伍德",
    sprite: "/images/tools/dst/cast/wormwood-original-in-game.png",
    height: 2.55,
    loreTap: "沃姆伍德 · 来自月球的植物朋友，亲近草木",
  },
  {
    id: "wurt",
    name: "沃特",
    sprite: "/images/tools/dst/cast/wurt-original-in-game.png",
    height: 2.28,
    loreTap: "小鱼人沃特 · 嘟囔着要帮鱼人王建沼泽王国！",
  },
  {
    id: "walter",
    name: "沃尔特",
    sprite: "/images/tools/dst/cast/walter-original-in-game.png",
    height: 2.38,
    loreTap: "沃尔特 · 随时准备围着篝火讲鬼故事",
    fearlessOfDark: true,
  },
  {
    id: "wanda",
    name: "旺达",
    sprite: "/images/tools/dst/cast/wanda-original-in-game.png",
    height: 2.58,
    loreTap: "钟表匠旺达 · 拨动不老表操控时间裂缝",
    fearlessOfDark: true,
  },
];

export const SURVIVOR_MAP: Record<string, DstSurvivorDef> = Object.fromEntries(
  DST_SURVIVOR_CATALOG.map((s) => [s.id, s])
);
