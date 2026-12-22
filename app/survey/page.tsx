"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Spinner,
  Textarea,
} from "@/components/ui";
import { Modal } from "@/components/Modal";
import { MapView, type MapPin } from "@/components/MapView";
import { PhotoCapture, type Photo } from "@/components/PhotoCapture";
import { matchesShop } from "@/lib/shopSearch";
import type { PendingShop } from "@/lib/types";

/**
 * Surveys are allotted from the day's EXPECTED ADVANCES and may only be
 * recorded between 8am and 8pm Karachi time. The server enforces both rules;
 * this mirrors the clock so the screen can explain itself.
 */
function karachiHour(): number {
  const t = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Karachi", hour12: false });
  return Number(t.slice(0, 2));
}
function windowOpen(): boolean {
  const h = karachiHour();
  return h >= 8 && h < 20;
}

export default function SurveyPendingPage() {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(true);
  const [shops, setShops] = useState<PendingShop[]>([]);
  const [view, setView] = useState<"list" | "map">("list");
  const [active, setActive] = useState<PendingShop | null>(null);
  const [q, setQ] = useState("");
  const [banner, setBanner] = useState<string | null>(null);
  const [open, setOpen] = useState(windowOpen());

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("v_survey_pending")
      .select("*")
      .order("pending_since", { ascending: true });
    setShops((data as PendingShop[]) ?? []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    load();
    // live-ish refresh: a mill can add an expected advance at any time, and
    // the 8pm cutoff has to take effect without a page reload.
    const t = setInterval(() => { setOpen(windowOpen()); load(); }, 20000);
    return () => clearInterval(t);
  }, [load]);

  const shown = shops.filter((s) => matchesShop(s, q));
  // Follow the live list while a form is open, so a mill added meanwhile gets
  // its own row without losing what was already typed.
  const activeShop = active
    ? shops.find((s) => s.shopkeeper_id === active.shopkeeper_id) ?? active
    : null;

  const pins: MapPin[] = shown
    .filter((s) => s.latitude != null && s.longitude != null)
    .map((s) => ({
      id: s.shopkeeper_id,
      lat: s.latitude as number,
      lng: s.longitude as number,
      title: s.shop_name ?? s.shopkeeper_name,
      subtitle: `${s.shopkeeper_name} · flour expected today`,
    }));

  return (
    <div>
      <PageHeader
        title="Today's Shops in My Zones"
        subtitle="Shops flour is expected at today. Visit each one and record what the shopkeeper reports."
      >
        <div className="flex rounded-lg border border-gray-300 p-0.5">
          <button
            onClick={() => setView("list")}
            className={
              "rounded-md px-3 py-1 text-sm font-medium " +
              (view === "list" ? "bg-emerald-600 text-white" : "text-gray-600")
            }
          >
            List
          </button>
          <button
            onClick={() => setView("map")}
            className={
              "rounded-md px-3 py-1 text-sm font-medium " +
              (view === "map" ? "bg-emerald-600 text-white" : "text-gray-600")
            }
          >
            Map
          </button>
        </div>
      </PageHeader>

      <div className="mb-4">
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="🔍 Search by shop name, address or mobile number"
          aria-label="Search shops"
        />
        {q.trim() && !loading && (
          <p className="mt-1 text-xs text-gray-500">{shown.length} of {shops.length} shops</p>
        )}
      </div>

      {!open && (
        <div className="mb-4">
          <Alert tone="info">
            Surveying is closed. Surveys can only be recorded between 8am and 8pm.
          </Alert>
        </div>
      )}

      {banner && (
        <div className="mb-4">
          <Alert tone="success">{banner}</Alert>
        </div>
      )}

      {loading ? (
        <Spinner />
      ) : shops.length === 0 ? (
        <EmptyState>
          {open
            ? "No shops are waiting for a survey right now. Shops appear here when a mill commits flour to them for today."
            : "Surveying is open between 8am and 8pm. Today's shops will appear here at 8am."}
        </EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState>No shop matches your search.</EmptyState>
      ) : view === "map" ? (
        <Card className="p-3">
          <MapView pins={pins} height="h-[60vh]" />
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((s) => (
            <Card key={s.shopkeeper_id} className="flex flex-col p-4">
              <div className="flex-1">
                <div className="font-semibold text-gray-900">
                  {s.shop_name ?? "—"}
                </div>
                <div className="text-sm text-gray-600">{s.shopkeeper_name}</div>
                {s.shop_address && (
                  <div className="text-sm text-gray-600">📍 {s.shop_address}</div>
                )}
                {s.shop_phone && (
                  <a href={`tel:${s.shop_phone}`} className="text-sm font-medium text-blue-700 underline">
                    📞 {s.shop_phone}
                  </a>
                )}
                <div className="mt-2 flex flex-wrap gap-2 text-xs text-gray-500">
                  <span className="rounded bg-gray-100 px-2 py-0.5">{s.zone}</span>
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-emerald-700">
                    flour expected today
                  </span>
                </div>
                {(s.mills ?? []).length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    {(s.mills ?? []).map((m, i) => (
                      <div key={i} className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs">
                        <div className="font-medium text-amber-900">🏭 {m.mill_name}</div>
                        <div className="mt-0.5 text-amber-800">
                          Expected:{" "}
                          {[
                            m.bags_10 > 0 && `${m.bags_10} × 10 kg`,
                            m.bags_15 > 0 && `${m.bags_15} × 15 kg`,
                            m.bags_20 > 0 && `${m.bags_20} × 20 kg`,
                          ].filter(Boolean).join(" · ") || "—"}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="mt-4 flex gap-2">
                {s.latitude != null && s.longitude != null && (
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${s.latitude},${s.longitude}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-center text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    View on Map
                  </a>
                )}
                <Button className="flex-1" size="sm" onClick={() => setActive(s)} disabled={!open}>
                  Survey
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <SurveyForm
        key={active?.shopkeeper_id ?? "none"}
        shop={activeShop}
        onStale={load}
        onClose={() => setActive(null)}
        onDone={(name) => {
          setActive(null);
          setBanner(`Survey submitted for ${name}.`);
          load();
        }}
      />
    </div>
  );
}

interface MillInput { b10: string; b15: string; b20: string }

function SurveyForm({
  shop,
  onClose,
  onDone,
  onStale,
}: {
  shop: PendingShop | null;
  onClose: () => void;
  onDone: (name: string) => void;
  /** The server refused: refetch, in case the shop's mills changed. */
  onStale: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  // Bags typed per mill, keyed by mill id. The parent remounts this per shop.
  const [bags, setBags] = useState<Record<string, MillInput>>({});
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!shop) return null;
  const mills = shop.mills ?? [];
  const rows = mills.map((m) => {
    const v = bags[m.mill_id];
    return {
      mill_id: m.mill_id,
      bags_10: Number(v?.b10) || 0,
      bags_15: Number(v?.b15) || 0,
      bags_20: Number(v?.b20) || 0,
    };
  });
  const sum = (k: "bags_10" | "bags_15" | "bags_20") => rows.reduce((a, r) => a + r[k], 0);
  const total = sum("bags_10") + sum("bags_15") + sum("bags_20");
  const set = (id: string, k: keyof MillInput, v: string) =>
    setBags((p) => ({ ...p, [id]: { ...(p[id] ?? { b10: "", b15: "", b20: "" }), [k]: v } }));

  async function submit() {
    setSaving(true);
    setErr(null);
    const { error } = await supabase.rpc("submit_survey", {
      p_shopkeeper: shop!.shopkeeper_id,
      p_b10: sum("bags_10"),
      p_b15: sum("bags_15"),
      p_b20: sum("bags_20"),
      p_notes: notes || null,
      p_photo_url: photo?.url ?? null,
      p_photo_lat: photo?.lat ?? null,
      p_photo_lng: photo?.lng ?? null,
      p_mills: rows,
    });
    setSaving(false);
    if (error) {
      setErr(error.message);
      setConfirm(false);
      onStale();
      return;
    }
    onDone(shop!.shop_name ?? shop!.shopkeeper_name);
  }

  return (
    <Modal open={!!shop} onClose={onClose} title={`Survey — ${shop.shop_name ?? ""}`}>
      {shop.shop_address && (
        <p className="mb-1 text-sm text-gray-700">📍 {shop.shop_address}</p>
      )}
      {shop.shop_phone && (
        <p className="mb-2 text-sm">
          Shop phone:{" "}
          <a href={`tel:${shop.shop_phone}`} className="font-medium text-blue-700 underline">
            📞 {shop.shop_phone}
          </a>
        </p>
      )}
      <p className="mb-4 text-sm text-gray-500">
        Ask the shopkeeper how many bags of each size are on hand and enter their
        answer — record what they tell you, even if it differs from what was expected.
      </p>
      {mills.length > 1 && (
        <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {mills.length} mills supply this shop today. Enter the bags from each mill separately.
        </p>
      )}
      <div className="space-y-3">
        {mills.map((m) => (
          <div key={m.mill_id} className="rounded-lg border border-gray-200 p-3">
            <div className="mb-2 text-sm font-semibold text-gray-900">🏭 {m.mill_name}</div>
            <div className="grid grid-cols-3 gap-3">
              <Field label="10 kg bags">
                <Input type="number" min={0} value={bags[m.mill_id]?.b10 ?? ""} onChange={(e) => set(m.mill_id, "b10", e.target.value)} />
              </Field>
              <Field label="15 kg bags">
                <Input type="number" min={0} value={bags[m.mill_id]?.b15 ?? ""} onChange={(e) => set(m.mill_id, "b15", e.target.value)} />
              </Field>
              <Field label="20 kg bags">
                <Input type="number" min={0} value={bags[m.mill_id]?.b20 ?? ""} onChange={(e) => set(m.mill_id, "b20", e.target.value)} />
              </Field>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3">
        <Field label="Notes" hint="Optional">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
      <div className="mt-3">
        <PhotoCapture folder="surveys" value={photo} onChange={setPhoto} label="Visit photo" allowGallery />
      </div>
      {err && (
        <div className="mt-3">
          <Alert tone="error">{err}</Alert>
        </div>
      )}

      {!confirm ? (
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => setConfirm(true)} disabled={!photo}>Submit ({total} bags)</Button>
        </div>
      ) : (
        <div className="mt-5 rounded-lg bg-gray-50 p-4">
          <p className="text-sm text-gray-700">
            Submit <strong>{total} bags</strong> for{" "}
            <strong>{shop.shop_name}</strong>? This record is final.
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirm(false)} disabled={saving}>
              Back
            </Button>
            <Button onClick={submit} disabled={saving}>
              {saving ? "Submitting…" : "Confirm submit"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
