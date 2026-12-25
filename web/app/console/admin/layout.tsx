"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useConsole } from "../ConsoleProvider";
import { tenantRoute } from "../lib/routes";
import type { PlatformFeatureFlags } from "../lib/types";
import { Card, EmptyState, focusRing, LinkButton, Skeleton } from "../../components/console/ui";

const ADMIN_OBSERVABILITY_PATHS = [
  "/console/admin/observability",
  "/console/admin/alerts",
  "/console/admin/audits",
  "/console/admin/logs",
];

const SECTIONS: Array<{
  href: string;
  label: string;
  liteLabel?: string;
  feature?: keyof PlatformFeatureFlags;
  match?: (pathname: string) => boolean;
}> = [
  {
    href: "/console/admin/nodes",
    label: "节点网络",
    liteLabel: "计算节点",
    match: (p) =>
      p === "/console/admin/nodes" ||
      p.startsWith("/console/admin/nodes/") ||
      p === "/console/admin/gateways" ||
      p.startsWith("/console/admin/gateways/"),
  },
  { href: "/console/admin/registry", label: "镜像站", feature: "registry" },
  { href: "/console/admin/runtimes", label: "应用市场" },
  {
    href: "/console/admin/users",
    label: "用户与组织",
    liteLabel: "用户权限",
    match: (p) =>
      p === "/console/admin/users" ||
      p.startsWith("/console/admin/users/") ||
      p === "/console/admin/tenants" ||
      p.startsWith("/console/admin/tenants/"),
  },
  {
    href: "/console/admin/observability",
    label: "观测中心",
    feature: "alerts",
    match: (p) => ADMIN_OBSERVABILITY_PATHS.some((base) => p === base || p.startsWith(`${base}/`)),
  },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { isAdmin, loading, tenant, capabilities, isLite } = useConsole();
  const pathname = usePathname() || "";
  const visibleSections = SECTIONS.filter((s) => !s.feature || capabilities.features[s.feature]);

  if (!isAdmin && loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-80 rounded-lg" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <Card>
        <EmptyState
          image="/landing/features/console.jpg"
          title="需要平台管理员权限"
          body="这里是平台管理区域，只有平台管理员可以访问。如需权限，请联系管理员为你的账号绑定平台管理员角色。"
          action={
            <LinkButton href={tenantRoute(tenant)} variant="primary">
              返回控制台
            </LinkButton>
          }
        />
      </Card>
    );
  }

  return (
    <div>
      <nav aria-label="平台管理" className="mb-6 border-b border-[#E3E6F2] overflow-x-auto lg:hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="-mb-px flex flex-nowrap items-center gap-5">
          {visibleSections.map((s) => {
            const active = s.match ? s.match(pathname) : pathname === s.href || pathname.startsWith(`${s.href}/`);
            return (
              <Link
                key={s.href}
                href={s.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex shrink-0 items-center whitespace-nowrap border-b-2 pb-2.5 pt-1 text-[13px] transition-colors ${
                  active
                    ? "border-[#2B3AE8] font-semibold text-[#14161F]"
                    : "border-transparent font-medium text-[#5B6075] hover:text-[#14161F]"
                } ${focusRing}`}
              >
                {isLite && s.liteLabel ? s.liteLabel : s.label}
              </Link>
            );
          })}
        </div>
      </nav>
      {children}
    </div>
  );
}
