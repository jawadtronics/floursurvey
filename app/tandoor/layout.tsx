import { requireRole } from "@/lib/auth";
import { Nav, Shell } from "@/components/Nav";

/** Tandoor Adder: registers tandoors and supplies them, in one district. */
export default async function TandoorLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole(["tandoor_adder"]);
  return (
    <>
      <Nav
        profile={profile}
        links={[
          { href: "/tandoor", label: "Tandoors" },
          { href: "/tandoor/advance", label: "Expected Advance" },
          { href: "/tandoor/issue", label: "Issue Flour" },
          { href: "/tandoor/history", label: "History" },
        ]}
      />
      <Shell>{children}</Shell>
    </>
  );
}
