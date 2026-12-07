"use client";

import { PageHeader } from "@/components/ui";
import { AdvancesView } from "@/components/AdvancesView";
import { useCan } from "@/components/Permissions";

export default function SupervisorAdvances() {
  const allowed = useCan();
  return (
    <div>
      <PageHeader
        title="Expected Advances"
        subtitle="Add shopkeepers, change expected quotas, or remove entries from a mill's advance."
      />
      <AdvancesView canEdit={allowed("advances.edit")} />
    </div>
  );
}
