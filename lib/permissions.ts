// Per-user permissions for DFCs and Supervisors.
//
// `profiles.permissions` is NULL for every account created before this
// feature, and NULL means "everything" — so nobody loses access the day this
// ships. An explicit array means exactly those keys; an empty array means
// none of them.

export type PermRole = "dfc" | "supervisor";

export type PermItem = {
  key: string;
  label: string;
  hint?: string;
  roles: PermRole[];
};

export type PermGroup = {
  title: string;
  note?: string;
  items: PermItem[];
};

const BOTH: PermRole[] = ["dfc", "supervisor"];

export const PERMISSION_GROUPS: PermGroup[] = [
  {
    title: "Pages",
    note: "Which links appear in their menu. A page they cannot see is also blocked if they type the address.",
    items: [
      { key: "page.users", label: "Users", hint: "The list of users in their area", roles: BOTH },
      { key: "page.quotas", label: "Mill Quotas", roles: BOTH },
      { key: "page.shopquotas", label: "Shop Quotas", hint: "Daily bag limits per shop", roles: BOTH },
      { key: "page.advances", label: "Expected Advances", roles: BOTH },
      { key: "page.history", label: "View History", hint: "Deliveries and missed surveys", roles: ["dfc"] },
    ],
  },
  {
    title: "Dashboard & reports",
    note: "Which panels show on their home screen. Home itself is always available.",
    items: [
      { key: "panel.district", label: "District comparison chart", roles: ["supervisor"] },
      { key: "panel.zone", label: "Zone chart & coverage map", roles: BOTH },
      { key: "panel.surveyor", label: "Surveyor ranking", hint: "Its own Surveyors tab", roles: BOTH },
      { key: "panel.bags", label: "Bag size breakdown", roles: BOTH },
      { key: "panel.mills", label: "Mill flour chart", roles: BOTH },
      { key: "panel.ledger", label: "All Deliveries report", hint: "In the Reports tab", roles: ["supervisor"] },
      { key: "panel.missed", label: "Missed Surveys report", hint: "In the Reports tab", roles: ["supervisor"] },
    ],
  },
  {
    title: "What they can do",
    note: "Buttons and actions. Unticking one hides it wherever it appears.",
    items: [
      { key: "users.create", label: "Register new users", roles: ["dfc"] },
      { key: "users.import", label: "Import users from Excel", roles: ["dfc"] },
      { key: "users.edit", label: "Edit a user's details", roles: BOTH },
      { key: "users.deactivate", label: "Deactivate users", roles: ["dfc"] },
      {
        key: "users.reactivate",
        label: "Re-activate users",
        hint: "The only one the database enforces as well",
        roles: ["supervisor"],
      },
      { key: "users.export", label: "Export users to CSV", roles: BOTH },
      { key: "quotas.edit", label: "Set mill quotas", roles: ["dfc"] },
      { key: "shopquotas.edit", label: "Set shop quotas & special shops", roles: ["dfc"] },
      { key: "advances.import", label: "Upload & manually add expected advances", roles: ["dfc"] },
      { key: "advances.edit", label: "Edit advance lines & change supply date", roles: ["supervisor"] },
      { key: "disputes.manage", label: "Raise & resolve disputes", roles: BOTH },
      { key: "surveys.fill", label: "Fill in missed surveys", roles: ["dfc"] },
    ],
  },
];

/**
 * The menu for each role, with the permission that controls each link (a list
 * means "any of these"). Home carries no permission so nobody can be locked
 * out of their own dashboard.
 */
export type NavLink = { href: string; label: string; perm?: string | string[] };

export const NAV_LINKS: Record<PermRole, NavLink[]> = {
  dfc: [
    { href: "/dfc", label: "Home" },
    { href: "/dfc/users", label: "Manage Users", perm: "page.users" },
    { href: "/dfc/attention", label: "Needs Attention", perm: "page.users" },
    { href: "/dfc/surveyors", label: "Surveyors", perm: "panel.surveyor" },
    { href: "/dfc/quotas", label: "Mill Quotas", perm: "page.quotas" },
    { href: "/dfc/shop-quotas", label: "Shop Quotas", perm: "page.shopquotas" },
    { href: "/dfc/advances", label: "Expected Advances", perm: "page.advances" },
    { href: "/dfc/history", label: "View History", perm: "page.history" },
  ],
  supervisor: [
    { href: "/supervisor", label: "Overview" },
    { href: "/supervisor/surveyors", label: "Surveyors", perm: "panel.surveyor" },
    { href: "/supervisor/reports", label: "Reports", perm: ["panel.ledger", "panel.missed"] },
    { href: "/supervisor/quotas", label: "Mill Quotas", perm: "page.quotas" },
    { href: "/supervisor/shop-quotas", label: "Shop Quotas", perm: "page.shopquotas" },
    { href: "/supervisor/advances", label: "Expected Advances", perm: "page.advances" },
    { href: "/supervisor/users", label: "Users", perm: "page.users" },
  ],
};

/** Derived from the menu, so a blocked link and a blocked address agree. */
export const ROUTE_PERMS: { prefix: string; key: string | string[] }[] = Object.values(NAV_LINKS)
  .flat()
  .filter((l): l is NavLink & { perm: string | string[] } => !!l.perm)
  .map((l) => ({ prefix: l.href, key: l.perm }));

/** Every key a role can be granted, in board order. */
export function allPermissions(role: PermRole): string[] {
  return PERMISSION_GROUPS.flatMap((g) =>
    g.items.filter((i) => i.roles.includes(role)).map((i) => i.key),
  );
}

export function groupsFor(role: PermRole): PermGroup[] {
  return PERMISSION_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => i.roles.includes(role)),
  })).filter((g) => g.items.length > 0);
}

export function permissionLabel(key: string): string {
  for (const g of PERMISSION_GROUPS) {
    for (const i of g.items) if (i.key === key) return i.label;
  }
  return key;
}

/**
 * Does this account hold `key`?
 *
 * NULL/undefined permissions means everything, which is what every account
 * created before the board existed carries. Roles that never carry a list
 * (super admin, survey person, mill, shopkeeper, visitor) are unaffected.
 */
export function can(
  profile: { role?: string | null; permissions?: string[] | null } | null | undefined,
  key: string,
): boolean {
  if (!profile) return false;
  if (profile.role !== "dfc" && profile.role !== "supervisor") return true;
  if (profile.permissions == null) return true;
  return profile.permissions.includes(key);
}

/** Holds at least one of the keys (a single key behaves like `can`). */
export function canAny(
  profile: { role?: string | null; permissions?: string[] | null } | null | undefined,
  keys: string | string[],
): boolean {
  return (Array.isArray(keys) ? keys : [keys]).some((k) => can(profile, k));
}
