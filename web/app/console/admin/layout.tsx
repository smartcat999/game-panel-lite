"use client";

import type { ReactNode } from "react";
import { useConsole } from "../ConsoleProvider";
import { tenantRoute } from "../lib/routes";
import { Card, EmptyState, LinkButton, Skeleton } from "../../components/console/ui";
import { useWebI18n } from "../../lib/i18n";

export default function AdminLayout({ children }: { children: ReactNode }) {
  const { isAdmin, loading, tenant } = useConsole();
  const { t } = useWebI18n();

  if (!isAdmin && loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-80 max-w-full rounded-lg" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <Card>
        <EmptyState
          image="/landing/features/console.jpg"
          title={t("需要平台管理员权限")}
          body={t("这里是平台管理区域，只有平台管理员可以访问。如需权限，请联系管理员为你的账号绑定平台管理员角色。")}
          action={
            <LinkButton href={tenantRoute(tenant)} variant="primary">
              {t("返回控制台")}
            </LinkButton>
          }
        />
      </Card>
    );
  }

  return <div>{children}</div>;
}
