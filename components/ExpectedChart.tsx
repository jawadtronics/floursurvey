"use client";

import type { ReactNode } from "react";
import { RevealCard } from "@/components/charts";
import { GroupedBarChart } from "@/components/BarChart";
import { EmptyState, Td, Th, TableWrap } from "@/components/ui";
import type { DivisionLookup } from "@/lib/divisions";
import { expectedShops, groupExpected, levelFor, shopName, zoneName } from "@/lib/expected";
import { NO_ZONE, type DashFilters } from "@/lib/filters";
import type { AdvanceRow } from "@/lib/types";

const SIZES = [
  { key: "10", label: "10 kg", color: "#10b981" },
  { key: "15", label: "15 kg", color: "#f59e0b" },
  { key: "20", label: "20 kg", color: "#6366f1" },
];

const NEXT = {
  division: { bars: "Division", hint: "Click a division to see its districts" },
  district: { bars: "District", hint: "Click a district to see its zones" },
  zone: { bars: "Zone", hint: "Click a zone to see the mills supplying it. Under each zone: shops expecting flour / all shops, click to map them" },
  mill: { bars: "Flour mill", hint: "Click a mill to see its shopkeepers" },
} as const;

/**
 * The one expected-bags chart: total → divisions → districts → zones → mills
 * → the mill's shopkeepers. It has no selection of its own; clicking a bar
 * sets the dashboard's filters, so every chart on the page moves together.
 */
export function ExpectedChart({
  rows,
  f,
  set,
  divs,
  hasDivisions,
  singleDistrict,
  districts,
  zones,
  zoneSub,
}: {
  /** Expected advances, already filtered by the dashboard. */
  rows: AdvanceRow[];
  f: DashFilters;
  set: (patch: Partial<DashFilters>) => void;
  divs: DivisionLookup;
  hasDivisions: boolean;
  /** This person only covers one district, so there is nothing above it. */
  singleDistrict: boolean;
  /** Every district in the current selection, with or without bags. */
  districts: string[];
  /** Every zone in the chosen district, with or without bags. */
  zones: string[];
  zoneSub: (zone: string) => ReactNode;
}) {
  const level = levelFor(f, hasDivisions);

  const totals = { "10": 0, "15": 0, "20": 0 } as Record<string, number>;
  for (const r of rows) {
    totals["10"] += r.bags_10;
    totals["15"] += r.bags_15;
    totals["20"] += r.bags_20;
  }
  const total = totals["10"] + totals["15"] + totals["20"];
  // A size nobody is expecting would only be an empty column in every group.
  const sizes = SIZES.filter((s) => totals[s.key] > 0);

  const back =
    f.mill !== "all" ? { patch: { mill: "all" } }
    : f.zone !== "all" ? { patch: { zone: "all" } }
    : f.district !== "all" && !singleDistrict ? { patch: { district: "all" } }
    : f.division !== "all" ? { patch: { division: "all" } }
    : null;

  const trail = [f.division, f.district, f.zone, f.mill].filter((x) => x !== "all");

  const groups =
    level === "division" ? groupExpected(rows, (r) => divs.of(r.district), divs.options(districts))
    : level === "district" ? groupExpected(rows, (r) => r.district ?? "—", districts)
    : level === "zone" ? groupExpected(rows, zoneName, zones)
    : level === "mill" ? groupExpected(rows, (r) => r.mill_name)
    : [];

  const open = (name: string) => {
    if (level === "division") set({ division: name });
    else if (level === "district") set({ district: name });
    else if (level === "zone") set({ zone: name });
    else set({ mill: name });
  };

  return (
    <RevealCard delay={40}>
      <div className="mb-4 flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h3 className="font-semibold text-gray-900">
            Expected Bags{level !== "shop" && <span className="font-normal text-gray-500"> by {NEXT[level].bars.toLowerCase()}</span>}
          </h3>
          <p className="mt-0.5 break-words text-sm text-gray-500">
            {trail.length ? trail.join(" › ") : districts.length > 1 ? "All districts combined" : districts[0] ?? ""}
          </p>
          {back && (
            <button
              type="button"
              onClick={() => set(back.patch)}
              className="mt-1 text-sm font-medium text-emerald-700 hover:underline"
            >
              ← Back
            </button>
          )}
        </div>
        <div className="ml-auto text-right">
          <div className="text-xs text-gray-500">Total expected bags</div>
          <div className="text-2xl font-bold tabular-nums text-gray-900">{total.toLocaleString()}</div>
          {sizes.length > 0 && (
            <div className="text-xs text-gray-500">
              {sizes.map((s) => `${s.label}: ${totals[s.key].toLocaleString()}`).join(" · ")}
            </div>
          )}
        </div>
      </div>

      {total === 0 ? (
        <EmptyState>No bags are expected for this selection. Try another date or filter.</EmptyState>
      ) : level === "shop" ? (
        <MillShops rows={rows} sizes={sizes} totals={totals} total={total} />
      ) : (
        <GroupedBarChart
          key={level + trail.join()}
          groups={groups}
          series={sizes}
          xLabel={NEXT[level].bars}
          height={240}
          onPick={open}
          renderSubLabel={level === "zone" ? (z) => (z === NO_ZONE ? null : zoneSub(z)) : undefined}
          hint={NEXT[level].hint}
        />
      )}
    </RevealCard>
  );
}

/** Every shopkeeper one mill is expected to supply. */
function MillShops({
  rows,
  sizes,
  totals,
  total,
}: {
  rows: AdvanceRow[];
  sizes: { key: string; label: string }[];
  totals: Record<string, number>;
  total: number;
}) {
  const shops = expectedShops(rows);
  return (
    <div>
      <p className="mb-2 text-sm text-gray-600">
        {shops.length.toLocaleString()} shopkeeper{shops.length === 1 ? "" : "s"}
      </p>
      <div className="max-h-[28rem] overflow-auto rounded-lg border border-gray-200">
        <TableWrap>
          <thead><tr>
            <Th>Shopkeeper</Th><Th>Address</Th><Th>Phone</Th><Th>Zone</Th>
            {sizes.map((s) => <Th key={s.key} className="text-right">{s.label}</Th>)}
            {sizes.length > 1 && <Th className="text-right">Total</Th>}
          </tr></thead>
          <tbody>
            {shops.map((s) => (
              <tr key={s.id}>
                <Td className="font-medium">
                  {shopName(s.row)}
                  {shopName(s.row) !== s.row.shopkeeper_name && (
                    <span className="block text-xs font-normal text-gray-400">{s.row.shopkeeper_name}</span>
                  )}
                </Td>
                <Td className="text-gray-600">
                  <span className="block min-w-48 max-w-xs whitespace-normal">{s.row.shop_address?.trim() || "—"}</span>
                </Td>
                <Td className="whitespace-nowrap">
                  {s.row.phone ? <a href={`tel:${s.row.phone}`} className="text-blue-600 hover:underline">{s.row.phone}</a> : "—"}
                </Td>
                <Td>{zoneName(s.row)}</Td>
                {sizes.map((z) => <Td key={z.key} className="text-right tabular-nums">{s.values[z.key].toLocaleString()}</Td>)}
                {sizes.length > 1 && <Td className="text-right font-semibold tabular-nums">{s.total.toLocaleString()}</Td>}
              </tr>
            ))}
            <tr className="bg-gray-50 font-semibold">
              <Td>Total</Td><Td /><Td /><Td />
              {sizes.map((z) => <Td key={z.key} className="text-right tabular-nums">{totals[z.key].toLocaleString()}</Td>)}
              {sizes.length > 1 && <Td className="text-right tabular-nums">{total.toLocaleString()}</Td>}
            </tr>
          </tbody>
        </TableWrap>
      </div>
    </div>
  );
}
