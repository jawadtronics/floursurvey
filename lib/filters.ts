import { fmtDate } from "@/lib/format";
import type { AdvanceRow, EffectiveLine, SurveyRow } from "@/lib/types";

/**
 * One filter set shared by every chart on a dashboard. Both the zone/district
 * charts and the Bag Size Breakdown run through the helpers below, so the two
 * can never disagree about what "the current selection" means.
 */
export interface DashFilters {
  from: string;
  to: string;
  division: string;
  district: string;
  zone: string;
  mill: string;
}

/** Where the few shops without a zone are shown. */
export const NO_ZONE = "No zone";

/** The dashboard opens on today (Karachi), with nothing else narrowed. */
export function todayFilters(): DashFilters {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
  return { from: today, to: today, division: "all", district: "all", zone: "all", mill: "all" };
}

/** Is this district inside the chosen division and district? */
export type DistrictTest = (district: string | null | undefined) => boolean;

/** Zone -> district, derived from delivery lines (surveys carry no district). */
export function zoneDistrictMap(lines: EffectiveLine[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const l of lines) {
    if (l.shop_zone && l.issue_district) m.set(l.shop_zone, l.issue_district);
  }
  return m;
}

export function filterLines(lines: EffectiveLine[], f: DashFilters, inArea: DistrictTest): EffectiveLine[] {
  return lines.filter((l) => {
    if (f.from && l.issue_date < f.from) return false;
    if (f.to && l.issue_date > f.to) return false;
    if (!inArea(l.issue_district)) return false;
    if (f.zone !== "all" && (l.shop_zone ?? NO_ZONE) !== f.zone) return false;
    if (f.mill !== "all" && l.mill_name !== f.mill) return false;
    return true;
  });
}

export function filterSurveys(
  surveys: SurveyRow[],
  f: DashFilters,
  inArea: DistrictTest,
  zoneDistrict: Map<string, string>,
  /** Shops served by the selected mill in this window. A survey has no mill of
   *  its own, so when a mill is picked we scope surveys to the shops it served
   *  rather than blanking the series out. */
  millShopIds?: Set<string>
): SurveyRow[] {
  return surveys.filter((s) => {
    const d = s.created_at.slice(0, 10);
    if (f.from && d < f.from) return false;
    if (f.to && d > f.to) return false;
    if (!inArea(zoneDistrict.get(s.zone))) return false;
    if (f.zone !== "all" && s.zone !== f.zone) return false;
    if (f.mill !== "all" && millShopIds && !millShopIds.has(s.shopkeeper_id)) return false;
    return true;
  });
}

export function filterAdvances(advances: AdvanceRow[], f: DashFilters, inArea: DistrictTest): AdvanceRow[] {
  return advances.filter((a) => {
    if (f.from && a.supply_date < f.from) return false;
    if (f.to && a.supply_date > f.to) return false;
    if (!inArea(a.district)) return false;
    if (f.zone !== "all" && (a.zone ?? NO_ZONE) !== f.zone) return false;
    if (f.mill !== "all" && a.mill_name !== f.mill) return false;
    return true;
  });
}

/** Human-readable summary of the active window, shown under the filter bar. */
export function describeFilters(f: DashFilters): string {
  const parts: string[] = [];
  parts.push(
    !f.from && !f.to ? "all dates"
    : f.from === f.to ? fmtDate(f.from)
    : `${f.from ? fmtDate(f.from) : "start"} → ${f.to ? fmtDate(f.to) : "today"}`
  );
  if (f.division !== "all") parts.push(f.division);
  if (f.district !== "all") parts.push(f.district);
  if (f.zone !== "all") parts.push(f.zone);
  if (f.mill !== "all") parts.push(f.mill);
  return parts.join(" · ");
}
