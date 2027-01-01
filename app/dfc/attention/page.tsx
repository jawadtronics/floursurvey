"use client";

import { NeedsAttention } from "@/components/NeedsAttention";

export default function DfcAttentionPage() {
  return <NeedsAttention allowedRoles={["flour_mill", "tandoor_adder", "shopkeeper", "survey", "visitor"]} lockDistrict />;
}
