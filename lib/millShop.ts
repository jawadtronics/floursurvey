import type { GiverRole } from "@/lib/shopCategory";
import type { ShopCategory } from "@/lib/types";

/** What get_advance_report / public_link_report send: lines point into the two lists by position. */
export interface ReportData {
  givers: { id: string; name: string; role: GiverRole }[];
  shops: {
    id: string; name: string; shop: string | null; phone: string | null;
    zone: string | null; district: string | null; category: ShopCategory;
  }[];
  /** date, giver, shop, expected 10/15/20, issued 10/15/20, trucks, surveyed, truck numbers */
  lines: [string, number, number, number, number, number, number, number, number, number, 0 | 1, string | null][];
}

/** One day, one giver, one shop: what was expected beside what was issued. */
export interface Entry {
  date: string;
  giver: ReportData["givers"][number];
  shop: ReportData["shops"][number];
  e10: number; e15: number; e20: number; expected: number;
  i10: number; i15: number; i20: number; issued: number;
  trucks: number;
  truckNames: string | null;
  surveyed: boolean;
}

export function readReport(d: ReportData): Entry[] {
  return d.lines.map(([date, g, s, e10, e15, e20, i10, i15, i20, trucks, sv, truckNames]) => ({
    date, giver: d.givers[g], shop: d.shops[s],
    e10, e15, e20, expected: e10 + e15 + e20,
    i10, i15, i20, issued: i10 + i15 + i20,
    trucks, truckNames, surveyed: sv === 1,
  }));
}

/** Which side the report is listed by. A "mill" here may be a Tandoor Adder. */
export type Side = "mill" | "shop";

export interface Group {
  id: string;
  name: string;
  /** Shops: the shopkeeper's own name. */
  sub: string | null;
  phone: string | null;
  zone: string | null;
  /** Always the shops' district(s). */
  district: string | null;
  category: ShopCategory | null;
  role: GiverRole | null;
  /** How many expected advances: one per giver, shop and day. */
  times: number;
  /** How many deliveries: two trucks on one day count as two. */
  issuedTimes: number;
  /** How many different shops (for a mill) or mills (for a shop). */
  partners: number;
  expected: number;
  issued: number;
  last: string;
  rows: Entry[];
}

/** Group entries by who gave the flour or by shop, most expected advances first. */
export function groupEntries(rows: Entry[], side: Side): Group[] {
  const byId = new Map<string, Entry[]>();
  for (const r of rows) {
    const id = side === "mill" ? r.giver.id : r.shop.id;
    const list = byId.get(id);
    if (list) list.push(r);
    else byId.set(id, [r]);
  }
  return Array.from(byId, ([id, list]) => {
    const { giver, shop: s } = list[0];
    const shop = side === "shop";
    return {
      id,
      name: shop ? s.shop?.trim() || s.name : giver.name,
      sub: shop ? s.name : null,
      phone: shop ? s.phone : null,
      zone: shop ? s.zone : null,
      district: Array.from(new Set(list.map((x) => x.shop.district).filter(Boolean))).sort().join(", ") || null,
      category: shop ? s.category : null,
      role: shop ? null : giver.role,
      times: list.filter((x) => x.expected > 0).length,
      issuedTimes: list.reduce((a, x) => a + x.trucks, 0),
      partners: new Set(list.map((x) => (shop ? x.giver.id : x.shop.id))).size,
      expected: list.reduce((a, x) => a + x.expected, 0),
      issued: list.reduce((a, x) => a + x.issued, 0),
      last: list.reduce((a, x) => (x.date > a ? x.date : a), ""),
      rows: [...list].sort((a, b) => b.date.localeCompare(a.date)),
    };
  }).sort((a, b) => b.times - a.times || b.expected - a.expected || a.name.localeCompare(b.name));
}
