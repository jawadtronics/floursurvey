"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Alert, Button, Card, Td, Th, TableWrap } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { downloadXlsx, readXlsx } from "@/lib/xlsx";
import { parseCategory } from "@/lib/shopCategory";
import type { Zone } from "@/components/UserForm";

type ImportType = "shopkeeper" | "flour_mill" | "survey";
type Row = Record<string, string>;
interface Result { email: string; ok: boolean; error?: string }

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

/**
 * Excel drops the leading zero off a phone that was pasted as a number, so
 * "03001234567" can come back as 3001234567. The sample formats that column
 * as text, which prevents it when the number is typed; this is the safety net.
 */
function fixPhone(v: string): string {
  const t = v.trim();
  return /^3\d{9}$/.test(t) ? "0" + t : t;
}

function toObjects(grid: string[][]): Row[] {
  if (grid.length < 2) return [];
  const headers = grid[0].map((h) => h.trim().toLowerCase());
  return grid.slice(1).map((cols) => {
    const o: Row = {};
    headers.forEach((h, i) => (o[h] = (cols[i] ?? "").trim()));
    if (o.phone) o.phone = fixPhone(o.phone);
    return o;
  });
}

export function ImportUsers({
  districtLocked,
  zones,
  onClose,
  onDone,
}: {
  districtLocked: string;
  zones: Zone[];
  onClose: () => void;
  onDone: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [type, setType] = useState<ImportType>("shopkeeper");
  const [rows, setRows] = useState<Row[]>([]);
  const [fileName, setFileName] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Deprecated zones are not offered to new users, so they are not valid here.
  const zoneNames = zones.filter((z) => z.is_active !== false).map((z) => z.name);
  const exampleZone = zoneNames[0] ?? "Zone A";

  /** A survey person may cover several zones, written in one cell and
   *  separated by "|" (or ";" / "/"). One zone still works unchanged. */
  function splitZones(raw: string | undefined): string[] {
    const cell = (raw ?? "").trim();
    if (cell.length === 0) return [];
    let parts = [cell];
    for (const sep of ["|", ";", "/"]) parts = parts.flatMap((x) => x.split(sep));
    return parts.map((x) => x.trim()).filter((x) => x.length > 0);
  }

  /**
   * The sample goes out as a real .xlsx so the zone column can carry a
   * dropdown — a CSV has nowhere to store one. The zone list lives on a
   * hidden sheet, which also gets round Excel's 255-character limit on an
   * inline list. The validation covers 500 rows, so each new row has it too.
   */
  function downloadSample() {
    if (type === "survey") {
      downloadXlsx(
        "survey_persons_sample.xlsx",
        ["full_name", "email", "password", "cnic", "phone", "zone"],
        [["New Surveyor", "surveyor@example.pk", "Password123", "3520255555551", "03005555555",
          zoneNames.slice(0, 2).join(" | ") || exampleZone]],
        // No dropdown here: a survey person may cover several zones in one
        // cell, which a list validation would reject.
        { textCols: [3, 4], sheetName: "Survey Persons" }
      );
      return;
    }
    if (type === "flour_mill") {
      downloadXlsx(
        "flour_mills_sample.xlsx",
        ["full_name", "email", "password", "cnic", "phone"],
        [["New Flour Mill", "newmill@example.pk", "Password123", "3520298765431", "03009876543"]],
        { textCols: [3, 4], sheetName: "Flour Mills" }
      );
    } else {
      downloadXlsx(
        "shopkeepers_sample.xlsx",
        ["full_name", "licence_number", "phone", "shop_name", "address", "zone", "latitude", "longitude", "category"],
        [["Ali Traders", "LIC-4471-A", "03001234567", "Ali Kiryana Store", "Shop 12, Main Boulevard",
          exampleZone, 31.5204, 74.3587, "Normal"]],
        {
          dropdown: { col: 5, values: zoneNames, rows: 500 },
          textCols: [1, 2],
          sheetName: "Shopkeepers",
        }
      );
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setErr(null);
    setResults(null);
    if (!f) return;
    setFileName(f.name);
    try {
      const grid = /\.xlsx$/i.test(f.name)
        ? await readXlsx(f)
        : parseCsv(await f.text());
      const parsed = toObjects(grid);
      if (parsed.length === 0) {
        setErr("No rows found. Use the sample as a starting point.");
        setRows([]);
        return;
      }
      setRows(parsed);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "That file could not be read.");
      setRows([]);
    }
  }

  async function runImport() {
    setImporting(true);
    setErr(null);
    const out: Result[] = [];
    for (const r of rows) {
      const name = r.full_name || r.email || "(unnamed)";
      const category = type === "shopkeeper" ? parseCategory(r.category) : "normal";
      if (category === null) {
        out.push({ email: name, ok: false, error: `Category "${r.category}" is not Normal, Tandoor or Dealer` });
        continue;
      }
      const payload =
        type === "survey"
          ? {
              p_email: r.email, p_password: r.password, p_full_name: r.full_name, p_role: "survey",
              p_district: districtLocked, p_zone: splitZones(r.zone)[0] ?? null,
              p_zones: splitZones(r.zone),
              p_cnic: r.cnic, p_phone: r.phone,
              p_shop_name: null, p_latitude: null, p_longitude: null,
            }
          : type === "shopkeeper"
          ? {
              p_email: null, p_password: null, p_full_name: r.full_name, p_role: "shopkeeper",
              p_district: districtLocked, p_zone: r.zone,
              // shopkeepers use a licence number; older files may still say cnic
              p_cnic: r.licence_number || r.cnic, p_phone: r.phone,
              p_shop_name: r.shop_name,
              p_latitude: r.latitude ? Number(r.latitude) : null,
              p_longitude: r.longitude ? Number(r.longitude) : null,
              p_address: r.address || null,
            }
          : {
              p_email: r.email, p_password: r.password, p_full_name: r.full_name, p_role: "flour_mill",
              p_district: districtLocked, p_zone: null, p_cnic: r.cnic, p_phone: r.phone,
              p_shop_name: null, p_latitude: null, p_longitude: null,
            };
      const { data: id, error } = await supabase.rpc("admin_create_user", payload);
      let problem = error?.message;
      if (!error && category !== "normal") {
        const c = await supabase.rpc("admin_set_shop_category", { p_id: id, p_category: category });
        if (c.error) problem = `Created, but the category was not saved: ${c.error.message}`;
      }
      out.push({ email: name, ok: !problem, error: problem });
    }
    setResults(out);
    setImporting(false);
    onDone();
  }

  const created = results?.filter((r) => r.ok).length ?? 0;
  const failed = results?.filter((r) => !r.ok).length ?? 0;

  return (
    <Modal open onClose={onClose} size="lg" title="Import users from a file">
      <div className="space-y-4">
        {/* type toggle */}
        <div className="flex rounded-lg border border-gray-300 p-0.5">
          {(["shopkeeper", "flour_mill", "survey"] as ImportType[]).map((t) => (
            <button
              key={t}
              onClick={() => { setType(t); setRows([]); setResults(null); setFileName(""); }}
              className={
                "flex-1 rounded-md px-3 py-1.5 text-sm font-medium " +
                (type === t ? "bg-emerald-600 text-white" : "text-gray-600")
              }
            >
              {t === "shopkeeper" ? "Shopkeepers" : t === "flour_mill" ? "Flour Mills" : "Survey Persons"}
            </button>
          ))}
        </div>

        <div className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
          <div className="mb-2 font-medium text-gray-800">How it works</div>
          <ol className="list-inside list-decimal space-y-1">
            <li>Download the sample and fill one row per {type === "shopkeeper" ? "shopkeeper" : type === "flour_mill" ? "flour mill" : "survey person"}.</li>
            <li>Every user is created in your district, <strong>{districtLocked}</strong>.</li>
            {type === "shopkeeper" && (
              <li>
                Pick the <code>zone</code> from the <strong>dropdown</strong> in that column —
                every row has one, listing only the live zones in your district.
              </li>
            )}
            {type === "shopkeeper" && (
              <li>
                <code>category</code> is optional: <strong>Normal</strong>, <strong>Tandoor</strong> or{" "}
                <strong>Dealer</strong>. Left blank, the shop is Normal.
              </li>
            )}
            {type === "survey" && (
              <li>The <code>zone</code> must be one of: {zoneNames.length ? zoneNames.join(", ") : "(no zones yet — ask the Super Admin)"}.</li>
            )}
            {type === "survey" && <li>Survey persons sign in, so each needs an <code>email</code> and <code>password</code> (8+ chars, letter + number).</li>}
            {type === "survey" && <li>To give one person several zones, separate them with <code>|</code> — e.g. <code>Zone A | Zone B</code>.</li>}
            {type === "shopkeeper" && <li>Shopkeepers don&apos;t sign in, so no email or password is needed.</li>}
            <li>Save it and upload it below, then press Import. Excel (.xlsx) or .csv both work.</li>
          </ol>
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={downloadSample}>⬇ Download sample Excel file</Button>
          </div>
        </div>

        <div>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-gray-700">Filled-in file</span>
            <input
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={onFile}
              className="block w-full text-sm text-gray-600 file:mr-3 file:rounded-lg file:border-0 file:bg-emerald-600 file:px-4 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-emerald-700"
            />
          </label>
          {fileName && <p className="mt-1 text-xs text-gray-500">{fileName} — {rows.length} row(s) detected</p>}
        </div>

        {err && <Alert tone="error">{err}</Alert>}

        {rows.length > 0 && !results && (
          <Card>
            <TableWrap>
              <thead><tr>
                <Th>Name</Th>
                {type === "shopkeeper"
                  ? <><Th>Shop</Th><Th>Zone</Th><Th>Phone</Th><Th>Category</Th></>
                  : type === "survey"
                  ? <><Th>Email</Th><Th>Zone</Th><Th>Phone</Th></>
                  : <><Th>Email</Th><Th>CNIC</Th><Th>Phone</Th></>}
              </tr></thead>
              <tbody>
                {rows.slice(0, 8).map((r, i) => (
                  <tr key={i}>
                    <Td className="font-medium">{r.full_name}</Td>
                    {type === "shopkeeper"
                      ? <><Td>{r.shop_name}</Td><Td>{r.zone}</Td><Td>{r.phone}</Td><Td>{r.category || "Normal"}</Td></>
                      : type === "survey"
                      ? <><Td>{r.email}</Td><Td>{r.zone}</Td><Td>{r.phone}</Td></>
                      : <><Td>{r.email}</Td><Td>{r.cnic}</Td><Td>{r.phone}</Td></>}
                  </tr>
                ))}
              </tbody>
            </TableWrap>
            {rows.length > 8 && <div className="px-4 py-2 text-xs text-gray-400">…and {rows.length - 8} more</div>}
          </Card>
        )}

        {results && (
          <div>
            <Alert tone={failed === 0 ? "success" : "info"}>
              {created} created{failed > 0 ? `, ${failed} failed` : ""}.
            </Alert>
            {failed > 0 && (
              <Card className="mt-3">
                <TableWrap>
                  <thead><tr><Th>User</Th><Th>Result</Th></tr></thead>
                  <tbody>
                    {results.map((r, i) => (
                      <tr key={i}>
                        <Td>{r.email}</Td>
                        <Td className={r.ok ? "text-emerald-600" : "text-red-600"}>
                          {r.ok ? "✓ created" : r.error}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              </Card>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
          <Button variant="secondary" onClick={onClose} disabled={importing}>
            {results ? "Close" : "Cancel"}
          </Button>
          {!results && (
            <Button onClick={runImport} disabled={importing || rows.length === 0}>
              {importing ? "Importing…" : `Import ${rows.length || ""} user(s)`}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
