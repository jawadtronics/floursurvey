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
import { ImportUsers } from "@/components/ImportUsers";
import { useCan } from "@/components/Permissions";
import { downloadCsv, fmtDate } from "@/lib/format";
import { CategoryFilter } from "@/components/CategoryFilter";
import { matchesCategory, userCategory } from "@/lib/shopCategory";
import { ROLE_LABEL, zoneLabel, zoneList, type Profile } from "@/lib/types";

export default function ManageUsersPage() {
  const supabase = useMemo(() => createClient(), []);
  const [users, setUsers] = useState<Profile[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [myDistrict, setMyDistrict] = useState<string>("");
  const [loading, setLoading] = useState(true);

  const [roleF, setRoleF] = useState("all");
  const [catF, setCatF] = useState("all");
  const [zoneF, setZoneF] = useState("all");
  const [q, setQ] = useState("");
  // Shops created by an advance upload still need zone / licence / map pin.
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const allowed = useCan();
  const [editing, setEditing] = useState<Profile | null>(null);
  const [toToggle, setToToggle] = useState<Profile | null>(null);

  const load = useCallback(async () => {
    const [u, d, z, md] = await Promise.all([
      // Every account, past the 1,000-row page size, newest first.
      fetchAll<Profile>(supabase, "v_users", ["id"])
        .then((data) => ({ data: data.sort((a, b) => b.created_at.localeCompare(a.created_at)) }))
        .catch(() => ({ data: [] as Profile[] })),
      supabase.from("districts").select("*").order("name"),
      supabase.from("zones").select("*").order("name"),
      supabase.rpc("my_district"),
    ]);
    setUsers((u.data as Profile[]) ?? []);
    setDistricts((d.data as District[]) ?? []);
    setZones((z.data as Zone[]) ?? []);
    setMyDistrict((md.data as string) ?? "");
    setLoading(false);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);



  const filtered = users.filter((u) => {
    if (!["flour_mill", "tandoor_adder", "shopkeeper", "survey", "visitor"].includes(u.role)) return false;
    if (roleF !== "all" && u.role !== roleF) return false;
    if (catF !== "all" && (u.role !== "shopkeeper" || !matchesCategory(catF, u.shop_category))) return false;
    if (zoneF !== "all" && !zoneList(u).includes(zoneF)) return false;
    if (onlyIncomplete && !u.needs_details) return false;
    if (q && !`${u.full_name} ${u.phone ?? ""} ${u.cnic ?? ""} ${u.shop_name ?? ""}`.toLowerCase().includes(q.toLowerCase()))
      return false;
    return true;
  });

  const incomplete = users.filter((u) => u.needs_details && u.is_active);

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
      <PageHeader title="Manage Users" subtitle={`Flour mills, shopkeepers and survey persons in ${myDistrict || "your district"}.`}>
        {allowed("users.export") && (
          <Button variant="secondary" onClick={exportUsers}>⬇ Export CSV</Button>
        )}
        {allowed("users.import") && (
          <Button variant="secondary" onClick={() => setImportOpen(true)}>⬆ Import Users</Button>
        )}
        {allowed("users.create") && (
          <Button onClick={() => { setEditing(null); setFormOpen(true); }}>+ Register New User</Button>
        )}
      </PageHeader>

      {incomplete.length > 0 && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-lg">⚠️</span>
            <div className="flex-1">
              <p className="text-sm font-semibold text-amber-900">
                {incomplete.length} shop{incomplete.length === 1 ? "" : "s"} need{incomplete.length === 1 ? "s" : ""} details
              </p>
              <p className="text-xs text-amber-800">
                Added from an advance upload or an imported list. Fill in the missing zone,
                licence number or map pin on the Needs Attention page.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => { setOnlyIncomplete(true); setRoleF("shopkeeper"); }}
            >
              Show them
            </Button>
            <a
              href="/dfc/attention"
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-amber-700"
            >
              Open Needs Attention
            </a>
          </div>
        </div>
      )}

      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Search"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name / phone / licence / shop" /></Field>
          <Field label="Role">
            <Select value={roleF} onChange={(e) => { setRoleF(e.target.value); if (e.target.value !== "shopkeeper") setCatF("all"); }}>
              <option value="all">All roles</option>
              <option value="flour_mill">Flour Mill</option>
              <option value="tandoor_adder">Tandoor Adder</option>
              <option value="shopkeeper">Shopkeeper</option>
              <option value="survey">Survey Person</option>
              <option value="visitor">Visitor</option>
            </Select>
          </Field>
          <CategoryFilter value={catF} onChange={(v) => { setCatF(v); if (v !== "all") setRoleF("shopkeeper"); }} />
          <Field label="Zone">
            <Select value={zoneF} onChange={(e) => setZoneF(e.target.value)}>
              <option value="all">All zones</option>
              {Array.from(new Set(users.flatMap((u) => zoneList(u)))).sort().map((z) => (
                <option key={z as string}>{z}</option>
              ))}
            </Select>
          </Field>
        </div>
        {onlyIncomplete && (
          <div className="mt-3">
            <button
              onClick={() => setOnlyIncomplete(false)}
              className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800 hover:bg-amber-200"
            >
              Showing only shops that need details — clear ✕
            </button>
          </div>
        )}
      </Card>

      {filtered.length === 0 ? (
        <EmptyState>No users match. Register one to get started.</EmptyState>
      ) : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>Name</Th><Th>Role</Th><Th>Category</Th><Th>District</Th><Th>Zone</Th><Th>Tehsil</Th>
              <Th>Phone</Th><Th>Licence / CNIC</Th><Th>Status</Th><Th>Created</Th><Th></Th>
            </tr></thead>
            <tbody>
              {filtered.map((u) => (
                <tr key={u.id}>
                  <Td className="font-medium">
                    {u.full_name}
                    {u.shop_name && <span className="block text-xs text-gray-400">{u.shop_name}</span>}
                    {u.needs_details && (
                      <span className="mt-0.5 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        needs details
                      </span>
                    )}
                  </Td>
                  <Td>{ROLE_LABEL[u.role]}</Td>
                  <Td>{userCategory(u)}</Td>
                  <Td>{u.district ?? "—"}</Td>
                  <Td>{zoneLabel(u)}</Td>
                  <Td>{u.tehsil ?? "—"}</Td>
                  <Td>{u.phone ?? "—"}</Td>
                  <Td className="text-gray-500">{u.cnic ?? "—"}</Td>
                  <Td>{u.is_active ? <Badge color="green">Active</Badge> : <InactiveBadge reason={u.deactivation_reason} />}</Td>
                  <Td className="text-gray-500">{fmtDate(u.created_at)}</Td>
                  <Td>
                    <div className="flex gap-2">
                      {allowed("users.edit") && (
                        <button onClick={() => { setEditing(u); setFormOpen(true); }}
                          className="text-xs font-medium text-emerald-700 hover:underline">Edit</button>
                      )}
                      {u.is_active ? (
                        allowed("users.deactivate") && (
                          <button onClick={() => setToToggle(u)}
                            className="text-xs font-medium text-gray-500 hover:underline">Deactivate</button>
                        )
                      ) : (
                        <span className="text-xs text-gray-400">Deactivated</span>
                      )}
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
          allowedRoles={["flour_mill", "tandoor_adder", "shopkeeper", "survey", "visitor"]}
          lockedDistrict={myDistrict}
          onClose={() => setFormOpen(false)}
          onSaved={() => { setFormOpen(false); load(); }}
        />
      )}

      {importOpen && (
        <ImportUsers
          districtLocked={myDistrict}
          zones={zones.filter((z) => districts.find((d) => d.name === myDistrict)?.id === z.district_id)}
          onClose={() => setImportOpen(false)}
          onDone={load}
        />
      )}

      <ActiveToggleDialog
        user={toToggle}
        deactivateNote="will no longer be able to sign in or be issued to."
        onClose={() => setToToggle(null)}
        onDone={() => { setToToggle(null); load(); }}
      />
    </div>
  );
}
