"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Alert, Button, Card, EmptyState, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { ConfirmDialog, Modal } from "@/components/Modal";

export interface DivisionRow { id: string; name: string }
export interface DistrictRow { id: string; name: string; division_id: string | null }
export interface SupervisorRow { id: string; full_name: string; supervision_divisions: string[] | null }

/** Super Admin: make divisions and put districts in them. */
export function Divisions() {
  const supabase = useMemo(() => createClient(), []);
  const [data, setData] = useState<{ divisions: DivisionRow[]; districts: DistrictRow[]; supervisors: SupervisorRow[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [v, d, s] = await Promise.all([
      supabase.from("divisions").select("id, name").order("name"),
      supabase.from("districts").select("id, name, division_id").order("name"),
      supabase.from("v_users").select("id, full_name, supervision_divisions").eq("role", "supervisor"),
    ]);
    const bad = v.error ?? d.error ?? s.error;
    setErr(bad ? bad.message : null);
    if (!bad) {
      setData({
        divisions: v.data as DivisionRow[],
        districts: d.data as DistrictRow[],
        supervisors: s.data as SupervisorRow[],
      });
    }
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  if (!data) return err ? <Alert tone="error">{err}</Alert> : <Spinner />;

  return (
    <DivisionsView
      {...data}
      onSave={async (id, name, districts) => {
        const { error } = await supabase.rpc("admin_save_division", { p_id: id, p_name: name, p_districts: districts });
        if (!error) await load();
        return error?.message ?? null;
      }}
      onDelete={async (id) => {
        const { error } = await supabase.rpc("admin_delete_division", { p_id: id });
        if (!error) await load();
        return error?.message ?? null;
      }}
    />
  );
}

/** The page itself; saving and deleting return an error message or null. */
export function DivisionsView({
  divisions,
  districts,
  supervisors,
  onSave,
  onDelete,
}: {
  divisions: DivisionRow[];
  districts: DistrictRow[];
  supervisors: SupervisorRow[];
  onSave: (id: string | null, name: string, districtIds: string[]) => Promise<string | null>;
  onDelete: (id: string) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState<DivisionRow | "new" | null>(null);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<DivisionRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const editId = editing && editing !== "new" ? editing.id : null;
  const free = districts.filter((d) => !d.division_id);
  const holders = (id: string) => supervisors.filter((s) => s.supervision_divisions?.includes(id));

  function open(v: DivisionRow | "new") {
    setEditing(v);
    setName(v === "new" ? "" : v.name);
    setPicked(v === "new" ? [] : districts.filter((d) => d.division_id === v.id).map((d) => d.id));
    setErr(null);
  }

  async function save() {
    if (name.trim().length < 2) { setErr("Enter a division name."); return; }
    setBusy(true); setErr(null);
    const problem = await onSave(editId, name.trim(), picked);
    setBusy(false);
    if (problem) setErr(problem); else setEditing(null);
  }

  async function remove() {
    if (!deleting) return;
    setBusy(true); setErr(null);
    const problem = await onDelete(deleting.id);
    setBusy(false);
    setDeleting(null);
    if (problem) setErr(problem);
  }

  const losing = deleting ? holders(deleting.id) : [];

  return (
    <div>
      <PageHeader title="Divisions" subtitle="A division is a group of districts. Each district can be in one division.">
        <Button onClick={() => open("new")}>+ Add Division</Button>
      </PageHeader>

      {err && !editing && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}

      {divisions.length === 0 ? (
        <EmptyState>No divisions yet. Add one and choose its districts; the Division filter then appears across the app.</EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {divisions.map((v) => {
            const mine = districts.filter((d) => d.division_id === v.id);
            const sups = holders(v.id);
            return (
              <Card key={v.id} className="p-5">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <h3 className="min-w-0 break-words text-lg font-semibold text-gray-900">{v.name}</h3>
                  <div className="flex shrink-0 gap-3">
                    <button onClick={() => open(v)} className="text-sm font-medium text-emerald-700 hover:underline">Edit</button>
                    <button onClick={() => { setErr(null); setDeleting(v); }} className="text-sm font-medium text-red-600 hover:underline">Delete</button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {mine.map((d) => (
                    <span key={d.id} className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-sm text-gray-700">{d.name}</span>
                  ))}
                  {mine.length === 0 && <span className="text-sm text-gray-500">No districts in it yet.</span>}
                </div>
                {sups.length > 0 && (
                  <p className="mt-3 text-xs text-gray-500">
                    Given to: {sups.map((s) => s.full_name).join(", ")}
                  </p>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {free.length > 0 && (
        <Card className="mt-4 p-5">
          <h3 className="mb-1 font-semibold text-gray-900">No division</h3>
          <p className="mb-3 text-sm text-gray-500">These districts are not in any division yet.</p>
          <div className="flex flex-wrap gap-2">
            {free.map((d) => (
              <span key={d.id} className="rounded-full border border-dashed border-gray-300 px-3 py-1 text-sm text-gray-600">{d.name}</span>
            ))}
          </div>
        </Card>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editId ? "Edit division" : "Add division"}>
        <Field label="Division name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Lahore Division" />
        </Field>
        <fieldset className="mt-4">
          <legend className="mb-1 text-sm font-medium text-gray-700">Districts</legend>
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {districts.map((d) => {
              const other = d.division_id && d.division_id !== editId
                ? divisions.find((v) => v.id === d.division_id)?.name : null;
              return (
                <label key={d.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-gray-50">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-gray-300"
                    checked={picked.includes(d.id)}
                    onChange={(e) => setPicked((p) => e.target.checked ? [...p, d.id] : p.filter((x) => x !== d.id))}
                  />
                  <span className="text-gray-800">{d.name}</span>
                  {other && <span className="text-xs text-amber-700">now in {other}, will move here</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
        {editId && holders(editId).length > 0 && (
          <p className="mt-3 text-xs text-gray-500">
            {holders(editId).map((s) => s.full_name).join(", ")} will see exactly the districts ticked here,
            plus any given to them one by one.
          </p>
        )}
        {err && <div className="mt-3"><Alert tone="error">{err}</Alert></div>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!deleting}
        danger
        loading={busy}
        title={`Delete ${deleting?.name ?? ""}?`}
        message={
          <>
            Only the grouping is removed. Its districts, and everything recorded in them, stay as they are.
            {losing.length > 0 && (
              <span className="mt-2 block font-medium text-red-700">
                {losing.map((s) => s.full_name).join(", ")} will stop seeing these districts, unless they were
                also given to them one by one.
              </span>
            )}
          </>
        }
        confirmLabel="Delete division"
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
