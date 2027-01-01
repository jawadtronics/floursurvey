"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Field, Input, Spinner } from "@/components/ui";
import { MillShopView } from "@/components/MillShopReport";
import { readReport, type Entry, type ReportData } from "@/lib/millShop";

export type ReportReply = ({ ok: true } & ReportData) | { ok: false; reason?: string };

const REASON: Record<string, string> = {
  pin_wrong: "That PIN is not right.",
  pin_required: "Enter the PIN to look at other dates.",
  too_long: "Pick 31 days or less.",
  unavailable: "The server did not answer just now. Please try again in a moment.",
  offline: "Could not connect. Check your internet connection and try again.",
};

/**
 * "How many times" on a public link. Today is open to everyone; any other
 * date needs the link's PIN, which the database checks.
 */
export function PublicReport({ today, pin, onPin, load }: {
  today: string;
  /** The PIN already given on this visit, if any. */
  pin: string | null;
  onPin: (pin: string) => void;
  load: (from: string, to: string, pin: string | null) => Promise<ReportReply>;
}) {
  const [range, setRange] = useState({ from: today, to: today });
  const [draft, setDraft] = useState(range);
  const [typed, setTyped] = useState("");
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const newest = useRef(0);

  const needsPin = !(draft.from === today && draft.to === today) && !pin;

  /** Load and show a range. What is on screen stays until the new figures arrive. */
  const go = useCallback(async (from: string, to: string, withPin: string | null) => {
    const id = ++newest.current;
    setBusy(true);
    setErr(null);
    const r = await load(from, to, withPin);
    if (id !== newest.current) return false; // a later choice replaced this one
    setBusy(false);
    if (!r.ok) { setErr(REASON[r.reason ?? ""] ?? "Could not load these dates."); return false; }
    setRows(readReport(r));
    setRange({ from, to });
    return true;
  }, [load]);

  useEffect(() => { go(today, today, null); }, [go, today]);

  async function show() {
    if (!draft.from || !draft.to) { setErr("Pick both dates."); return; }
    if (draft.from > draft.to) { setErr("The from date is after the to date."); return; }
    if ((await go(draft.from, draft.to, pin ?? (typed || null))) && needsPin) { onPin(typed); setTyped(""); }
  }

  return (
    <div>
      <Card className="mb-4 p-4">
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="From date"><Input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></Field>
          <Field label="To date"><Input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></Field>
          {needsPin && (
            <Field label="PIN">
              <Input type="password" inputMode="numeric" value={typed} placeholder="••••"
                onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, 8))}
                onKeyDown={(e) => { if (e.key === "Enter" && typed.length >= 4) show(); }} />
            </Field>
          )}
          <div className="flex gap-2">
            <Button onClick={show} disabled={busy || (needsPin && typed.length < 4)}>{busy ? "Loading…" : "Show"}</Button>
            {!(range.from === today && range.to === today) && (
              <Button variant="secondary" onClick={() => { setDraft({ from: today, to: today }); go(today, today, null); }}>Today</Button>
            )}
          </div>
        </div>
        <p className="mt-2 text-xs text-gray-500">Today is open to everyone. Other dates need the PIN, up to 31 days at a time.</p>
      </Card>
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}
      {rows === null ? (busy && <Spinner label="Loading…" />) : <MillShopView rows={rows} from={range.from} to={range.to} startWith="shop" />}
    </div>
  );
}
