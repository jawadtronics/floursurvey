import type { SurveyMillBags } from "@/lib/types";

/** What a survey recorded from each mill. Shown only when several mills supplied the shop. */
export function MillBags({ mills }: { mills?: SurveyMillBags[] | null }) {
  if (!mills || mills.length < 2) return null;
  return (
    <span className="mt-1 block space-y-0.5 text-xs font-normal text-gray-500">
      {mills.map((m) => (
        <span key={m.mill_id} className="block">
          🏭 {m.mill_name}: {m.bags_10} / {m.bags_15} / {m.bags_20}
        </span>
      ))}
    </span>
  );
}

/** The same, as one CSV cell. */
export function millBagsText(mills?: SurveyMillBags[] | null): string {
  return (mills ?? [])
    .map((m) => `${m.mill_name}: 10kg ${m.bags_10}, 15kg ${m.bags_15}, 20kg ${m.bags_20}`)
    .join(" | ");
}
