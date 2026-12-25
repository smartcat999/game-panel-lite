"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Skeleton } from "../../../components/console/ui";

export default function AdminAlertsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("tab") === "rules") {
      sp.delete("tab");
    }
    const qs = sp.toString();
    router.replace(
      qs ? `/console/admin/observability?${qs}` : "/console/admin/observability",
    );
  }, [router]);

  return <Skeleton className="h-72 rounded-[20px]" />;
}
