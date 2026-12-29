"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

/** Where a district the Super Admin has not grouped yet is shown. */
export const NO_DIVISION = "No division";

export interface Division {
  id: string;
  name: string;
  /** Names of the districts in it. */
  districts: string[];
}

export interface DivisionLookup {
  list: Division[];
  /** The division a district belongs to, or "No division". */
  of: (district: string | null | undefined) => string;
  /** Does this district fall under the chosen filter value ("all" = yes)? */
  matches: (division: string, district: string | null | undefined) => boolean;
  /** Filter choices for the districts on screen: real divisions first. */
  options: (districts: string[]) => string[];
}

export function divisionLookup(list: Division[]): DivisionLookup {
  const byDistrict = new Map(list.flatMap((v) => v.districts.map((d) => [d, v.name] as const)));
  const of = (d: string | null | undefined) => (d && byDistrict.get(d)) || NO_DIVISION;
  return {
    list,
    of,
    matches: (division, d) => division === "all" || of(d) === division,
    options: (districts) => {
      const names = new Set(districts.map(of));
      const real = [...names].filter((n) => n !== NO_DIVISION).sort();
      if (real.length === 0) return [];
      return names.has(NO_DIVISION) ? [...real, NO_DIVISION] : real;
    },
  };
}

/** The divisions the Super Admin has made. Empty until they load. */
export function useDivisions(): DivisionLookup {
  const supabase = useMemo(() => createClient(), []);
  const [list, setList] = useState<Division[]>([]);
  useEffect(() => {
    let live = true;
    (async () => {
      const [v, d] = await Promise.all([
        supabase.from("divisions").select("id, name").order("name"),
        supabase.from("districts").select("name, division_id").order("name"),
      ]);
      if (!live || v.error || d.error) return;
      setList((v.data as { id: string; name: string }[]).map((x) => ({
        ...x,
        districts: (d.data as { name: string; division_id: string | null }[])
          .filter((r) => r.division_id === x.id)
          .map((r) => r.name),
      })));
    })();
    return () => { live = false; };
  }, [supabase]);
  return useMemo(() => divisionLookup(list), [list]);
}

/** The distinct district names in a set of rows, sorted. */
export function districtsOf(rows: { district: string | null }[]): string[] {
  return Array.from(new Set(rows.map((r) => r.district).filter(Boolean) as string[])).sort();
}
