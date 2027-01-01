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
import { ActiveToggleDialog, InactiveBadge } from "@/components/ActiveToggleDialog";
import { UserForm, type District, type Zone } from "@/components/UserForm";
import { allPermissions } from "@/lib/permissions";
import { DivisionFilter } from "@/components/DivisionFilter";
import { useDivisions } from "@/lib/divisions";
import { fmtDate } from "@/lib/format";
import { CategoryFilter } from "@/components/CategoryFilter";
import { matchesCategory, userCategory } from "@/lib/shopCategory";
import { ROLE_LABEL, zoneLabel, type Profile, type Role } from "@/lib/types";

const ALL_ROLES: Role[] = ["super_admin", "supervisor", "dfc", "flour_mill", "tandoor_adder", "shopkeeper", "survey", "visitor", "zone_manager"];

export default function AdminUsersPage() {
  const supabase = useMemo(() => createClient(), []);
  const [users, setUsers] = useState<Profile[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [loading, setLoading] = useState(true);
  const [roleF, setRoleF] = useState("all");
  const [catF, setCatF] = useState("all");
  const [q, setQ] = useState("");
  const divs = useDivisions();
  const [division, setDivision] = useState("all");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [toToggle, setToToggle] = useState<Profile | null>(null);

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



  // Supervisors and visitors have no district of their own: they belong to
  // every division they cover.
  const inDivision = (u: Profile) => {
    if (division === "all") return true;
    if (u.role !== "supervisor" && u.role !== "visitor") return !!u.district && divs.of(u.district) === division;
    return (u.supervision_districts ?? []).some((d) => divs.of(d) === division)
      || divs.list.some((v) => v.name === division && u.supervision_divisions?.includes(v.id));
  };

  const filtered = users.filter((u) => {
    if (!inDivision(u)) return false;
    if (roleF !== "all" && u.role !== roleF) return false;
    if (catF !== "all" && (u.role !== "shopkeeper" || !matchesCategory(catF, u.shop_category))) return false;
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
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Search"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name / email / phone / CNIC / shop" /></Field>
          <DivisionFilter divs={divs} districts={districts.map((d) => d.name)} value={division} onChange={setDivision} />
          <Field label="Role">
            <Select value={roleF} onChange={(e) => { setRoleF(e.target.value); if (e.target.value !== "shopkeeper") setCatF("all"); }}>
              <option value="all">All roles</option>
              {ALL_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </Select>
          </Field>
          <CategoryFilter value={catF} onChange={(v) => { setCatF(v); if (v !== "all") setRoleF("shopkeeper"); }} />
        </div>
      </Card>

      {filtered.length === 0 ? (
        <EmptyState>No users match.</EmptyState>
      ) : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>Name</Th><Th>Email</Th><Th>Role</Th><Th>Category</Th><Th>District</Th><Th>Zone</Th><Th>Tehsil</Th>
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
                  <Td>{userCategory(u)}</Td>
                  <Td>{u.district ?? "—"}</Td>
                  <Td>{zoneLabel(u)}</Td>
                  <Td>{u.tehsil ?? "—"}</Td>
                  <Td>{u.phone ?? "—"}</Td>
                  <Td>{u.is_active ? <Badge color="green">Active</Badge> : <InactiveBadge reason={u.deactivation_reason} />}</Td>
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
          allowedRoles={["dfc", "supervisor", "super_admin", "flour_mill", "tandoor_adder", "shopkeeper", "survey", "visitor", "zone_manager"]}
          onClose={() => setFormOpen(false)}
          onSaved={() => { setFormOpen(false); load(); }}
        />
      )}

      <ActiveToggleDialog
        user={toToggle}
        deactivateNote="will no longer be able to sign in."
        onClose={() => setToToggle(null)}
        onDone={() => { setToToggle(null); load(); }}
      />
    </div>
  );
}
