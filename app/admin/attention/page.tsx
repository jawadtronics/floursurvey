"use client";

import { NeedsAttention } from "@/components/NeedsAttention";

export default function AdminAttentionPage() {
  return (
    <NeedsAttention
      allowedRoles={["dfc", "supervisor", "super_admin", "flour_mill", "shopkeeper", "survey", "visitor"]}
    />
  );
}
