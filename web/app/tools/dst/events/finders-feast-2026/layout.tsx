import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "冬日寻宝盛宴（Finder's Feast）全图交互点位攻略 · 饥荒联机版",
  description:
    "2026 饥荒联机版冬日寻宝盛宴（findersfeast.klei.com）每日解谜与实景全图交互点位雷达：D1-D7 精准坐标、科雷官方领奖记录直达与 PC 端按日高亮油猴脚本。",
  keywords: [
    "冬日寻宝盛宴",
    "Finder's Feast",
    "findersfeast.klei.com",
    "饥荒联机版活动攻略",
    "礼物制图桌",
    "拐杖糖营火",
    "饥荒免费皮肤",
  ],
  openGraph: {
    title: "冬日寻宝盛宴 · 饥荒联机版全图交互点位攻略",
    description:
      "覆盖 D1–D7 实景全岛缩放点位图、按日精准定位油猴脚本与科雷官方领奖记录直达。",
    type: "website",
    images: [
      {
        url: "/images/tools/dst/events/finders-feast-2026/full-map.jpg",
        width: 2000,
        height: 2000,
        alt: "饥荒联机版冬日寻宝盛宴完整实景地图",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "冬日寻宝盛宴 · 饥荒联机版全图交互点位攻略",
    description:
      "覆盖 D1–D7 实景全岛缩放点位图、按日精准定位油猴脚本与科雷官方领奖记录直达。",
    images: ["/images/tools/dst/events/finders-feast-2026/full-map.jpg"],
  },
};

export default function FindersFeastLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
