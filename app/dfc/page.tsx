import { PageHeader } from "@/components/ui";
import { Dashboard } from "@/components/Dashboard";
import { getProfile } from "@/lib/auth";
import { can } from "@/lib/permissions";
import type { AnalyticsKind } from "@/components/analytics";

export default async function DfcHome() {
  const profile = await getProfile();
  // Each panel is a permission a Super Admin can switch off for this DFC.
  // Surveyor ranking has its own Surveyors tab now.
  const show = (["zone"] as AnalyticsKind[]).filter((k) =>
    can(profile, `panel.${k}`),
  );

  return (
    <div>
      <PageHeader
        title="District Food Controller"
        subtitle="Your district at a glance — issue flow and zone coverage."
      />
      <Dashboard
        show={show}
        showBags={can(profile, "panel.bags")}
        showMills={can(profile, "panel.mills")}
      />
    </div>
  );
}
