"use client";

import { useState } from "react";
import { Card, Field, Input, PageHeader } from "@/components/ui";
import { SurveyorRanking } from "@/components/analytics";

/** The Surveyors tab: ranking plus each surveyor's detailed surveys. */
export function SurveyorsPage() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  return (
    <div>
      <PageHeader
        title="Surveyors"
        subtitle="How every survey person is performing. Click a surveyor to see their surveys in detail."
      />
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="From date">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To date">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <div className="flex items-end">
            <button
              onClick={() => { setFrom(""); setTo(""); }}
              className="text-sm font-medium text-emerald-700 hover:underline"
            >
              All dates
            </button>
          </div>
        </div>
      </Card>
      <SurveyorRanking from={from} to={to} />
    </div>
  );
}
