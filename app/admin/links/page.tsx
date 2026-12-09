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
  Spinner,
  Td,
  Th,
  TableWrap,
} from "@/components/ui";
import { ConfirmDialog, Modal } from "@/components/Modal";
import type { District, Zone } from "@/components/UserForm";
import { fmtDate } from "@/lib/format";
import type { PublicLink } from "@/lib/types";

/** Chips that toggle one value in a string[] selection. */
function ChipPicker({
  options,
  value,
  onChange,
  allLabel,
  empty,
}: {
  options: { id: string; name: string }[];
  value: string[];
  onChange: (next: string[]) => void;
  allLabel: string;
  empty: string;
}) {
  const on = new Set(value);
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        onClick={() => onChange([])}
        className={
          "rounded-full border px-3 py-1 text-sm " +
          (value.length === 0
            ? "border-emerald-400 bg-emerald-50 font-medium text-emerald-800"
            : "border-gray-300 bg-white text-gray-600")
        }
      >
        {allLabel}
      </button>
      {options.map((o) => (
        <label
          key={o.id}
          className={
            "flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm " +
            (on.has(o.name)
              ? "border-emerald-400 bg-emerald-50 text-emerald-800"
              : "border-gray-300 bg-white text-gray-700")
          }
        >
          <input
            type="checkbox"
            className="h-3.5 w-3.5"
            checked={on.has(o.name)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, o.name] : value.filter((x) => x !== o.name))
            }
          />
          {o.name}
        </label>
      ))}
      {options.length === 0 && <span className="text-sm text-gray-400">{empty}</span>}
    </div>
  );
}

function LinkForm({
  editing,
  districts,
  zones,
  onClose,
  onSaved,
}: {
  editing: PublicLink | null;
  districts: District[];
  zones: Zone[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [label, setLabel] = useState(editing?.label ?? "");
  const [ds, setDs] = useState<string[]>(editing?.districts ?? []);
  const [zs, setZs] = useState<string[]>(editing?.zones ?? []);
  const [pin, setPin] = useState(editing?.pin ?? "");
  const [forever, setForever] = useState(editing ? editing.expires_on == null : true);
  const [expires, setExpires] = useState(editing?.expires_on ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Only zones inside the chosen districts can be picked; with no district
  // chosen the link covers everything, so every zone is on offer.
  const dIds = new Set(districts.filter((d) => ds.includes(d.name)).map((d) => d.id));
  const zoneOptions = zones
    .filter((z) => z.is_active !== false || zs.includes(z.name))
    .filter((z) => ds.length === 0 || dIds.has(z.district_id));

  async function save() {
    if (label.trim().length < 3) return setErr("Give the link a name of at least 3 characters.");
    if (!/^[0-9]{4,8}$/.test(pin)) return setErr("The PIN must be 4 to 8 digits.");
    if (!forever && !expires) return setErr("Pick an expiry date, or choose Never expires.");
    setErr(null);
    setSaving(true);
    const args = {
      p_label: label.trim(),
      p_districts: ds,
      // A zone outside the chosen districts would silently match nothing.
      p_zones: zs.filter((z) => zoneOptions.some((o) => o.name === z)),
      p_pin: pin,
      p_expires_on: forever ? null : expires,
    };
    const { error } = editing
      ? await supabase.rpc("admin_update_public_link", { p_id: editing.id, ...args })
      : await supabase.rpc("admin_create_public_link", args);
    setSaving(false);
    if (error) return setErr(error.message);
    onSaved(editing ? "Public link updated." : "Public link created.");
  }

  return (
    <Modal open onClose={onClose} size="lg" title={editing ? `Edit “${editing.label}”` : "Create a public link"}>
      <div className="space-y-4">
        <Field label="Name" required hint="Only you see this — it labels the link in this list">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Nankana Sahib — public view" />
        </Field>

        <div>
          <span className="mb-1.5 block text-sm font-medium text-gray-700">Districts</span>
          <ChipPicker
            options={districts}
            value={ds}
            onChange={(next) => {
              setDs(next);
              // Drop zones that no longer sit inside the chosen districts.
              const keep = new Set(
                zones
                  .filter((z) => next.length === 0 || districts.filter((d) => next.includes(d.name)).some((d) => d.id === z.district_id))
                  .map((z) => z.name),
              );
              setZs((prev) => prev.filter((z) => keep.has(z)));
            }}
            allLabel="All districts"
            empty="No districts yet."
          />
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-medium text-gray-700">Zones</span>
          <ChipPicker
            options={zoneOptions}
            value={zs}
            onChange={setZs}
            allLabel={ds.length ? "All zones in these districts" : "All zones"}
            empty="No zones in the chosen districts."
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="PIN" required hint="4–8 digits, needed to look at any day other than today">
            <Input
              value={pin}
              inputMode="numeric"
              onChange={(e) => setPin([...e.target.value].filter((c) => c >= "0" && c <= "9").join("").slice(0, 8))}
              placeholder="e.g. 4821"
            />
          </Field>
          <div>
            <span className="mb-1.5 block text-sm font-medium text-gray-700">Expires</span>
            <label className="flex items-center gap-2 text-sm text-gray-800">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-gray-300"
                checked={forever}
                onChange={(e) => setForever(e.target.checked)}
              />
              Never expires
            </label>
            {!forever && (
              <Input
                type="date"
                className="mt-2"
                value={expires}
                onChange={(e) => setExpires(e.target.value)}
              />
            )}
          </div>
        </div>

        <div className="rounded-lg bg-gray-50 px-3 py-2.5 text-xs leading-relaxed text-gray-500">
          Anyone holding the link sees <strong className="text-gray-700">today&apos;s</strong> expected advances for
          this scope, grouped by zone, with no sign-in. The PIN is only asked for when they change the date —
          share it with whoever needs the history.
        </div>

        {err && <Alert tone="error">{err}</Alert>}

        <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : editing ? "Save changes" : "Create link"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default function AdminLinksPage() {
  const supabase = useMemo(() => createClient(), []);
  const [links, setLinks] = useState<PublicLink[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PublicLink | null>(null);
  const [toToggle, setToToggle] = useState<PublicLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ tone: "success" | "error"; msg: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [l, d, z] = await Promise.all([
      supabase.from("v_public_links").select("*").order("created_at", { ascending: false }),
      supabase.from("districts").select("*").order("name"),
      supabase.from("zones").select("*").order("name"),
    ]);
    setLinks((l.data as PublicLink[]) ?? []);
    setDistricts((d.data as District[]) ?? []);
    setZones((z.data as Zone[]) ?? []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => { load(); }, [load]);

  const url = (t: string) =>
    typeof window === "undefined" ? `/p/${t}` : `${window.location.origin}/p/${t}`;

  async function copy(l: PublicLink) {
    try {
      await navigator.clipboard.writeText(url(l.token));
      setCopied(l.id);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setBanner({ tone: "error", msg: "Could not copy — select the address and copy it by hand." });
    }
  }

  async function toggle() {
    if (!toToggle) return;
    setBusy(true);
    const { error } = await supabase.rpc("admin_set_public_link_active", {
      p_id: toToggle.id,
      p_active: !toToggle.is_active,
    });
    setBusy(false);
    setToToggle(null);
    if (error) setBanner({ tone: "error", msg: error.message });
    else {
      setBanner({ tone: "success", msg: toToggle.is_active ? "Link switched off." : "Link switched back on." });
      load();
    }
  }

  if (loading) return <Spinner />;

  return (
    <div>
      <PageHeader
        title="Public Links"
        subtitle="Share today's expected advances, zone by zone, with no sign-in. Changing the date needs the PIN."
      >
        <Button onClick={() => { setEditing(null); setFormOpen(true); }}>+ Create public link</Button>
      </PageHeader>

      {banner && <div className="mb-4"><Alert tone={banner.tone}>{banner.msg}</Alert></div>}

      {links.length === 0 ? (
        <EmptyState>No public links yet. Create one to share a read-only view.</EmptyState>
      ) : (
        <Card>
          <TableWrap>
            <thead><tr>
              <Th>Name</Th><Th>Covers</Th><Th>Link</Th><Th>PIN</Th><Th>Expires</Th><Th>Status</Th><Th></Th>
            </tr></thead>
            <tbody>
              {links.map((l) => (
                <tr key={l.id}>
                  <Td className="font-medium">
                    {l.label}
                    <span className="block text-xs font-normal text-gray-400">
                      {fmtDate(l.created_at)}{l.created_by_name ? ` · ${l.created_by_name}` : ""}
                    </span>
                  </Td>
                  <Td className="text-gray-600">
                    <span className="block text-xs">
                      {l.districts.length ? l.districts.join(", ") : "All districts"}
                    </span>
                    <span className="block text-xs text-gray-400">
                      {l.zones.length ? l.zones.join(", ") : "All zones"}
                    </span>
                  </Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <a
                        href={`/p/${l.token}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="max-w-[190px] truncate text-xs text-blue-600 hover:underline"
                        title={url(l.token)}
                      >
                        /p/{l.token}
                      </a>
                      <button
                        onClick={() => copy(l)}
                        className="shrink-0 text-xs font-medium text-emerald-700 hover:underline"
                      >
                        {copied === l.id ? "copied ✓" : "copy"}
                      </button>
                    </div>
                  </Td>
                  <Td className="font-mono text-sm tracking-wider text-gray-800">{l.pin}</Td>
                  <Td className="text-gray-600">{l.expires_on ? fmtDate(l.expires_on) : "Never"}</Td>
                  <Td>
                    {!l.is_active ? (
                      <Badge color="gray">Off</Badge>
                    ) : l.is_expired ? (
                      <Badge color="amber">Expired</Badge>
                    ) : (
                      <Badge color="green">Live</Badge>
                    )}
                  </Td>
                  <Td>
                    <div className="flex gap-2">
                      <button
                        onClick={() => { setEditing(l); setFormOpen(true); }}
                        className="text-xs font-medium text-emerald-700 hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => setToToggle(l)}
                        className="text-xs font-medium text-gray-500 hover:underline"
                      >
                        {l.is_active ? "Switch off" : "Switch on"}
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
        <LinkForm
          editing={editing}
          districts={districts}
          zones={zones}
          onClose={() => setFormOpen(false)}
          onSaved={(msg) => { setFormOpen(false); setBanner({ tone: "success", msg }); load(); }}
        />
      )}

      <ConfirmDialog
        open={!!toToggle}
        title={toToggle?.is_active ? "Switch this link off?" : "Switch this link back on?"}
        message={
          toToggle?.is_active
            ? `Anyone opening “${toToggle?.label}” will be told it is no longer available. You can switch it back on at any time.`
            : `“${toToggle?.label}” will start working again for anyone holding the address.`
        }
        confirmLabel={toToggle?.is_active ? "Switch off" : "Switch on"}
        loading={busy}
        onCancel={() => setToToggle(null)}
        onConfirm={toggle}
      />
    </div>
  );
}
