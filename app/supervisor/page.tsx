"use client";

import { PageHeader } from "@/components/ui";
import { Tabs } from "@/components/Tabs";
import { Dashboard } from "@/components/Dashboard";
import { LedgerReport, MissedSurveysReport } from "@/components/reports";
import { useCan } from "@/components/Permissions";
import type { AnalyticsKind } from "@/components/analytics";

export default function SupervisorOverview() {
  const allowed = useCan();
  const show = (["district", "zone", "surveyor"] as AnalyticsKind[]).filter((k) =>
    allowed(`panel.${k}`),
  );
  const tabs = [
    allowed("panel.ledger") && {
      id: "ledger",
      label: "All Deliveries",
      content: <LedgerReport canDispute={allowed("disputes.manage")} />,
    },
    allowed("panel.missed") && {
      id: "missed",
      label: "Missed Surveys",
      content: <MissedSurveysReport />,
    },
  ].filter(Boolean) as { id: string; label: string; content: React.ReactNode }[];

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

      {tabs.length > 0 && (
        <>
          <h2 className="mb-3 text-lg font-semibold text-gray-900">Detailed reports</h2>
          <Tabs tabs={tabs} />
        </>
      )}
    </div>
  );
}
