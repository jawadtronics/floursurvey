"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  PageHeader,
  Spinner,
} from "@/components/ui";
import { Modal } from "@/components/Modal";
import type { District, Zone } from "@/components/UserForm";

/**
 * Districts & Zones. A Super Admin manages everything; a Zone Manager
 * (`addOnly`) can only add districts and zones — no renaming or deprecating.
 * The database enforces the same split.
 */
export function DistrictsZones({ addOnly = false }: { addOnly?: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const [districts, setDistricts] = useState<District[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [loading, setLoading] = useState(true);

  // dialog state
  const [dOpen, setDOpen] = useState(false);
  const [dEdit, setDEdit] = useState<District | null>(null);
  const [zCtx, setZCtx] = useState<{ district: District; zone: Zone | null } | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [d, z] = await Promise.all([
      supabase.from("districts").select("*").order("name"),
      supabase.from("zones").select("*").order("name"),
    ]);
    setDistricts((d.data as District[]) ?? []);
    setZones((z.data as Zone[]) ?? []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  function openDistrict(d: District | null) {
    setDEdit(d); setName(d?.name ?? ""); setErr(null); setDOpen(true);
  }
  function openZone(district: District, zone: Zone | null) {
    setZCtx({ district, zone }); setName(zone?.name ?? ""); setErr(null);
  }

  async function saveDistrict() {
    if (name.trim().length < 2) { setErr("Enter a district name."); return; }
    setBusy(true); setErr(null);
    const { error } = dEdit
      ? await supabase.rpc("admin_update_district", { p_id: dEdit.id, p_name: name.trim() })
      : await supabase.rpc("admin_create_district", { p_name: name.trim() });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setDOpen(false); load();
  }

  async function saveZone() {
    if (!zCtx) return;
    if (name.trim().length < 2) { setErr("Enter a zone name."); return; }
    setBusy(true); setErr(null);
    const { error } = zCtx.zone
      ? await supabase.rpc("admin_update_zone", { p_id: zCtx.zone.id, p_name: name.trim() })
      : await supabase.rpc("admin_create_zone", { p_district_id: zCtx.district.id, p_name: name.trim() });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setZCtx(null); load();
  }

  /** Deprecating a zone only hides it from future pickers; everything already
   *  assigned to it — shops, surveyors, advances, surveys — is left untouched. */
  async function toggleZone(z: Zone) {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("admin_set_zone_active", {
      p_id: z.id, p_active: z.is_active === false,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setZCtx(null); load();
  }

  if (loading) return <Spinner />;

  return (
    <div>
      <PageHeader
        title="Districts & Zones"
        subtitle={addOnly
          ? "Add new districts and zones. Renaming or retiring one is done by the Super Admin."
          : "The fixed reference list that scopes DFCs, mills, shops and surveyors."}
      >
        <Button onClick={() => openDistrict(null)}>+ Add District</Button>
      </PageHeader>

      <div className="grid gap-4 md:grid-cols-2">
        {districts.map((d) => {
          const dz = zones.filter((z) => z.district_id === d.id);
          return (
            <Card key={d.id} className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-lg font-semibold text-gray-900">🗺️ {d.name}</h3>
                {!addOnly && (
                  <button onClick={() => openDistrict(d)} className="text-xs font-medium text-emerald-700 hover:underline">
                    Rename
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {dz.map((z) => {
                  const dead = z.is_active === false;
                  if (addOnly) {
                    return (
                      <span key={z.id}
                        className={"inline-flex items-center rounded-full border px-3 py-1 text-sm " +
                          (dead ? "border-gray-200 bg-gray-100 text-gray-400 line-through" : "border-gray-200 bg-gray-50 text-gray-700")}>
                        📍 {z.name}
                      </span>
                    );
                  }
                  return (
                    <button key={z.id} onClick={() => openZone(d, z)}
                      title={dead ? "Deprecated — kept on existing records but no longer offered" : "Edit this zone"}
                      className={
                        "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm " +
                        (dead
                          ? "border-gray-200 bg-gray-100 text-gray-400 line-through hover:border-gray-300"
                          : "border-gray-200 bg-gray-50 text-gray-700 hover:border-emerald-300 hover:bg-emerald-50")
                      }>
                      📍 {z.name}
                      <span className="text-xs text-gray-400 no-underline">
                        {dead ? "deprecated" : "edit"}
                      </span>
                    </button>
                  );
                })}
                {dz.length === 0 && <span className="text-sm text-gray-400">No zones yet.</span>}
              </div>
              {dz.some((z) => z.is_active === false) && (
                <p className="mt-2 text-xs text-gray-400">
                  Struck-through zones are deprecated: they can&apos;t be picked for anyone new,
                  but every record already in them is unchanged.
                </p>
              )}
              <div className="mt-3">
                <Button variant="secondary" size="sm" onClick={() => openZone(d, null)}>+ Add Zone</Button>
              </div>
            </Card>
          );
        })}
      </div>

      {/* District modal */}
      <Modal open={dOpen} onClose={() => setDOpen(false)} title={dEdit ? "Rename district" : "Add district"}>
        <Field label="District name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rawalpindi" />
        </Field>
        {err && <div className="mt-2"><Alert tone="error">{err}</Alert></div>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDOpen(false)} disabled={busy}>Cancel</Button>
          <Button onClick={saveDistrict} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </Modal>

      {/* Zone modal */}
      <Modal open={!!zCtx} onClose={() => setZCtx(null)} title={zCtx?.zone ? "Rename zone" : `Add zone to ${zCtx?.district.name ?? ""}`}>
        <Field label="Zone name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Saddar" />
        </Field>
        {zCtx?.zone && (
          <div className="mt-4 rounded-lg bg-gray-50 p-3">
            {zCtx.zone.is_active === false ? (
              <>
                <p className="text-sm text-gray-700">
                  This zone is <strong>deprecated</strong> — it isn&apos;t offered when
                  registering or editing anyone. Restoring makes it selectable again.
                </p>
                <div className="mt-2">
                  <Button variant="secondary" size="sm" onClick={() => toggleZone(zCtx.zone!)} disabled={busy}>
                    ↩ Restore this zone
                  </Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-gray-700">
                  Deprecating stops this zone being chosen for anyone from now on. Shops,
                  survey persons, advances and surveys already in it keep it exactly as
                  they are, and nothing is deleted.
                </p>
                <div className="mt-2">
                  <Button variant="danger" size="sm" onClick={() => toggleZone(zCtx.zone!)} disabled={busy}>
                    ⊘ Deprecate this zone
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
        {err && <div className="mt-2"><Alert tone="error">{err}</Alert></div>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setZCtx(null)} disabled={busy}>Cancel</Button>
          <Button onClick={saveZone} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </Modal>
    </div>
  );
}
