"use client";

import { PageHeader } from "@/components/ui";
import { Dashboard } from "@/components/Dashboard";
import { useCan } from "@/components/Permissions";
import type { AnalyticsKind } from "@/components/analytics";

export default function SupervisorOverview() {
  const allowed = useCan();
  // Surveyor ranking and the detailed reports have their own tabs now.
  const show = (["district", "zone"] as AnalyticsKind[]).filter((k) =>
    allowed(`panel.${k}`),
  );

  return (
    <div>
      <PageHeader
        title="Supervisor Overview"
        subtitle="Read-only oversight across every district and zone."
      />
      <Dashboard
        show={show}
        showBags={allowed("panel.bags")}
        showMills={allowed("panel.mills")}
      />
    </div>
  );
}
