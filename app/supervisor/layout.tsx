import { requireRole } from "@/lib/auth";
import { Nav, Shell } from "@/components/Nav";
import { PermissionGate, PermissionProvider } from "@/components/Permissions";
import { NAV_LINKS, canAny } from "@/lib/permissions";

export default async function SupervisorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireRole(["supervisor"]);
  const links = NAV_LINKS.supervisor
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
