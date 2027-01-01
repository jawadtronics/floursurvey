"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { MapPicker } from "@/components/MapPicker";
import { useDivisions } from "@/lib/divisions";
import { fmtDateTime } from "@/lib/format";
import { ROLE_LABEL, zoneList, type Profile, type ProfileNote, type Role, type ShopCategory } from "@/lib/types";
import { CATEGORY_LABEL, SHOP_CATEGORIES } from "@/lib/shopCategory";
import { allPermissions, groupsFor, type PermRole } from "@/lib/permissions";

/**
 * The permission board a Super Admin ticks for a DFC or Supervisor.
 *
 * Every box starts ticked on a new account, and an existing account whose
 * list has never been set (NULL in the database) also shows everything —
 * which is exactly the access it already has.
 */
function PermissionBoard({
  role,
  value,
  onChange,
}: {
  role: PermRole;
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const groups = groupsFor(role);
  const all = allPermissions(role);
  const on = new Set(value);

  const toggle = (key: string, checked: boolean) =>
    onChange(checked ? [...value, key] : value.filter((k) => k !== key));

  const setGroup = (keys: string[], checked: boolean) =>
    onChange(checked ? [...new Set([...value, ...keys])] : value.filter((k) => !keys.includes(k)));

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="block text-sm font-medium text-gray-800">
            Powers &amp; dashboards
          </span>
          <span className="text-xs text-gray-500">
            {on.size} of {all.length} enabled for this {ROLE_LABEL[role as Role]}
          </span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onChange(all)}
            className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Tick all
          </button>
          <button
            type="button"
            onClick={() => onChange([])}
            className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Untick all
          </button>
        </div>
      </div>

      <div className="space-y-4">
        {groups.map((g) => {
          const keys = g.items.map((i) => i.key);
          const allOn = keys.every((k) => on.has(k));
          return (
            <div key={g.title} className="rounded-lg border border-gray-200 bg-white p-3">
              <div className="mb-2 flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-gray-800">{g.title}</div>
                  {g.note && <div className="text-xs text-gray-500">{g.note}</div>}
                </div>
                <button
                  type="button"
                  onClick={() => setGroup(keys, !allOn)}
                  className="shrink-0 text-xs font-medium text-emerald-700 hover:underline"
                >
                  {allOn ? "none" : "all"}
                </button>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {g.items.map((i) => (
                  <label
                    key={i.key}
                    className={
                      "flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-sm " +
                      (on.has(i.key)
                        ? "border-emerald-300 bg-emerald-50/70 text-emerald-900"
                        : "border-gray-200 bg-white text-gray-600")
                    }
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300"
                      checked={on.has(i.key)}
                      onChange={(e) => toggle(i.key, e.target.checked)}
                    />
                    <span>
                      {i.label}
                      {i.hint && (
                        <span className="block text-[11px] font-normal text-gray-400">{i.hint}</span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-3 text-xs text-gray-500">
        Unticked items disappear from their menu, dashboard and pages. Their home screen
        always stays reachable, so they are never locked out.
      </p>
    </div>
  );
}

/** Zone / district transfer history for a survey person. */
function TransferNotes({ profileId }: { profileId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [notes, setNotes] = useState<ProfileNote[] | null>(null);
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("v_profile_notes")
        .select("*")
        .eq("profile_id", profileId)
        .order("created_at", { ascending: false });
      setNotes((data as ProfileNote[]) ?? []);
    })();
  }, [supabase, profileId]);

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
      <div className="mb-2 text-sm font-medium text-gray-800">Transfer history</div>
      {notes === null ? (
        <p className="text-xs text-gray-400">Loading…</p>
      ) : notes.length === 0 ? (
        <p className="text-xs text-gray-400">No transfers recorded yet.</p>
      ) : (
        <ul className="max-h-40 space-y-2 overflow-y-auto">
          {notes.map((n) => (
            <li key={n.id} className="rounded bg-white px-3 py-2 text-xs">
              <div className="text-gray-800">{n.note}</div>
              <div className="mt-0.5 text-[11px] text-gray-400">
                {fmtDateTime(n.created_at)}
                {n.created_by_name && ` · by ${n.created_by_name}`}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface Zone {
  id: string;
  district_id: string;
  name: string;
  /** false = deprecated: kept on existing records, never offered again. */
  is_active?: boolean;
}
export interface District {
  id: string;
  name: string;
}

const onlyDigits = (s: string) => [...s].filter((c) => c >= "0" && c <= "9").join("");

/** Offered as suggestions; other districts type theirs. */
const LAHORE_TEHSILS = [
  "Allama Iqbal", "Lahore Cantt", "Lahore City", "Model Town", "Nishtar",
  "Raiwind", "Ravi", "Saddar", "Shalimar", "Wagah",
];

export function UserForm({
  districts,
  zones,
  editing,
  allowedRoles,
  lockedDistrict,
  fixedCategory,
  onClose,
  onSaved,
}: {
  districts: District[];
  zones: Zone[];
  editing: Profile | null;
  allowedRoles: Role[];
  lockedDistrict?: string;
  /** A Tandoor Adder registers only this category; the database sets it. */
  fixedCategory?: ShopCategory;
  onClose: () => void;
  onSaved: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const isEdit = !!editing;

  const [role, setRole] = useState<Role>(editing?.role ?? allowedRoles[0]);
  const [fullName, setFullName] = useState(editing?.full_name ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [district, setDistrict] = useState(editing?.district ?? lockedDistrict ?? "");
  const [zone, setZone] = useState(editing?.zone ?? "");
  // A survey person may cover several zones; shopkeepers still have exactly one.
  const [zonesSel, setZonesSel] = useState<string[]>(
    editing && editing.role === "survey" ? zoneList(editing) : []
  );
  const [cnic, setCnic] = useState(editing?.cnic ?? "");
  const [phone, setPhone] = useState(editing?.phone ?? "");
  const [shopName, setShopName] = useState(editing?.shop_name ?? "");
  const [address, setAddress] = useState(editing?.address ?? "");
  const [tehsil, setTehsil] = useState(editing?.tehsil ?? "");
  const [category, setCategory] = useState<ShopCategory>(fixedCategory ?? editing?.shop_category ?? "normal");
  const [lat, setLat] = useState<number | null>(editing?.latitude ?? null);
  const [lng, setLng] = useState<number | null>(editing?.longitude ?? null);
  const [canReactivate, setCanReactivate] = useState<boolean>(editing?.can_reactivate ?? false);
  const [supDistricts, setSupDistricts] = useState<string[]>(editing?.supervision_districts ?? []);
  const divs = useDivisions();
  const [supDivisions, setSupDivisions] = useState<string[]>(editing?.supervision_divisions ?? []);
  // Set once a new account exists, so a retry never creates it twice.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [visitorAnyDate, setVisitorAnyDate] = useState<boolean>(editing?.visitor_any_date ?? false);
  // A null list in the database means "everything", so that is what the board
  // shows for any account created before the board existed.
  const [perms, setPerms] = useState<string[]>(() => {
    const r = (editing?.role ?? allowedRoles[0]) as Role;
    if (r !== "dfc" && r !== "supervisor") return [];
    return editing?.permissions ?? allPermissions(r);
  });
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [myId, setMyId] = useState<string | null>(null);
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMyId(data.user?.id ?? null));
  }, [supabase]);

  const isShop = role === "shopkeeper";
  // Only a Super Admin's form (the one offering every role) may change a role,
  // only between roles that sign in, and never on the admin's own account.
  // The database enforces the same rules.
  const canChangeRole =
    isEdit &&
    allowedRoles.includes("super_admin") &&
    editing!.role !== "shopkeeper" &&
    myId !== null &&
    editing!.id !== myId;
  const roleChanged = isEdit && role !== editing!.role;
  const isSupervisor = role === "supervisor";
  const isVisitor = role === "visitor";
  // Shopkeepers have no dashboard, so they get no sign-in credentials.
  const needsLogin = !isShop;
  const isField = role === "flour_mill" || role === "tandoor_adder" || role === "shopkeeper" || role === "survey";
  const isSurvey = role === "survey";
  const needsZone = role === "shopkeeper" || role === "survey";
  const needsDistrict = isField || role === "dfc";
  // A DFC-created visitor is locked to the DFC's district; a super-admin visitor picks many.
  const visitorDistricts = isVisitor ? (lockedDistrict ? [lockedDistrict] : supDistricts) : [];
  // Only a Super Admin's form offers these roles, and only a Super Admin may
  // set a permission list — the database enforces the same thing.
  const canSetPerms =
    (role === "dfc" || role === "supervisor") &&
    (allowedRoles.includes("dfc") || allowedRoles.includes("supervisor"));

  const effDistrict = lockedDistrict ?? district;
  // Zones this person already holds stay listed even once deprecated, so an
  // existing shop or surveyor can still be edited without being moved.
  const held = editing ? zoneList(editing) : [];
  const zoneOptions = zones.filter(
    (z) =>
      districts.find((d) => d.name === effDistrict)?.id === z.district_id &&
      (z.is_active !== false || held.includes(z.name))
  );

  function validate(): string | null {
    const isDigits = (s: string) => s.length > 0 && [...s].every((c) => c >= "0" && c <= "9");
    const hasLetter = (s: string) => [...s].some((c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));
    const hasDigit = (s: string) => [...s].some((c) => c >= "0" && c <= "9");
    if (fullName.trim().length < 3) return "Full name must be at least 3 characters.";
    if (!isEdit && needsLogin) {
      const at = email.indexOf("@");
      if (at <= 0 || email.indexOf(".", at) < 0 || email.includes(" ")) return "Enter a valid email.";
      if (password.length < 8 || !hasLetter(password) || !hasDigit(password))
        return "Password must be 8+ chars with a letter and a number.";
      if (password !== confirm) return "Passwords do not match.";
    }
    if (needsDistrict && !effDistrict) return "District is required.";
    if (isSurvey && zonesSel.length === 0) return "Select at least one zone for the survey person.";
    if (needsZone && !isSurvey && !zone) return "Zone is required.";
    if (isField) {
      if (isShop) {
        // Licence numbers are alphanumeric and vary in length.
        if (cnic.trim().length < 3) return "Licence number must be at least 3 characters.";
      } else if (cnic.length !== 13 || !isDigits(cnic)) {
        return "CNIC must be exactly 13 digits.";
      }
      if (phone.length !== 11 || !phone.startsWith("03") || !isDigits(phone))
        return "Phone must be a valid PK mobile (03XXXXXXXXX).";
    }
    if (isShop) {
      if (!shopName.trim()) return "Shop name is required.";
      if (lat == null || lng == null) return "Set the shop location on the map.";
      if (lat === 0 && lng === 0) return "Coordinates (0,0) are not valid.";
      if (lat < 23.6 || lat > 37.1 || lng < 60.9 || lng > 77.8)
        return "Coordinates look outside Pakistan — check the pin.";
    }
    if (isSupervisor && supDistricts.length === 0 && supDivisions.length === 0)
      return "Select at least one division or district for the supervisor.";
    if (isVisitor && visitorDistricts.length === 0)
      return "Select at least one district for the visitor.";
    return null;
  }

  async function save() {
    const v = validate();
    if (v) { setErr(v); return; }
    setErr(null);
    setSaving(true);
    const common = {
      p_district: needsDistrict ? effDistrict : null,
      // p_zone stays the first zone so the single-zone callers and columns
      // elsewhere keep working; p_zones carries the full list.
      p_zone: isSurvey ? (zonesSel[0] ?? null) : needsZone ? zone : null,
      p_cnic: isField ? cnic : null,
      p_phone: isField ? phone : null,
      p_shop_name: isShop ? shopName.trim() : null,
      p_latitude: isShop ? lat : null,
      p_longitude: isShop ? lng : null,
      p_address: isShop ? (address.trim() || null) : null,
      p_can_reactivate: isSupervisor
        // Kept in step with the board's own tickbox, since re-activation is
        // the one permission the database checks for itself.
        ? (canSetPerms ? perms.includes("users.reactivate") : canReactivate)
        : false,
      p_supervision_districts: isSupervisor ? supDistricts : isVisitor ? visitorDistricts : null,
    };
    // Only visitors carry this newer param, so create/edit of every other role
    // still matches the existing DB function signature.
    const visitorExtra = isVisitor ? { p_visitor_any_date: visitorAnyDate } : {};
    // Likewise, only survey persons send the newer zone-list param.
    const surveyExtra = isSurvey ? { p_zones: zonesSel } : {};
    // Only DFCs and Supervisors carry a permission list.
    const permExtra = canSetPerms ? { p_permissions: perms } : {};
    let savedId = editing?.id ?? createdId;
    if (isEdit) {
      const { error } = await supabase.rpc("admin_update_user", {
        p_id: editing!.id,
        p_full_name: fullName.trim(),
        ...(roleChanged ? { p_role: role } : {}),
        ...common,
        ...visitorExtra,
        ...surveyExtra,
        ...permExtra,
      });
      if (error) { setSaving(false); setErr(error.message); return; }
    } else if (!createdId) {
      const { data, error } = await supabase.rpc("admin_create_user", {
        p_email: needsLogin ? email.trim().toLowerCase() : null,
        p_password: needsLogin ? password : null,
        p_full_name: fullName.trim(),
        p_role: role,
        ...common,
        ...visitorExtra,
        ...surveyExtra,
        ...permExtra,
      });
      if (error) { setSaving(false); setErr(error.message); return; }
      savedId = data as string;
      setCreatedId(savedId);
    }
    // Whole divisions are saved on their own, and only when they changed.
    const before = editing?.supervision_divisions ?? [];
    if (isSupervisor && canSetPerms && [...before].sort().join() !== [...supDivisions].sort().join()) {
      const { error } = await supabase.rpc("admin_set_supervision_divisions", {
        p_id: savedId, p_divisions: supDivisions,
      });
      if (error) {
        setSaving(false);
        setErr(`The account was saved, but its divisions were not: ${error.message}. Press Save to try again.`);
        return;
      }
    }
    // Tehsil too is saved on its own, and only when it changed.
    if (isShop && tehsil.trim() !== (editing?.tehsil ?? "")) {
      const { error } = await supabase.rpc("admin_set_tehsil", { p_id: savedId, p_tehsil: tehsil });
      if (error) {
        setSaving(false);
        setErr(`The shop was saved, but its tehsil was not: ${error.message}. Press Save to try again.`);
        return;
      }
    }
    // So is the category.
    if (isShop && !fixedCategory && category !== (editing?.shop_category ?? "normal")) {
      const { error } = await supabase.rpc("admin_set_shop_category", { p_id: savedId, p_category: category });
      if (error) {
        setSaving(false);
        setErr(`The shop was saved, but its category was not: ${error.message}. Press Save to try again.`);
        return;
      }
    }
    setSaving(false);
    onSaved();
  }

  return (
    <Modal open onClose={onClose} size="lg" title={isEdit ? `Edit ${editing?.full_name}` : fixedCategory ? `Register ${CATEGORY_LABEL[fixedCategory]}` : "Register New User"}>
      <div className="space-y-4">
        {canChangeRole && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role" required>
              <Select
                value={role}
                onChange={(e) => {
                  const r = e.target.value as Role;
                  setRole(r);
                  if (r === editing!.role) {
                    setZone(editing!.zone ?? "");
                    setZonesSel(editing!.role === "survey" ? zoneList(editing!) : []);
                    setPerms(r === "dfc" || r === "supervisor" ? editing!.permissions ?? allPermissions(r) : []);
                  } else {
                    setZone("");
                    setZonesSel([]);
                    setPerms(r === "dfc" || r === "supervisor" ? allPermissions(r) : []);
                  }
                }}
              >
                {allowedRoles.filter((r) => r !== "shopkeeper").map((r) => (
                  <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                ))}
              </Select>
            </Field>
            {editing?.email && (
              <Field label="Sign-in email">
                <Input value={editing.email} readOnly disabled />
              </Field>
            )}
          </div>
        )}
        {roleChanged && (
          <Alert tone="info">
            Changing {editing!.full_name} from {ROLE_LABEL[editing!.role]} to {ROLE_LABEL[role]}. They keep the same
            email and password, and their past records stay as they are. Details that don&apos;t apply to a{" "}
            {ROLE_LABEL[role]} will be cleared when you save.
          </Alert>
        )}

        {!isEdit && allowedRoles.length > 1 && (
          <Field label="Role" required>
            <Select
              value={role}
              onChange={(e) => {
                const r = e.target.value as Role;
                setRole(r);
                setZone("");
                setZonesSel([]);
                setPerms(r === "dfc" || r === "supervisor" ? allPermissions(r) : []);
              }}
            >
              {allowedRoles.map((r) => (
                <option key={r} value={r}>{ROLE_LABEL[r]}</option>
              ))}
            </Select>
          </Field>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full Name" required>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </Field>
          {isShop && (
            <Field label="Shop Name" required>
              <Input value={shopName} onChange={(e) => setShopName(e.target.value)} />
            </Field>
          )}
        </div>

        {!isEdit && needsLogin && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Email" required>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" required hint="8+ chars, letter + number">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            <Field label="Confirm Password" required>
              <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </Field>
          </div>
        )}

        {!isEdit && isShop && (
          <div className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500">
            Shopkeepers don&apos;t sign in — deliveries are auto-received — so no email or password is needed.
          </div>
        )}

        {needsDistrict && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="District" required>
              {lockedDistrict ? (
                <Input value={lockedDistrict} disabled />
              ) : (
                <Select value={district} onChange={(e) => { setDistrict(e.target.value); setZone(""); setZonesSel([]); }}>
                  <option value="">Select district…</option>
                  {districts.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
                </Select>
              )}
            </Field>
            {needsZone && !isSurvey && (
              <Field label="Zone" required>
                <Select value={zone} onChange={(e) => setZone(e.target.value)} disabled={!effDistrict}>
                  <option value="">Select zone…</option>
                  {zoneOptions.map((z) => (
                    <option key={z.id} value={z.name}>
                      {z.name}{z.is_active === false ? " (deprecated)" : ""}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}

        {isSurvey && (
          <div>
            <span className="mb-1 block text-sm font-medium text-gray-700">
              Zones <span className="text-red-500">*</span>
            </span>
            {!effDistrict ? (
              <p className="text-sm text-gray-400">Pick a district first.</p>
            ) : zoneOptions.length === 0 ? (
              <p className="text-sm text-gray-400">No zones in {effDistrict} yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {zoneOptions.map((z) => {
                  const on = zonesSel.includes(z.name);
                  return (
                    <label
                      key={z.id}
                      className={
                        "flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm " +
                        (on
                          ? "border-emerald-400 bg-emerald-50 text-emerald-800"
                          : "border-gray-300 bg-white text-gray-700")
                      }
                    >
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5"
                        checked={on}
                        onChange={(e) =>
                          setZonesSel((prev) =>
                            e.target.checked ? [...prev, z.name] : prev.filter((x) => x !== z.name)
                          )
                        }
                      />
                      {z.name}{z.is_active === false ? " (deprecated)" : ""}
                    </label>
                  );
                })}
              </div>
            )}
            <p className="mt-1 text-xs text-gray-500">
              A survey person can cover several zones. They will see pending surveys, and be able
              to submit them, for every shop in {zonesSel.length > 1 ? "all of these zones" : "the selected zone"}.
            </p>
          </div>
        )}

        {isField && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={isShop ? "Licence Number" : "CNIC"}
              required
              hint={isShop ? "Letters and numbers, any length" : "13 digits"}
            >
              <Input
                value={cnic}
                onChange={(e) =>
                  setCnic(isShop ? e.target.value.trimStart() : onlyDigits(e.target.value).slice(0, 13))
                }
              />
            </Field>
            <Field label="Phone" required hint="03XXXXXXXXX">
              <Input value={phone} onChange={(e) => setPhone(onlyDigits(e.target.value).slice(0, 11))} />
            </Field>
          </div>
        )}

        {isShop && (
          <Field label="Address" hint="Street / area of the shop">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="e.g. Shop 12, Main Boulevard, Model Town" />
          </Field>
        )}

        {isShop && (
          <Field label="Tehsil" hint="Choose from the list or type it">
            <Input list="tehsil-names" value={tehsil} maxLength={80} onChange={(e) => setTehsil(e.target.value)} />
            <datalist id="tehsil-names">
              {(effDistrict === "Lahore" ? LAHORE_TEHSILS : []).map((t) => <option key={t} value={t} />)}
            </datalist>
          </Field>
        )}

        {isShop && (
          <Field label="Shop category" required>
            {fixedCategory ? (
              <Input value={CATEGORY_LABEL[fixedCategory]} disabled />
            ) : (
              <Select value={category} onChange={(e) => setCategory(e.target.value as ShopCategory)}>
                {SHOP_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
              </Select>
            )}
          </Field>
        )}

        {isSupervisor && (
          <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
            {!canSetPerms && (
              <>
                <label className="flex items-center gap-2 text-sm font-medium text-gray-800">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-gray-300"
                    checked={canReactivate}
                    onChange={(e) => setCanReactivate(e.target.checked)}
                  />
                  Allow Re-Activation
                </label>
                <p className="-mt-1 pl-6 text-xs text-gray-500">
                  Lets this supervisor re-activate users a DFC has deactivated (within their districts).
                </p>
              </>
            )}
            {canSetPerms && divs.list.length > 0 && (
              <div>
                <span className="mb-1 block text-sm font-medium text-gray-700">Whole divisions</span>
                <div className="flex flex-wrap gap-2">
                  {divs.list.map((v) => {
                    const on = supDivisions.includes(v.id);
                    return (
                      <label
                        key={v.id}
                        className={
                          "flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm " +
                          (on ? "border-emerald-400 bg-emerald-50 text-emerald-800" : "border-gray-300 bg-white text-gray-700")
                        }
                      >
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5"
                          checked={on}
                          onChange={(e) =>
                            setSupDivisions((prev) => e.target.checked ? [...prev, v.id] : prev.filter((x) => x !== v.id))
                          }
                        />
                        {v.name}
                      </label>
                    );
                  })}
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  They see every district in a ticked division, including districts added to it later.
                </p>
              </div>
            )}
            <div>
              <span className="mb-1 block text-sm font-medium text-gray-700">
                {canSetPerms && divs.list.length > 0 ? "Single districts" : <>Supervision Districts <span className="text-red-500">*</span></>}
              </span>
              <div className="flex flex-wrap gap-2">
                {districts.map((d) => {
                  const on = supDistricts.includes(d.name);
                  return (
                    <label
                      key={d.id}
                      className={
                        "flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm " +
                        (on ? "border-emerald-400 bg-emerald-50 text-emerald-800" : "border-gray-300 bg-white text-gray-700")
                      }
                    >
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5"
                        checked={on}
                        onChange={(e) =>
                          setSupDistricts((prev) =>
                            e.target.checked ? [...prev, d.name] : prev.filter((x) => x !== d.name)
                          )
                        }
                      />
                      {d.name}
                      {divs.list.some((v) => supDivisions.includes(v.id) && v.districts.includes(d.name)) && (
                        <span className="text-xs text-gray-500">(in a ticked division)</span>
                      )}
                    </label>
                  );
                })}
                {districts.length === 0 && <span className="text-sm text-gray-400">No districts yet.</span>}
              </div>
            </div>
          </div>
        )}

        {isVisitor && (
          <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
            <div>
              <span className="mb-1 block text-sm font-medium text-gray-700">
                District access <span className="text-red-500">*</span>
              </span>
              {lockedDistrict ? (
                <div className="rounded-md border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700">
                  {lockedDistrict}
                  <span className="ml-2 text-xs text-gray-400">(your district)</span>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {districts.map((d) => {
                    const on = supDistricts.includes(d.name);
                    return (
                      <label
                        key={d.id}
                        className={
                          "flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm " +
                          (on ? "border-emerald-400 bg-emerald-50 text-emerald-800" : "border-gray-300 bg-white text-gray-700")
                        }
                      >
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5"
                          checked={on}
                          onChange={(e) =>
                            setSupDistricts((prev) =>
                              e.target.checked ? [...prev, d.name] : prev.filter((x) => x !== d.name)
                            )
                          }
                        />
                        {d.name}
                      </label>
                    );
                  })}
                  {districts.length === 0 && <span className="text-sm text-gray-400">No districts yet.</span>}
                </div>
              )}
              <p className="mt-1 text-xs text-gray-500">
                The visitor can only see Expected Advances for {lockedDistrict ? "this district" : "the chosen districts"}.
              </p>
            </div>

            <label className="flex items-center gap-2 text-sm font-medium text-gray-800">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-gray-300"
                checked={visitorAnyDate}
                onChange={(e) => setVisitorAnyDate(e.target.checked)}
              />
              Can view any date
            </label>
            <p className="-mt-1 pl-6 text-xs text-gray-500">
              When on, the visitor gets a date filter. When off, they only see the current day&apos;s advances.
            </p>
          </div>
        )}

        {isShop && (
          <div>
            <span className="mb-1 block text-sm font-medium text-gray-700">
              Shop Location <span className="text-red-500">*</span>
            </span>
            <MapPicker lat={lat} lng={lng} onChange={(la, ln) => { setLat(la); setLng(ln); }} />
            <div className="mt-2 grid grid-cols-2 gap-3">
              <Field label="Latitude">
                <Input type="number" step="any" value={lat ?? ""}
                  onChange={(e) => setLat(e.target.value === "" ? null : Number(e.target.value))} />
              </Field>
              <Field label="Longitude">
                <Input type="number" step="any" value={lng ?? ""}
                  onChange={(e) => setLng(e.target.value === "" ? null : Number(e.target.value))} />
              </Field>
            </div>
          </div>
        )}

        {canSetPerms && (
          <PermissionBoard role={role as PermRole} value={perms} onChange={setPerms} />
        )}

        {isEdit && editing?.role === "survey" && <TransferNotes profileId={editing.id} />}

        {err && <Alert tone="error">{err}</Alert>}

        <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : isEdit ? "Save changes" : "Register user"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
