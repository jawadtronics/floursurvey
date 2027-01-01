"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Spinner,
  Td,
  Th,
  TableWrap,
} from "@/components/ui";
import { Modal } from "@/components/Modal";
import { CategoryBadge } from "@/components/CategoryFilter";
import { PublicReport, type ReportReply } from "@/components/PublicReport";
import { CATEGORY_LABEL, SHOP_CATEGORIES, categoryLabel, giverLabel, matchesCategory, matchesGiver } from "@/lib/shopCategory";
import { Emblem, AvaloraCredit } from "@/components/Brand";
import { divisionLookup } from "@/lib/divisions";
import { downloadCsv, fmtDate } from "@/lib/format";
import type { PublicRow, ZoneSurveyor } from "@/lib/types";

type Meta = {
  ok: boolean;
  reason?: string;
  label?: string;
  districts?: string[];
  zones?: string[];
  expires_on?: string | null;
  today?: string;
  divisions?: { name: string; districts: string[] }[];
};

const REASON: Record<string, string> = {
  unknown: "This link does not exist. Check the address you were given.",
  disabled: "This link has been switched off by the administrator.",
  expired: "This link has expired.",
  unavailable: "The server did not answer just now. Please try again in a moment.",
  offline: "Could not connect. Check your internet connection and try again.",
};

/** Failures that say nothing about the link itself — worth a retry. */
const TRANSIENT = new Set(["unavailable", "offline"]);

/**
 * Ask floursurvey.com (not the database host) for this link's data. Some
 * mobile networks cannot reach the database host directly, so the page only
 * ever talks to its own origin. One quiet retry covers a dropped connection.
 */
async function relay<T>(token: string, body: Record<string, unknown>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`/p/${encodeURIComponent(token)}/data`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (data && typeof data === "object" && "ok" in data) {
        if (!data.ok && TRANSIENT.has(data.reason) && attempt === 0) throw new Error("retry");
        return data as T;
      }
      throw new Error(`relay ${res.status}`);
    } catch {
      if (attempt >= 1) return { ok: false, reason: "offline" } as T;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

/** The shop's own name, falling back to the shopkeeper's when it has none. */
function shopLabel(r: PublicRow): string {
  return (r.shop_name ?? "").trim() || r.shopkeeper_name;
}

function ShopLink({ name, lat, lng }: { name: string; lat: number | null; lng: number | null }) {
  if (lat == null || lng == null) return <span className="text-gray-500">{name}</span>;
  return (
    <a
      href={`https://www.google.com/maps?q=${lat},${lng}`}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-blue-600 hover:underline"
    >
      {name}
    </a>
  );
}

/** Survey officers covering a zone, listed in that zone's card header. */
function ZoneSurveyors({ people }: { people: ZoneSurveyor[] }) {
  if (people.length === 0) {
    return <span className="text-xs text-gray-400">No survey officer assigned</span>;
  }
  return (
    <div className="max-w-sm text-right">
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
        Survey {people.length === 1 ? "officer" : "officers"}
      </div>
      <ul className="flex flex-wrap justify-end gap-x-3 gap-y-1">
        {people.map((p) => (
          <li key={p.full_name + (p.phone ?? "")} className="text-xs text-gray-600">
            <span className="font-medium text-gray-800">{p.full_name}</span>
            {p.phone ? (
              <>
                {" "}
                <a href={`tel:${p.phone}`} className="whitespace-nowrap text-blue-600 hover:underline">
                  {p.phone}
                </a>
              </>
            ) : (
              <span className="text-gray-400"> — no number</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The PIN gate shown when the viewer tries to move off today. */
function PinDialog({
  date,
  error,
  busy,
  onCancel,
  onSubmit,
}: {
  date: string;
  error: string | null;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (pin: string) => void;
}) {
  const [pin, setPin] = useState("");
  return (
    <Modal open onClose={onCancel} title="Enter the PIN">
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-gray-600">
          Today&apos;s figures are open to anyone with this link. To look at{" "}
          <strong className="text-gray-900">{fmtDate(date)}</strong>, enter the PIN you were given.
        </p>
        <Field label="PIN" required>
          <Input
            autoFocus
            value={pin}
            inputMode="numeric"
            type="password"
            placeholder="••••"
            onChange={(e) => setPin([...e.target.value].filter((c) => c >= "0" && c <= "9").join("").slice(0, 8))}
            onKeyDown={(e) => { if (e.key === "Enter" && pin) onSubmit(pin); }}
          />
        </Field>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button onClick={() => onSubmit(pin)} disabled={busy || pin.length < 4}>
            {busy ? "Checking…" : "Unlock"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function PublicAdvances({ token }: { token: string }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [rows, setRows] = useState<PublicRow[] | null>(null);
  const [surveyors, setSurveyors] = useState<ZoneSurveyor[]>([]);
  const [date, setDate] = useState<string>("");
  const [zone, setZone] = useState("all");
  const [district, setDistrict] = useState("all");
  const [division, setDivision] = useState("all");
  const [category, setCategory] = useState("all");
  const [giver, setGiver] = useState("all");
  const [view, setView] = useState<"day" | "times">("day");
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // Once the right PIN is given it is held for this visit only, so the viewer
  // can browse several days without typing it again. Nothing is persisted.
  const [pin, setPin] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null); // the date being unlocked
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const [attempt, setAttempt] = useState(0); // bumped by "Try again"

  useEffect(() => {
    (async () => {
      setMeta(null);
      const m = await relay<Meta>(token, { action: "open" });
      setMeta(m);
      if (m.ok && m.today) setDate((d) => d || m.today!);
    })();
  }, [token, attempt]);

  const fetchRows = useCallback(
    async (d: string, withPin: string | null) => {
      return relay<{
        ok: boolean;
        reason?: string;
        date?: string;
        rows?: PublicRow[];
        surveyors?: ZoneSurveyor[];
      }>(token, { action: "rows", date: d, pin: withPin });
    },
    [token],
  );

  const fetchReport = useCallback(
    (from: string, to: string, withPin: string | null) =>
      relay<ReportReply>(token, { action: "report", from, to, pin: withPin }),
    [token],
  );

  useEffect(() => {
    if (!meta?.ok || !date) return;
    (async () => {
      setRows(null);
      const r = await fetchRows(date, pin);
      if (r.ok) { setRows(r.rows ?? []); setSurveyors(r.surveyors ?? []); setErr(null); }
      else { setRows([]); setSurveyors([]); setErr(REASON[r.reason ?? ""] ?? "Could not load this day."); }
    })();
  }, [meta, date, pin, fetchRows]);

  async function tryDate(next: string) {
    if (!meta?.today) return;
    if (next === meta.today || pin) { setDate(next); return; }
    setPinErr(null);
    setAsking(next);
  }

  async function unlock(candidate: string) {
    if (!asking) return;
    setChecking(true);
    const r = await fetchRows(asking, candidate);
    setChecking(false);
    if (r.ok) {
      setPin(candidate);
      setDate(asking);
      setAsking(null);
      setPinErr(null);
    } else {
      setPinErr(r.reason === "pin_wrong" ? "That PIN is not right." : REASON[r.reason ?? ""] ?? "Could not unlock.");
    }
  }

  if (!meta) return <div className="py-20"><Spinner label="Opening…" /></div>;

  if (!meta.ok) {
    // A connection problem is not the link's fault: say so, and offer a retry
    // rather than a padlock that reads like the link was switched off.
    const transient = TRANSIENT.has(meta.reason ?? "");
    return (
      <div className="px-4 py-16">
        <Card className="mx-auto max-w-lg p-8 text-center">
          <div className="mb-3 text-3xl">{transient ? "📶" : "🔒"}</div>
          <h1 className="mb-2 text-lg font-semibold text-gray-900">
            {transient ? "Could not load the page" : "Link unavailable"}
          </h1>
          <p className="text-sm text-gray-600">{REASON[meta.reason ?? ""] ?? "This link cannot be opened."}</p>
          {transient && (
            <div className="mt-5">
              <Button onClick={() => setAttempt((a) => a + 1)}>Try again</Button>
            </div>
          )}
        </Card>
      </div>
    );
  }

  // A district filter only when the link covers more than one district.
  const districtList = Array.from(new Set([
    ...(meta.districts ?? []),
    ...(rows ?? []).map((r) => r.district).filter(Boolean),
  ])).sort() as string[];
  const multiDistrict = districtList.length > 1;
  const divs = divisionLookup((meta.divisions ?? []).map((v) => ({ id: v.name, ...v })));
  const divisionOptions = multiDistrict ? divs.options(districtList) : [];
  const inDistrict = (r: PublicRow) =>
    !multiDistrict || (divs.matches(division, r.district) && (district === "all" || r.district === district));
  const zones = Array.from(new Set((rows ?? []).filter(inDistrict).map((r) => r.zone).filter(Boolean))).sort() as string[];
  const needle = q.trim().toLowerCase();
  const filtered = (rows ?? []).filter((r) => {
    if (!inDistrict(r)) return false;
    if (zone !== "all" && r.zone !== zone) return false;
    if (!matchesCategory(category, r.shop_category) || !matchesGiver(giver, r.giver_role)) return false;
    if (!needle) return true;
    return [r.shopkeeper_name, r.shop_name, r.phone, r.shop_address, r.mill_name]
      .some((v) => (v ?? "").toLowerCase().includes(needle));
  });

  // Zone-wise, not mill-wise: every shop expecting flour that day, under the
  // zone it belongs to.
  const byZone = new Map<string, PublicRow[]>();
  for (const r of filtered) {
    const k = r.zone ?? "Unassigned";
    if (!byZone.has(k)) byZone.set(k, []);
    byZone.get(k)!.push(r);
  }
  const groups = Array.from(byZone.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  // Survey officers for each zone. One person may cover several zones, so the
  // server sends them once per zone they are responsible for.
  const officersByZone = new Map<string, ZoneSurveyor[]>();
  for (const s of surveyors) {
    const list = officersByZone.get(s.zone) ?? [];
    list.push(s);
    officersByZone.set(s.zone, list);
  }

  // The headline bag count is 10 kg bags only, so the strip at the top and
  // every zone header are counting the same thing.
  const totalExpected = filtered.reduce((a, r) => a + r.bags_10, 0);

  function exportCsv() {
    downloadCsv(`expected_advances_${date}.csv`, [
      ["Supply date", "Zone", "Tehsil", "District", "Shop", "Cell number", "Address", "Category", "Flour mill / Tandoor Adder", "Given by",
       "Expected 10", "Expected 15", "Expected 20", "Survey photo"],
      ...filtered.map((r) => [
        date, r.zone ?? "", r.tehsil ?? "", r.district ?? "", shopLabel(r), r.phone ?? "",
        r.shop_address ?? "", categoryLabel(r.shop_category), r.mill_name, giverLabel(r.giver_role),
        r.bags_10, r.bags_15, r.bags_20,
        r.survey_photo ?? "",
      ]),
    ]);
  }

  const scope = [
    meta.districts?.length ? meta.districts.join(", ") : "All districts",
    meta.zones?.length ? meta.zones.join(", ") : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className="relative mx-auto max-w-7xl px-4 py-6">
      {/* masthead */}
      <div className="mb-5 flex flex-wrap items-center gap-3 border-b border-emerald-200/60 pb-4">
        <Emblem size={44} />
        <div>
          <div className="text-base font-semibold text-gray-900">Government of the Punjab</div>
          <div className="text-xs uppercase tracking-wide text-gray-500">
            Price Control and Consumer Protection Department · Flour Distribution Tracking
          </div>
        </div>
        <div className="ml-auto text-right">
          <div className="text-sm font-medium text-gray-800">{meta.label}</div>
          <div className="text-xs text-gray-500">{scope}</div>
        </div>
      </div>

      <div className="mb-4 inline-flex flex-wrap rounded-lg border border-emerald-200 bg-white p-1" role="group" aria-label="Show">
        {([["day", "Expected advances"], ["times", "How many times"]] as const).map(([v, label]) => (
          <button
            key={v}
            aria-pressed={view === v}
            onClick={() => setView(v)}
            className={"rounded-md px-4 py-1.5 text-sm font-medium " + (view === v ? "bg-emerald-600 text-white" : "text-gray-600 hover:bg-gray-50")}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "times" && meta.today ? (
        <PublicReport today={meta.today} pin={pin} onPin={setPin} load={fetchReport} />
      ) : (<>
      <div className="mb-5 overflow-hidden rounded-2xl border border-emerald-200/70 bg-white/85 shadow-[0_10px_30px_-12px_rgba(6,46,32,0.22)] ring-1 ring-black/5 backdrop-blur-sm">
        <div className="bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500 px-5 py-4">
          <div className={"grid gap-3 sm:grid-cols-2 " + (divisionOptions.length ? "lg:grid-cols-4" : multiDistrict ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-emerald-50/90">
                Supply date
              </span>
              <input
                type="date"
                value={date}
                onChange={(e) => tryDate(e.target.value)}
                className="w-full rounded-lg border border-white/30 bg-white/95 px-3 py-2 text-sm font-medium text-gray-900 shadow-sm outline-none focus:border-white focus:ring-2 focus:ring-white/60"
              />
              <span className="mt-1 block text-[11px] text-emerald-50/80">
                {date === meta.today ? "Today — open to everyone" : pin ? "Unlocked with the PIN" : "PIN needed"}
              </span>
            </label>

            {divisionOptions.length > 0 && (
              <label className="block">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-emerald-50/90">
                  Division
                </span>
                <select
                  value={division}
                  onChange={(e) => { setDivision(e.target.value); setDistrict("all"); setZone("all"); }}
                  className="w-full rounded-lg border border-white/30 bg-white/95 px-3 py-2 text-sm font-medium text-gray-900 shadow-sm outline-none focus:border-white focus:ring-2 focus:ring-white/60"
                >
                  <option value="all">All divisions</option>
                  {divisionOptions.map((v) => <option key={v}>{v}</option>)}
                </select>
              </label>
            )}

            {multiDistrict && (
              <label className="block">
                <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-emerald-50/90">
                  District
                </span>
                <select
                  value={district}
                  onChange={(e) => { setDistrict(e.target.value); setZone("all"); }}
                  className="w-full rounded-lg border border-white/30 bg-white/95 px-3 py-2 text-sm font-medium text-gray-900 shadow-sm outline-none focus:border-white focus:ring-2 focus:ring-white/60"
                >
                  <option value="all">All districts</option>
                  {districtList.filter((d) => divs.matches(division, d)).map((d) => <option key={d}>{d}</option>)}
                </select>
              </label>
            )}

            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-emerald-50/90">
                Zone
              </span>
              <select
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                className="w-full rounded-lg border border-white/30 bg-white/95 px-3 py-2 text-sm font-medium text-gray-900 shadow-sm outline-none focus:border-white focus:ring-2 focus:ring-white/60"
              >
                <option value="all">All zones</option>
                {zones.map((z) => <option key={z}>{z}</option>)}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-emerald-50/90">
                Shop category
              </span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-white/30 bg-white/95 px-3 py-2 text-sm font-medium text-gray-900 shadow-sm outline-none focus:border-white focus:ring-2 focus:ring-white/60"
              >
                <option value="all">All categories</option>
                {SHOP_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-emerald-50/90">
                Given by
              </span>
              <select
                value={giver}
                onChange={(e) => setGiver(e.target.value)}
                className="w-full rounded-lg border border-white/30 bg-white/95 px-3 py-2 text-sm font-medium text-gray-900 shadow-sm outline-none focus:border-white focus:ring-2 focus:ring-white/60"
              >
                <option value="all">Mills and Tandoor Adders</option>
                <option value="flour_mill">Flour mills only</option>
                <option value="tandoor_adder">Tandoor Adders only</option>
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-emerald-50/90">
                Search
              </span>
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="shop / cell / mill"
                className="w-full rounded-lg border border-white/30 bg-white/95 px-3 py-2 text-sm text-gray-900 shadow-sm outline-none placeholder:text-gray-400 focus:border-white focus:ring-2 focus:ring-white/60"
              />
            </label>

            <div className="flex items-end gap-2">
              <button
                onClick={exportCsv}
                className="rounded-lg bg-white/15 px-3.5 py-2 text-sm font-semibold text-white ring-1 ring-white/35 transition hover:bg-white/25"
              >
                ⬇ Export CSV
              </button>
              {date !== meta.today && (
                <button
                  onClick={() => tryDate(meta.today!)}
                  className="rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-emerald-700 shadow-sm transition hover:bg-emerald-50"
                >
                  Today
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Dividers only once the row is wide enough to hold all three on one
            line; wrapped items would otherwise carry a stray vertical rule. */}
        {rows && rows.length > 0 && (
          <div className="flex flex-wrap gap-y-2 px-5 py-3 sm:divide-x sm:divide-emerald-100">
            {[
              { k: "Shops", v: filtered.length },
              { k: "Zones", v: groups.length },
              { k: "10 kg bags expected", v: totalExpected },
            ].map((t, i) => (
              <div key={t.k} className={"pr-6 " + (i === 0 ? "sm:pr-5" : "sm:px-5")}>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700/70">{t.k}</div>
                <div className="text-lg font-bold text-gray-900">{t.v.toLocaleString()}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}

      {rows === null ? (
        <Spinner label="Loading…" />
      ) : groups.length === 0 ? (
        <EmptyState>No expected advances for {fmtDate(date)}.</EmptyState>
      ) : (
        <div className="space-y-4">
          {groups.map(([z, list]) => {
            const exp = list.reduce((a, r) => a + r.bags_10, 0);
            return (
              <Card key={z} className="overflow-hidden border-emerald-100 bg-white/90 backdrop-blur-sm">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-emerald-100 bg-gradient-to-r from-emerald-50 via-emerald-50/70 to-white px-5 py-4">
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-lg font-bold text-white shadow-sm"
                    >
                      {z.slice(0, 1).toUpperCase()}
                    </span>
                    <div>
                      <h2 className="text-xl font-bold tracking-tight text-emerald-900">{z}</h2>
                      <p className="mt-0.5 text-sm text-emerald-800/70">
                        <strong className="font-semibold text-emerald-900">{list.length}</strong>{" "}
                        shop{list.length === 1 ? "" : "s"}
                        <span className="px-1.5 text-emerald-300">·</span>
                        <strong className="font-semibold text-emerald-900">{exp.toLocaleString()}</strong>{" "}
                        10 kg bags expected
                      </p>
                    </div>
                  </div>
                  <ZoneSurveyors people={officersByZone.get(z) ?? []} />
                </div>
                <TableWrap>
                  <thead><tr>
                    <Th>Shop</Th><Th>Cell number</Th><Th>Address</Th><Th>Tehsil</Th><Th>Category</Th><Th>Given by</Th>
                    <Th className="text-center">Expected (10/15/20)</Th>
                    <Th>Survey</Th>
                  </tr></thead>
                  <tbody>
                    {list.map((r) => {
                      return (
                        <tr key={r.shopkeeper_id + (r.giver_id ?? r.mill_name)}>
                          <Td className="font-medium">
                            <ShopLink name={shopLabel(r)} lat={r.shop_latitude} lng={r.shop_longitude} />
                          </Td>
                          <Td className="text-gray-600">
                            {r.phone ? (
                              <a href={`tel:${r.phone}`} className="text-blue-600 hover:underline">{r.phone}</a>
                            ) : "—"}
                          </Td>
                          <Td className="text-gray-600">{r.shop_address ?? "—"}</Td>
                          <Td className="text-gray-600">{r.tehsil ?? "—"}</Td>
                          <Td><CategoryBadge category={r.shop_category} /></Td>
                          <Td className="text-gray-600">
                            {r.mill_name}
                            <span className="block text-xs text-gray-400">{giverLabel(r.giver_role)}</span>
                          </Td>
                          <Td className="text-center text-xs text-gray-600">
                            {r.bags_10} / {r.bags_15} / {r.bags_20}
                          </Td>
                          <Td>
                            {r.survey_photo ? (
                              <div className="flex items-center gap-1.5">
                                <a href={r.survey_photo} target="_blank" rel="noopener noreferrer" title="Open the survey photo">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={r.survey_photo}
                                    alt={`Survey at ${shopLabel(r)}`}
                                    className="h-10 w-10 rounded border border-gray-200 object-cover"
                                  />
                                </a>
                                {r.survey_lat != null && r.survey_lng != null && (
                                  <a
                                    href={`https://www.google.com/maps?q=${r.survey_lat},${r.survey_lng}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Where the photo was taken"
                                    className="text-xs text-blue-600 hover:underline"
                                  >
                                    📍
                                  </a>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-gray-400">—</span>
                            )}
                          </Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </TableWrap>
              </Card>
            );
          })}
        </div>
      )}

      </>)}

      <div className="mt-8 border-t border-gray-200 pt-5 text-center">
        <p className="text-xs text-gray-400">
          Read-only public view · figures come from advances declared by the mills and Tandoor Adders, dispatches recorded
          against them and independent field surveys.
        </p>
        <div className="mt-2"><AvaloraCredit /></div>
      </div>

      {asking && (
        <PinDialog
          date={asking}
          error={pinErr}
          busy={checking}
          onCancel={() => { setAsking(null); setPinErr(null); }}
          onSubmit={unlock}
        />
      )}
    </div>
  );
}
