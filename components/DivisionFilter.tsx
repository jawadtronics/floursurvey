"use client";

import { Field, Select } from "@/components/ui";
import type { DivisionLookup } from "@/lib/divisions";

/**
 * The Division filter. Only appears when it can narrow something: the person
 * sees more than one district and at least one of them is in a division.
 */
export function DivisionFilter({
  divs,
  districts,
  value,
  onChange,
}: {
  divs: DivisionLookup;
  /** Every district on this screen, before any filter. */
  districts: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  const options = divs.options(districts);
  if (districts.length < 2 || options.length === 0) return null;
  return (
    <Field label="Division">
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="all">All divisions</option>
        {options.map((v) => <option key={v}>{v}</option>)}
      </Select>
    </Field>
  );
}
