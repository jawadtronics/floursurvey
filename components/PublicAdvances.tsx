"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Select,
  Spinner,
  Td,
  Th,
  TableWrap,
} from "@/components/ui";
import { Modal } from "@/components/Modal";
import { Emblem, AvaloraCredit } from "@/components/Brand";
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
};

const REASON: Record<string, string> = {
  unknown: "This link does not exist. Check the address you were given.",
  disabled: "This link has been switched off by the administrator.",
  expired: "This link has expired.",
  unavailable: "This link is no longer available.",
};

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
  const supabase = useMemo(() => createClient(), []);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [rows, setRows] = useState<PublicRow[] | null>(null);
  const [surveyors, setSurveyors] = useState<ZoneSurveyor[]>([]);
  const [date, setDate] = useState<string>("");
  const [zone, setZone] = useState("all");
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);

  // Once the right PIN is given it is held for this visit only, so the viewer
  // can browse several days without typing it again. Nothing is persisted.
  const [pin, setPin] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null); // the date being unlocked
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.rpc("public_link_open", { p_token: token });
      if (error) return setMeta({ ok: false, reason: "unavailable" });
      const m = data as Meta;
      setMeta(m);
      if (m.ok && m.today) setDate(m.today);
    })();
  }, [supabase, token]);

  const fetchRows = useCallback(
    async (d: string, withPin: string | null) => {
      const { data, error } = await supabase.rpc("public_link_rows", {
        p_token: token,
        p_date: d,
        p_pin: withPin,
      });
      if (error) return { ok: false as const, reason: "unavailable" };
      return data as {
        ok: boolean;
        reason?: string;
        date?: string;
        rows?: PublicRow[];
        surveyors?: ZoneSurveyor[];
      };
    },
    [supabase, token],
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
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <div className="mb-3 text-3xl">🔒</div>
        <h1 className="mb-2 text-lg font-semibold text-gray-900">Link unavailable</h1>
        <p className="text-sm text-gray-600">{REASON[meta.reason ?? ""] ?? "This link cannot be opened."}</p>
      </Card>
    );
  }

  const zones = Array.from(new Set((rows ?? []).map((r) => r.zone).filter(Boolean))).sort() as string[];
  const needle = q.trim().toLowerCase();
  const filtered = (rows ?? []).filter((r) => {
    if (zone !== "all" && r.zone !== zone) return false;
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

  const totalExpected = filtered.reduce((a, r) => a + r.total_bags, 0);
  const totalIssued = filtered.reduce((a, r) => a + r.issued_bags, 0);
  const fulfilled = filtered.filter((r) => r.total_bags > 0 && r.issued_bags >= r.total_bags).length;

  function exportCsv() {
    downloadCsv(`expected_advances_${date}.csv`, [
      ["Supply date", "Zone", "District", "Shopkeeper", "Cell number", "Shop", "Address", "Flour mill",
       "Expected 10", "Expected 15", "Expected 20", "Issued bags", "Progress", "Survey photo"],
      ...filtered.map((r) => [
        date, r.zone ?? "", r.district ?? "", r.shopkeeper_name, r.phone ?? "", r.shop_name ?? "",
        r.shop_address ?? "", r.mill_name,
        r.bags_10, r.bags_15, r.bags_20, r.issued_bags,
        r.total_bags > 0 && r.issued_bags >= r.total_bags ? "Fulfilled" : r.issued_bags > 0 ? "Partial" : "Not issued",
        r.survey_photo ?? "",
      ]),
    ]);
  }

  const scope = [
    meta.districts?.length ? meta.districts.join(", ") : "All districts",
    meta.zones?.length ? meta.zones.join(", ") : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      {/* masthead */}
      <div className="mb-5 flex flex-wrap items-center gap-3 border-b border-gray-200 pb-4">
        <Emblem size={44} />
        <div>
          <div className="text-base font-semibold text-gray-900">Government of the Punjab</div>
          <div className="text-xs uppercase tracking-wide text-gray-500">
            Food Department · Flour Distribution Tracking
          </div>
        </div>
        <div className="ml-auto text-right">
          <div className="text-sm font-medium text-gray-800">{meta.label}</div>
          <div className="text-xs text-gray-500">{scope}</div>
        </div>
      </div>

      <div className="mb-4">
        <h1 className="text-xl font-semibold text-gray-900">Expected Advances — by zone</h1>
        <p className="mt-0.5 text-sm text-gray-500">
          What each shop is due to receive on {fmtDate(date)}, and whether it has arrived.
          {date === meta.today
            ? " Pick another date to see an earlier day — that needs the PIN."
            : pin
              ? " Unlocked with the PIN for this visit."
              : ""}
        </p>
      </div>

      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field
            label="Supply date"
            hint={date === meta.today ? "Today — open to everyone" : pin ? "Unlocked" : undefined}
          >
            <Input type="date" value={date} onChange={(e) => tryDate(e.target.value)} />
          </Field>
          <Field label="Zone">
            <Select value={zone} onChange={(e) => setZone(e.target.value)}>
              <option value="all">All zones</option>
              {zones.map((z) => <option key={z}>{z}</option>)}
            </Select>
          </Field>
          <Field label="Search">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="shop / name / cell" />
          </Field>
          <div className="flex items-end gap-2">
            <Button variant="secondary" size="sm" onClick={exportCsv}>⬇ Export CSV</Button>
            {date !== meta.today && (
              <Button variant="secondary" size="sm" onClick={() => tryDate(meta.today!)}>Today</Button>
            )}
          </div>
        </div>

        {rows && rows.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 border-t border-gray-100 pt-3 text-sm">
            <span className="text-gray-500">Shops <strong className="text-gray-900">{filtered.length}</strong></span>
            <span className="text-gray-500">Zones <strong className="text-gray-900">{groups.length}</strong></span>
            <span className="text-gray-500">Expected <strong className="text-gray-900">{totalExpected}</strong> bags</span>
            <span className="text-gray-500">Issued <strong className="text-emerald-700">{totalIssued}</strong> bags</span>
            <span className="text-gray-500">Fulfilled <strong className="text-gray-900">{fulfilled}</strong></span>
          </div>
        )}
      </Card>

      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}

      {rows === null ? (
        <Spinner label="Loading…" />
      ) : groups.length === 0 ? (
        <EmptyState>No expected advances for {fmtDate(date)}.</EmptyState>
      ) : (
        <div className="space-y-4">
          {groups.map(([z, list]) => {
            const exp = list.reduce((a, r) => a + r.total_bags, 0);
            const iss = list.reduce((a, r) => a + r.issued_bags, 0);
            return (
              <Card key={z}>
                <CardHeader
                  title={z}
                  subtitle={`${list.length} shop${list.length === 1 ? "" : "s"} · ${exp} bags expected · ${iss} issued`}
                  action={<ZoneSurveyors people={officersByZone.get(z) ?? []} />}
                />
                <TableWrap>
                  <thead><tr>
                    <Th>Shopkeeper</Th><Th>Cell number</Th><Th>Shop</Th><Th>Address</Th><Th>Flour mill</Th>
                    <Th className="text-center">Expected (10/15/20)</Th>
                    <Th>Progress</Th>
                    <Th>Survey photo</Th>
                  </tr></thead>
                  <tbody>
                    {list.map((r) => {
                      const done = r.total_bags > 0 && r.issued_bags >= r.total_bags;
                      return (
                        <tr key={r.shopkeeper_id + r.mill_name}>
                          <Td className="font-medium">{r.shopkeeper_name}</Td>
                          <Td className="text-gray-600">
                            {r.phone ? (
                              <a href={`tel:${r.phone}`} className="text-blue-600 hover:underline">{r.phone}</a>
                            ) : "—"}
                          </Td>
                          <Td><ShopLink name={r.shop_name ?? "—"} lat={r.shop_latitude} lng={r.shop_longitude} /></Td>
                          <Td className="text-gray-600">{r.shop_address ?? "—"}</Td>
                          <Td className="text-gray-600">{r.mill_name}</Td>
                          <Td className="text-center text-xs text-gray-600">
                            {r.bags_10} / {r.bags_15} / {r.bags_20}
                          </Td>
                          <Td>
                            {done
                              ? <Badge color="green">Fulfilled</Badge>
                              : r.issued_bags > 0
                                ? <Badge color="amber">Partial</Badge>
                                : <Badge color="gray">Not issued</Badge>}
                          </Td>
                          <Td>
                            {r.survey_photo ? (
                              <div className="flex items-center gap-1.5">
                                <a href={r.survey_photo} target="_blank" rel="noopener noreferrer" title="Open the survey photo">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={r.survey_photo}
                                    alt={`Survey at ${r.shop_name ?? r.shopkeeper_name}`}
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
                              <span className="text-xs text-gray-400">
                                {done ? "not surveyed" : "—"}
                              </span>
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

      <div className="mt-8 border-t border-gray-200 pt-5 text-center">
        <p className="text-xs text-gray-400">
          Read-only public view · figures come from advances declared by the mills, dispatches recorded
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
