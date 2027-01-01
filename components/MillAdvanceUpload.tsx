"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Alert, Button, Td, Th, TableWrap } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { downloadXlsx, readXlsx } from "@/lib/xlsx";

/** What mill_lookup_shops returns for each phone. null "left" = no limit. */
export interface ShopLookup {
  phone: string;
  found: boolean;
  /** Registered, but a Tandoor Adder may only supply tandoors. */
  not_tandoor?: boolean;
  shopkeeper_id?: string;
  shopkeeper_name?: string;
  shop_name?: string;
  shop_address?: string | null;
  shop_phone?: string | null;
  zone?: string | null;
  special?: boolean;
  left10?: number | null;
  left15?: number | null;
  left20?: number | null;
}

export interface UploadLine {
  shopkeeper_id: string;
  shopkeeper_name: string;
  shop_name: string;
  bags_10: number;
  bags_15: number;
  bags_20: number;
}

/** "10 kg 120 · 15 kg 40 · 20 kg no limit", or null when no quota applies. */
export function quotaText(q: Pick<ShopLookup, "left10" | "left15" | "left20">): string | null {
  if (q.left10 == null && q.left15 == null && q.left20 == null) return null;
  const f = (v: number | null | undefined) => (v == null ? "no limit" : String(v));
  return `10 kg ${f(q.left10)} · 15 kg ${f(q.left15)} · 20 kg ${f(q.left20)}`;
}

/** Which bag sizes go over what is left. Empty = fits. */
export function overQuota(
  q: Pick<ShopLookup, "left10" | "left15" | "left20">,
  b10: number, b15: number, b20: number,
): string[] {
  const out: string[] = [];
  if (q.left10 != null && b10 > q.left10) out.push(`10 kg (only ${q.left10} left)`);
  if (q.left15 != null && b15 > q.left15) out.push(`15 kg (only ${q.left15} left)`);
  if (q.left20 != null && b20 > q.left20) out.push(`20 kg (only ${q.left20} left)`);
  return out;
}

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "").split(CR).join("");
  const rows: string[][] = [];
  let field = "", row: string[] = [], inQ = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (inQ) {
      if (c === '"') { if (clean[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === LF) { row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  row.push(field); rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim().length > 0));
}

/** Header -> field, forgiving about case, spaces and "kg". */
function headerKey(h: string): string | null {
  const k = h.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (k.includes("phone") || k.includes("number") || k.includes("cell") || k.includes("mobile")) return "phone";
  if (k.includes("name")) return "name";
  if (k.startsWith("10")) return "b10";
  if (k.startsWith("15")) return "b15";
  if (k.startsWith("20")) return "b20";
  return null;
}

const digits = (s: string) => s.replace(/[^0-9]/g, "").slice(-10);

interface PreviewRow {
  row: number;
  phone: string;
  fileName: string;
  b10: number; b15: number; b20: number;
  ok: boolean;
  reason?: string;
  lookup?: ShopLookup;
}

export function downloadMillAdvanceSample() {
  downloadXlsx(
    "expected_supply_sample.xlsx",
    ["Shopkeeper phone", "Shopkeeper name", "10kg", "15kg", "20kg"],
    [
      ["03001234567", "Ali Kiryana Store", 50, 0, 20],
      ["03007654321", "Usman Traders", 100, 10, 0],
    ],
    { textCols: [0], sheetName: "Expected supply" },
  );
}

/**
 * A mill uploads many shopkeepers at once. Only shops already registered in
 * the mill's district are accepted; each row is checked against the shop's
 * daily quota for the chosen date. Accepted rows join the form's list — the
 * mill still presses Submit Advance, exactly as with one-by-one adding.
 */
export function MillAdvanceUpload({
  supplyDate,
  already,
  onAccept,
  onClose,
}: {
  supplyDate: string;
  /** Shopkeeper ids already on the form, so they aren't added twice. */
  already: string[];
  onAccept: (lines: UploadLine[]) => void;
  onClose: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);

  async function onFile(f: File) {
    setErr(null); setPreview(null); setFileName(f.name); setBusy(true);
    try {
      const grid = /\.xlsx$/i.test(f.name) ? await readXlsx(f) : parseCsv(await f.text());
      if (grid.length < 2) throw new Error("No rows found. Start from the sample file.");
      const keys = grid[0].map(headerKey);
      if (!keys.includes("phone")) throw new Error("The file needs a \"Shopkeeper phone\" column. Start from the sample file.");
      const raw = grid.slice(1).map((cols, i) => {
        const o: Record<string, string> = {};
        keys.forEach((k, j) => { if (k) o[k] = (cols[j] ?? "").trim(); });
        const n = (v?: string) => (v && /^\d+$/.test(v.replace(/\.0+$/, "")) ? Number(v.replace(/\.0+$/, "")) : v ? NaN : 0);
        return { row: i + 2, phone: o.phone ?? "", fileName: o.name ?? "", b10: n(o.b10), b15: n(o.b15), b20: n(o.b20) };
      }).filter((r) => r.phone || r.fileName || r.b10 || r.b15 || r.b20);

      const phones = Array.from(new Set(raw.map((r) => r.phone).filter((p) => digits(p).length >= 10)));
      const looked = new Map<string, ShopLookup>();
      for (let i = 0; i < phones.length; i += 300) {
        const { data, error } = await supabase.rpc("mill_lookup_shops", {
          p_date: supplyDate,
          p_phones: phones.slice(i, i + 300),
        });
        if (error) throw error;
        for (const r of (data as ShopLookup[]) ?? []) looked.set(digits(r.phone), r);
      }

      const seen = new Set<string>();
      const rows: PreviewRow[] = raw.map((r) => {
        const base = { ...r, ok: false as boolean };
        if (digits(r.phone).length < 10) return { ...base, reason: "Phone number missing or too short" };
        if ([r.b10, r.b15, r.b20].some((x) => Number.isNaN(x))) return { ...base, reason: "Bag counts must be whole numbers" };
        if (r.b10 + r.b15 + r.b20 <= 0) return { ...base, reason: "No bags entered" };
        const lk = looked.get(digits(r.phone));
        if (!lk?.found) return { ...base, reason: lk?.not_tandoor ? "This shop is not a tandoor" : "No registered shopkeeper with this number in your district" };
        if (seen.has(lk.shopkeeper_id!)) return { ...base, lookup: lk, reason: "Same shopkeeper twice in this file" };
        if (already.includes(lk.shopkeeper_id!)) return { ...base, lookup: lk, reason: "Already on this advance" };
        const over = overQuota(lk, r.b10, r.b15, r.b20);
        if (over.length) return { ...base, lookup: lk, reason: `Over the shop's daily quota: ${over.join(", ")}` };
        seen.add(lk.shopkeeper_id!);
        return { ...base, lookup: lk, ok: true };
      });
      setPreview(rows);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const good = preview?.filter((r) => r.ok) ?? [];
  const bad = preview?.filter((r) => !r.ok) ?? [];

  function accept() {
    onAccept(good.map((r) => ({
      shopkeeper_id: r.lookup!.shopkeeper_id!,
      shopkeeper_name: r.lookup!.shopkeeper_name ?? "",
      shop_name: r.lookup!.shop_name ?? "",
      bags_10: r.b10, bags_15: r.b15, bags_20: r.b20,
    })));
    onClose();
  }

  return (
    <Modal open onClose={onClose} size={preview ? "xl" : "lg"} title="Upload shopkeepers">
      {!preview && (
        <div className="space-y-4">
          <div className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-900">
            <ol className="ml-4 list-decimal space-y-1">
              <li>Download the sample and fill one row per shopkeeper: phone, name, and 10 / 15 / 20 kg bags.</li>
              <li>Only shopkeepers <strong>already registered</strong> in your district are accepted — they are matched on phone number.</li>
              <li>Each shop&apos;s daily quota for <strong>{supplyDate}</strong> is checked.</li>
              <li>You&apos;ll see a preview first. Accepted rows are added to your list; then press <strong>Submit Advance</strong>.</li>
            </ol>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={downloadMillAdvanceSample}>⬇ Download sample (.xlsx)</Button>
            <label className="cursor-pointer rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700">
              {busy ? "Reading…" : "⬆ Choose file"}
              <input
                type="file"
                accept=".xlsx,.csv"
                className="hidden"
                disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }}
              />
            </label>
            {fileName && <span className="text-sm text-gray-500">{fileName}</span>}
          </div>
          {err && <Alert tone="error">{err}</Alert>}
        </div>
      )}

      {preview && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="rounded-full bg-emerald-100 px-3 py-1 font-medium text-emerald-800">{good.length} will be added</span>
            <span className="rounded-full bg-red-100 px-3 py-1 font-medium text-red-800">{bad.length} rejected</span>
          </div>
          <div className="max-h-[50vh] overflow-auto">
            <TableWrap>
              <thead><tr>
                <Th>Row</Th><Th>Phone</Th><Th>Shopkeeper</Th><Th>Address</Th>
                <Th className="text-right">10kg</Th><Th className="text-right">15kg</Th><Th className="text-right">20kg</Th>
                <Th>Result</Th>
              </tr></thead>
              <tbody>
                {preview.map((r) => (
                  <tr key={r.row} className={r.ok ? "" : "bg-red-50/60"}>
                    <Td className="text-gray-400">{r.row}</Td>
                    <Td>{r.phone}</Td>
                    <Td>
                      {r.lookup?.found ? (
                        <>
                          <div className="font-medium">{r.lookup.shop_name || r.lookup.shopkeeper_name}</div>
                          <div className="text-xs text-gray-500">{r.lookup.shopkeeper_name}</div>
                        </>
                      ) : (
                        <span className="text-gray-500">{r.fileName || "—"}</span>
                      )}
                    </Td>
                    <Td className="text-gray-600">
                      {r.lookup?.found ? (
                        <span className="block min-w-40 max-w-xs whitespace-normal">
                          {r.lookup.shop_address?.trim() || <span className="text-gray-400">No address saved</span>}
                        </span>
                      ) : "—"}
                    </Td>
                    <Td className="text-right">{Number.isNaN(r.b10) ? "?" : r.b10}</Td>
                    <Td className="text-right">{Number.isNaN(r.b15) ? "?" : r.b15}</Td>
                    <Td className="text-right">{Number.isNaN(r.b20) ? "?" : r.b20}</Td>
                    <Td className={r.ok ? "text-emerald-700" : "text-red-700"}>
                      {r.ok ? "✓ OK" : <span className="block min-w-48 whitespace-normal">{r.reason}</span>}
                      {r.ok && r.lookup && quotaText(r.lookup) && (
                        <div className="text-xs text-gray-500">Quota left: {quotaText(r.lookup)}</div>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => { setPreview(null); setFileName(""); }}>Choose another file</Button>
            <Button disabled={good.length === 0} onClick={accept}>
              Add {good.length} shopkeeper{good.length === 1 ? "" : "s"} to the advance
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
