"use client";

import type { OpsDetailKind, OpsDetailSource } from "generated/prisma";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Field, FormError, friendlyError, Input, Select } from "~/app/_components/form";
import { Card } from "~/app/_components/ui";
import { CURRENCIES } from "~/lib/currency";
import { dayKey } from "~/lib/dates";
import { linkLabel } from "~/lib/file-link";
import { costWords, goesOnChecklist, opsDetailWords, opsKindHints, opsKindLabels, opsKindOrder, opsKindStyles, opsSourceLabels, opsSourceOrder, sourceWords } from "~/lib/ops-details";
import { api, type RouterOutputs } from "~/trpc/react";

/**
 * Ops details (doc §6.15, the team 2026-12-15: "before and during the ops, it would be useful to
 * see what is included … any details like frequency of cleaning, additional services and items and
 * its costs"): one line per item — in the rate, in each unit, shared, or an extra at a cost — and
 * where it was agreed. Kept on the property for each event and filled in by ops; the contract is
 * never touched (the owner, 2026-12-15). In the property's panel on the event, on the property's
 * page, and all together on the event's Operations.
 */

type Line = RouterOutputs["opsDetail"]["forEntry"]["lines"][number];
type Categories = RouterOutputs["opsDetail"]["forEntry"]["categories"];
type ShownLine = Pick<Line, "id" | "kind" | "item" | "quantity" | "details" | "costCents" | "currency" | "costPer" | "toDecide" | "onChecklist" | "source" | "agreedOn" | "sourceUrl"> & {
  category: { name: string } | null;
};

const parseMoney = (value: string) => {
  if (!value.trim()) return null;
  const n = Number(value.replace(/[’'\s,]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};

function useSaved() {
  const router = useRouter();
  const utils = api.useUtils();
  return () => {
    void utils.opsDetail.invalidate();
    void utils.audit.invalidate();
    router.refresh();
  };
}

/** One line as read anywhere: the item, how many, the details, the cost, the room type, where it was agreed. */
function LineView({ line, actions }: { line: ShownLine; actions?: React.ReactNode }) {
  const cost = costWords(line);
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
          {line.category && <span className="bg-ink-50 text-ink-700 rounded-full px-2 py-0.5">{line.category.name}</span>}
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
function Grouped<T extends ShownLine>({ lines, render }: { lines: T[]; render: (line: T) => React.ReactNode }) {
  return (
    <div className="space-y-4">
      {opsKindOrder
        .filter((kind) => lines.some((line) => line.kind === kind))
        .map((kind) => (
          <section key={kind}>
            <h3 className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium ${opsKindStyles[kind]}`}>{opsKindLabels[kind]}</h3>
            <ul className="mt-1">{lines.filter((line) => line.kind === kind).map(render)}</ul>
          </section>
        ))}
    </div>
  );
}

/** A property's ops details at one event: the list, with adding, changing and putting on the checklist. */
export function OpsDetailsCard({ eventId, propertyId, bare = false }: { eventId: string; propertyId: string; bare?: boolean }) {
  const query = api.opsDetail.forEntry.useQuery({ eventId, propertyId });
  const [editing, setEditing] = useState<string | null>(null);
  const saved = useSaved();
  const checklist = api.opsDetail.addToChecklist.useMutation({ onSuccess: saved });
  const data = query.data;
  const body = (
    <>
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">Ops details</h2>
        {editing === null && (
          <button type="button" onClick={() => setEditing("new")} className="text-brand-700 text-[13px] font-medium hover:underline">
            + Add a line
          </button>
        )}
      </div>
      <p className="text-ink-500 mb-3 text-xs font-light">
        What is included here for this event (in the rate, in each unit, shared, or extra at a cost) and where it was agreed: the contract, the CA, a meeting or
        an email. For the apartment guidelines, the inspection sheet and the ops plan. The contract itself is not changed.
      </p>
      {editing === "new" && data && <LineEditor eventId={eventId} propertyId={propertyId} categories={data.categories} onDone={() => setEditing(null)} />}
      {checklist.error && <FormError message={friendlyError(checklist.error)} />}
      {!data ? (
        <p className="text-ink-400 text-sm font-light">Loading…</p>
      ) : data.lines.length === 0 ? (
        editing !== "new" && <p className="text-ink-500 text-sm font-light">Nothing recorded yet: cleaning and how often, linen, Wi-Fi, what is in each unit, extras and their cost.</p>
      ) : (
        <Grouped
          lines={data.lines}
          render={(line) =>
            editing === line.id ? (
              <li key={line.id} className="bg-brand-50/40 -mx-2 rounded-lg p-2">
                <LineEditor eventId={eventId} propertyId={propertyId} categories={data.categories} line={line} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <LineView
                key={line.id}
                line={line}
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
    </>
  );
  return bare ? <div>{body}</div> : <Card>{body}</Card>;
}

function LineEditor({ eventId, propertyId, categories, line, onDone }: { eventId: string; propertyId: string; categories: Categories; line?: Line; onDone: () => void }) {
  const saved = useSaved();
  const [draft, setDraft] = useState({
    kind: (line?.kind ?? "INCLUDED") as OpsDetailKind,
    item: line?.item ?? "",
    quantity: line?.quantity != null ? String(line.quantity) : "",
    details: line?.details ?? "",
    cost: line?.costCents != null ? String(line.costCents / 100) : "",
    currency: line?.currency ?? "USD",
    costPer: line?.costPer ?? "",
    categoryId: line?.categoryId ?? "",
    source: (line?.source ?? "MEETING") as OpsDetailSource,
    agreedOn: line?.agreedOn ? dayKey(line.agreedOn) : "",
    sourceUrl: line?.sourceUrl ?? "",
    toDecide: line?.toDecide ?? false,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set =
    <K extends keyof typeof draft>(key: K) =>
    (value: (typeof draft)[K]) =>
      setDraft((current) => ({ ...current, [key]: value }));
  const done = () => {
    saved();
    onDone();
  };
  const add = api.opsDetail.add.useMutation({ onSuccess: done });
  const update = api.opsDetail.update.useMutation({ onSuccess: done });
  const remove = api.opsDetail.remove.useMutation({ onSuccess: done });
  const pending = add.isPending || update.isPending;

  return (
    <form
      className="mb-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        if (!draft.item.trim()) return setProblem("Say what it is: cleaning, a fridge, washing machines.");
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
          categoryId: draft.categoryId || null,
          source: draft.source,
          agreedOn: draft.agreedOn,
          sourceUrl: draft.sourceUrl,
          toDecide: draft.toDecide,
        };
        if (line) update.mutate({ id: line.id, line: value });
        else add.mutate({ eventId, propertyId, line: value });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-6">
        <Field label="Kind" hint={opsKindHints[draft.kind]} className="sm:col-span-3">
          <Select value={draft.kind} onChange={(e) => set("kind")(e.target.value as OpsDetailKind)}>
            {opsKindOrder.map((kind) => (
              <option key={kind} value={kind}>
                {opsKindLabels[kind]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="What" className="sm:col-span-3">
          <Input
            value={draft.item}
            onChange={(e) => set("item")(e.target.value)}
            placeholder={draft.kind === "IN_UNIT" ? "Microwave" : draft.kind === "SHARED" ? "Washing machine" : draft.kind === "EXTRA" ? "Extra clean" : "Cleaning"}
            autoFocus
          />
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
            <Field label="Per" hint="For information: no payment is added" className="sm:col-span-3">
              <Input value={draft.costPer} onChange={(e) => set("costPer")(e.target.value)} placeholder="per clean, once per unit" />
            </Field>
          </>
        )}
        {categories.length > 0 && (
          <Field label="Applies to" className="sm:col-span-6">
            <Select value={draft.categoryId} onChange={(e) => set("categoryId")(e.target.value)}>
              <option value="">Every room type</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Agreed" className="sm:col-span-2">
          <Select value={draft.source} onChange={(e) => set("source")(e.target.value as OpsDetailSource)}>
            {opsSourceOrder.map((source) => (
              <option key={source} value={source}>
                {opsSourceLabels[source]}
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
        Still to decide: agreed in principle, the details later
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
            onClick={() => window.confirm(`Remove "${opsDetailWords(line)}"?`) && remove.mutate({ id: line.id })}
            className="ml-auto text-xs font-light text-[#c03654] hover:underline"
          >
            Remove line
          </button>
        )}
      </div>
    </form>
  );
}

/** On a property's page: its ops details for each event it is on, newest event first, each changed in place. */
export function PropertyOpsDetails({ propertyId, events }: { propertyId: string; events: { id: string; name: string }[] }) {
  if (events.length === 0) return <p className="text-ink-500 text-sm font-light">This property is on no event yet. Ops details are kept per event.</p>;
  return (
    <div className="space-y-4">
      {events.map((event) => (
        <div key={event.id}>
          <p className="text-ink-700 mb-1 text-xs font-medium">{event.name}</p>
          <OpsDetailsCard eventId={event.id} propertyId={propertyId} />
        </div>
      ))}
    </div>
  );
}

/**
 * On the event's Operations: every contracted property's ops details in one place, property by
 * property, with what is still to decide — to read; each is changed on the property.
 */
export function EventOpsDetails({ eventId }: { eventId: string }) {
  const query = api.opsDetail.forEvent.useQuery({ eventId });
  const [onlyOpen, setOnlyOpen] = useState(false);
  if (!query.data) return <p className="text-ink-400 text-sm font-light">Loading…</p>;
  const properties = query.data;
  const open = properties.reduce((sum, one) => sum + one.toDecide, 0);
  if (properties.length === 0)
    return (
      <p className="text-ink-500 text-sm font-light">
        No contracted property yet. Ops details are added on a property: <em>Quick view</em> beside it on the Properties tab, then <em>Ops details</em>.
      </p>
    );
  const shown = onlyOpen ? properties.filter((one) => one.toDecide > 0) : properties;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-ink-500 text-sm font-light">
          What is included at each property (in the rate, in each unit, shared, extras and their cost) and where it was agreed. Added and changed on the property,
          under <em>Ops details</em>.
        </p>
        {open > 0 && (
          <label className="text-ink-700 flex items-center gap-2 text-[13px]">
            <input type="checkbox" className="accent-brand-400 h-4 w-4" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            Only what is still to decide ({open})
          </label>
        )}
      </div>
      {shown.map(({ property, lines, toDecide }) => (
        <Card key={property.id}>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-ink-900 text-[15px] font-medium">
              {property.name}
              {toDecide > 0 && <span className="ml-2 rounded-full bg-[#fde8ec] px-2 py-0.5 text-[11px] font-medium text-[#a3123a]">{toDecide} still to decide</span>}
            </h2>
            <Link href={`/properties/${property.id}?event=${eventId}#ops`} className="text-brand-700 text-xs hover:underline">
              {lines.length ? "Change →" : "Add →"}
            </Link>
          </div>
          {lines.length === 0 ? (
            <p className="text-ink-500 text-[13px] font-light">Nothing recorded yet.</p>
          ) : (
            <Grouped lines={onlyOpen ? lines.filter((line) => line.toDecide) : lines} render={(line) => <LineView key={line.id} line={line} />} />
          )}
        </Card>
      ))}
    </div>
  );
}
