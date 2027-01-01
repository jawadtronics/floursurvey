"use client";

import { InactiveBadge } from "@/components/ActiveToggleDialog";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/fetchAll";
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
  Td,
  Th,
  TableWrap,
} from "@/components/ui";
import { UserForm, type District, type Zone } from "@/components/UserForm";
import { useCan } from "@/components/Permissions";
import { DivisionFilter } from "@/components/DivisionFilter";
import { districtsOf, useDivisions } from "@/lib/divisions";
import { downloadCsv, fmtDate } from "@/lib/format";
import { CategoryFilter } from "@/components/CategoryFilter";
import { matchesCategory, userCategory } from "@/lib/shopCategory";
import { ROLE_LABEL, zoneLabel, zoneList, type Profile } from "@/lib/types";

export default function SupervisorUsers() {
  const supabase = useMemo(() => createClient(), []);
  const [users, setUsers] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [roleF, setRoleF] = useState("all");
  const [catF, setCatF] = useState("all");
  const [zoneF, setZoneF] = useState("all");
  const [q, setQ] = useState("");
  const divs = useDivisions();
  const [division, setDivision] = useState("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [districts, setDistricts] = useState<District[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const allowed = useCan();
  const [editing, setEditing] = useState<Profile | null>(null);

  const load = useCallback(async () => {
    const [u, d, z] = await Promise.all([
      // Every account, past the 1,000-row page size, by role then name.
      fetchAll<Profile>(supabase, "v_users", ["id"])
        .then((data) => ({
          data: data.sort((a, b) => a.role.localeCompare(b.role) || a.full_name.localeCompare(b.full_name)),
        }))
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

  // The supervisor's own row is the only supervisor visible to them.
  // Re-activation needs both the permission tick and the database column the
  // RPC itself checks; they are written together, so either one answers.
  const canReactivate =
    (users.find((u) => u.role === "supervisor")?.can_reactivate ?? false) &&
    allowed("users.reactivate");
  const me = users.find((u) => u.role === "supervisor");
  const myScope = Array.from(new Set([
    ...(me?.supervision_districts ?? []),
    ...divs.list.filter((v) => me?.supervision_divisions?.includes(v.id)).flatMap((v) => v.districts),
  ]));

  async function reactivate(u: Profile) {
    setBusyId(u.id);
    setBanner(null);
    const { error } = await supabase.rpc("admin_set_active", { p_id: u.id, p_active: true });
    setBusyId(null);
    if (error) setBanner(error.message);
    else load();
  }

  const filtered = users.filter((u) => {
    if (division !== "all" && (!u.district || divs.of(u.district) !== division)) return false;
    if (roleF !== "all" && u.role !== roleF) return false;
    if (catF !== "all" && (u.role !== "shopkeeper" || !matchesCategory(catF, u.shop_category))) return false;
    if (zoneF !== "all" && !zoneList(u).includes(zoneF)) return false;
    if (q && !`${u.full_name} ${u.phone ?? ""} ${u.shop_name ?? ""}`.toLowerCase().includes(q.toLowerCase()))
      return false;
    return true;
  });

  function exportUsers() {
    const maps = (u: Profile) =>
      u.latitude != null && u.longitude != null
        ? "https://www.google.com/maps?q=" + u.latitude + "," + u.longitude
        : "";
    downloadCsv("users_" + new Date().toISOString().slice(0, 10) + ".csv", [
      ["Name", "Role", "Category", "District", "Zone", "Tehsil", "Licence / CNIC", "Phone", "Shop name",
       "Address", "Latitude", "Longitude", "Map link", "Status", "Created", "Created by"],
      ...filtered.map((u) => [
        u.full_name, ROLE_LABEL[u.role], u.role === "shopkeeper" ? userCategory(u) : "", u.district ?? "", zoneList(u).join(" | "), u.tehsil ?? "", u.cnic ?? "",
        u.phone ?? "", u.shop_name ?? "", u.address ?? "",
        u.latitude ?? "", u.longitude ?? "", maps(u),
        u.is_active ? "Active" : "Inactive", fmtDate(u.created_at), u.created_by_name ?? "",
      ]),
    ]);
  }

  if (loading) return <Spinner />;

  return (
    <div>
      <PageHeader
        title="Users"
        subtitle={
          canReactivate
            ? `You can re-activate deactivated users in ${myScope.join(", ") || "your districts"}.`
            : "Read-only directory of users in your districts."
        }
      >
        {allowed("users.export") && (
          <Button variant="secondary" onClick={exportUsers}>⬇ Export CSV</Button>
        )}
      </PageHeader>
      {banner && <div className="mb-4"><Alert tone="error">{banner}</Alert></div>}
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Search"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name / phone / shop" /></Field>
          <DivisionFilter divs={divs} districts={districtsOf(users)} value={division}
            onChange={(v) => { setDivision(v); setZoneF("all"); }} />
          <Field label="Role">
            <Select value={roleF} onChange={(e) => { setRoleF(e.target.value); if (e.target.value !== "shopkeeper") setCatF("all"); }}>
              <option value="all">All roles</option>
              <option value="dfc">DFC</option>
              <option value="flour_mill">Flour Mill</option>
              <option value="tandoor_adder">Tandoor Adder</option>
              <option value="shopkeeper">Shopkeeper</option>
              <option value="survey">Survey Person</option>
            </Select>
          </Field>
          <CategoryFilter value={catF} onChange={(v) => { setCatF(v); if (v !== "all") setRoleF("shopkeeper"); }} />
          <Field label="Zone">
            <Select value={zoneF} onChange={(e) => setZoneF(e.target.value)}>
              <option value="all">All zones</option>
              {Array.from(new Set(users.filter((u) => divs.matches(division, u.district)).flatMap((u) => zoneList(u)))).sort().map((z) => (
                <option key={z as string}>{z}</option>
              ))}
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
              <Th>Name</Th><Th>Role</Th><Th>Category</Th><Th>District</Th><Th>Zone</Th><Th>Tehsil</Th>
              <Th>Phone</Th><Th>Status</Th><Th>Created</Th><Th></Th>
            </tr></thead>
            <tbody>
              {filtered.map((u) => (
                <tr key={u.id}>
                  <Td className="font-medium">
                    {u.full_name}
                    {u.shop_name && <span className="block text-xs text-gray-400">{u.shop_name}</span>}
                  </Td>
                  <Td>{ROLE_LABEL[u.role]}</Td>
                  <Td>{userCategory(u)}</Td>
                  <Td>{u.district ?? "—"}</Td>
                  <Td>{zoneLabel(u)}</Td>
                  <Td>{u.tehsil ?? "—"}</Td>
                  <Td>{u.phone ?? "—"}</Td>
                  <Td>{u.is_active ? <Badge color="green">Active</Badge> : <InactiveBadge reason={u.deactivation_reason} />}</Td>
                  <Td className="text-gray-500">{fmtDate(u.created_at)}</Td>
                  <Td>
                    <div className="flex gap-2">
                      {allowed("users.edit") && ["flour_mill", "tandoor_adder", "shopkeeper", "survey"].includes(u.role) && (
                        <button
                          onClick={() => setEditing(u)}
                          className="text-xs font-medium text-emerald-700 hover:underline"
                        >
                          Edit
                        </button>
                      )}
                      {canReactivate && !u.is_active && u.role !== "supervisor" && u.role !== "super_admin" && (
                        <button
                          onClick={() => reactivate(u)}
                          disabled={busyId === u.id}
                          className="text-xs font-medium text-gray-500 hover:underline disabled:opacity-50"
                        >
                          {busyId === u.id ? "…" : "Re-activate"}
                        </button>
                      )}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>
      )}

      {editing && (
        <UserForm
          districts={districts}
          zones={zones}
          editing={editing}
          allowedRoles={["flour_mill", "tandoor_adder", "shopkeeper", "survey"]}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}
    </div>
  );
}
