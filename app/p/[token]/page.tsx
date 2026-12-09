import { PublicAdvances } from "@/components/PublicAdvances";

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
    <main className="min-h-screen bg-gray-50">
      <PublicAdvances token={token} />
    </main>
  );
}
