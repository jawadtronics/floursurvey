"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/fetchAll";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Td,
  Th,
  TableWrap,
} from "@/components/ui";
import { ConfirmDialog } from "@/components/Modal";
import { UserForm, type District, type Zone } from "@/components/UserForm";
import { allPermissions } from "@/lib/permissions";
import { fmtDate } from "@/lib/format";
import { ROLE_LABEL, zoneLabel, type Profile, type Role } from "@/lib/types";

const ALL_ROLES: Role[] = ["super_admin", "supervisor", "dfc", "flour_mill", "shopkeeper", "survey", "visitor"];

export default function AdminUsersPage() {
  const supabase = useMemo(() => createClient(), []);
  const [users, setUsers] = useState<Profile[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [loading, setLoading] = useState(true);
  const [roleF, setRoleF] = useState("all");
  const [q, setQ] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [toToggle, setToToggle] = useState<Profile | null>(null);
  const [toggling, setToggling] = useState(false);

  const load = useCallback(async () => {
    const [u, d, z] = await Promise.all([
      // Every account, past the 1,000-row page size, newest first.
      fetchAll<Profile>(supabase, "v_users", ["id"])
        .then((data) => ({ data: data.sort((a, b) => b.created_at.localeCompare(a.created_at)) }))
        .catch(() => ({ data: [] as Profile[] })),
      supabase.from("districts").select("*").order("name"),
      supabase.from("zones").select("*").order("name"),
    ]);
    setUsers((u.data as Profile[]) ?? []);
    setDistricts((d.data as District[]) ?? []);
    setZones((z.data as Zone[]) ?? []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  async function toggleActive() {
    if (!toToggle) return;
    setToggling(true);
    await supabase.rpc("admin_set_active", { p_id: toToggle.id, p_active: !toToggle.is_active });
    setToggling(false);
    setToToggle(null);
    load();
  }

  const filtered = users.filter((u) => {
    if (roleF !== "all" && u.role !== roleF) return false;
    if (q && !`${u.full_name} ${u.email ?? ""} ${u.phone ?? ""} ${u.cnic ?? ""} ${u.shop_name ?? ""}`.toLowerCase().includes(q.toLowerCase()))
      return false;
    return true;
  });

  if (loading) return <Spinner />;

  return (
    <div>
      <PageHeader title="All Users" subtitle="Every account in the system, across all districts.">
        <Button onClick={() => { setEditing(null); setFormOpen(true); }}>+ Register New User</Button>
      </PageHeader>

      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Search"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name / email / phone / CNIC / shop" /></Field>
          <Field label="Role">
            <Select value={roleF} onChange={(e) => setRoleF(e.target.value)}>
              <option value="all">All roles</option>
              {ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState>No users match.</EmptyState>
      ) : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>Name</Th><Th>Email</Th><Th>Role</Th><Th>District</Th><Th>Zone</Th>
              <Th>Phone</Th><Th>Status</Th><Th>Created</Th><Th></Th>
            </tr></thead>
            <tbody>
              {filtered.map((u) => (
                <tr key={u.id}>
                  <Td className="font-medium">
                    {u.full_name}
                    {u.shop_name && <span className="block text-xs text-gray-400">{u.shop_name}</span>}
                  </Td>
                  <Td className="text-gray-600">{u.email ?? "—"}</Td>
                  <Td>
                    <Badge color={u.role === "super_admin" ? "blue" : u.role === "supervisor" ? "amber" : "gray"}>{ROLE_LABEL[u.role]}</Badge>
                    {(u.role === "dfc" || u.role === "supervisor") && u.permissions != null && (
                      <span
                        className="mt-1 block text-[11px] font-medium text-amber-700"
                        title={`${u.permissions.length} of ${allPermissions(u.role).length} powers enabled`}
                      >
                        {u.permissions.length} / {allPermissions(u.role).length} powers
                      </span>
                    )}
                  </Td>
                  <Td>{u.district ?? "—"}</Td>
                  <Td>{zoneLabel(u)}</Td>
                  <Td>{u.phone ?? "—"}</Td>
                  <Td>{u.is_active ? <Badge color="green">Active</Badge> : <Badge color="gray">Inactive</Badge>}</Td>
                  <Td className="text-gray-500">{fmtDate(u.created_at)}</Td>
                  <Td>
                    <div className="flex gap-2">
                      <button onClick={() => { setEditing(u); setFormOpen(true); }}
                        className="text-xs font-medium text-emerald-700 hover:underline">Edit</button>
                      <button onClick={() => setToToggle(u)}
                        className="text-xs font-medium text-gray-500 hover:underline">
                        {u.is_active ? "Deactivate" : "Reactivate"}
                      </button>
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>
      )}

      {formOpen && (
        <UserForm
          districts={districts}
          zones={zones}
          editing={editing}
          allowedRoles={["dfc", "supervisor", "super_admin", "flour_mill", "shopkeeper", "survey", "visitor"]}
          onClose={() => setFormOpen(false)}
          onSaved={() => { setFormOpen(false); load(); }}
        />
      )}

      <ConfirmDialog
        open={!!toToggle}
        title={toToggle?.is_active ? "Deactivate user?" : "Reactivate user?"}
        message={
          toToggle?.is_active
            ? `${toToggle?.full_name} will no longer be able to sign in. Accounts are deactivated, never deleted.`
            : `${toToggle?.full_name} will be able to sign in again.`
        }
        confirmLabel={toToggle?.is_active ? "Deactivate" : "Reactivate"}
        danger={toToggle?.is_active}
        loading={toggling}
        onConfirm={toggleActive}
        onCancel={() => setToToggle(null)}
      />
    </div>
  );
}
