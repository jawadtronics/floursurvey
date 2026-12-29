import type { BarGroup } from "@/components/BarChart";
import { NO_ZONE, type DashFilters } from "@/lib/filters";
import type { AdvanceRow } from "@/lib/types";

/** What each bar on the expected-bags chart stands for. */
export type Level = "division" | "district" | "zone" | "mill" | "shop";

/** The next level down from what is currently chosen. */
export function levelFor(f: DashFilters, hasDivisions: boolean): Level {
  if (f.mill !== "all") return "shop";
  if (f.zone !== "all") return "mill";
  if (f.district !== "all") return "zone";
  if (f.division !== "all" || !hasDivisions) return "district";
  return "division";
}

const add = (g: Record<string, number>, r: AdvanceRow) => {
  g["10"] += r.bags_10;
  g["15"] += r.bags_15;
  g["20"] += r.bags_20;
};
const sum = (v: Record<string, number>) => v["10"] + v["15"] + v["20"];

/**
 * Expected bags per bar, biggest first. `always` lists names that get a place
 * even with nothing expected, so a zone left out today is visible as empty.
 */
export function groupExpected(
  rows: AdvanceRow[],
  nameOf: (r: AdvanceRow) => string,
  always: string[] = []
): BarGroup[] {
  const map = new Map<string, BarGroup>();
  const get = (name: string) => {
    let g = map.get(name);
    if (!g) map.set(name, (g = { name, values: { "10": 0, "15": 0, "20": 0 } }));
    return g;
  };
  always.forEach(get);
  for (const r of rows) add(get(nameOf(r)).values, r);
  return Array.from(map.values()).sort(
    (a, b) => sum(b.values) - sum(a.values) || a.name.localeCompare(b.name, undefined, { numeric: true })
  );
}

export interface ExpectedShop {
  id: string;
  row: AdvanceRow;
  values: Record<string, number>;
  total: number;
}

/** One line per shopkeeper, their bags added up over the chosen dates. */
export function expectedShops(rows: AdvanceRow[]): ExpectedShop[] {
  const map = new Map<string, ExpectedShop>();
  for (const r of rows) {
    let s = map.get(r.shopkeeper_id);
    if (!s) map.set(r.shopkeeper_id, (s = { id: r.shopkeeper_id, row: r, values: { "10": 0, "15": 0, "20": 0 }, total: 0 }));
    add(s.values, r);
    s.total = sum(s.values);
  }
  return Array.from(map.values()).sort(
    (a, b) => b.total - a.total || shopName(a.row).localeCompare(shopName(b.row))
  );
}

export const shopName = (r: AdvanceRow) => r.shop_name?.trim() || r.shopkeeper_name;
export const zoneName = (r: { zone: string | null }) => r.zone ?? NO_ZONE;
