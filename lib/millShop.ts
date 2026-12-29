import type { LedgerRow } from "@/lib/types";

/** A delivery line, plus the shop's phone (the ledger view doesn't carry it). */
export type Delivery = LedgerRow & { shop_phone: string | null };

/** Which side the report is listed by. */
export type Side = "mill" | "shop";

export interface Group {
  id: string;
  name: string;
  /** Shops: the shopkeeper's own name. */
  sub: string | null;
  phone: string | null;
  zone: string | null;
  /** Always the shops' district(s) — the ledger doesn't carry the mill's own. */
  district: string | null;
  /** Delivery lines: two trucks on one day count as two. */
  times: number;
  days: number;
  /** How many different shops (for a mill) or mills (for a shop). */
  partners: number;
  b10: number;
  b15: number;
  b20: number;
  bags: number;
  last: string;
  rows: Delivery[];
}

/** Group deliveries by mill or by shop, most deliveries first. */
export function groupDeliveries(rows: Delivery[], side: Side): Group[] {
  const byId = new Map<string, Delivery[]>();
  for (const r of rows) {
    const id = side === "mill" ? r.flour_mill_id : r.shopkeeper_id;
    const list = byId.get(id);
    if (list) list.push(r);
    else byId.set(id, [r]);
  }
  const sum = (list: Delivery[], k: "disp_10" | "disp_15" | "disp_20" | "disp_total") =>
    list.reduce((a, r) => a + r[k], 0);

  return Array.from(byId, ([id, list]) => {
    const sorted = [...list].sort((a, b) => (a.issued_at < b.issued_at ? 1 : a.issued_at > b.issued_at ? -1 : 0));
    const r = sorted[0];
    const shop = side === "shop";
    return {
      id,
      name: shop ? r.shop_name?.trim() || r.shopkeeper_name : r.mill_name,
      sub: shop ? r.shopkeeper_name : null,
      phone: shop ? r.shop_phone : null,
      zone: shop ? r.zone : null,
      district: Array.from(new Set(list.map((x) => x.district).filter(Boolean))).sort().join(", ") || null,
      times: list.length,
      days: new Set(list.map((x) => x.issue_date)).size,
      partners: new Set(list.map((x) => (shop ? x.flour_mill_id : x.shopkeeper_id))).size,
      b10: sum(list, "disp_10"),
      b15: sum(list, "disp_15"),
      b20: sum(list, "disp_20"),
      bags: sum(list, "disp_total"),
      last: list.reduce((a, x) => (x.issue_date > a ? x.issue_date : a), ""),
      rows: sorted,
    };
  }).sort((a, b) => b.times - a.times || b.bags - a.bags || a.name.localeCompare(b.name));
}
