import { redirect } from "next/navigation";

/** Shop Quotas is a tab on the Quotas page now; old bookmarks still work. */
export default function ShopQuotasPage() {
  redirect("/supervisor/quotas");
}
