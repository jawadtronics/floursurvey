import { requireRole } from "@/lib/auth";
import { Nav, Shell } from "@/components/Nav";
import { WheatBackdrop } from "@/components/Brand";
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
      {/* The same wheat field and soft green as the public link page. It sits
          behind everything (-z-10 inside its own stacking context), so the
          sticky menu and pop-ups keep their usual order. */}
      <div className="wheat relative isolate min-h-screen bg-gradient-to-br from-emerald-50 via-gray-50 to-emerald-50/60">
        <div className="pointer-events-none fixed inset-0 -z-10" aria-hidden="true">
          <WheatBackdrop />
        </div>
        <Nav profile={profile} links={links} />
        <Shell>
          <PermissionGate>{children}</PermissionGate>
        </Shell>
      </div>
    </PermissionProvider>
  );
}
