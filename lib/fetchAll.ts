import type { SupabaseClient } from "@supabase/supabase-js";

/** PostgREST returns at most this many rows for a plain select. */
const PAGE = 1000;

/**
 * Fetch EVERY row of a view, paging past PostgREST's 1000-row cap.
 *
 * A plain `.select("*")` silently truncates at 1000 rows. That under-reported
 * every total, and because two charts read the same view with different
 * ordering they each got a different 1000 rows and disagreed. All list and
 * analytics reads should go through this.
 *
 * `orderBy` must be a TOTAL order (unique per row) or paging can repeat or drop
 * rows — e.g. v_advances needs advance_id + shopkeeper_id, not advance_id alone.
 */
export async function fetchAll<T>(
  supabase: SupabaseClient,
  view: string,
  orderBy: string[],
  columns = "*",
  /** Only rows whose `column` falls between two dates (inclusive). */
  range?: { column: string; from: string; to: string }
): Promise<T[]> {
  const page = async (n: number, withCount = false) => {
    let q = supabase
      .from(view)
      .select(columns, withCount ? { count: "exact" } : undefined)
      .range(n * PAGE, n * PAGE + PAGE - 1);
    if (range) q = q.gte(range.column, range.from).lte(range.column, range.to);
    for (const col of orderBy) q = q.order(col, { ascending: true });
    const { data, error, count } = await q;
    if (error) throw error;
    return { rows: (data ?? []) as T[], count: count ?? null };
  };

  // The first page also says how many rows there are, so every other page
  // can be fetched at the same time instead of one after another.
  const first = await page(0, true);
  if (first.rows.length < PAGE) return first.rows;
  const total = first.count ?? 0;
  const pages = Math.max(1, Math.min(Math.ceil(total / PAGE), 200));

  const rest: T[][] = new Array(Math.max(pages - 1, 0));
  let next = 1;
  const worker = async () => {
    while (next < pages) {
      const n = next++;
      rest[n - 1] = (await page(n)).rows;
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, pages - 1) }, worker));

  const out = first.rows.concat(...rest);
  // Rows added while we were paging can push the count past our estimate:
  // keep going one page at a time until a short page, as before.
  for (let n = pages; out.length === n * PAGE && n <= 200; n++) {
    const more = (await page(n)).rows;
    out.push(...more);
    if (more.length < PAGE) break;
  }
  return out;
}
