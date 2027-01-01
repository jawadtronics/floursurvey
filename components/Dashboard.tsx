"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/fetchAll";
import { Card, Field, Input, Select, Spinner, cn } from "@/components/ui";
import { SurveyorRanking } from "@/components/analytics";
import { DivisionFilter } from "@/components/DivisionFilter";
import { ExpectedChart } from "@/components/ExpectedChart";
import { BagBreakdown } from "@/components/BagBreakdown";
import { MillFlourChart } from "@/components/MillFlourChart";
import {
  ZoneShopMap,
  expectedShopIdsInWindow,
  karachiToday,
  type ZoneShop,
} from "@/components/ZoneShopMap";
import { districtsOf, useDivisions } from "@/lib/divisions";
import {
  NO_ZONE,
  describeFilters,
  filterAdvances,
  filterLines,
  filterSurveys,
  todayFilters,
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
  // Per-user permissions can switch any panel off.
  showExpected = true,
  showBags = true,
  showMills = true,
  showIssuedBags = true,
  showSurveyors = false,
  lockUntilDistrict = false,
}: {
  showExpected?: boolean;
  showBags?: boolean;
  showMills?: boolean;
  /** The Issued bar in the bag size breakdown. */
  showIssuedBags?: boolean;
  /** Surveyor ranking on the dashboard itself (Super Admin). */
  showSurveyors?: boolean;
  /** Zone and Flour mill can only be picked once one district is chosen. */
  lockUntilDistrict?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [lines, setLines] = useState<EffectiveLine[] | null>(null);
  const [surveys, setSurveys] = useState<SurveyRow[]>([]);
  const [advances, setAdvances] = useState<AdvanceRow[]>([]);
  const [shops, setShops] = useState<ZoneShop[]>([]);
  const [chosen, setF] = useState<DashFilters>(todayFilters);
  const divs = useDivisions();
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

  if (!showExpected && !showBags && !showMills && !showSurveyors) {
    return (
      <Card className="p-6 text-sm text-gray-500">
        No dashboard panels are enabled for your account. Ask a Super Admin to turn some on.
      </Card>
    );
  }

  const zoneDistrict = zoneDistrictMap(lines);

  // Option lists come from the unfiltered data so the dropdowns stay stable.
  const districts = districtsOf([...shops, ...advances, ...lines.map((l) => ({ district: l.issue_district }))]);
  // With a single district there is nothing to choose above the zones.
  const only = districts.length === 1 ? districts[0] : null;
  const f: DashFilters = only ? { ...chosen, district: only } : chosen;
  const hasDivisions = !only && divs.options(districts).length > 0;
  const locked = lockUntilDistrict && f.district === "all";

  const inArea = (d: string | null | undefined) =>
    divs.matches(f.division, d) && (f.district === "all" || d === f.district);
  const districtOptions = districts.filter((d) => divs.matches(f.division, d));
  const inZone = (z: string | null) => f.zone === "all" || (z ?? NO_ZONE) === f.zone;

  const zones = Array.from(new Set([
    ...shops.filter((s) => s.zone && inArea(s.district)).map((s) => s.zone as string),
    ...lines.filter((l) => inArea(l.issue_district)).map((l) => l.shop_zone ?? NO_ZONE),
    ...advances.filter((a) => inArea(a.district)).map((a) => a.zone ?? NO_ZONE),
  ])).sort((a, b) =>
    Number(a === NO_ZONE) - Number(b === NO_ZONE) || a.localeCompare(b, undefined, { numeric: true }));
  const mills = Array.from(new Set([
    ...lines.filter((l) => inArea(l.issue_district) && inZone(l.shop_zone)).map((l) => l.mill_name),
    ...advances.filter((a) => inArea(a.district) && inZone(a.zone)).map((a) => a.mill_name),
  ])).sort();

  // ---- filtered once, shared by everything below --------------------------
  const fLines = filterLines(lines, f, inArea);
  const millShopIds = new Set(fLines.map((l) => l.shopkeeper_id));
  const fSurveys = filterSurveys(surveys, f, inArea, zoneDistrict, millShopIds);
  const fAdvances = filterAdvances(advances, f, inArea);

  // ---- zone shop coverage -------------------------------------------------
  // Under each zone on the chart: how many of that zone's shops have an
  // expected-flour commitment in the active window, out of all its shops.
  const shopsByZone = new Map<string, ZoneShop[]>();
  for (const s of shops) {
    if (!s.zone) continue;
    if (!inArea(s.district)) continue;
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

  // Changing one level clears everything chosen below it, so a zone or mill
  // from the old district can never be left applied out of sight.
  const set = (patch: Partial<DashFilters>) => setF((p) => ({
    ...p,
    ...(patch.division !== undefined ? { district: "all", zone: "all", mill: "all" }
      : patch.district !== undefined ? { zone: "all", mill: "all" }
      : patch.zone !== undefined ? { mill: "all" }
      : {}),
    ...patch,
  }));

  return (
    <div>
      <Card className="mb-4 p-4">
        <div className={cn("grid gap-3 sm:grid-cols-2", hasDivisions ? "lg:grid-cols-6" : "lg:grid-cols-5")}>
          <Field label="From date">
            <Input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} />
          </Field>
          <Field label="To date">
            <Input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} />
          </Field>
          <DivisionFilter
            divs={divs}
            districts={districts}
            value={f.division}
            onChange={(division) => set({ division })}
          />
          <Field label="District">
            <Select
              value={f.district}
              disabled={!!only}
              onChange={(e) => set({ district: e.target.value })}
            >
              {!only && <option value="all">All districts</option>}
              {districtOptions.map((d) => <option key={d}>{d}</option>)}
            </Select>
          </Field>
          <Field label="Zone" hint={locked ? "Choose a district first" : undefined}>
            <Select value={f.zone} disabled={locked} onChange={(e) => set({ zone: e.target.value })}>
              <option value="all">All zones</option>
              {zones.map((z) => <option key={z}>{z}</option>)}
            </Select>
          </Field>
          <Field label="Flour mill" hint={locked ? "Choose a district first" : undefined}>
            <Select value={f.mill} disabled={locked} onChange={(e) => set({ mill: e.target.value })}>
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
            onClick={() => setF(todayFilters())}
            className="ml-auto font-medium text-emerald-700 hover:underline"
          >
            Reset filters
          </button>
        </div>
      </Card>

      {showExpected && (
        <div className="mb-6">
          <ExpectedChart
            rows={fAdvances}
            f={f}
            set={set}
            divs={divs}
            hasDivisions={hasDivisions}
            singleDistrict={!!only}
            districts={districtOptions}
            zones={zones.filter((z) => z !== NO_ZONE)}
            zoneSub={zoneSub}
          />
        </div>
      )}

      {showSurveyors && (
        <div className="mb-6">
          <SurveyorRanking from={f.from} to={f.to} inArea={inArea} />
        </div>
      )}

      {showBags && (
        <div className="mb-6">
          <BagBreakdown lines={fLines} surveys={fSurveys} advances={fAdvances} showIssued={showIssuedBags} />
        </div>
      )}

      {showMills && (
        <div className="mb-6">
          <MillFlourChart filters={f} inArea={inArea} advances={advances} />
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
