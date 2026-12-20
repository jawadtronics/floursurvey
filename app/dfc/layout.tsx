import { requireRole } from "@/lib/auth";
import { Nav, Shell } from "@/components/Nav";
import { PermissionGate, PermissionProvider } from "@/components/Permissions";
import { NAV_LINKS, canAny } from "@/lib/permissions";

export default async function DfcLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireRole(["dfc"]);
  // A Super Admin can switch pages off per DFC; a null list means everything,
  // which is what every account created before that feature carries.
  const links = NAV_LINKS.dfc
    .filter((l) => !l.perm || canAny(profile, l.perm))
    .map(({ href, label }) => ({ href, label }));

  return (
    <PermissionProvider role={profile.role} permissions={profile.permissions ?? null}>
      <Nav profile={profile} links={links} />
      <Shell>
        <PermissionGate>{children}</PermissionGate>
      </Shell>
    </PermissionProvider>
  );
}
