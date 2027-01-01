"use client";

import { PageHeader } from "@/components/ui";
import { Dashboard } from "@/components/Dashboard";
import { useCan } from "@/components/Permissions";

export default function SupervisorOverview() {
  const allowed = useCan();
  // Surveyor ranking and the detailed reports have their own tabs. Either of
  // the two older chart permissions shows the combined expected-bags chart.

  return (
    <div>
      <PageHeader
        title="Supervisor Overview"
        subtitle="Read-only oversight across every district and zone."
      />
      <Dashboard
        showExpected={allowed("panel.district") || allowed("panel.zone")}
        lockUntilDistrict
        showBags={allowed("panel.bags")}
        showIssuedBags={false}
        showMills={allowed("panel.mills")}
      />
    </div>
  );
}
