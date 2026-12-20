"use client";

import { createContext, useContext } from "react";
import { usePathname } from "next/navigation";
import { Alert } from "@/components/ui";
import { ROUTE_PERMS, can, canAny } from "@/lib/permissions";

type Perms = { role: string | null; permissions: string[] | null };

const Ctx = createContext<Perms>({ role: null, permissions: null });

/**
 * Carries the signed-in DFC / Supervisor's permission list to the client
 * components under it, so buttons can hide themselves without each page
 * fetching the profile again.
 */
export function PermissionProvider({
  role,
  permissions,
  children,
}: {
  role: string | null;
  permissions: string[] | null;
  children: React.ReactNode;
}) {
  return <Ctx.Provider value={{ role, permissions }}>{children}</Ctx.Provider>;
}

/** `const allowed = useCan(); allowed("users.create")` */
export function useCan(): (key: string) => boolean {
  const p = useContext(Ctx);
  return (key: string) => can(p, key);
}

/**
 * Blocks a page whose permission has been unticked, including when the
 * address is typed in by hand. Longest matching prefix wins, so a nested
 * route inherits its section's permission.
 */
export function PermissionGate({ children }: { children: React.ReactNode }) {
  const p = useContext(Ctx);
  const pathname = usePathname() ?? "";

  const match = ROUTE_PERMS.filter(
    (r) => pathname === r.prefix || pathname.startsWith(r.prefix + "/"),
  ).sort((a, b) => b.prefix.length - a.prefix.length)[0];

  if (match && !canAny(p, match.key)) {
    return (
      <Alert tone="info">
        You don&apos;t have access to this page. Ask a Super Admin to enable it for your
        account.
      </Alert>
    );
  }
  return <>{children}</>;
}
