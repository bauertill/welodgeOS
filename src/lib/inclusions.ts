import type { InclusionKind, InclusionSource } from "generated/prisma";

import { formatDate, formatMoney } from "~/lib/format";

/**
 * What a supplier contract includes (doc §7.1, the team 2026-12-15): in the rate, in each unit,
 * shared by the units, or an extra at a cost — as signed, and as agreed later in a meeting or an
 * email. Read before and during operations, and the start of the inspection checklist (§6.10).
 */

export const inclusionKindOrder: InclusionKind[] = ["INCLUDED", "IN_UNIT", "SHARED", "EXTRA"];

export const inclusionKindLabels: Record<InclusionKind, string> = {
  INCLUDED: "Included in the rate",
  IN_UNIT: "In each unit",
  SHARED: "Shared by the units",
  EXTRA: "Extra, at a cost",
};

export const inclusionKindHints: Record<InclusionKind, string> = {
  INCLUDED: "Wi-Fi, cleaning twice weekly, taxes",
  IN_UNIT: "A fridge, a microwave, a burner — what an inspection checks in every unit",
  SHARED: "Two washing machines for the four apartments",
  EXTRA: "An extra clean, a cot — with what it costs",
};

export const inclusionKindStyles: Record<InclusionKind, string> = {
  INCLUDED: "bg-[#dcf4eb] text-[#14613f]",
  IN_UNIT: "bg-brand-50 text-brand-800",
  SHARED: "bg-[#e6f0fb] text-[#1d5fa8]",
  EXTRA: "bg-[#fff1d6] text-[#8a4b00]",
};

export const inclusionSourceOrder: InclusionSource[] = ["CONTRACT", "COST_ANALYSIS", "MEETING", "EMAIL", "OTHER"];

export const inclusionSourceLabels: Record<InclusionSource, string> = {
  CONTRACT: "In the contract",
  COST_ANALYSIS: "In the CA",
  MEETING: "Agreed in a meeting",
  EMAIL: "Agreed by email",
  OTHER: "Agreed otherwise",
};

/** Only lines of these kinds are things in the units an inspector can count. */
export const goesOnChecklist = (kind: InclusionKind) => kind === "IN_UNIT" || kind === "SHARED";

/** The area of the checklist contracted items go into. */
export const CONTRACT_CHECKLIST_AREA = "From the contract";

/** The checklist item's id for a line — the same each time, so it is never added twice. */
export const checklistIdFor = (inclusionId: string) => `c-${inclusionId}`.slice(0, 40);

type Line = {
  kind: InclusionKind;
  item: string;
  details: string | null;
  quantity: number | null;
  costCents: number | null;
  currency: string | null;
  costPer: string | null;
  source: InclusionSource;
  agreedOn: Date | null;
  toDecide: boolean;
};

/** "Washing machine × 2 — shared by the 4 apartments", for a list, the history and Claude. */
export function inclusionWords(line: Pick<Line, "item" | "details" | "quantity">) {
  return `${line.item}${line.quantity !== null ? ` × ${line.quantity}` : ""}${line.details ? ` — ${line.details}` : ""}`;
}

/** "US$ 25.00 per clean". */
export function costWords(line: Pick<Line, "costCents" | "currency" | "costPer">) {
  if (line.costCents === null || !line.currency) return null;
  return `${formatMoney(line.costCents, line.currency)}${line.costPer ? ` ${line.costPer}` : ""}`;
}

/** "Agreed by email, 3 May 2028". */
export function sourceWords(line: Pick<Line, "source" | "agreedOn">) {
  return `${inclusionSourceLabels[line.source]}${line.agreedOn ? `, ${formatDate(line.agreedOn)}` : ""}`;
}

/** One line, all of it, as the history records it. */
export function inclusionSummary(line: Line) {
  return [inclusionKindLabels[line.kind], inclusionWords(line), costWords(line), line.toDecide ? "still to decide" : null, sourceWords(line)].filter(Boolean).join(" · ");
}
