"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/fetchAll";
import {
  Alert, Badge, Button, Card, EmptyState, Field, Input, PhotoThumb, Spinner, StatCard, Td, Th, TableWrap, cn,
} from "@/components/ui";
import { DivisionFilter } from "@/components/DivisionFilter";
import { districtsOf, useDivisions } from "@/lib/divisions";
import { downloadCsv, fmtDate, fmtDateTime } from "@/lib/format";
import { groupDeliveries, type Delivery, type Group, type Side } from "@/lib/millShop";
import { matchesShop } from "@/lib/shopSearch";
import type { LedgerRow } from "@/lib/types";

/** YYYY-MM-DD in Karachi, `back` days ago. */
function day(back = 0): string {
  return new Date(Date.now() - back * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
const other = (s: Side): Side => (s === "mill" ? "shop" : "mill");
const noun = (s: Side) => (s === "mill" ? "mill" : "shopkeeper");

/**
 * Who supplied whom between two dates, from either side: a mill and the
 * shopkeepers it gave flour to, or a shopkeeper and the mills it got flour
 * from. Counts deliveries the mills entered, not expected advances.
 */
export function MillShopReport() {
  const supabase = useMemo(() => createClient(), []);
  const [from, setFrom] = useState(() => day(6));
  const [to, setTo] = useState(() => day());
  const [rows, setRows] = useState<Delivery[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const divs = useDivisions();
  const [division, setDivision] = useState("all");

  const problem = !from || !to ? "Pick both dates." : from > to ? "The from date is after the to date." : null;

  useEffect(() => {
    if (problem) return;
    let live = true;
    setRows(null);
    setErr(null);
    (async () => {
      try {
        const range = { column: "issue_date", from, to };
        const [ledger, phones] = await Promise.all([
          fetchAll<LedgerRow>(supabase, "v_ledger", ["line_id"], "*", range),
          fetchAll<{ id: string; shopkeeper_phone: string | null }>(
            supabase, "v_issue_lines_effective", ["id"], "id, shopkeeper_phone", range),
        ]);
        if (!live) return;
        const phone = new Map(phones.map((p) => [p.id, p.shopkeeper_phone]));
        setRows(ledger.map((r) => ({ ...r, shop_phone: phone.get(r.line_id) ?? null })));
      } catch (e) {
        if (live) setErr((e as { message?: string })?.message || "Could not load the deliveries.");
      }
    })();
    // A slower answer for the previous dates must not replace this one.
    return () => { live = false; };
  }, [supabase, from, to, problem]);

  const shown = useMemo(
    () => (rows ?? []).filter((r) => divs.matches(division, r.district)),
    [rows, divs, division],
  );

  return (
    <div>
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="From date"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To date"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
          <DivisionFilter divs={divs} districts={districtsOf(rows ?? [])} value={division} onChange={setDivision} />
        </div>
      </Card>
      {problem || err ? <Alert tone="error">{problem ?? err}</Alert>
        : rows === null ? <Spinner label="Loading deliveries…" />
        : <MillShopView rows={shown} from={from} to={to} />}
    </div>
  );
}

/** The report itself, given the deliveries for the chosen dates. */
export function MillShopView({ rows, from, to }: { rows: Delivery[]; from: string; to: string }) {
  const [side, setSide] = useState<Side>("mill");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [q, setQ] = useState("");

  const groups = useMemo(() => groupDeliveries(rows, side), [rows, side]);
  const picked = pickedId ? groups.find((g) => g.id === pickedId) ?? null : null;

  function open(s: Side, id: string | null) {
    setSide(s);
    setPickedId(id);
    setQ("");
  }

  return (
    <div>
      <div className="mb-4 inline-flex flex-wrap rounded-lg border border-gray-200 bg-white p-1" role="group" aria-label="List by">
        {(["mill", "shop"] as Side[]).map((s) => (
          <button
            key={s}
            aria-pressed={side === s}
            onClick={() => open(s, null)}
            className={cn("rounded-md px-4 py-1.5 text-sm font-medium",
              side === s ? "bg-emerald-600 text-white" : "text-gray-600 hover:bg-gray-50")}
          >
            {s === "mill" ? "🏭 By flour mill" : "🏪 By shopkeeper"}
          </button>
        ))}
      </div>

      {picked ? (
        <Detail key={`${side}:${picked.id}`} group={picked} side={side} from={from} to={to}
          onBack={() => open(side, null)} onOpen={(id) => open(other(side), id)} />
      ) : (
        <Overview groups={groups} side={side} q={q} setQ={setQ} from={from} to={to} onPick={setPickedId} />
      )}
    </div>
  );
}

const matches = (g: Group, q: string) =>
  matchesShop({ shop_name: g.name, shopkeeper_name: g.sub, shop_address: g.zone, shop_phone: g.phone }, q);

function Name({ g }: { g: Group }) {
  const sub = [g.sub !== g.name ? g.sub : null, g.phone].filter(Boolean).join(" · ");
  return (
    <>
      <span className="font-medium text-emerald-700">{g.name}</span>
      {sub && <span className="block text-xs text-gray-400">{sub}</span>}
    </>
  );
}

function Overview({ groups, side, q, setQ, from, to, onPick }: {
  groups: Group[]; side: Side; q: string; setQ: (v: string) => void;
  from: string; to: string; onPick: (id: string) => void;
}) {
  const shown = groups.filter((g) => matches(g, q));
  const shop = side === "shop";
  const partnerHead = shop ? "Mills" : "Shopkeepers";

  function exportCsv() {
    downloadCsv(`${shop ? "shopkeepers" : "mills"}_${from}_to_${to}.csv`, [
      [shop ? "Shop" : "Flour mill", ...(shop ? ["Shopkeeper", "Phone", "Zone"] : []), shop ? "District" : "Shops in",
       partnerHead, "Times", "Days", "10 kg", "15 kg", "20 kg", "Total bags", "Last delivery"],
      ...shown.map((g) => [g.name, ...(shop ? [g.sub, g.phone, g.zone] : []), g.district,
        g.partners, g.times, g.days, g.b10, g.b15, g.b20, g.bags, g.last]),
    ]);
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="w-full sm:w-80">
          <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search"
            placeholder={shop ? "Search shop, name, mobile or zone" : "Search flour mill"} />
        </div>
        <Button variant="secondary" size="sm" onClick={exportCsv} disabled={shown.length === 0}>⬇ Export CSV</Button>
      </div>
      <p className="mb-2 text-sm text-gray-500">
        {plural(shown.length, noun(side))} · {plural(shown.reduce((a, g) => a + g.times, 0), "time")} ·{" "}
        {plural(shown.reduce((a, g) => a + g.bags, 0), "bag")}. Click a {noun(side)} to see the details.
      </p>
      {shown.length === 0 ? (
        <EmptyState>{groups.length === 0 ? "No deliveries between these dates." : "Nothing matches your search."}</EmptyState>
      ) : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>{shop ? "Shopkeeper" : "Flour mill"}</Th>
              {shop ? <Th>Zone</Th> : <Th>Shops in</Th>}
              <Th className="text-right">{shop ? "Got from" : "Gave to"}</Th>
              <Th className="text-right">Times</Th>
              <Th className="text-right">Total bags</Th>
              <Th>Last delivery</Th>
            </tr></thead>
            <tbody>
              {shown.map((g) => (
                <tr key={g.id} onClick={() => onPick(g.id)} className="cursor-pointer hover:bg-emerald-50/60">
                  <Td><button className="text-left hover:underline"><Name g={g} /></button></Td>
                  <Td>{(shop ? g.zone : g.district) ?? "—"}</Td>
                  <Td className="text-right">{plural(g.partners, noun(other(side)))}</Td>
                  <Td className="text-right font-semibold">{g.times.toLocaleString()}</Td>
                  <Td className="text-right font-semibold">{g.bags.toLocaleString()}</Td>
                  <Td className="text-gray-500">{fmtDate(g.last)}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>
      )}
    </div>
  );
}

function Detail({ group, side, from, to, onBack, onOpen }: {
  group: Group; side: Side; from: string; to: string; onBack: () => void; onOpen: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const inner = other(side);
  const partners = useMemo(() => groupDeliveries(group.rows, inner), [group.rows, inner]);
  const shown = partners.filter((g) => matches(g, q));
  const allOpen = shown.length > 0 && shown.every((g) => openIds.has(g.id));

  const toggle = (id: string) => setOpenIds((s) => {
    const n = new Set(s);
    if (!n.delete(id)) n.add(id);
    return n;
  });

  function exportCsv() {
    const safe = group.name.replace(/[^\w-]+/g, "_").slice(0, 40);
    downloadCsv(`${safe}_${from}_to_${to}.csv`, [
      ["Date", "Entered at", "Flour mill", "Shop", "Shopkeeper", "Phone", "Zone", "Truck", "10 kg", "15 kg", "20 kg",
       "Total bags", "Status", "Surveyor", "Surveyed bags", "Deliveries in that survey"],
      ...shown.flatMap((g) => g.rows).map((r) => [
        r.issue_date, fmtDateTime(r.issued_at), r.mill_name, r.shop_name, r.shopkeeper_name, r.shop_phone, r.zone,
        r.track_number, r.disp_10, r.disp_15, r.disp_20, r.disp_total, r.status, r.survey_person_name,
        r.rec_total, r.survey_line_count,
      ]),
    ]);
  }

  return (
    <div>
      <button onClick={onBack} className="mb-3 text-sm font-medium text-emerald-700 hover:underline">
        ← All {noun(side)}s
      </button>
      <h3 className="text-lg font-semibold text-gray-900">{group.name}</h3>
      <p className="mb-4 text-sm text-gray-500">
        {[group.sub !== group.name ? group.sub : null, group.phone, group.zone, group.district].filter(Boolean).join(" · ")}
        <span className="block">{side === "mill" ? "Gave flour" : "Got flour"} from {fmtDate(from)} to {fmtDate(to)}</span>
      </p>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={side === "mill" ? "Shopkeepers" : "Flour mills"} value={group.partners.toLocaleString()} />
        <StatCard label="Times" value={group.times.toLocaleString()} hint={`on ${plural(group.days, "day")}`} />
        <StatCard label="Total bags" value={group.bags.toLocaleString()} />
        <StatCard label="10 / 15 / 20 kg" value={<span className="text-lg">{[group.b10, group.b15, group.b20].map((n) => n.toLocaleString()).join(" / ")}</span>} />
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="w-full sm:w-80">
          <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search"
            placeholder={inner === "shop" ? "Search shop, name, mobile or zone" : "Search flour mill"} />
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={shown.length === 0}
            onClick={() => setOpenIds(allOpen ? new Set() : new Set(shown.map((g) => g.id)))}>
            {allOpen ? "Close all" : "Open all"}
          </Button>
          <Button variant="secondary" size="sm" onClick={exportCsv} disabled={shown.length === 0}>⬇ Export CSV</Button>
        </div>
      </div>

      {shown.length === 0 ? <EmptyState>Nothing matches your search.</EmptyState> : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>{inner === "shop" ? "Shopkeeper" : "Flour mill"}</Th>
              {inner === "shop" && <Th>Zone</Th>}
              <Th className="text-right">Times</Th>
              <Th className="text-right">10 kg</Th><Th className="text-right">15 kg</Th><Th className="text-right">20 kg</Th>
              <Th className="text-right">Total bags</Th>
              <Th>Last delivery</Th>
            </tr></thead>
            <tbody>
              {shown.map((g) => {
                const isOpen = openIds.has(g.id);
                return (
                  <Fragment key={g.id}>
                    <tr onClick={() => toggle(g.id)} className={cn("cursor-pointer hover:bg-emerald-50/60", isOpen && "bg-emerald-50/60")}>
                      <Td>
                        <button aria-expanded={isOpen} className="flex items-start gap-2 text-left">
                          <span className="text-gray-400">{isOpen ? "▾" : "▸"}</span>
                          <span><Name g={g} /></span>
                        </button>
                      </Td>
                      {inner === "shop" && <Td>{g.zone ?? "—"}</Td>}
                      <Td className="text-right font-semibold">{g.times}</Td>
                      <Td className="text-right">{g.b10.toLocaleString()}</Td>
                      <Td className="text-right">{g.b15.toLocaleString()}</Td>
                      <Td className="text-right">{g.b20.toLocaleString()}</Td>
                      <Td className="text-right font-semibold">{g.bags.toLocaleString()}</Td>
                      <Td className="text-gray-500">{fmtDate(g.last)}</Td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={inner === "shop" ? 8 : 7} className="border-b border-gray-200 bg-gray-50 px-4 py-3">
                          <Deliveries rows={g.rows} />
                          <button onClick={() => onOpen(g.id)} className="mt-2 text-xs font-medium text-emerald-700 hover:underline">
                            {inner === "shop" ? "See every mill that supplied this shopkeeper →" : "See every shopkeeper this mill supplied →"}
                          </button>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </TableWrap>
        </Card>
      )}
    </div>
  );
}

/** Each delivery between one mill and one shop. */
function Deliveries({ rows }: { rows: Delivery[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <TableWrap>
        <thead><tr>
          <Th>Date</Th><Th>Truck</Th>
          <Th className="text-right">10 kg</Th><Th className="text-right">15 kg</Th><Th className="text-right">20 kg</Th>
          <Th className="text-right">Bags given</Th><Th>Survey</Th><Th className="text-right">Surveyed bags</Th><Th>Photos</Th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.line_id}>
              <Td>{fmtDate(r.issue_date)}<span className="block text-xs text-gray-400">entered {fmtDateTime(r.issued_at)}</span></Td>
              <Td>{r.track_number}</Td>
              <Td className="text-right">{r.disp_10}</Td>
              <Td className="text-right">{r.disp_15}</Td>
              <Td className="text-right">{r.disp_20}</Td>
              <Td className="text-right font-semibold">{r.disp_total}</Td>
              <Td>
                {r.status === "surveyed" ? <Badge color="green">Surveyed</Badge>
                  : r.status === "pending" ? <Badge color="amber">Pending</Badge>
                  : <Badge color="red">Missed</Badge>}
                {r.survey_person_name && <span className="block text-xs text-gray-400">{r.survey_person_name}</span>}
              </Td>
              <Td className="text-right">
                {r.rec_total ?? "—"}
                {(r.survey_line_count ?? 0) > 1 && (
                  <span className="block text-xs text-gray-400">1 survey for {r.survey_line_count} deliveries</span>
                )}
              </Td>
              <Td>
                <div className="flex gap-1">
                  <PhotoThumb url={r.issue_photo_url} lat={r.issue_photo_lat} lng={r.issue_photo_lng} />
                  <PhotoThumb url={r.survey_photo_url} lat={r.survey_photo_lat} lng={r.survey_photo_lng} />
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </div>
  );
}
