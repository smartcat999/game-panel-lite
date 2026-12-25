"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Skeleton } from "../../../components/console/ui";

export default function AdminAuditsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    sp.set("tab", "audits");
    router.replace(`/console/admin/observability?${sp.toString()}`);
  }, [router]);

  return <Skeleton className="h-72 rounded-[20px]" />;
}
