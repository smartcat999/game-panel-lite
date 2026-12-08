import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "饥荒联机版 · 3D 折纸皮影活动编年史 | GamePanel Cloud",
  description:
    "饥荒联机版（Don't Starve Together）3D 折纸皮影剧场与官方季节活动时间线：18 位全角色互动舞台、四季火堆与 BGM、冬日寻宝盛宴实时攻略与一键联机开服。",
  keywords: [
    "饥荒联机版",
    "Don't Starve Together",
    "冬日寻宝盛宴",
    "Finder's Feast",
    "饥荒开服",
    "科雷活动攻略",
    "GamePanel Cloud",
  ],
  openGraph: {
    title: "饥荒联机版 · 3D 折纸皮影活动编年史",
    description:
      "18 位联机版角色 3D 交互皮影剧场、官方季节活动时间线与冬日寻宝盛宴全图点位雷达。",
    type: "website",
    images: [
      {
        url: "/images/tools/dst/events/finders-feast-2026/hero-scene.jpg",
        width: 1280,
        height: 720,
        alt: "饥荒联机版冬日寻宝盛宴 3D 活动专区",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "饥荒联机版 · 3D 折纸皮影活动编年史",
    description:
      "18 位联机版角色 3D 交互皮影剧场、官方季节活动时间线与冬日寻宝盛宴全图点位雷达。",
    images: ["/images/tools/dst/events/finders-feast-2026/hero-scene.jpg"],
  },
};

export default function DstHubLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
