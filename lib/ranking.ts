import type { SurveyorStat } from "@/lib/types";

export interface RankedSurveyor {
  stat: SurveyorStat;
  /** 1, 1, 3, …: equal points share a rank and the next one is skipped. */
  rank: number;
}

/** One point per survey the person submitted themselves, repeats included. */
export function rankSurveyors(stats: SurveyorStat[]): RankedSurveyor[] {
  const sorted = [...stats].sort(
    (a, b) => b.surveys_submitted - a.surveys_submitted || a.survey_person_name.localeCompare(b.survey_person_name)
  );
  return sorted.map((stat) => ({
    stat,
    rank: sorted.findIndex((s) => s.surveys_submitted === stat.surveys_submitted) + 1,
  }));
}
