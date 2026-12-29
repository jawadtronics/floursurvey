"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  TableWrap,
  Td,
  Th,
} from "@/components/ui";
import { ConfirmDialog } from "@/components/Modal";
import { UserForm, type District, type Zone } from "@/components/UserForm";
import { useCan } from "@/components/Permissions";
import { DivisionFilter } from "@/components/DivisionFilter";
import { districtsOf, useDivisions } from "@/lib/divisions";
import { fmtDate } from "@/lib/format";
import type { Profile, Role } from "@/lib/types";

/** An open "the list says another zone" question (v_zone_suggestions). */
type ZoneQuestion = {
  id: string;
  profile_id: string;
  current_zone: string | null;
  suggested_zone: string;
  source: string;
  created_at: string;
  full_name: string;
  shop_name: string | null;
  phone: string | null;
  cnic: string | null;
  district: string | null;
  zone_now: string | null;
  is_active: boolean;
};

/** What a flagged shop still lacks, in the order a DFC would fill it in. */
function missingParts(u: Profile): string[] {
  const out: string[] = [];
  if (!u.zone) out.push("Zone");
  if (!u.cnic) out.push("Licence number");
  if (u.latitude == null || u.longitude == null) out.push("Map pin");
  return out;
}

/**
 * Shops that need a person to look at them:
 *  - "Missing details": created without a licence number, map pin or zone
 *    (from an advance upload or an imported list). Fill in → the normal edit
 *    form; the flag clears itself once all three are present.
 *  - "Zone to check": an imported list gave a different zone from the one the
 *    shop already has. Nothing moves until someone picks Move or Keep.
 */
export function NeedsAttention({
  allowedRoles,
  lockDistrict,
}: {
  /** Roles the edit form may offer (the page's own Users list uses the same). */
  allowedRoles: Role[];
  /** A DFC works inside their own district. */
  lockDistrict?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const allowed = useCan();
  const canEdit = allowed("users.edit");

  const [shops, setShops] = useState<Profile[]>([]);
  const [questions, setQuestions] = useState<ZoneQuestion[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [myDistrict, setMyDistrict] = useState("");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const [tab, setTab] = useState<"details" | "zones">("details");
  const [zoneF, setZoneF] = useState("all");
  const divs = useDivisions();
  const [division, setDivision] = useState("all");
  const [q, setQ] = useState("");

  const [editing, setEditing] = useState<Profile | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async () => {
    const [u, s, d, z, md] = await Promise.all([
      // Only flagged shops: far below the 1,000-row page size.
      supabase.from("v_users").select("*").eq("needs_details", true).eq("is_active", true)
        .order("created_at", { ascending: false }),
      supabase.from("v_zone_suggestions").select("*").order("suggested_zone").order("shop_name"),
      supabase.from("districts").select("*").order("name"),
      supabase.from("zones").select("*").order("name"),
      lockDistrict ? supabase.rpc("my_district") : Promise.resolve({ data: "" }),
    ]);
    const firstErr = u.error ?? s.error;
    setErr(firstErr ? firstErr.message : null);
    setShops((u.data as Profile[]) ?? []);
    setQuestions((s.data as ZoneQuestion[]) ?? []);
    setDistricts((d.data as District[]) ?? []);
    setZones((z.data as Zone[]) ?? []);
    setMyDistrict(((md as { data: unknown }).data as string) ?? "");
    setLoading(false);
  }, [supabase, lockDistrict]);

  useEffect(() => { load(); }, [load]);

  // Open on whichever list actually has something in it.
  useEffect(() => {
    if (!loading && shops.length === 0 && questions.length > 0) setTab("zones");
  }, [loading, shops.length, questions.length]);

  const needle = q.trim().toLowerCase();
  const matches = (hay: string) => !needle || hay.toLowerCase().includes(needle);

  const allDistricts = districtsOf([...shops, ...questions]);
  const shopsIn = shops.filter((u) => divs.matches(division, u.district));
  const questionsIn = questions.filter((s) => divs.matches(division, s.district));

  const shopsShown = shopsIn.filter((u) =>
    (zoneF === "all" || u.zone === zoneF) &&
    matches(`${u.full_name} ${u.shop_name ?? ""} ${u.phone ?? ""} ${u.cnic ?? ""} ${u.address ?? ""}`));

  const questionsShown = questionsIn.filter((s) =>
    (zoneF === "all" || s.suggested_zone === zoneF || s.zone_now === zoneF) &&
    matches(`${s.full_name} ${s.shop_name ?? ""} ${s.phone ?? ""} ${s.cnic ?? ""}`));

  const zoneOptions = Array.from(new Set([
    ...shopsIn.map((u) => u.zone),
    ...questionsIn.flatMap((s) => [s.suggested_zone, s.zone_now]),
  ].filter(Boolean) as string[])).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }));

  async function resolve(s: ZoneQuestion, move: boolean) {
    setBusyId(s.id);
    const { error } = await supabase.rpc("resolve_zone_suggestion", { p_id: s.id, p_move: move });
    setBusyId(null);
    if (error) setErr(error.message);
    else setQuestions((list) => list.filter((x) => x.id !== s.id));
  }

  async function moveAllShown() {
    setBulkBusy(true);
    const failed: string[] = [];
    for (const s of questionsShown) {
      const { error } = await supabase.rpc("resolve_zone_suggestion", { p_id: s.id, p_move: true });
      if (error) failed.push(`${s.shop_name ?? s.full_name}: ${error.message}`);
    }
    setBulkBusy(false);
    setBulk(false);
    setErr(failed.length ? `${failed.length} could not be moved — ${failed.slice(0, 3).join("; ")}` : null);
    load();
  }

  if (loading) return <Spinner />;

  const formZones = lockDistrict
    ? zones.filter((z) => districts.find((d) => d.name === myDistrict)?.id === z.district_id)
    : zones;

  return (
    <div>
      <PageHeader
        title="Needs Attention"
        subtitle="Shops that are missing details, or whose zone an imported list disagrees with."
      />

      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}

      {/* the two lists, as large tabs that carry their own counts */}
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        {([
          { key: "details", label: "Missing details", n: shopsIn.length,
            hint: "Licence number, map pin or zone not filled in yet" },
          { key: "zones", label: "Zone to check", n: questionsIn.length,
            hint: "An imported list gives a different zone" },
        ] as const).map((t) => {
          const on = tab === t.key;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={
                "rounded-xl border p-4 text-left transition " +
                (on
                  ? "border-amber-300 bg-amber-50 ring-2 ring-amber-200"
                  : "border-gray-200 bg-white hover:border-amber-200 hover:bg-amber-50/40")
              }
            >
              <div className="flex items-baseline justify-between gap-3">
                <span className={"font-semibold " + (on ? "text-amber-900" : "text-gray-900")}>{t.label}</span>
                <span className={"text-2xl font-bold " + (t.n ? "text-amber-700" : "text-gray-300")}>{t.n}</span>
              </div>
              <p className="mt-0.5 text-xs text-gray-500">{t.hint}</p>
            </button>
          );
        })}
      </div>

      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Search">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="shop / name / phone / licence" />
          </Field>
          <DivisionFilter divs={divs} districts={allDistricts} value={division}
            onChange={(v) => { setDivision(v); setZoneF("all"); }} />
          <Field label="Zone">
            <Select value={zoneF} onChange={(e) => setZoneF(e.target.value)}>
              <option value="all">All zones</option>
              {zoneOptions.map((z) => <option key={z}>{z}</option>)}
            </Select>
          </Field>
          {tab === "zones" && canEdit && questionsShown.length > 1 && (
            <div className="flex items-end">
              <Button variant="secondary" onClick={() => setBulk(true)}>
                Move all {questionsShown.length} shown
              </Button>
            </div>
          )}
        </div>
      </Card>

      {tab === "details" ? (
        shopsShown.length === 0 ? (
          <Card><EmptyState>{shopsIn.length ? "No shop matches this search." : "Every shop has its details. 🎉"}</EmptyState></Card>
        ) : (
          <Card>
            <TableWrap>
              <thead><tr>
                <Th>Shop</Th><Th>Phone</Th><Th>District / Zone</Th><Th>Still needed</Th><Th>Added</Th><Th></Th>
              </tr></thead>
              <tbody>
                {shopsShown.map((u) => (
                  <tr key={u.id}>
                    <Td className="font-medium">
                      {u.shop_name ?? u.full_name}
                      {u.shop_name && u.full_name !== u.shop_name && (
                        <span className="block text-xs text-gray-400">{u.full_name}</span>
                      )}
                      {u.address && <span className="block max-w-xs truncate text-xs text-gray-400">{u.address}</span>}
                    </Td>
                    <Td className="text-gray-600">{u.phone ?? "—"}</Td>
                    <Td className="text-gray-600">
                      {u.district ?? "—"}
                      <span className="block text-xs text-gray-400">{u.zone ?? "no zone"}</span>
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {missingParts(u).map((m) => <Badge key={m} color="amber">{m}</Badge>)}
                      </div>
                    </Td>
                    <Td className="text-gray-500">{fmtDate(u.created_at)}</Td>
                    <Td className="text-right">
                      {canEdit && (
                        <Button size="sm" onClick={() => setEditing(u)}>Fill in</Button>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </Card>
        )
      ) : questionsShown.length === 0 ? (
        <Card><EmptyState>{questionsIn.length ? "No shop matches this search." : "No zones waiting to be checked."}</EmptyState></Card>
      ) : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>Shop</Th><Th>Phone</Th><Th>Now in</Th><Th>List says</Th><Th>From</Th><Th></Th>
            </tr></thead>
            <tbody>
              {questionsShown.map((s) => {
                const busy = busyId === s.id;
                return (
                  <tr key={s.id}>
                    <Td className="font-medium">
                      {s.shop_name ?? s.full_name}
                      {s.shop_name && s.full_name !== s.shop_name && (
                        <span className="block text-xs text-gray-400">{s.full_name}</span>
                      )}
                      {!s.is_active && <Badge color="gray">inactive</Badge>}
                    </Td>
                    <Td className="text-gray-600">{s.phone ?? "—"}</Td>
                    <Td>
                      <span className="text-gray-900">{s.zone_now ?? "—"}</span>
                      {s.zone_now !== s.current_zone && (
                        <span className="block text-xs text-gray-400">was {s.current_zone ?? "—"} when flagged</span>
                      )}
                    </Td>
                    <Td><span className="font-semibold text-emerald-700">{s.suggested_zone}</span></Td>
                    <Td className="text-xs text-gray-500">
                      {s.source}
                      <span className="block">{fmtDate(s.created_at)}</span>
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      {canEdit && (
                        <div className="flex justify-end gap-2">
                          <Button size="sm" disabled={busy} onClick={() => resolve(s, true)}>
                            Move to {s.suggested_zone}
                          </Button>
                          <Button size="sm" variant="secondary" disabled={busy} onClick={() => resolve(s, false)}>
                            Keep
                          </Button>
                        </div>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
        </Card>
      )}

      {editing && (
        <UserForm
          districts={districts}
          zones={formZones}
          editing={editing}
          allowedRoles={allowedRoles}
          lockedDistrict={lockDistrict ? myDistrict : undefined}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}

      <ConfirmDialog
        open={bulk}
        title="Move these shops?"
        message={`All ${questionsShown.length} shops shown will be moved to the zone the list gives. Each move is noted on the shop's history.`}
        confirmLabel="Move them"
        loading={bulkBusy}
        onConfirm={moveAllShown}
        onCancel={() => setBulk(false)}
      />
    </div>
  );
}
