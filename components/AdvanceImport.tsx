"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Alert, Button, Field, Input, Select, Td, Th, TableWrap, cn } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { downloadCsv } from "@/lib/format";

/**
 * DFC entry of a mill's expected advances for a day — either from a filled-in
 * sheet or one shop at a time.
 *
 * All matching, validation and writing happens server-side in
 * `dfc_import_advances`, which is called twice: once with commit = false to
 * build the preview below, then with commit = true once the DFC confirms.
 * A row that cannot be imported is reported and skipped; the rest still go in.
 */

const SAMPLE_HEADERS = [
  "Date",
  "Shopkeeper number",
  "flour mill email",
  "shop name",
  "address",
  "shop longitude",
  "latitude",
  "10kg",
  "15kg",
  "20kg",
];

/** One row as the server expects it. */
interface OutRow {
  row: number;
  date: string;
  phone: string;
  mill_email: string;
  shop_name: string;
  address: string;
  lng: string;
  lat: string;
  b10: string;
  b15: string;
  b20: string;
}

/** One row as the server reports it back. */
interface ResultRow {
  row: number;
  ok: boolean;
  action?: "add" | "replace" | "new_shop";
  error?: string;
  supply_date?: string;
  mill_name?: string;
  shop_name?: string;
  phone?: string;
  bags?: [number, number, number];
  was?: [number, number, number] | null;
  new_shop?: boolean;
}

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);

/** Minimal RFC-4180-ish CSV parser (handles quotes and embedded commas). */
function parseCsv(text: string): string[][] {
  const clean = text.split(CR).join("");
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQ = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (inQ) {
      if (c === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === LF) { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  row.push(field);
  rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim().length > 0));
}

/** Header text → the key we read it by, so small wording changes still match. */
function headerKey(h: string): string {
  const t = h.trim().toLowerCase();
  if (t.startsWith("date")) return "date";
  if (t.includes("number") && t.includes("shop")) return "phone";
  if (t.includes("phone") || t.includes("cell")) return "phone";
  if (t.includes("mill")) return "mill_email";
  if (t.includes("shop") && t.includes("name")) return "shop_name";
  if (t.includes("address")) return "address";
  if (t.includes("long")) return "lng";
  if (t.includes("lat")) return "lat";
  if (t.includes("10")) return "b10";
  if (t.includes("15")) return "b15";
  if (t.includes("20")) return "b20";
  return t;
}

/**
 * Excel writes dates in whatever the machine's locale is, so accept the common
 * shapes and normalise to YYYY-MM-DD. Anything else is handed to the server
 * untouched, which rejects it with a clear message.
 */
function normaliseDate(raw: string): string {
  const v = raw.trim();
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(v)) {
    const [y, m, d] = v.split("-");
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  // dd/mm/yyyy or dd-mm-yyyy — day first, which is how dates are written here.
  const m1 = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m1) {
    const [, d, m, y] = m1;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  return v;
}

function todayKarachi(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
}
function tomorrowKarachi(): string {
  const d = new Date(Date.now() + 86400000);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
}

export function downloadAdvanceSample() {
  // Two illustrative rows: an existing shop, and one the system has never seen.
  downloadCsv("expected_advances_sample.csv", [
    SAMPLE_HEADERS,
    [todayKarachi(), "03001234567", "mill@example.com", "Ali Kiryana Store",
     "Main Bazaar, Shahkot", "73.700000", "31.450000", 10, 5, 2],
    [tomorrowKarachi(), "03009876543", "mill@example.com", "New Flour Point",
     "Street 4, Sangla Hill", "73.380000", "31.720000", 0, 8, 4],
  ]);
}

/* ------------------------------------------------------------------ upload */

export function AdvanceUpload({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<OutRow[]>([]);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<ResultRow[] | null>(null);
  const [results, setResults] = useState<ResultRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileName(f.name);
    setErr(null);
    setPreview(null);
    setResults(null);
    const reader = new FileReader();
    reader.onload = () => {
      const grid = parseCsv(String(reader.result ?? ""));
      if (grid.length < 2) {
        setErr("No rows found. Download the sample and fill it in, one row per shop.");
        setRows([]);
        return;
      }
      const keys = grid[0].map(headerKey);
      const out: OutRow[] = grid.slice(1).map((cols, i) => {
        const o: Record<string, string> = {};
        keys.forEach((k, j) => (o[k] = (cols[j] ?? "").trim()));
        return {
          row: i + 2, // +2 so the number matches the spreadsheet's own row
          date: normaliseDate(o.date ?? ""),
          phone: o.phone ?? "",
          mill_email: o.mill_email ?? "",
          shop_name: o.shop_name ?? "",
          address: o.address ?? "",
          lng: o.lng ?? "",
          lat: o.lat ?? "",
          b10: o.b10 ?? "",
          b15: o.b15 ?? "",
          b20: o.b20 ?? "",
        };
      });
      setRows(out);
    };
    reader.readAsText(f);
  }

  async function run(commit: boolean) {
    setBusy(true);
    setErr(null);
    // Send the sheet in slices so a very large file never runs into the
    // database's per-request time limit. Rows are independent, so slicing
    // gives the same result as one big request.
    const SLICE = 500;
    const out: ResultRow[] = [];
    for (let i = 0; i < rows.length; i += SLICE) {
      const { data, error } = await supabase.rpc("dfc_import_advances", {
        p_rows: rows.slice(i, i + SLICE),
        p_commit: commit,
      });
      if (error) {
        setBusy(false);
        setErr(
          (out.length ? `Stopped after ${out.length} rows` + (commit ? " (those were saved)" : "") + ": " : "") +
            error.message,
        );
        return;
      }
      out.push(...(((data as { rows?: ResultRow[] })?.rows ?? []) as ResultRow[]));
    }
    setBusy(false);
    if (commit) { setResults(out); onDone(); }
    else setPreview(out);
  }

  const shown = results ?? preview;
  const okCount = shown?.filter((r) => r.ok).length ?? 0;
  const badCount = shown?.filter((r) => !r.ok).length ?? 0;
  const newShops = shown?.filter((r) => r.ok && r.new_shop).length ?? 0;

  return (
    <Modal open onClose={onClose} size="lg" title="Upload expected advances">
      {!shown && (
        <>
          <div className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-900">
            <ol className="ml-4 list-decimal space-y-1">
              <li>Download the sample and fill one row per shop.</li>
              <li>
                <strong>Date</strong> can only be today or tomorrow — a sheet is accepted on
                its own date or the day before, never after that date has passed.
              </li>
              <li>
                Shops are matched on <strong>shopkeeper number</strong> and mills on
                <strong> flour mill email</strong>. A shop we don&apos;t know yet is created for
                you and flagged so you can add its zone, licence number and map pin.
              </li>
              <li>You&apos;ll see exactly what will change before anything is saved.</li>
            </ol>
            <div className="mt-3">
              <Button variant="secondary" size="sm" onClick={downloadAdvanceSample}>
                ⬇ Download sample file
              </Button>
            </div>
          </div>

          <label className="mt-4 block">
            <span className="mb-1 block text-sm font-medium text-gray-700">Filled-in file</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={onFile}
              className="block w-full rounded-lg border border-gray-300 p-2 text-sm"
            />
          </label>
          {fileName && (
            <p className="mt-2 text-xs text-gray-500">
              {fileName} — {rows.length} row{rows.length === 1 ? "" : "s"} read.
            </p>
          )}
          {err && <div className="mt-3"><Alert tone="error">{err}</Alert></div>}

          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button onClick={() => run(false)} disabled={busy || rows.length === 0}>
              {busy ? "Checking…" : "Check the file"}
            </Button>
          </div>
        </>
      )}

      {shown && (
        <>
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            <span className="rounded-full bg-emerald-100 px-3 py-1 font-medium text-emerald-800">
              {okCount} row{okCount === 1 ? "" : "s"} {results ? "imported" : "ready"}
            </span>
            {newShops > 0 && (
              <span className="rounded-full bg-amber-100 px-3 py-1 font-medium text-amber-800">
                {newShops} new shop{newShops === 1 ? "" : "s"} {results ? "created" : "to create"}
              </span>
            )}
            {badCount > 0 && (
              <span className="rounded-full bg-rose-100 px-3 py-1 font-medium text-rose-800">
                {badCount} row{badCount === 1 ? "" : "s"} skipped
              </span>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto rounded-lg border border-gray-200">
            <TableWrap>
              <thead><tr>
                <Th>Row</Th><Th>Date</Th><Th>Mill</Th><Th>Shop</Th>
                <Th className="text-center">Bags 10/15/20</Th><Th>What happens</Th>
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.row} className={r.ok ? undefined : "bg-rose-50/50"}>
                    <Td className="text-gray-400">{r.row}</Td>
                    <Td>{r.supply_date ?? "—"}</Td>
                    <Td>{r.mill_name ?? "—"}</Td>
                    <Td className="font-medium">
                      {r.shop_name || "—"}
                      {r.phone && <span className="block text-xs text-gray-400">{r.phone}</span>}
                    </Td>
                    <Td className="text-center">
                      {r.bags ? r.bags.join(" / ") : "—"}
                      {r.was && (
                        <span className="block text-xs text-amber-700">
                          was {r.was.join(" / ")}
                        </span>
                      )}
                    </Td>
                    <Td>
                      {!r.ok ? (
                        <span className="text-xs text-rose-700">{r.error}</span>
                      ) : (
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-xs font-medium",
                            r.action === "new_shop"
                              ? "bg-amber-100 text-amber-800"
                              : r.action === "replace"
                                ? "bg-blue-100 text-blue-800"
                                : "bg-emerald-100 text-emerald-800"
                          )}
                        >
                          {r.action === "new_shop"
                            ? results ? "shop created" : "create shop + add"
                            : r.action === "replace"
                              ? results ? "replaced" : "replaces existing"
                              : results ? "added" : "added"}
                        </span>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </div>

          {err && <div className="mt-3"><Alert tone="error">{err}</Alert></div>}

          {results ? (
            <div className="mt-5 flex justify-end">
              <Button onClick={onClose}>Done</Button>
            </div>
          ) : (
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setPreview(null)} disabled={busy}>
                Back
              </Button>
              <Button onClick={() => run(true)} disabled={busy || okCount === 0}>
                {busy ? "Importing…" : `Import ${okCount} row${okCount === 1 ? "" : "s"}`}
              </Button>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------ manual entry */

export interface MillOption { id: string; name: string }

export function AdvanceManualAdd({
  mills,
  onClose,
  onDone,
}: {
  /** Active mills in this DFC's district. */
  mills: MillOption[];
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [millId, setMillId] = useState(mills[0]?.id ?? "");
  const [date, setDate] = useState(todayKarachi());
  const [phone, setPhone] = useState("");
  const [b10, setB10] = useState("");
  const [b15, setB15] = useState("");
  const [b20, setB20] = useState("");
  const [check, setCheck] = useState<ResultRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const total = (Number(b10) || 0) + (Number(b15) || 0) + (Number(b20) || 0);

  async function run(commit: boolean) {
    setBusy(true);
    setErr(null);
    const { data, error } = await supabase.rpc("dfc_import_advances", {
      p_rows: [{
        row: 1, date, phone: phone.trim(), mill_id: millId,
        shop_name: "", address: "", lat: "", lng: "",
        b10: b10 || "0", b15: b15 || "0", b20: b20 || "0",
      }],
      p_commit: commit,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    const r = ((data as { rows?: ResultRow[] })?.rows ?? [])[0];
    if (!r) { setErr("Nothing came back — try again."); return; }
    if (!r.ok) { setErr(r.error ?? "That entry was rejected."); setCheck(null); return; }
    if (commit) {
      onDone(
        `${r.bags?.join(" / ")} bags recorded for ${r.shop_name} on ${r.supply_date}` +
        (r.new_shop ? " — a new shop was created and needs its zone, licence number and map pin." : ".")
      );
    } else setCheck(r);
  }

  return (
    <Modal open onClose={onClose} title="Add an expected advance">
      {mills.length === 0 ? (
        <Alert tone="error">There are no active flour mills in your district yet.</Alert>
      ) : (
        <div className="space-y-4">
          <Field label="Flour mill" required>
            <Select value={millId} onChange={(e) => { setMillId(e.target.value); setCheck(null); }}>
              {mills.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </Select>
          </Field>

          <Field label="Supply date" required hint="Today or tomorrow only">
            <Input
              type="date"
              min={todayKarachi()}
              max={tomorrowKarachi()}
              value={date}
              onChange={(e) => { setDate(e.target.value); setCheck(null); }}
            />
          </Field>

          <Field label="Shopkeeper number" required hint="03XXXXXXXXX — a shop we don't know yet is created for you">
            <Input
              inputMode="numeric"
              value={phone}
              onChange={(e) => { setPhone(e.target.value); setCheck(null); }}
              placeholder="03001234567"
            />
          </Field>

          <div className="grid grid-cols-3 gap-3">
            <Field label="10 kg bags">
              <Input type="number" min={0} value={b10} onChange={(e) => { setB10(e.target.value); setCheck(null); }} />
            </Field>
            <Field label="15 kg bags">
              <Input type="number" min={0} value={b15} onChange={(e) => { setB15(e.target.value); setCheck(null); }} />
            </Field>
            <Field label="20 kg bags">
              <Input type="number" min={0} value={b20} onChange={(e) => { setB20(e.target.value); setCheck(null); }} />
            </Field>
          </div>

          {err && <Alert tone="error">{err}</Alert>}

          {check && (
            <div className="rounded-lg bg-gray-50 p-4 text-sm text-gray-700">
              <p>
                {check.new_shop ? (
                  <>
                    No shop is registered on <strong>{check.phone}</strong>. Saving will create{" "}
                    <strong>{check.shop_name}</strong> and flag it so you can add its zone,
                    licence number and map pin.
                  </>
                ) : (
                  <>
                    Shop: <strong>{check.shop_name}</strong>
                  </>
                )}
              </p>
              <p className="mt-1">
                {check.bags?.join(" / ")} bags for <strong>{check.mill_name}</strong> on{" "}
                <strong>{check.supply_date}</strong>
                {check.was && (
                  <> — this <strong>replaces</strong> the {check.was.join(" / ")} already on file.</>
                )}
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            {!check ? (
              <Button onClick={() => run(false)} disabled={busy || !phone.trim() || total === 0}>
                {busy ? "Checking…" : "Check"}
              </Button>
            ) : (
              <Button onClick={() => run(true)} disabled={busy}>
                {busy ? "Saving…" : "Confirm and save"}
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
