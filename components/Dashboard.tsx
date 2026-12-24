"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/fetchAll";
import { Card, Field, Input, Select, Spinner } from "@/components/ui";
import { Analytics, type AnalyticsKind } from "@/components/analytics";
import { BagBreakdown } from "@/components/BagBreakdown";
import { MillFlourChart } from "@/components/MillFlourChart";
import {
  ZoneShopMap,
  expectedShopIdsInWindow,
  karachiToday,
  type ZoneShop,
} from "@/components/ZoneShopMap";
import {
  EMPTY_FILTERS,
  describeFilters,
  filterAdvances,
  filterLines,
  filterSurveys,
  zoneDistrictMap,
  type DashFilters,
} from "@/lib/filters";
import type { AdvanceRow, EffectiveLine, SurveyRow } from "@/lib/types";

/** Last dashboard data, so moving between tabs doesn't wait for a reload. */
let dashCache: {
  uid: string;
  lines: EffectiveLine[];
  surveys: SurveyRow[];
  advances: AdvanceRow[];
  shops: ZoneShop[];
} | null = null;

/**
 * Dashboard shell. It fetches each dataset once, owns the ONE filter bar, and
 * hands the already-filtered rows to every chart. Because the charts never
 * filter anything themselves, the zone chart and the bag breakdown are
 * mathematically guaranteed to agree.
 */
export function Dashboard({
  show,
  // Renamed away from `bags`/`mills` because this component already has local
  // variables by those names for the filter dropdowns.
  showBags = true,
  showMills = true,
}: {
  show: AnalyticsKind[];
  /** Per-user permissions can switch either lower panel off. */
  showBags?: boolean;
  showMills?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [lines, setLines] = useState<EffectiveLine[] | null>(null);
  const [surveys, setSurveys] = useState<SurveyRow[]>([]);
  const [advances, setAdvances] = useState<AdvanceRow[]>([]);
  const [shops, setShops] = useState<ZoneShop[]>([]);
  const [f, setF] = useState<DashFilters>(EMPTY_FILTERS);
  const [mapZone, setMapZone] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      // Show the last copy at once when coming back to this page, then
      // refresh it in the background. Keyed by user so a different sign-in
      // in the same tab never sees someone else's numbers.
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess.session?.user.id ?? "";
      if (dashCache && dashCache.uid === uid && live) {
        setLines(dashCache.lines);
        setSurveys(dashCache.surveys);
        setAdvances(dashCache.advances);
        setShops(dashCache.shops);
      }
      // fetchAll pages past PostgREST's 1000-row cap; a plain select() here
      // silently truncated the data and made the charts disagree.
      const [a, b, c, d] = await Promise.all([
        fetchAll<EffectiveLine>(supabase, "v_issue_lines_effective", ["id"]),
        fetchAll<SurveyRow>(supabase, "v_surveys_visible", ["id"]),
        fetchAll<AdvanceRow>(supabase, "v_advances", ["advance_id", "shopkeeper_id"]),
        // Every shop, so the zone coverage count includes shops that have
        // never had a delivery.
        fetchAll<ZoneShop & { role: string; is_active: boolean }>(
          supabase,
          "v_users",
          ["id"],
          "id, full_name, shop_name, zone, district, address, phone, latitude, longitude, role, is_active"
        ),
      ]);
      const activeShops = d.filter((u) => u.role === "shopkeeper" && u.is_active);
      dashCache = { uid, lines: a, surveys: b, advances: c, shops: activeShops };
      if (!live) return;
      setLines(a);
      setSurveys(b);
      setAdvances(c);
      setShops(activeShops);
    })();
    return () => { live = false; };
  }, [supabase]);

  if (!lines) return <Spinner label="Building analytics…" />;

  if (show.length === 0 && !showBags && !showMills) {
    return (
      <Card className="p-6 text-sm text-gray-500">
        No dashboard panels are enabled for your account. Ask a Super Admin to turn some on.
      </Card>
    );
  }

  const zoneDistrict = zoneDistrictMap(lines);

  // Option lists come from the unfiltered data so the dropdowns stay stable.
  const districts = Array.from(
    new Set(lines.map((l) => l.issue_district).filter(Boolean))
  ).sort() as string[];
  const zones = Array.from(
    new Set(
      lines
        .filter((l) => f.district === "all" || l.issue_district === f.district)
        .map((l) => l.shop_zone)
        .filter(Boolean)
    )
  ).sort() as string[];
  const mills = Array.from(new Set(lines.map((l) => l.mill_name))).sort();

  // ---- filtered once, shared by everything below --------------------------
  const fLines = filterLines(lines, f);
  const millShopIds = new Set(fLines.map((l) => l.shopkeeper_id));
  const fSurveys = filterSurveys(surveys, f, zoneDistrict, millShopIds);
  const fAdvances = filterAdvances(advances, f);

  // ---- zone shop coverage -------------------------------------------------
  // Under each zone on the chart: how many of that zone's shops have an
  // expected-flour commitment in the active window, out of all its shops.
  const shopsByZone = new Map<string, ZoneShop[]>();
  for (const s of shops) {
    if (!s.zone) continue;
    if (f.district !== "all" && s.district !== f.district) continue;
    const list = shopsByZone.get(s.zone) ?? [];
    list.push(s);
    shopsByZone.set(s.zone, list);
  }

  const zoneSub = (zone: string) => {
    const all = shopsByZone.get(zone) ?? [];
    // Advances are matched on the dashboard's own date window so this count
    // never contradicts the bars above it.
    const exp = expectedShopIdsInWindow(fAdvances, zone, f.from, f.to);
    const committed = all.filter((s) => exp.has(s.id)).length;
    return (
      <button
        onClick={(e) => {
          e.stopPropagation();
          setMapZone(zone);
        }}
        title={`Show the ${all.length} shop${all.length === 1 ? "" : "s"} in ${zone} on a map`}
        className="mt-0.5 block w-full text-[11px] leading-tight font-medium text-emerald-700 hover:underline"
      >
        {committed} / {all.length} shops 🗺
      </button>
    );
  };

  const set = (patch: Partial<DashFilters>) => setF((p) => ({ ...p, ...patch }));

  return (
    <div>
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="From date">
            <Input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} />
          </Field>
          <Field label="To date">
            <Input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} />
          </Field>
          <Field label="District">
            <Select
              value={f.district}
              onChange={(e) => set({ district: e.target.value, zone: "all" })}
            >
              <option value="all">All districts</option>
              {districts.map((d) => <option key={d}>{d}</option>)}
            </Select>
          </Field>
          <Field label="Zone">
            <Select value={f.zone} onChange={(e) => set({ zone: e.target.value })}>
              <option value="all">All zones</option>
              {zones.map((z) => <option key={z}>{z}</option>)}
            </Select>
          </Field>
          <Field label="Flour mill">
            <Select value={f.mill} onChange={(e) => set({ mill: e.target.value })}>
              <option value="all">All mills</option>
              {mills.map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
          <span>
            Showing <strong className="text-gray-700">{describeFilters(f)}</strong> — one filter
            for every chart on this page, so the totals always match.
          </span>
          <button
            onClick={() => setF(EMPTY_FILTERS)}
            className="ml-auto font-medium text-emerald-700 hover:underline"
          >
            Reset filters
          </button>
        </div>
      </Card>

      {show.length > 0 && (
        <div className="mb-6">
          <Analytics show={show} lines={fLines} from={f.from} to={f.to} zoneSub={zoneSub} />
        </div>
      )}

      {showBags && (
        <div className="mb-6">
          <BagBreakdown lines={fLines} surveys={fSurveys} advances={fAdvances} />
        </div>
      )}

      {showMills && (
        <div className="mb-6">
          <MillFlourChart filters={f} />
        </div>
      )}

      {mapZone && (
        <ZoneShopMap
          zone={mapZone}
          shops={shopsByZone.get(mapZone) ?? []}
          advances={advances}
          initialDate={f.to || f.from || karachiToday()}
          onClose={() => setMapZone(null)}
        />
      )}
    </div>
  );
}
