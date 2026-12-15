"use client";

import type { InclusionKind, InclusionSource } from "generated/prisma";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Field, FormError, friendlyError, Input, Select } from "~/app/_components/form";
import { Card } from "~/app/_components/ui";
import { CURRENCIES } from "~/lib/currency";
import { dayKey } from "~/lib/dates";
import { contractHref } from "~/lib/finance";
import { linkLabel } from "~/lib/file-link";
import {
  costWords,
  goesOnChecklist,
  inclusionKindHints,
  inclusionKindLabels,
  inclusionKindOrder,
  inclusionKindStyles,
  inclusionSourceLabels,
  inclusionSourceOrder,
  inclusionWords,
  sourceWords,
} from "~/lib/inclusions";
import { api, type RouterOutputs } from "~/trpc/react";

/**
 * What a supplier contract includes (doc §7.1, the team 2026-12-15: "before and during the ops,
 * it would be useful to see what is included in the contract and in the actual units"): one line
 * per item — in the rate, in each unit, shared, or an extra at a cost — as signed and as agreed
 * later, nearer the time. On the contract, editable; on each property it covers, to read.
 */

type Line = RouterOutputs["inclusion"]["forContract"]["lines"][number];
type Scope = RouterOutputs["inclusion"]["forContract"]["properties"];

const parseMoney = (value: string) => {
  if (!value.trim()) return null;
  const n = Number(value.replace(/[’'\s,]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};

function useSaved() {
  const router = useRouter();
  const utils = api.useUtils();
  return () => {
    void utils.inclusion.invalidate();
    void utils.audit.invalidate();
    router.refresh();
  };
}

/** Where a line applies — said only when it is narrower than all the contract covers. */
function scopeWords(line: Pick<Line, "property" | "category">, several: boolean) {
  if (line.category) return several && line.property ? `${line.property.name} · ${line.category.name}` : line.category.name;
  if (line.property && several) return line.property.name;
  return null;
}

/** One line as read anywhere: the item, how many, the details, the cost, where it applies, where it was agreed. */
function LineView({ line, several, actions }: { line: Line; several: boolean; actions?: React.ReactNode }) {
  const cost = costWords(line);
  const scope = scopeWords(line, several);
  return (
    <li className="border-ink-200/40 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 border-b py-2.5 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="text-ink-900 text-[13px]">
          <span className="font-medium">{line.item}</span>
          {line.quantity !== null && <span className="text-ink-700"> × {line.quantity}</span>}
          {line.details && <span className="text-ink-700 font-light"> — {line.details}</span>}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
          {cost && <span className="rounded-full bg-[#fff1d6] px-2 py-0.5 font-medium text-[#8a4b00]">{cost}</span>}
          {line.toDecide && <span className="rounded-full bg-[#fde8ec] px-2 py-0.5 font-medium text-[#a3123a]">Still to decide</span>}
          {scope && <span className="bg-ink-50 text-ink-700 rounded-full px-2 py-0.5">{scope}</span>}
          {line.onChecklist && <span className="rounded-full bg-[#d9f99d] px-2 py-0.5 text-[#2f4a00]">✓ On the inspection checklist</span>}
          <span className="text-ink-500 font-light">
            {sourceWords(line)}
            {line.sourceUrl && (
              <>
                {" · "}
                <a href={line.sourceUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                  {linkLabel(line.sourceUrl, "Open ↗")}
                </a>
              </>
            )}
          </span>
        </p>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-3 text-xs">{actions}</div>}
    </li>
  );
}

/** Lines in groups, kind by kind, each under its coloured label. */
function Grouped({ lines, render }: { lines: Line[]; render: (line: Line) => React.ReactNode }) {
  return (
    <div className="space-y-4">
      {inclusionKindOrder
        .filter((kind) => lines.some((line) => line.kind === kind))
        .map((kind) => (
          <section key={kind}>
            <h3 className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${inclusionKindStyles[kind]}`}>{inclusionKindLabels[kind]}</h3>
            <ul className="mt-1">{lines.filter((line) => line.kind === kind).map(render)}</ul>
          </section>
        ))}
    </div>
  );
}

/** On a supplier contract's page: the list, with adding, changing and putting on the checklist. */
export function InclusionsCard({ contractId }: { contractId: string }) {
  const query = api.inclusion.forContract.useQuery({ contractId });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const saved = useSaved();
  const checklist = api.inclusion.addToChecklist.useMutation({ onSuccess: saved });
  const data = query.data;
  const several = (data?.properties.length ?? 0) > 1;
  return (
    <Card>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">What&apos;s included</h2>
        {editing === null && (
          <button type="button" onClick={() => setEditing("new")} className="text-brand-700 text-[13px] font-medium hover:underline">
            + Add a line
          </button>
        )}
      </div>
      <p className="text-ink-500 mb-3 text-xs font-light">
        In the rate, in each unit, shared, or extra at a cost — as signed, and as agreed later in a meeting or by email. For the apartment guide, the
        inspection sheet and the ops plan.
      </p>
      {editing === "new" && data && <LineEditor contractId={contractId} scope={data.properties} currency={data.currency} onDone={() => setEditing(null)} />}
      {checklist.error && <FormError message={friendlyError(checklist.error)} />}
      {!data ? (
        <p className="text-ink-400 text-sm font-light">Loading…</p>
      ) : data.lines.length === 0 ? (
        editing !== "new" && <p className="text-ink-500 text-sm font-light">Nothing recorded yet — Wi-Fi, cleaning and how often, what is in each unit, extras and their cost.</p>
      ) : (
        <Grouped
          lines={data.lines}
          render={(line) =>
            editing === line.id ? (
              <li key={line.id} className="bg-brand-50/40 -mx-2 rounded-lg p-2">
                <LineEditor contractId={contractId} scope={data.properties} currency={data.currency} line={line} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <LineView
                key={line.id}
                line={line}
                several={several}
                actions={
                  editing === null && (
                    <>
                      {goesOnChecklist(line.kind) && !line.onChecklist && (
                        <button
                          type="button"
                          disabled={checklist.isPending}
                          onClick={() => checklist.mutate({ id: line.id })}
                          title="Put it on the inspection checklist, with how many, so inspectors check it in every unit"
                          className="text-brand-700 hover:underline disabled:opacity-50"
                        >
                          Add to checklist
                        </button>
                      )}
                      <button type="button" onClick={() => setEditing(line.id)} className="text-brand-700 hover:underline">
                        Edit
                      </button>
                    </>
                  )
                }
              />
            )
          }
        />
      )}
    </Card>
  );
}

function LineEditor({ contractId, scope, currency, line, onDone }: { contractId: string; scope: Scope; currency: string | null; line?: Line; onDone: () => void }) {
  const saved = useSaved();
  const [draft, setDraft] = useState({
    kind: (line?.kind ?? "INCLUDED") as InclusionKind,
    item: line?.item ?? "",
    quantity: line?.quantity != null ? String(line.quantity) : "",
    details: line?.details ?? "",
    cost: line?.costCents != null ? String(line.costCents / 100) : "",
    currency: line?.currency ?? currency ?? "USD",
    costPer: line?.costPer ?? "",
    where: line?.categoryId ? `c:${line.categoryId}` : line?.propertyId ? `p:${line.propertyId}` : "",
    source: (line?.source ?? "CONTRACT") as InclusionSource,
    agreedOn: line?.agreedOn ? dayKey(line.agreedOn) : "",
    sourceUrl: line?.sourceUrl ?? "",
    toDecide: line?.toDecide ?? false,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set = <K extends keyof typeof draft>(key: K) => (value: (typeof draft)[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const done = () => {
    saved();
    onDone();
  };
  const add = api.inclusion.add.useMutation({ onSuccess: done });
  const update = api.inclusion.update.useMutation({ onSuccess: done });
  const remove = api.inclusion.remove.useMutation({ onSuccess: done });
  const pending = add.isPending || update.isPending;
  const several = scope.length > 1;
  const anyRoomTypes = scope.some((property) => property.categories.length > 0);

  return (
    <form
      className="mb-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        if (!draft.item.trim()) return setProblem("Say what it is — cleaning, a fridge, washing machines.");
        const quantity = draft.quantity.trim() ? Number(draft.quantity) : null;
        if (quantity !== null && (!Number.isInteger(quantity) || quantity < 0)) return setProblem("How many is a whole number, like 2.");
        const cost = parseMoney(draft.cost);
        if (Number.isNaN(cost)) return setProblem("The cost is an amount, like 25 or 120.50.");
        const value = {
          kind: draft.kind,
          item: draft.item,
          quantity,
          details: draft.details,
          costCents: cost,
          currency: cost !== null ? draft.currency : null,
          costPer: draft.costPer,
          propertyId: draft.where.startsWith("p:") ? draft.where.slice(2) : null,
          categoryId: draft.where.startsWith("c:") ? draft.where.slice(2) : null,
          source: draft.source,
          agreedOn: draft.agreedOn,
          sourceUrl: draft.sourceUrl,
          toDecide: draft.toDecide,
        };
        if (line) update.mutate({ id: line.id, line: value });
        else add.mutate({ contractId, line: value });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-6">
        <Field label="Kind" hint={inclusionKindHints[draft.kind]} className="sm:col-span-3">
          <Select value={draft.kind} onChange={(e) => set("kind")(e.target.value as InclusionKind)}>
            {inclusionKindOrder.map((kind) => (
              <option key={kind} value={kind}>
                {inclusionKindLabels[kind]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="What" className="sm:col-span-3">
          <Input value={draft.item} onChange={(e) => set("item")(e.target.value)} placeholder={draft.kind === "IN_UNIT" ? "Microwave" : draft.kind === "SHARED" ? "Washing machine" : draft.kind === "EXTRA" ? "Extra clean" : "Cleaning"} autoFocus />
        </Field>
        <Field label={draft.kind === "IN_UNIT" ? "How many in each unit" : "How many"} className="sm:col-span-2">
          <Input value={draft.quantity} onChange={(e) => set("quantity")(e.target.value)} inputMode="numeric" placeholder={draft.kind === "SHARED" ? "2" : "1"} />
        </Field>
        <Field label="Details" className="sm:col-span-4">
          <Input value={draft.details} onChange={(e) => set("details")(e.target.value)} placeholder={draft.kind === "SHARED" ? "At least 2, for the 4 apartments" : "Twice weekly"} />
        </Field>
        {(draft.kind === "EXTRA" || draft.cost.trim() !== "") && (
          <>
            <Field label="Cost" className="sm:col-span-2">
              <Input value={draft.cost} onChange={(e) => set("cost")(e.target.value)} inputMode="decimal" placeholder="25" />
            </Field>
            <Field label="Currency" className="sm:col-span-1">
              <Select value={draft.currency} onChange={(e) => set("currency")(e.target.value)}>
                {(CURRENCIES.includes(draft.currency) ? CURRENCIES : [...CURRENCIES, draft.currency]).map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Per" hint="For information — no payment is added" className="sm:col-span-3">
              <Input value={draft.costPer} onChange={(e) => set("costPer")(e.target.value)} placeholder="per clean, once per unit" />
            </Field>
          </>
        )}
        {(several || anyRoomTypes) && (
          <Field label="Applies to" className="sm:col-span-6">
            <Select value={draft.where} onChange={(e) => set("where")(e.target.value)}>
              <option value="">{several ? "Every property this contract covers" : "Every room type"}</option>
              {scope.map((property) => (
                <optgroup key={property.id} label={property.name}>
                  {several && <option value={`p:${property.id}`}>{property.name} — every room type</option>}
                  {property.categories.map((category) => (
                    <option key={category.id} value={`c:${category.id}`}>
                      {several ? `${property.name} · ` : ""}
                      {category.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Agreed" className="sm:col-span-2">
          <Select value={draft.source} onChange={(e) => set("source")(e.target.value as InclusionSource)}>
            {inclusionSourceOrder.map((source) => (
              <option key={source} value={source}>
                {inclusionSourceLabels[source]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="On" className="sm:col-span-2">
          <Input type="date" value={draft.agreedOn} onChange={(e) => set("agreedOn")(e.target.value)} />
        </Field>
        <Field label="Link" hint="The email, the minutes, the CA" className="sm:col-span-2">
          <Input value={draft.sourceUrl} onChange={(e) => set("sourceUrl")(e.target.value)} placeholder="https://" />
        </Field>
      </div>
      <label className="text-ink-700 flex items-center gap-2 text-[13px]">
        <input type="checkbox" className="accent-brand-400 h-4 w-4" checked={draft.toDecide} onChange={(e) => set("toDecide")(e.target.checked)} />
        Still to decide — agreed in principle, the details later
      </label>
      <FormError message={problem ?? (add.error ? friendlyError(add.error) : update.error ? friendlyError(update.error) : remove.error ? friendlyError(remove.error) : null)} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : line ? "Save" : "Add line"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {line && (
          <button
            type="button"
            onClick={() => window.confirm(`Remove "${inclusionWords(line)}"?`) && remove.mutate({ id: line.id })}
            className="ml-auto text-xs font-light text-[#c03654] hover:underline"
          >
            Remove line
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * On a property's page and in its panel on the stock sheet: what its supplier contracts include —
 * its own and those it shares — to read, with the way to the contract to change it.
 */
export function PropertyInclusions({ propertyId, eventId, compact = false }: { propertyId: string; eventId?: string; compact?: boolean }) {
  const query = api.inclusion.forProperty.useQuery({ propertyId, eventId });
  const contracts = query.data ?? [];
  if (!query.data) return compact ? null : <p className="text-ink-400 text-sm font-light">Loading…</p>;
  if (contracts.length === 0) return compact ? null : <p className="text-ink-500 text-sm font-light">No contract with this property yet.</p>;
  return (
    <div className="space-y-4">
      {contracts.map((contract) => (
        <div key={contract.id}>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-ink-700 text-xs">
              {contract.name}
              {!eventId && <span className="text-ink-500 font-light"> · {contract.event.name}</span>}
              {contract.property && contract.property.id !== propertyId && <span className="text-ink-500 font-light"> · shared with {contract.property.name}</span>}
            </p>
            <Link href={contractHref(contract.eventId, contract.id)} className="text-brand-700 text-xs hover:underline">
              {contract.lines.length ? "Change on the contract →" : "Add on the contract →"}
            </Link>
          </div>
          {contract.lines.length === 0 ? (
            <p className="text-ink-500 text-[13px] font-light">Nothing recorded yet.</p>
          ) : (
            <Grouped lines={contract.lines} render={(line) => <LineView key={line.id} line={line} several={false} />} />
          )}
        </div>
      ))}
    </div>
  );
}
