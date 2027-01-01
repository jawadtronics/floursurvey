"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  Alert, Badge, Button, Card, EmptyState, Field, Input, Select, Spinner, StatCard, Td, Th, TableWrap, cn,
} from "@/components/ui";
import { CategoryBadge, CategoryFilter, GiverFilter } from "@/components/CategoryFilter";
import { DivisionFilter } from "@/components/DivisionFilter";
import { districtsOf, useDivisions } from "@/lib/divisions";
import { downloadCsv, fmtDate } from "@/lib/format";
import { groupEntries, readReport, type Entry, type Group, type ReportData, type Side } from "@/lib/millShop";
import { categoryLabel, giverLabel, matchesCategory, matchesGiver } from "@/lib/shopCategory";
import { matchesShop } from "@/lib/shopSearch";

/** YYYY-MM-DD in Karachi, `back` days ago. */
function day(back = 0): string {
  return new Date(Date.now() - back * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
}

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
const other = (s: Side): Side => (s === "mill" ? "shop" : "mill");
const noun = (s: Side) => (s === "mill" ? "supplier" : "shopkeeper");
const GIVER_HEAD = "Flour mill / Tandoor Adder";

/**
 * How many times an expected advance was made between two dates, from either
 * side: a mill (or Tandoor Adder) and its shopkeepers, or a shopkeeper and
 * whoever made advances for it. Flour issued is shown beside it.
 */
export function MillShopReport({ startWith = "mill" }: { startWith?: Side }) {
  const supabase = useMemo(() => createClient(), []);
  const [from, setFrom] = useState(() => day(6));
  const [to, setTo] = useState(() => day());
  const [rows, setRows] = useState<Entry[] | null>(null);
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
      const { data, error } = await supabase.rpc("get_advance_report", { p_from: from, p_to: to });
      // A slower answer for the previous dates must not replace this one.
      if (!live) return;
      if (error) setErr(error.message);
      else setRows(readReport(data as ReportData));
    })();
    return () => { live = false; };
  }, [supabase, from, to, problem]);

  const shown = useMemo(
    () => (rows ?? []).filter((r) => divs.matches(division, r.shop.district)),
    [rows, divs, division],
  );

  return (
    <div>
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="From date"><Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To date"><Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
          <DivisionFilter divs={divs} districts={districtsOf((rows ?? []).map((r) => r.shop))} value={division} onChange={setDivision} />
        </div>
      </Card>
      {problem || err ? <Alert tone="error">{problem ?? err}</Alert>
        : rows === null ? <Spinner label="Loading expected advances…" />
        : <MillShopView rows={shown} from={from} to={to} startWith={startWith} />}
    </div>
  );
}

/** The report itself, given the entries for the chosen dates. Also used by the public link page. */
export function MillShopView({ rows, from, to, startWith = "mill" }: {
  rows: Entry[]; from: string; to: string; startWith?: Side;
}) {
  const [side, setSide] = useState<Side>(startWith);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("all");
  const [giver, setGiver] = useState("all");
  const [district, setDistrict] = useState("all");

  const districts = districtsOf(rows.map((r) => r.shop));
  // A district that is no longer on screen must not silently hide everything.
  const inDistrict = districts.includes(district) ? district : "all";
  const scoped = useMemo(
    () => rows.filter((r) => matchesCategory(category, r.shop.category) && matchesGiver(giver, r.giver.role)
      && (inDistrict === "all" || r.shop.district === inDistrict)),
    [rows, category, giver, inDistrict],
  );
  const groups = useMemo(() => groupEntries(scoped, side), [scoped, side]);
  const picked = pickedId ? groups.find((g) => g.id === pickedId) ?? null : null;

  function open(s: Side, id: string | null) {
    setSide(s);
    setPickedId(id);
    setQ("");
  }

  return (
    <div>
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <GiverFilter value={giver} onChange={setGiver} />
          <CategoryFilter value={category} onChange={setCategory} />
          {districts.length > 1 && (
            <Field label="District">
              <Select value={inDistrict} onChange={(e) => setDistrict(e.target.value)}>
                <option value="all">All districts</option>
                {districts.map((d) => <option key={d}>{d}</option>)}
              </Select>
            </Field>
          )}
        </div>
      </Card>

      <div className="mb-4 inline-flex flex-wrap rounded-lg border border-gray-200 bg-white p-1" role="group" aria-label="List by">
        {(["mill", "shop"] as Side[]).map((s) => (
          <button
            key={s}
            aria-pressed={side === s}
            onClick={() => open(s, null)}
            className={cn("rounded-md px-4 py-1.5 text-sm font-medium",
              side === s ? "bg-emerald-600 text-white" : "text-gray-600 hover:bg-gray-50")}
          >
            {s === "mill" ? "🏭 By flour mill / Tandoor Adder" : "🏪 By shopkeeper"}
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
      <span className="block max-w-72 whitespace-normal font-medium text-emerald-700">{g.name}</span>
      {sub && <span className="block max-w-72 whitespace-normal text-xs text-gray-400">{sub}</span>}
    </>
  );
}

/** What kind of shop, or what kind of supplier. */
function Kind({ g }: { g: Group }) {
  if (g.role) return <Badge color={g.role === "tandoor_adder" ? "amber" : "gray"}>{giverLabel(g.role)}</Badge>;
  return <CategoryBadge category={g.category} />;
}
const kindText = (g: Group) => (g.role ? giverLabel(g.role) : categoryLabel(g.category));

/** The four figures every list shows: expected beside issued. */
const FigureHeads = () => (
  <>
    <Th className="text-right">Times expected</Th>
    <Th className="text-right">Times issued</Th>
    <Th className="text-right">Expected bags</Th>
    <Th className="text-right">Issued bags</Th>
  </>
);
function Figures({ g }: { g: Group }) {
  return (
    <>
      <Td className="text-right font-semibold">{g.times.toLocaleString()}</Td>
      <Td className="text-right text-gray-500">{g.issuedTimes.toLocaleString()}</Td>
      <Td className="text-right font-semibold">{g.expected.toLocaleString()}</Td>
      <Td className="text-right text-gray-500">{g.issued.toLocaleString()}</Td>
    </>
  );
}

function Overview({ groups, side, q, setQ, from, to, onPick }: {
  groups: Group[]; side: Side; q: string; setQ: (v: string) => void;
  from: string; to: string; onPick: (id: string) => void;
}) {
  const shown = groups.filter((g) => matches(g, q));
  const shop = side === "shop";

  function exportCsv() {
    downloadCsv(`${shop ? "shopkeepers" : "suppliers"}_${from}_to_${to}.csv`, [
      [...(shop ? ["Shop", "Shopkeeper", "Phone", "Zone", "Category", "District", "Given by (how many)"]
        : [GIVER_HEAD, "Type", "Shops in", "Shopkeepers"]),
       "Times expected", "Times issued", "Expected bags", "Issued bags", "Last date"],
      ...shown.map((g) => [
        ...(shop ? [g.name, g.sub, g.phone, g.zone, kindText(g), g.district] : [g.name, kindText(g), g.district]),
        g.partners, g.times, g.issuedTimes, g.expected, g.issued, g.last]),
    ]);
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="w-full sm:w-80">
          <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search"
            placeholder={shop ? "Search shop, name, mobile or zone" : "Search by name"} />
        </div>
        <Button variant="secondary" size="sm" onClick={exportCsv} disabled={shown.length === 0}>⬇ Export CSV</Button>
      </div>
      <p className="mb-2 text-sm text-gray-500">
        {plural(shown.length, noun(side))} · {plural(shown.reduce((a, g) => a + g.times, 0), "expected advance")} ·{" "}
        {plural(shown.reduce((a, g) => a + g.expected, 0), "bag")} expected,{" "}
        {shown.reduce((a, g) => a + g.issued, 0).toLocaleString()} issued. Click a {noun(side)} to see who and when.
      </p>
      {shown.length === 0 ? (
        <EmptyState>{groups.length === 0 ? "No expected advances match these dates and filters." : "Nothing matches your search."}</EmptyState>
      ) : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>{shop ? "Shopkeeper" : GIVER_HEAD}</Th>
              <Th>{shop ? "Category" : "Type"}</Th>
              {shop ? <Th>Zone</Th> : <Th>Shops in</Th>}
              <Th className="text-right">{shop ? "Given by" : "Gave to"}</Th>
              <FigureHeads />
              <Th>Last date</Th>
            </tr></thead>
            <tbody>
              {shown.map((g) => (
                <tr key={g.id} onClick={() => onPick(g.id)} className="cursor-pointer hover:bg-emerald-50/60">
                  <Td><button className="text-left hover:underline"><Name g={g} /></button></Td>
                  <Td><Kind g={g} /></Td>
                  <Td>{(shop ? g.zone : g.district) ?? "—"}</Td>
                  <Td className="text-right">{plural(g.partners, noun(other(side)))}</Td>
                  <Figures g={g} />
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
  const partners = useMemo(() => groupEntries(group.rows, inner), [group.rows, inner]);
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
      ["Date", GIVER_HEAD, "Type", "Shop", "Shopkeeper", "Phone", "Zone", "Category",
       "Expected 10 kg", "Expected 15 kg", "Expected 20 kg", "Expected bags",
       "Issued 10 kg", "Issued 15 kg", "Issued 20 kg", "Issued bags", "Trucks", "Truck numbers", "Surveyed"],
      ...shown.flatMap((g) => g.rows).map((r) => [
        r.date, r.giver.name, giverLabel(r.giver.role), r.shop.shop, r.shop.name, r.shop.phone, r.shop.zone,
        categoryLabel(r.shop.category), r.e10, r.e15, r.e20, r.expected, r.i10, r.i15, r.i20, r.issued,
        r.trucks, r.truckNames, r.surveyed ? "yes" : "no",
      ]),
    ]);
  }

  return (
    <div>
      <button onClick={onBack} className="mb-3 text-sm font-medium text-emerald-700 hover:underline">
        ← All {noun(side)}s
      </button>
      <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-gray-900">{group.name} <Kind g={group} /></h3>
      <p className="mb-4 text-sm text-gray-500">
        {[group.sub !== group.name ? group.sub : null, group.phone, group.zone, group.district].filter(Boolean).join(" · ")}
        <span className="block">Expected advances from {fmtDate(from)} to {fmtDate(to)}</span>
      </p>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={side === "mill" ? "Shopkeepers" : "Given by"} value={group.partners.toLocaleString()} />
        <StatCard label="Times expected" value={group.times.toLocaleString()} hint={`${group.issuedTimes.toLocaleString()} times issued`} />
        <StatCard label="Expected bags" value={group.expected.toLocaleString()} />
        <StatCard label="Issued bags" value={group.issued.toLocaleString()}
          hint={group.expected > 0 ? `${Math.round((group.issued / group.expected) * 100)}% of expected` : undefined} />
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="w-full sm:w-80">
          <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search"
            placeholder={inner === "shop" ? "Search shop, name, mobile or zone" : "Search by name"} />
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
              <Th>{inner === "shop" ? "Shopkeeper" : GIVER_HEAD}</Th>
              <Th>{inner === "shop" ? "Category" : "Type"}</Th>
              {inner === "shop" && <Th>Zone</Th>}
              <FigureHeads />
              <Th>Last date</Th>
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
                      <Td><Kind g={g} /></Td>
                      {inner === "shop" && <Td>{g.zone ?? "—"}</Td>}
                      <Figures g={g} />
                      <Td className="text-gray-500">{fmtDate(g.last)}</Td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={inner === "shop" ? 8 : 7} className="border-b border-gray-200 bg-gray-50 px-4 py-3">
                          <Days rows={g.rows} />
                          <button onClick={() => onOpen(g.id)} className="mt-2 text-xs font-medium text-emerald-700 hover:underline">
                            {inner === "shop" ? "See everyone who made advances for this shopkeeper →" : "See every shopkeeper this supplier made advances for →"}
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

/** Each day between one supplier and one shop. */
function Days({ rows }: { rows: Entry[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <TableWrap>
        <thead><tr>
          <Th>Date</Th>
          <Th className="text-center">Expected (10/15/20)</Th><Th className="text-right">Expected bags</Th>
          <Th className="text-center">Issued (10/15/20)</Th><Th className="text-right">Issued bags</Th>
          <Th>Trucks</Th><Th>Survey</Th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.date}>
              <Td>{fmtDate(r.date)}</Td>
              <Td className="text-center text-xs text-gray-600">{r.e10} / {r.e15} / {r.e20}</Td>
              <Td className="text-right font-semibold">{r.expected.toLocaleString()}</Td>
              <Td className="text-center text-xs text-gray-600">{r.i10} / {r.i15} / {r.i20}</Td>
              <Td className="text-right">{r.issued.toLocaleString()}</Td>
              <Td className="text-gray-500">{r.trucks === 0 ? "—" : r.truckNames ?? plural(r.trucks, "truck")}</Td>
              <Td>{r.surveyed ? <Badge color="green">Surveyed</Badge> : <span className="text-gray-400">—</span>}</Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </div>
  );
}
