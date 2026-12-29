"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/fetchAll";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Spinner,
  Td,
  Th,
  TableWrap,
} from "@/components/ui";
import { Modal } from "@/components/Modal";
import { DivisionFilter } from "@/components/DivisionFilter";
import { useDivisions } from "@/lib/divisions";
import { fmtDateTime } from "@/lib/format";

type Caps = { q10: number | null; q15: number | null; q20: number | null };
type DefaultRow = Caps & { district: string; updated_at: string };
type SpecialRow = Caps & {
  shopkeeper_id: string;
  note: string | null;
  updated_at: string;
  shop_name: string | null;
  full_name: string;
  phone: string | null;
  zone: string | null;
  district: string | null;
};
type Shop = { id: string; full_name: string; shop_name: string | null; phone: string | null; zone: string | null; district: string | null; role: string; is_active: boolean };

const cap = (v: number | null | undefined) => (v == null ? "No limit" : String(v));
const toNum = (s: string) => (s.trim() === "" ? null : Math.max(0, Math.floor(Number(s))));
const badNum = (s: string) => s.trim() !== "" && !/^\d+$/.test(s.trim());

/**
 * Shop Quotas: a daily cap on 10 / 15 / 20 kg bags per shop, across all mills.
 * One district-wide default; "special" shops carry their own caps (a blank
 * special cap falls back to the default). Blank everywhere = no limit.
 */
export function ShopQuotas({ canEdit }: { canEdit: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const [data, setData] = useState<{ districts: string[]; defaults: DefaultRow[]; special: SpecialRow[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [editing, setEditing] = useState<SpecialRow | "new" | null>(null);
  const [search, setSearch] = useState("");
  const divs = useDivisions();
  const [division, setDivision] = useState("all");

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("get_shop_quotas");
    if (error) { setErr(error.message); return; }
    setData(data);
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  if (!data) return err ? <Alert tone="error">{err}</Alert> : <Spinner />;

  const q = search.trim().toLowerCase();
  const inDivision = data.special.filter((s) => divs.matches(division, s.district));
  const specials = inDivision.filter((s) =>
    !q || [s.shop_name, s.full_name, s.phone, s.zone].some((x) => (x ?? "").toLowerCase().includes(q)));

  return (
    <div>
      <PageHeader
        title="Shop Quotas"
        subtitle="The most bags one shop can be given on a single day, by all mills together. Mills see what is left when they add a shop, and cannot go past it."
      />
      {msg && <div className="mb-4"><Alert tone="success">{msg}</Alert></div>}
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}

      <div className="mb-4 max-w-xs empty:hidden">
        <DivisionFilter divs={divs} districts={data.districts} value={division} onChange={setDivision} />
      </div>

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        {data.districts.filter((d) => divs.matches(division, d)).map((d) => (
          <DefaultCard
            key={d}
            district={d}
            row={data.defaults.find((x) => x.district === d)}
            canEdit={canEdit}
            onSaved={() => { setMsg(`Quota for all shops in ${d} saved.`); load(); }}
          />
        ))}
        {data.districts.length === 0 && <EmptyState>No districts assigned to your account.</EmptyState>}
      </div>

      <Card>
        <CardHeader
          title="Special shops"
          subtitle={`${inDivision.length} shop${inDivision.length === 1 ? "" : "s"} with their own quota`}
          action={canEdit ? <Button size="sm" onClick={() => setEditing("new")}>+ Add special shop</Button> : undefined}
        />
        <div className="px-5 pb-3">
          <Input placeholder="Search shop / name / phone / zone" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {specials.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-gray-500">
            {inDivision.length === 0 ? "No special shops yet. Every shop uses the district quota." : "No match."}
          </div>
        ) : (
          <TableWrap>
            <thead><tr>
              <Th>Shop</Th><Th>Zone</Th>
              <Th className="text-right">10 kg / day</Th><Th className="text-right">15 kg / day</Th><Th className="text-right">20 kg / day</Th>
              <Th>Note</Th><Th>Updated</Th>{canEdit && <Th></Th>}
            </tr></thead>
            <tbody>
              {specials.map((s) => {
                const def = data.defaults.find((x) => x.district === s.district);
                const show = (own: number | null, d: number | null | undefined) =>
                  own != null ? <strong>{own}</strong> : <span className="text-gray-400">{cap(d)} (district)</span>;
                return (
                  <tr key={s.shopkeeper_id}>
                    <Td>
                      <div className="font-medium">{s.shop_name || s.full_name}</div>
                      <div className="text-xs text-gray-500">{s.full_name} · {s.phone}</div>
                    </Td>
                    <Td>{s.zone ?? "—"}</Td>
                    <Td className="text-right">{show(s.q10, def?.q10)}</Td>
                    <Td className="text-right">{show(s.q15, def?.q15)}</Td>
                    <Td className="text-right">{show(s.q20, def?.q20)}</Td>
                    <Td className="text-gray-600">{s.note ?? ""}</Td>
                    <Td className="text-xs text-gray-500">{fmtDateTime(s.updated_at)}</Td>
                    {canEdit && (
                      <Td>
                        <button onClick={() => setEditing(s)} className="text-xs font-medium text-emerald-700 hover:underline">Edit</button>
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
        )}
      </Card>

      {editing && (
        <SpecialModal
          row={editing === "new" ? null : editing}
          already={data.special.map((s) => s.shopkeeper_id)}
          onClose={() => setEditing(null)}
          onSaved={(m) => { setMsg(m); setEditing(null); load(); }}
        />
      )}
    </div>
  );
}

function DefaultCard({ district, row, canEdit, onSaved }: {
  district: string; row?: DefaultRow; canEdit: boolean; onSaved: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [v10, setV10] = useState(row?.q10?.toString() ?? "");
  const [v15, setV15] = useState(row?.q15?.toString() ?? "");
  const [v20, setV20] = useState(row?.q20?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setV10(row?.q10?.toString() ?? ""); setV15(row?.q15?.toString() ?? ""); setV20(row?.q20?.toString() ?? "");
  }, [row]);

  async function save() {
    if ([v10, v15, v20].some(badNum)) { setErr("Use whole numbers, or leave blank for no limit."); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("dfc_set_shop_quota_default", {
      p_q10: toNum(v10), p_q15: toNum(v15), p_q20: toNum(v20), p_district: district,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Card className="p-5">
      <h3 className="font-semibold text-gray-900">All shops in {district}</h3>
      <p className="mt-0.5 text-xs text-gray-500">
        Daily limit per shop. Leave a box blank for no limit.
        {row && <> Last changed {fmtDateTime(row.updated_at)}.</>}
      </p>
      {canEdit ? (
        <>
          <div className="mt-3 grid grid-cols-3 gap-3">
            <Field label="10 kg bags"><Input inputMode="numeric" placeholder="No limit" value={v10} onChange={(e) => setV10(e.target.value)} /></Field>
            <Field label="15 kg bags"><Input inputMode="numeric" placeholder="No limit" value={v15} onChange={(e) => setV15(e.target.value)} /></Field>
            <Field label="20 kg bags"><Input inputMode="numeric" placeholder="No limit" value={v20} onChange={(e) => setV20(e.target.value)} /></Field>
          </div>
          {err && <div className="mt-3"><Alert tone="error">{err}</Alert></div>}
          <div className="mt-3 flex justify-end">
            <Button size="sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save for all shops"}</Button>
          </div>
        </>
      ) : (
        <div className="mt-3 grid grid-cols-3 gap-3 text-sm">
          <div><div className="text-xs text-gray-500">10 kg</div><div className="font-semibold">{cap(row?.q10)}</div></div>
          <div><div className="text-xs text-gray-500">15 kg</div><div className="font-semibold">{cap(row?.q15)}</div></div>
          <div><div className="text-xs text-gray-500">20 kg</div><div className="font-semibold">{cap(row?.q20)}</div></div>
        </div>
      )}
    </Card>
  );
}

function SpecialModal({ row, already, onClose, onSaved }: {
  row: SpecialRow | null; already: string[]; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [shops, setShops] = useState<Shop[] | null>(null);
  const [pick, setPick] = useState<Shop | null>(null);
  const [find, setFind] = useState("");
  const [v10, setV10] = useState(row?.q10?.toString() ?? "");
  const [v15, setV15] = useState(row?.q15?.toString() ?? "");
  const [v20, setV20] = useState(row?.q20?.toString() ?? "");
  const [note, setNote] = useState(row?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const alreadyKey = already.join(",");
  useEffect(() => {
    if (row) return;
    const skip = new Set(alreadyKey.split(","));
    fetchAll<Shop>(supabase, "v_users", ["id"], "id, full_name, shop_name, phone, zone, district, role, is_active")
      .then((all) => setShops(all.filter((s) => s.role === "shopkeeper" && s.is_active && !skip.has(s.id))))
      .catch((e) => setErr(e.message));
  }, [supabase, row, alreadyKey]);

  const f = find.trim().toLowerCase();
  const fdig = f.replace(/[^0-9]/g, "");
  const matches = !shops || f.length < 2 ? [] : shops.filter((s) =>
    [s.shop_name, s.full_name, s.zone].some((x) => (x ?? "").toLowerCase().includes(f))
    || (fdig.length >= 4 && (s.phone ?? "").replace(/[^0-9]/g, "").includes(fdig))).slice(0, 20);

  const shopId = row?.shopkeeper_id ?? pick?.id;

  async function save(special: boolean) {
    if (!shopId) { setErr("Pick a shop first."); return; }
    if (special && [v10, v15, v20].some(badNum)) { setErr("Use whole numbers, or leave blank to use the district quota."); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("dfc_set_special_shop", {
      p_shop: shopId, p_special: special,
      p_q10: special ? toNum(v10) : null, p_q15: special ? toNum(v15) : null, p_q20: special ? toNum(v20) : null,
      p_note: special ? note : null,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    const name = row ? (row.shop_name || row.full_name) : (pick?.shop_name || pick?.full_name);
    onSaved(special ? `${name} saved as a special shop.` : `${name} is no longer special — it uses the district quota again.`);
  }

  return (
    <Modal open onClose={onClose} title={row ? `Special shop — ${row.shop_name || row.full_name}` : "Add special shop"}>
      <div className="space-y-4">
        {!row && (
          pick ? (
            <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-4 py-3 text-sm">
              <div>
                <div className="font-semibold text-emerald-800">{pick.shop_name || pick.full_name}</div>
                <div className="text-emerald-700">{pick.full_name} · {pick.phone} · {pick.zone ?? "no zone"}</div>
              </div>
              <button className="text-xs font-medium text-emerald-700 hover:underline" onClick={() => setPick(null)}>Change</button>
            </div>
          ) : (
            <Field label="Find the shop">
              <Input autoFocus placeholder="Shop name, shopkeeper, phone or zone" value={find} onChange={(e) => setFind(e.target.value)} />
              {!shops ? <Spinner /> : (
                <div className="mt-2 max-h-60 divide-y overflow-auto rounded-lg border border-gray-200">
                  {matches.map((s) => (
                    <button key={s.id} onClick={() => setPick(s)} className="block w-full px-3 py-2 text-left text-sm hover:bg-gray-50">
                      <div className="font-medium">{s.shop_name || s.full_name}</div>
                      <div className="text-xs text-gray-500">{s.full_name} · {s.phone} · {s.zone ?? "no zone"}</div>
                    </button>
                  ))}
                  {f.length >= 2 && matches.length === 0 && <div className="px-3 py-2 text-sm text-gray-500">No shop found.</div>}
                </div>
              )}
            </Field>
          )
        )}

        <p className="text-xs text-gray-500">Daily limit for this shop. Leave a box blank to use the district quota for that size.</p>
        <div className="grid grid-cols-3 gap-3">
          <Field label="10 kg bags"><Input inputMode="numeric" placeholder="District" value={v10} onChange={(e) => setV10(e.target.value)} /></Field>
          <Field label="15 kg bags"><Input inputMode="numeric" placeholder="District" value={v15} onChange={(e) => setV15(e.target.value)} /></Field>
          <Field label="20 kg bags"><Input inputMode="numeric" placeholder="District" value={v20} onChange={(e) => setV20(e.target.value)} /></Field>
        </div>
        <Field label="Note (optional)">
          <Input placeholder="Why this shop is special" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {err && <Alert tone="error">{err}</Alert>}
        <div className="flex flex-wrap justify-between gap-2">
          {row ? (
            <Button variant="secondary" disabled={busy} onClick={() => save(false)}>Remove special status</Button>
          ) : <span />}
          <Button disabled={busy || !shopId} onClick={() => save(true)}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </div>
    </Modal>
  );
}
