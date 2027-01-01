"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { fetchAll } from "@/lib/fetchAll";
import {
  Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Spinner, Td, Th, TableWrap,
} from "@/components/ui";
import { InactiveBadge } from "@/components/ActiveToggleDialog";
import { UserForm, type District, type Zone } from "@/components/UserForm";
import { downloadCsv, fmtDate } from "@/lib/format";
import { matchesShop } from "@/lib/shopSearch";
import type { Profile } from "@/lib/types";

export default function TandoorsPage() {
  const supabase = useMemo(() => createClient(), []);
  const [data, setData] = useState<{ shops: Profile[]; districts: District[]; zones: Zone[]; mine: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [zoneF, setZoneF] = useState("all");
  const [form, setForm] = useState<{ editing: Profile | null } | null>(null);

  const load = useCallback(async () => {
    try {
      const [users, d, z, md] = await Promise.all([
        fetchAll<Profile>(supabase, "v_users", ["id"]),
        supabase.from("districts").select("*").order("name"),
        supabase.from("zones").select("*").order("name"),
        supabase.rpc("my_district"),
      ]);
      setErr(null);
      setData({
        shops: users.filter((u) => u.role === "shopkeeper").sort((a, b) => b.created_at.localeCompare(a.created_at)),
        districts: (d.data as District[]) ?? [],
        zones: (z.data as Zone[]) ?? [],
        mine: (md.data as string) ?? "",
      });
    } catch (e) {
      setErr((e as { message?: string })?.message || "Could not load the tandoors.");
    }
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  if (!data) return err ? <Alert tone="error">{err}</Alert> : <Spinner />;

  const shown = data.shops.filter(
    (u) => (zoneF === "all" || u.zone === zoneF)
      && matchesShop({ shop_name: u.shop_name, shopkeeper_name: u.full_name, shop_address: u.address, shop_phone: u.phone }, q),
  );

  function exportCsv() {
    downloadCsv(`tandoors_${new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" })}.csv`, [
      ["Name", "Tandoor", "District", "Zone", "Tehsil", "Licence", "Phone", "Address", "Latitude", "Longitude", "Status", "Created"],
      ...shown.map((u) => [u.full_name, u.shop_name, u.district, u.zone, u.tehsil ?? "", u.cnic, u.phone, u.address ?? "",
        u.latitude, u.longitude, u.is_active ? "Active" : "Inactive", fmtDate(u.created_at)]),
    ]);
  }

  return (
    <div>
      <PageHeader title="Tandoors" subtitle={`Tandoors registered in ${data.mine || "your district"}.`}>
        <Button variant="secondary" onClick={exportCsv} disabled={shown.length === 0}>⬇ Export CSV</Button>
        <Button onClick={() => setForm({ editing: null })}>+ Register Tandoor</Button>
      </PageHeader>

      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}

      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Search"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name / phone / address" /></Field>
          <Field label="Zone">
            <Select value={zoneF} onChange={(e) => setZoneF(e.target.value)}>
              <option value="all">All zones</option>
              {Array.from(new Set(data.shops.map((u) => u.zone).filter(Boolean))).sort().map((z) => <option key={z}>{z}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      {shown.length === 0 ? (
        <EmptyState>{data.shops.length === 0 ? "No tandoors yet. Register one to get started." : "No tandoors match."}</EmptyState>
      ) : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>Tandoor</Th><Th>Zone</Th><Th>Tehsil</Th><Th>Phone</Th><Th>Licence</Th><Th>Address</Th><Th>Status</Th><Th>Created</Th><Th></Th>
            </tr></thead>
            <tbody>
              {shown.map((u) => (
                <tr key={u.id}>
                  <Td className="font-medium">{u.shop_name}<span className="block text-xs text-gray-400">{u.full_name}</span></Td>
                  <Td>{u.zone ?? "—"}</Td>
                  <Td>{u.tehsil ?? "—"}</Td>
                  <Td>{u.phone ?? "—"}</Td>
                  <Td className="text-gray-500">{u.cnic ?? "—"}</Td>
                  <Td className="text-gray-500">{u.address ?? "—"}</Td>
                  <Td>{u.is_active ? <Badge color="green">Active</Badge> : <InactiveBadge reason={u.deactivation_reason} />}</Td>
                  <Td className="text-gray-500">{fmtDate(u.created_at)}</Td>
                  <Td>
                    <button onClick={() => setForm({ editing: u })} className="text-xs font-medium text-emerald-700 hover:underline">Edit</button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>
      )}

      {form && (
        <UserForm
          districts={data.districts}
          zones={data.zones}
          editing={form.editing}
          allowedRoles={["shopkeeper"]}
          lockedDistrict={data.mine}
          fixedCategory="tandoor"
          onClose={() => setForm(null)}
          onSaved={() => { setForm(null); load(); }}
        />
      )}
    </div>
  );
}
