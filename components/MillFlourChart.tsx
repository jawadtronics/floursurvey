"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card, EmptyState, Spinner } from "@/components/ui";
import { GroupedBarChart, type BarGroup } from "@/components/BarChart";
import type { DashFilters, DistrictTest } from "@/lib/filters";
import type { AdvanceRow } from "@/lib/types";

interface MillTotal {
  mill_id: string;
  mill_name: string;
  district: string | null;
  required_flour: number;
}

const SERIES = [
  { key: "required", label: "Required Flour", color: "#94a3b8" },
  { key: "expected", label: "Expected Advance", color: "#10b981" },
];

/**
 * Required Flour vs Expected Advances By Mills, per mill, in kg — the same figures as
 * the Mill Quotas page, summed across the dashboard's date window. Required is
 * per mill, not per zone, so the zone filter does not narrow either bar.
 */
export function MillFlourChart({ filters, inArea, advances }: {
  filters: DashFilters;
  inArea: DistrictTest;
  /** Every advance, unfiltered: this chart applies the dates itself. */
  advances: AdvanceRow[];
}) {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<MillTotal[] | null>(null);

  useEffect(() => {
    (async () => {
      setRows(null);
      const { data } = await supabase.rpc("get_mill_quota_totals", {
        p_from: filters.from || null,
        p_to: filters.to || null,
      });
      setRows((data as MillTotal[]) ?? []);
    })();
  }, [supabase, filters.from, filters.to]);

  // 10 kg and 20 kg bags only, like the required flour.
  const expected = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of advances) {
      if (filters.from && a.supply_date < filters.from) continue;
      if (filters.to && a.supply_date > filters.to) continue;
      m.set(a.flour_mill_id, (m.get(a.flour_mill_id) ?? 0) + a.bags_10 * 10 + a.bags_20 * 20);
    }
    return m;
  }, [advances, filters.from, filters.to]);

  const scoped = (rows ?? []).filter((r) => {
    if (!inArea(r.district)) return false;
    if (filters.mill !== "all" && r.mill_name !== filters.mill) return false;
    return true;
  });

  const groups: BarGroup[] = scoped
    .map((r) => ({
      name: r.mill_name,
      values: { required: r.required_flour, expected: expected.get(r.mill_id) ?? 0 },
    }))
    .filter((g) => g.values.required > 0 || g.values.expected > 0)
    .sort((a, b) => b.values.required - a.values.required);

  const totReq = groups.reduce((a, g) => a + g.values.required, 0);
  const totExp = groups.reduce((a, g) => a + g.values.expected, 0);
  const pct = totReq > 0 ? Math.round((totExp / totReq) * 100) : 0;

  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="text-lg">🏭</span>
        <h3 className="font-semibold text-gray-900">Required Flour vs Expected Advances By Mills</h3>
        <span className="ml-auto text-xs text-gray-400">kg · 10 kg and 20 kg bags only</span>
      </div>

      {rows === null ? (
        <Spinner />
      ) : groups.length === 0 ? (
        <EmptyState>No mill quota or expected advance for this selection.</EmptyState>
      ) : (
        <>
          <GroupedBarChart
            groups={groups}
            series={SERIES}
            xLabel="Flour mill"
            yLabel="Kilograms"
            unit="kg"
            height={240}
          />
          <div className="mt-3 flex flex-wrap justify-center gap-4 text-xs text-gray-500">
            <span>Required <strong className="text-gray-800">{totReq.toLocaleString()} kg</strong></span>
            <span>Expected <strong className="text-gray-800">{totExp.toLocaleString()} kg</strong></span>
            <span>
              Overall{" "}
              <strong className={pct >= 100 ? "text-emerald-700" : pct >= 70 ? "text-amber-600" : "text-red-600"}>
                {pct}%
              </strong>
            </span>
          </div>
        </>
      )}
    </Card>
  );
}
