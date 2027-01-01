import { PageHeader } from "@/components/ui";
import { Dashboard } from "@/components/Dashboard";
import { getProfile } from "@/lib/auth";
import { can } from "@/lib/permissions";

export default async function DfcHome() {
  const profile = await getProfile();
  // Each panel is a permission a Super Admin can switch off for this DFC.
  // Surveyor ranking has its own Surveyors tab now.
  return (
    <div>
      <PageHeader
        title="District Food Controller"
        subtitle="Your district at a glance — expected flour, zones and mills."
      />
      <Dashboard
        showExpected={can(profile, "panel.zone")}
        showBags={can(profile, "panel.bags")}
        showIssuedBags={false}
        showMills={can(profile, "panel.mills")}
      />
    </div>
  );
}
