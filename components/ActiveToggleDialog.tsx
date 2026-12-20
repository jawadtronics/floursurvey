"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Alert, Badge, Button, Field, Textarea } from "@/components/ui";
import { Modal } from "@/components/Modal";

type Target = { id: string; full_name: string; is_active: boolean } | null;

/**
 * Deactivate / reactivate one account. Deactivating needs a written reason:
 * the person is shown it when they try to sign in.
 */
export function ActiveToggleDialog({
  user,
  deactivateNote,
  onClose,
  onDone,
}: {
  user: Target;
  /** Extra line under the title, e.g. what deactivation means for this role. */
  deactivateNote: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { setReason(""); setErr(null); }, [user?.id]);

  if (!user) return null;
  const deactivating = user.is_active;
  const ok = !deactivating || reason.trim().length >= 3;

  async function go() {
    if (!user || !ok) return;
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("admin_set_active", {
      p_id: user.id,
      p_active: !user.is_active,
      p_reason: deactivating ? reason.trim() : null,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    onDone();
  }

  return (
    <Modal open onClose={onClose} title={deactivating ? "Deactivate user?" : "Reactivate user?"}>
      <div className="space-y-4 text-sm text-gray-600">
        {deactivating ? (
          <>
            <p>{user.full_name} {deactivateNote} Accounts are deactivated, never deleted.</p>
            <Field label="Why is this account being deactivated?" required>
              <Textarea
                autoFocus
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Left the job on 15 December"
              />
            </Field>
            <p className="text-xs text-gray-500">
              They will see this reason when they try to sign in, with a note to contact the administrator.
            </p>
          </>
        ) : (
          <p>{user.full_name} will be able to sign in again.</p>
        )}
        {err && <Alert tone="error">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={deactivating ? "danger" : "primary"} onClick={go} disabled={busy || !ok}>
            {busy ? "Working…" : deactivating ? "Deactivate" : "Reactivate"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** The "Inactive" badge with the reason written under it. */
export function InactiveBadge({ reason }: { reason?: string | null }) {
  return (
    <div>
      <Badge color="gray">Inactive</Badge>
      {reason && <div className="mt-1 max-w-[16rem] text-xs text-gray-500" title={reason}>“{reason}”</div>}
    </div>
  );
}
