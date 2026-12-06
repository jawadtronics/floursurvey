"use client";

import { PageHeader } from "@/components/ui";
import { AdvancesView } from "@/components/AdvancesView";

export default function DfcAdvances() {
  return (
    <div>
      <PageHeader
        title="Expected Advances"
        subtitle="What each mill has declared it will supply, and how much it has actually issued. Enter a mill's day from a sheet or one shop at a time; only a Supervisor can change a line afterwards."
      />
      <AdvancesView canImport />
    </div>
  );
}
