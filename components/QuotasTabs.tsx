"use client";

import { MillQuotas } from "@/components/MillQuotas";
import { useCan } from "@/components/Permissions";
import { ShopQuotas } from "@/components/ShopQuotas";
import { Tabs, type Tab } from "@/components/Tabs";

/**
 * The Quotas page: Mill Quotas and Shop Quotas as tabs. Each tab follows its
 * own permission, so someone may see only one.
 */
export function QuotasTabs({ canEdit = false }: { canEdit?: boolean }) {
  const allowed = useCan();
  const tabs = [
    allowed("page.quotas") && {
      id: "mills",
      label: "Mill Quotas",
      content: <MillQuotas canEdit={canEdit && allowed("quotas.edit")} />,
    },
    allowed("page.shopquotas") && {
      id: "shops",
      label: "Shop Quotas",
      content: <ShopQuotas canEdit={canEdit && allowed("shopquotas.edit")} />,
    },
  ].filter(Boolean) as Tab[];
  return <Tabs tabs={tabs} />;
}
