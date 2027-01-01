"use client";

import { Badge, Field, Select } from "@/components/ui";
import { CATEGORY_LABEL, SHOP_CATEGORIES, categoryLabel } from "@/lib/shopCategory";

type Props = { value: string; onChange: (v: string) => void };

export function CategoryFilter({ value, onChange }: Props) {
  return (
    <Field label="Shop category">
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="all">All categories</option>
        {SHOP_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
      </Select>
    </Field>
  );
}

export function GiverFilter({ value, onChange }: Props) {
  return (
    <Field label="Given by">
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="all">Flour mills and Tandoor Adders</option>
        <option value="flour_mill">Flour mills only</option>
        <option value="tandoor_adder">Tandoor Adders only</option>
      </Select>
    </Field>
  );
}

export function CategoryBadge({ category }: { category: string | null | undefined }) {
  const color = category === "tandoor" ? "amber" : category === "dealer" ? "blue" : "gray";
  return <Badge color={color}>{category === "normal" || !category ? "Normal" : categoryLabel(category)}</Badge>;
}
