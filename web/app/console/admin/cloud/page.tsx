"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Skeleton } from "../../../components/console/ui";

export default function AdminCloudRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/console/admin/settings?tab=cloud");
  }, [router]);

  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-44" />
      <Skeleton className="h-64 w-full rounded-2xl" />
    </div>
  );
}
