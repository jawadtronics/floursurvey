"use client";

import { PageHeader } from "@/components/ui";
import { Tabs } from "@/components/Tabs";
import { LedgerReport, MissedSurveysReport } from "@/components/reports";
import { MillShopReport } from "@/components/MillShopReport";
import { useCan } from "@/components/Permissions";

export default function DfcHistory() {
  const allowed = useCan();
  return (
    <div>
      <PageHeader
        title="View History"
        subtitle="Every delivery in your district — dispatched vs surveyed, with disputes."
      />
      <Tabs
        tabs={[
          {
            id: "ledger",
            label: "All Deliveries",
            content: <LedgerReport canDispute={allowed("disputes.manage")} />,
          },
          { id: "mill-shop", label: "Mills & Shopkeepers", content: <MillShopReport /> },
          {
            id: "missed",
            label: "Missed Surveys",
            content: <MissedSurveysReport canFill={allowed("surveys.fill")} />,
          },
        ]}
      />
    </div>
  );
}
