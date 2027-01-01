import { NextResponse } from "next/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/config";

/**
 * Same-origin relay for the public share page.
 *
 * The page used to call the database host (*.supabase.co) straight from the
 * viewer's phone. Some mobile networks cannot reach that host, and the page
 * then showed "Link unavailable" even though the link was live. Going through
 * floursurvey.com means any phone that can open the page can load its data.
 *
 * It only ever calls the three public functions, as the anonymous role, with
 * the same arguments the page sent — the database still does every check
 * (token, expiry, PIN). No session or cookie is forwarded.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PIN = /^\d{4,8}$/;

async function rpc(fn: string, args: Record<string, unknown>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${fn} ${res.status}`);
  return res.json();
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  let body: { action?: string; date?: string; from?: string; to?: string; pin?: string | null };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
  }

  try {
    if (body.action === "open") {
      return NextResponse.json(await rpc("public_link_open", { p_token: token }));
    }
    if (body.action === "rows") {
      if (!body.date || !DATE.test(body.date)) {
        return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
      }
      const pin = body.pin && PIN.test(body.pin) ? body.pin : null;
      // A malformed PIN goes through as "no PIN", so the database answers
      // pin_required / pin_wrong exactly as it does for any other guess.
      return NextResponse.json(
        await rpc("public_link_rows", {
          p_token: token,
          p_date: body.date,
          p_pin: body.pin ? (pin ?? "x") : null,
        }),
      );
    }
    if (body.action === "report") {
      if (!body.from || !body.to || !DATE.test(body.from) || !DATE.test(body.to)) {
        return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
      }
      return NextResponse.json(
        await rpc("public_link_report", {
          p_token: token,
          p_from: body.from,
          p_to: body.to,
          p_pin: body.pin ? (PIN.test(body.pin) ? body.pin : "x") : null,
        }),
      );
    }
    return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
  } catch (e) {
    console.error("public link relay:", e);
    return NextResponse.json({ ok: false, reason: "unavailable" }, { status: 502 });
  }
}
