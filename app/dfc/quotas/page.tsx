"use client";

import { MillQuotas } from "@/components/MillQuotas";
import { useCan } from "@/components/Permissions";

export default function QuotasPage() {
  const allowed = useCan();
  return <MillQuotas canEdit={allowed("quotas.edit")} />;
}
