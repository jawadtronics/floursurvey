import type { Role, ShopCategory } from "@/lib/types";

export const SHOP_CATEGORIES: ShopCategory[] = ["normal", "tandoor", "dealer"];

export const CATEGORY_LABEL: Record<ShopCategory, string> = {
  normal: "Normal Shopkeeper",
  tandoor: "Tandoor",
  dealer: "Dealer",
};

/** Label for a shop row; a shop with nothing recorded is a normal one. */
export function categoryLabel(c: string | null | undefined): string {
  return CATEGORY_LABEL[(c ?? "normal") as ShopCategory] ?? CATEGORY_LABEL.normal;
}

/** Label for a user of any role: only shopkeepers have a category. */
export function userCategory(u: { role: Role; shop_category?: string | null }): string {
  return u.role === "shopkeeper" ? categoryLabel(u.shop_category) : "—";
}

export const matchesCategory = (filter: string, c: string | null | undefined) =>
  filter === "all" || (c ?? "normal") === filter;

/** Reads a spreadsheet cell. Blank means normal; null means not recognised. */
export function parseCategory(cell: string | undefined): ShopCategory | null {
  const v = (cell ?? "").trim().toLowerCase();
  if (v === "" || v === "normal" || v === "normal shopkeeper" || v === "shopkeeper") return "normal";
  if (v === "tandoor" || v === "dealer") return v;
  return null;
}

/** Who can put flour into the system: a flour mill or a Tandoor Adder. */
export type GiverRole = "flour_mill" | "tandoor_adder";
export const giverLabel = (r: string | null | undefined) => (r === "tandoor_adder" ? "Tandoor Adder" : "Flour Mill");
export const matchesGiver = (filter: string, r: string | null | undefined) =>
  filter === "all" || (r ?? "flour_mill") === filter;
