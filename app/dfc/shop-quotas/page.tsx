"use client";

import { ShopQuotas } from "@/components/ShopQuotas";
import { useCan } from "@/components/Permissions";

export default function ShopQuotasPage() {
  const allowed = useCan();
  return <ShopQuotas canEdit={allowed("shopquotas.edit")} />;
}
