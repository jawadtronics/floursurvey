/**
 * A very small .xlsx writer and reader, written here so the app gains no new
 * build dependency.
 *
 * An .xlsx file is a ZIP of XML parts. We only need the handful of parts Excel
 * insists on, plus one feature a CSV cannot carry: a **dropdown** (a list data
 * validation) on a column, backed by a hidden sheet of allowed values.
 *
 * Writing uses STORE (no compression), which keeps the writer tiny and is
 * perfectly valid ZIP. Reading has to handle DEFLATE too, because that is what
 * Excel itself writes — the browser's own DecompressionStream does that for us.
 */

/* ------------------------------------------------------------------ zip out */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry { name: string; data: Uint8Array }

/** Build an uncompressed ZIP archive. */
function zipStore(entries: ZipEntry[]): Blob {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  // Collected then concatenated into one buffer, which sidesteps the variance
  // between Uint8Array<ArrayBufferLike> and BlobPart.

  let offset = 0;
  const enc = new TextEncoder();

  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const size = e.data.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);   // version needed
    lv.setUint16(6, 0, true);    // flags
    lv.setUint16(8, 0, true);    // method: store
    lv.setUint16(10, 0, true);   // mod time
    lv.setUint16(12, 0x2821, true); // mod date (a fixed 2000-01-01)
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    chunks.push(local, e.data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);   // version made by
    cv.setUint16(6, 20, true);   // version needed
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x2821, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);

    offset += local.length + size;
  }

  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const all = [...chunks, ...central, end];
  const total = all.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of all) { out.set(c, at); at += c.length; }

  return new Blob([out.buffer as ArrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

/* --------------------------------------------------------------- xlsx write */

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
   .replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** 0 → A, 25 → Z, 26 → AA … */
export function colLetter(i: number): string {
  let s = "";
  let n = i;
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

type Cell = string | number | null | undefined;

function sheetXml(rows: Cell[][], opts: { textCols?: number[]; validation?: string } = {}): string {
  const textCols = new Set(opts.textCols ?? []);
  const body = rows.map((row, r) => {
    const cells = row.map((v, c) => {
      if (v === null || v === undefined || v === "") return "";
      const ref = `${colLetter(c)}${r + 1}`;
      const styled = textCols.has(c) ? ' s="1"' : "";
      // Numbers go in as numbers, but anything in a text column stays text so
      // Excel cannot eat the leading zero off a phone number.
      if (typeof v === "number" && !textCols.has(c)) {
        return `<c r="${ref}"${styled}><v>${v}</v></c>`;
      }
      return `<c r="${ref}"${styled} t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
    }).join("");
    return `<row r="${r + 1}">${cells}</row>`;
  }).join("");

  // Column widths, and the text format applied to whole columns so values
  // typed in later rows keep it too.
  const widest = Math.max(...rows.map((r) => r.length), 1);
  const cols = Array.from({ length: widest }, (_, c) =>
    `<col min="${c + 1}" max="${c + 1}" width="22" customWidth="1"${textCols.has(c) ? ' style="1"' : ""}/>`
  ).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<cols>${cols}</cols><sheetData>${body}</sheetData>`
    + (opts.validation ?? "")
    + `</worksheet>`;
}

export interface XlsxDropdown {
  /** 0-based column the dropdown sits on. */
  col: number;
  /** The allowed values, written to a hidden sheet. */
  values: string[];
  /** How many data rows to cover, so new rows get the dropdown too. */
  rows?: number;
}

/**
 * Build a one-sheet workbook, optionally with a dropdown column.
 *
 * The dropdown values go on a second, hidden sheet and are pointed at through
 * a defined name — the most widely supported form, and the only way round
 * Excel's 255-character limit on an inline list.
 */
export function buildXlsx(
  headers: string[],
  rows: Cell[][],
  opts: { dropdown?: XlsxDropdown; textCols?: number[]; sheetName?: string } = {}
): Blob {
  const enc = new TextEncoder();
  const sheetName = opts.sheetName ?? "Data";
  const dd = opts.dropdown;
  const lastRow = Math.max(2, (dd?.rows ?? 500) + 1);

  let validation = "";
  if (dd && dd.values.length > 0) {
    const ref = `${colLetter(dd.col)}2:${colLetter(dd.col)}${lastRow}`;
    validation =
      `<dataValidations count="1">` +
      `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1"` +
      ` errorTitle="Not a valid zone" error="Pick a zone from the list."` +
      ` promptTitle="Zone" prompt="Choose this shop&apos;s zone from the list."` +
      ` sqref="${ref}"><formula1>ZoneList</formula1></dataValidation>` +
      `</dataValidations>`;
  }

  const main = sheetXml([headers, ...rows], { textCols: opts.textCols, validation });

  const parts: ZipEntry[] = [];
  const add = (name: string, xml: string) => parts.push({ name, data: enc.encode(xml) });

  const hasList = !!(dd && dd.values.length > 0);

  add("[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    + (hasList ? `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` : "")
    + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    + `</Types>`);

  add("_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
    + `</Relationships>`);

  add("xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<sheets>`
    + `<sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/>`
    + (hasList ? `<sheet name="ZoneList" sheetId="2" state="hidden" r:id="rId2"/>` : "")
    + `</sheets>`
    + (hasList
        ? `<definedNames><definedName name="ZoneList">ZoneList!$A$1:$A$${dd!.values.length}</definedName></definedNames>`
        : "")
    + `</workbook>`);

  add("xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>`
    + (hasList ? `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` : "")
    + `<Relationship Id="rId${hasList ? 3 : 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + `</Relationships>`);

  // Style 0 = general, style 1 = text (numFmtId 49), used for phone/licence.
  add("xl/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>`
    + `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>`
    + `<borders count="1"><border/></borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
    + `<cellXfs count="2">`
    + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
    + `<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`
    + `</cellXfs>`
    + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
    + `</styleSheet>`);

  add("xl/worksheets/sheet1.xml", main);
  if (hasList) {
    add("xl/worksheets/sheet2.xml", sheetXml(dd!.values.map((v) => [v])));
  }

  return zipStore(parts);
}

/** Build the workbook and hand it to the browser as a download. */
export function downloadXlsx(
  filename: string,
  headers: string[],
  rows: Cell[][],
  opts: { dropdown?: XlsxDropdown; textCols?: number[]; sheetName?: string } = {}
) {
  const blob = buildXlsx(headers, rows, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/* ---------------------------------------------------------------- xlsx read */

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  // Supported by every browser this app targets; Excel always writes DEFLATE.
  const ds = new DecompressionStream("deflate-raw");
  const copy = new Uint8Array(data);
  const stream = new Blob([copy.buffer as ArrayBuffer]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Pull the named parts out of a ZIP, decompressing where needed. */
async function unzip(buf: ArrayBuffer): Promise<Map<string, string>> {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const dec = new TextDecoder();

  // The end-of-central-directory record lives in the last ~64 KB.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("That file is not a valid .xlsx workbook.");

  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const out = new Map<string, string>();

  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const csize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const local = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));

    // Only the parts we actually read, so a big workbook stays cheap.
    if (name.startsWith("xl/") || name === "[Content_Types].xml") {
      const lNameLen = view.getUint16(local + 26, true);
      const lExtraLen = view.getUint16(local + 28, true);
      const start = local + 30 + lNameLen + lExtraLen;
      const raw = bytes.subarray(start, start + csize);
      const data = method === 0 ? raw : await inflateRaw(raw);
      out.set(name, dec.decode(data));
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const unesc = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
   .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
   .replace(/&amp;/g, "&");

/** All the <t> text inside one XML fragment, concatenated. */
function textOf(xml: string): string {
  let out = "";
  const re = /<t[^>]*>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out += m[1];
  return unesc(out);
}

/** Column index from a cell reference: "C7" → 2. */
function colOf(ref: string): number {
  const letters = ref.replace(/[0-9]/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * Read the first worksheet of an .xlsx into a grid of strings.
 * Values come back as text, which is what every importer here wants.
 */
export async function readXlsx(file: File): Promise<string[][]> {
  const parts = await unzip(await file.arrayBuffer());

  const shared: string[] = [];
  const ss = parts.get("xl/sharedStrings.xml");
  if (ss) {
    const re = /<si[^>]*>([\s\S]*?)<\/si>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(ss))) shared.push(textOf(m[1]));
  }

  // The workbook's first <sheet> is the one the user filled in.
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = parts.get("xl/workbook.xml");
  const rels = parts.get("xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const first = wb.match(/<sheet\b[^>]*?r:id="([^"]+)"/);
    if (first) {
      const rel = rels.match(new RegExp(`Id="${first[1]}"[^>]*Target="([^"]+)"`));
      if (rel) sheetPath = "xl/" + rel[1].replace(/^\/?xl\//, "").replace(/^\//, "");
    }
  }
  const sheet = parts.get(sheetPath) ?? parts.get("xl/worksheets/sheet1.xml");
  if (!sheet) throw new Error("That workbook has no readable sheet.");

  const grid: string[][] = [];
  const rowRe = /<row[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(sheet))) {
    const cells: string[] = [];
    // The attribute match must be LAZY: a greedy [^>]* swallows the "/" of a
    // self-closing cell such as `<c r="E4" t="inlineStr" />`, after which the
    // `</c>` branch runs on and eats the following cell's value.
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rm[2]))) {
      const attrs = cm[1];
      const inner = cm[2] ?? "";
      const refM = attrs.match(/r="([A-Z]+\d+)"/);
      const idx = refM ? colOf(refM[1]) : cells.length;
      const type = (attrs.match(/t="([^"]+)"/) ?? [])[1];

      let value = "";
      if (type === "s") {
        const v = inner.match(/<v>([\s\S]*?)<\/v>/);
        value = v ? (shared[Number(v[1])] ?? "") : "";
      } else if (type === "inlineStr") {
        value = textOf(inner);
      } else {
        const v = inner.match(/<v>([\s\S]*?)<\/v>/);
        value = v ? unesc(v[1]) : "";
      }
      while (cells.length < idx) cells.push("");
      cells[idx] = value.trim();
    }
    grid[Number(rm[1]) - 1] = cells;
  }

  // Drop the holes left by any skipped row numbers, and blank rows.
  return grid
    .map((r) => r ?? [])
    .filter((r) => r.some((x) => x && x.length > 0));
}
