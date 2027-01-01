"use client";

import MillHistoryPage from "@/app/mill/history/page";
import { MillShopReport } from "@/components/MillShopReport";
import { Tabs } from "@/components/Tabs";

export default function TandoorHistory() {
  return (
    <Tabs
      tabs={[
        { id: "issues", label: "Issue History", content: <MillHistoryPage /> },
        { id: "times", label: "How Many Times", content: <MillShopReport startWith="shop" /> },
      ]}
    />
  );
}
