import { PublicAdvances } from "@/components/PublicAdvances";
import { WheatBackdrop } from "@/components/Brand";

export const metadata = {
  title: "Expected Advances — Flour Distribution Tracking",
  // A share link should not end up in search results.
  robots: { index: false, follow: false },
};

export default async function PublicLinkPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return (
    <main className="relative min-h-screen bg-gradient-to-br from-emerald-50 via-gray-50 to-emerald-50/60">
      {/* The same wheat illustration as the sign-in page. Fixed, so it stays
          put while a long zone list scrolls over it, and layered above the
          gradient but below everything else. */}
      <div className="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
        <WheatBackdrop />
      </div>
      <div className="relative z-10">
        <PublicAdvances token={token} />
      </div>
    </main>
  );
}
