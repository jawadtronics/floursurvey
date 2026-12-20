"use client";

import { PageHeader } from "@/components/ui";
import { Tabs } from "@/components/Tabs";
import { LedgerReport, MissedSurveysReport } from "@/components/reports";
import { useCan } from "@/components/Permissions";

export default function SupervisorReports() {
  const allowed = useCan();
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
      <PageHeader title="Reports" subtitle="Every delivery and every missed survey, in detail." />
      <Tabs tabs={tabs} />
    </div>
  );
}
