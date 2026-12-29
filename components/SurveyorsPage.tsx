"use client";

import { useState } from "react";
import { Card, Field, Input, PageHeader, Select } from "@/components/ui";
import { SurveyorRankingCard, useSurveyorStats } from "@/components/analytics";
import { DivisionFilter } from "@/components/DivisionFilter";
import { districtsOf, useDivisions } from "@/lib/divisions";
import { rankSurveyors } from "@/lib/ranking";
import type { SurveyorStat } from "@/lib/types";

const ALL = {
  from: "", to: "", division: "all", district: "all", zone: "all", activity: "all", q: "",
};

/** A surveyor's zones arrive as one comma-separated label. */
const zonesOf = (s: SurveyorStat) => (s.zone ?? "").split(", ").filter(Boolean);

/** The Surveyors tab: filters, the ranking, and each surveyor's surveys. */
export function SurveyorsPage() {
  const [f, setF] = useState(ALL);
  const set = (patch: Partial<typeof ALL>) => setF((p) => ({ ...p, ...patch }));
  const divs = useDivisions();
  const { stats, loading } = useSurveyorStats(f.from, f.to);

  const all = stats ?? [];
  const districts = districtsOf(all);
  const inDistrict = all.filter((s) =>
    divs.matches(f.division, s.district) && (f.district === "all" || s.district === f.district));
  const zones = Array.from(new Set(inDistrict.flatMap(zonesOf)))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  // Ranks are worked out for the chosen area first. Searching for one person
  // then shows their real rank there, not "1st out of one".
  const needle = f.q.trim().toLowerCase();
  const ranked = rankSurveyors(inDistrict.filter((s) => f.zone === "all" || zonesOf(s).includes(f.zone)))
    .filter(({ stat: s }) =>
      (!needle || s.survey_person_name.toLowerCase().includes(needle)) &&
      (f.activity === "all"
        || (f.activity === "active" && s.surveys_submitted > 0)
        || (f.activity === "none" && s.surveys_submitted === 0)
        || (f.activity === "missed" && s.visited_surveys < s.assigned_surveys)));

  return (
    <div>
      <PageHeader
        title="Surveyors"
        subtitle="How every survey person is performing. Click a surveyor to see their surveys in detail."
      />
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Search">
            <Input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="surveyor name" />
          </Field>
          <Field label="From date">
            <Input type="date" value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} />
          </Field>
          <Field label="To date">
            <Input type="date" value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} />
          </Field>
          <DivisionFilter
            divs={divs}
            districts={districts}
            value={f.division}
            onChange={(division) => set({ division, district: "all", zone: "all" })}
          />
          {districts.length > 1 && (
            <Field label="District">
              <Select value={f.district} onChange={(e) => set({ district: e.target.value, zone: "all" })}>
                <option value="all">All districts</option>
                {districts.filter((d) => divs.matches(f.division, d)).map((d) => <option key={d}>{d}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Zone">
            <Select value={f.zone} onChange={(e) => set({ zone: e.target.value })}>
              <option value="all">All zones</option>
              {zones.map((z) => <option key={z}>{z}</option>)}
            </Select>
          </Field>
          <Field label="Status">
            <Select value={f.activity} onChange={(e) => set({ activity: e.target.value })}>
              <option value="all">All surveyors</option>
              <option value="active">Submitted surveys</option>
              <option value="none">No surveys submitted</option>
              <option value="missed">Has unvisited shops</option>
            </Select>
          </Field>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 text-xs text-gray-600">
          <span>{loading ? "Loading…" : `${ranked.length} of ${all.length} surveyors`}</span>
          <button onClick={() => setF(ALL)} className="font-medium text-emerald-700 hover:underline">
            Reset filters
          </button>
        </div>
      </Card>
      <SurveyorRankingCard
        ranked={ranked}
        loading={loading}
        showAll={!!needle || f.activity !== "all"}
        from={f.from}
        to={f.to}
      />
    </div>
  );
}
