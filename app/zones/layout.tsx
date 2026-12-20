import { requireRole } from "@/lib/auth";
import { Nav, Shell } from "@/components/Nav";

/** Zone Manager: one page, adding districts and zones. */
export default async function ZonesLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole(["zone_manager"]);
  return (
    <>
      <Nav profile={profile} links={[{ href: "/zones", label: "Districts & Zones" }]} />
      <Shell>{children}</Shell>
    </>
  );
}
