"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Field, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { Combobox } from "~/app/_components/combobox";
import { Popup } from "~/app/_components/popup";
import { checkTerms, TermsEditor, toCancellationDraft, toPercent, type CancellationDraft, type PaymentDraft } from "~/app/_components/terms-editor";
import { dayKey, nightsBetween, parseDay, today } from "~/lib/dates";
import { contractHref, percent } from "~/lib/finance";
import { canTrust, extraTotal, extraUnits, offerOptions, optionsProblem, optionTitle } from "~/lib/offers";
import { cutSummary } from "~/lib/cancellation";
import { formatDate, formatMoney, formatRange } from "~/lib/format";
import { SignedPdfCheck } from "~/app/_components/signed-pdf-check";
import { isStoredLink } from "~/lib/file-link";
import { api, type RouterOutputs } from "~/trpc/react";
import { CURRENCIES } from "~/lib/currency";
import { FileField } from "~/app/_components/file-field";

/** A line of rooms; `property` only narrows the room types offered (the owner, 2026-11-18: search the property, then pick its room type). */
type LineDraft = {
  categoryId: string;
  rooms: string;
  checkIn: string;
  checkOut: string;
  rate: string;
  property?: string;
  /** Lines with the same block are one room type's periods. */
  block?: number;
  /** With options: included in every option (2026-12-18). */
  fixed?: boolean;
};
/** A charge besides the rooms — parking, a meeting room (the owner, 2026-12-01). */
type ExtraDraft = { name: string; forWhat: string; quantity: string; per: "NIGHT" | "DAY"; fromDate: string; untilDate: string; rate: string; /** With options: "" every option, else the option's property id (2026-12-18). */ optionPropertyId: string };
let blocks = 0;
const newBlock = () => ++blocks;
/** Side by side lines of the same room type start as one block of periods — each period with its own rooms (2026-11-27). */
const inBlocks = (lines: LineDraft[]) =>
  lines.reduce<LineDraft[]>((all, line) => {
    const before = all.at(-1);
    const same = before && line.categoryId && line.categoryId === before.categoryId;
    return [...all, { ...line, block: same ? before.block : newBlock() }];
  }, []);
type Offer = RouterOutputs["offer"]["forRequest"][number];

const toCents = (text: string) => {
  const value = Number(text.trim().replace(/[\s'’,]/g, ""));
  return text.trim() && Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
};
const nightsOf = (line: { checkIn: string; checkOut: string }) =>
  line.checkIn && line.checkOut && line.checkOut > line.checkIn ? nightsBetween(parseDay(line.checkIn), parseDay(line.checkOut)) : 0;

/**
 * Make an offer to the client (doc §4.11, 2026-10-14), in a popup: filled
 * from their rate card answer — the rooms, dates and our rates — with how long
 * it holds and the terms of the last offer on this event. Making it requests
 * the rooms for the client — first come, first served: nothing is blocked unless asked (2026-12-18).
 */
export function OfferPopup({ salesRequestId, responseId, offer, onClose }: { salesRequestId: string; responseId: string | null; offer?: Offer; onClose: () => void }) {
  const context = api.offer.formContext.useQuery({ salesRequestId, responseId }, { refetchOnWindowFocus: false });
  return (
    <Popup
      size="medium"
      title={offer ? "Change the offer" : "Make an offer"}
      subtitle={
        offer
          ? "Changing the rooms, dates or rates lets go of the rooms held for this request and takes the new ones the same way (requested, or blocked if they were blocked) in one step — if a room is no longer free, nothing changes."
          : "The rooms are requested for the client, not blocked: first come, first served — other clients can be offered the same rooms, and whoever signs first gets them. To hold them for this client, use Block the rooms now on the offer."
      }
      onClose={onClose}
    >
      {context.data ? (
        <OfferForm salesRequestId={salesRequestId} context={context.data} offer={offer} onDone={onClose} />
      ) : (
        <p className="text-ink-500 text-sm font-light">{context.error ? friendlyError(context.error) : "Loading…"}</p>
      )}
    </Popup>
  );
}

function OfferForm({ salesRequestId, context, offer, onDone }: { salesRequestId: string; context: RouterOutputs["offer"]["formContext"]; offer?: Offer; onDone: () => void }) {
  const utils = api.useUtils();
  const router = useRouter();
  // Changing an offer starts from the offer itself; a new one from the answer and the last offer's terms.
  const terms = offer ?? context.termsFrom;
  const [lines, setLines] = useState<LineDraft[]>(() => inBlocks(
    offer
      ? offer.lines.map((line) => ({ categoryId: line.categoryId, rooms: String(line.rooms), checkIn: dayKey(line.checkIn), checkOut: dayKey(line.checkOut), rate: String(line.rateCents / 100), fixed: offer.options && line.fixed }))
      : context.lines.length
      ? context.lines.map((line) => ({ categoryId: line.categoryId, rooms: String(line.rooms), checkIn: line.checkIn, checkOut: line.checkOut, rate: String(line.rateCents / 100) }))
      : [{ categoryId: "", rooms: "1", checkIn: dayKey(context.event.startDate), checkOut: dayKey(context.event.endDate), rate: "" }],
  ));
  const [extras, setExtras] = useState<ExtraDraft[]>(() =>
    (offer?.extras ?? []).map((extra) => ({
      name: extra.name,
      forWhat: extra.forWhat ?? "",
      quantity: String(extra.quantity),
      per: extra.per,
      fromDate: dayKey(extra.fromDate),
      untilDate: dayKey(extra.untilDate),
      rate: String(extra.rateCents / 100),
      optionPropertyId: (offer?.options && extra.optionPropertyId) || "",
    })),
  );
  const setExtra = (index: number, change: Partial<ExtraDraft>) => setExtras((current) => current.map((extra, i) => (i === index ? { ...extra, ...change } : extra)));
  const extraOf = (extra: ExtraDraft) =>
    extra.fromDate && extra.untilDate && Number(extra.quantity) > 0 && toCents(extra.rate) !== null
      ? { quantity: Number(extra.quantity), per: extra.per, fromDate: parseDay(extra.fromDate), untilDate: parseDay(extra.untilDate), rateCents: toCents(extra.rate)! }
      : null;
  const [currency, setCurrency] = useState(offer?.currency ?? context.currency);
  const [validUntil, setValidUntil] = useState(offer ? dayKey(offer.validUntil) : context.validUntil);
  const [inclusions, setInclusions] = useState(terms?.inclusions ?? "");
  const [conditions, setConditions] = useState(terms?.conditions ?? "");
  const [payments, setPayments] = useState<PaymentDraft[]>(
    terms?.payments.length
      ? terms.payments.map((payment) => ({ onSignature: payment.onSignature, dueOn: payment.dueOn ? dayKey(payment.dueOn) : "", percent: toPercent(payment.percentBasisPoints) }))
      : [{ onSignature: true, dueOn: "", percent: "" }],
  );
  const [cancellations, setCancellations] = useState<CancellationDraft[]>(
    terms?.cancellations.length
      ? terms.cancellations.map((cut) => toCancellationDraft(cut, dayKey))
      : [{ kind: "FEE", cutoffOn: "", percent: "", remarks: "" }],
  );
  const [noCancellation, setNoCancellation] = useState(offer?.noCancellation ?? false);
  // Options the client chooses between (2026-12-04), and what each property's rate includes.
  const [options, setOptions] = useState(offer?.options ?? false);
  const [optionInclusions, setOptionInclusions] = useState<Record<string, string>>(() => ({ ...((offer?.optionInclusions ?? {}) as Record<string, string>) }));
  // What each option is called — "Wilshire" shows as "Option A: Wilshire" (2026-12-18).
  const [optionLabels, setOptionLabels] = useState<Record<string, string>>(() => ({ ...((offer?.optionLabels ?? {}) as Record<string, string>) }));
  const [problem, setProblem] = useState<string | null>(null);
  const saved = () => {
    void utils.offer.invalidate();
    void utils.sales.invalidate();
    void utils.inventory.invalidate();
    void utils.audit.invalidate();
    router.refresh();
    onDone();
  };
  const create = api.offer.create.useMutation({ onSuccess: saved });
  const update = api.offer.update.useMutation({ onSuccess: saved });
  const saving = create.isPending || update.isPending;

  /*
   * Lines shown as rooms with their periods (the owner, 2026-11-18: one room
   * type at a different rate for each period, as in a Schedule 2.1): side by
   * side lines of one block — the same room type and rooms — are shown once, each
   * period with its own dates and rate. Saved as one line per period, as before.
   */
  const groups = lines.reduce<{ first: number; last: number }[]>((all, line, index) => {
    const previous = all.at(-1);
    if (previous && line.block === lines[index - 1]?.block) previous.last = index;
    else all.push({ first: index, last: index });
    return all;
  }, []);
  const setLine = (index: number, change: Partial<LineDraft>) => setLines((current) => current.map((line, i) => (i === index ? { ...line, ...change } : line)));
  const total =
    lines.reduce((sum, line) => sum + (Number(line.rooms) || 0) * nightsOf(line) * (toCents(line.rate) ?? 0), 0) +
    extras.reduce((sum, extra) => {
      const terms = extraOf(extra);
      return sum + (terms ? extraTotal(terms) : 0);
    }, 0);
  const propertyOf = (categoryId: string) => context.categories.find((category) => category.id === categoryId)?.property ?? "";
  // The properties on the offer, in the order they first appear — each an option when the client chooses one.
  const offered = lines.reduce<{ id: string; name: string }[]>((all, line) => {
    const category = context.categories.find((one) => one.id === line.categoryId);
    if (category && !all.some((one) => one.id === category.propertyId)) all.push({ id: category.propertyId, name: category.property });
    return all;
  }, []);
  const choosing = options && offered.length > 1;
  const propertyIdOf = (categoryId: string) => context.categories.find((one) => one.id === categoryId)?.propertyId ?? "";
  // Options and their totals: the lines in every option, the extras for every option, then each option's own (2026-12-18).
  const optionTotals = (() => {
    const counted = offerOptions(
      lines
        .filter((line) => line.categoryId)
        .map((line) => ({
          propertyId: propertyIdOf(line.categoryId),
          propertyName: propertyOf(line.categoryId),
          rooms: Number(line.rooms) || 0,
          nights: nightsOf(line),
          rateCents: toCents(line.rate) ?? 0,
          fixed: Boolean(line.fixed),
        })),
      extras.flatMap((extra) => {
        const terms = extraOf(extra);
        return terms ? [{ ...terms, optionPropertyId: extra.optionPropertyId || null }] : [];
      }),
      optionLabels,
    );
    return Object.assign(
      counted.map((option) => ({ ...option, id: option.propertyId, name: option.propertyName })),
      { fixedCents: counted.fixedCents, sharedExtrasCents: counted.sharedExtrasCents },
    );
  })();
  const fixedNames = [...new Set(lines.filter((line) => line.fixed && line.categoryId).map((line) => propertyOf(line.categoryId)))];
  const byProperty = context.categories.reduce<Record<string, { id: string; name: string }[]>>((groups, category) => {
    (groups[category.property] ??= []).push(category);
    return groups;
  }, {});

  const submit = () => {
    setProblem(null);
    const linesOut = [];
    for (const [i, line] of lines.entries()) {
      if (!line.categoryId) return setProblem(`Line ${i + 1}: choose the room type.`);
      const rooms = Number(line.rooms);
      if (!Number.isInteger(rooms) || rooms < 1) return setProblem(`Line ${i + 1}: the number of rooms should be a whole number, like 10.`);
      if (!nightsOf(line)) return setProblem(`Line ${i + 1}: the departure must be after the arrival.`);
      const rateCents = toCents(line.rate);
      if (rateCents === null) return setProblem(`Line ${i + 1}: give the rate per night, like 500.`);
      linesOut.push({ categoryId: line.categoryId, rooms, checkIn: line.checkIn, checkOut: line.checkOut, rateCents, fixed: choosing && Boolean(line.fixed) });
    }
    const extrasOut = [];
    for (const [i, extra] of extras.entries()) {
      const label = extra.name.trim() || `Extra charge ${i + 1}`;
      if (!extra.name.trim()) return setProblem(`Extra charge ${i + 1}: say what it is, like Parking.`);
      const quantity = Number(extra.quantity);
      if (!Number.isInteger(quantity) || quantity < 1) return setProblem(`${label}: how many — a whole number, like 5.`);
      if (!extra.fromDate || !extra.untilDate) return setProblem(`${label}: give its dates.`);
      const terms = extraOf(extra);
      if (!terms || extraUnits(terms) < 1) return setProblem(`${label}: ${extra.per === "NIGHT" ? "the last day must be after the first night" : "the last day cannot be before the first"}.`);
      extrasOut.push({
        name: extra.name.trim(),
        forWhat: extra.forWhat,
        quantity,
        per: extra.per,
        fromDate: extra.fromDate,
        untilDate: extra.untilDate,
        rateCents: terms.rateCents,
        optionPropertyId: choosing ? extra.optionPropertyId || null : null,
      });
    }
    if (choosing) {
      const problem = optionsProblem(linesOut.map((line) => ({ propertyId: propertyIdOf(line.categoryId), propertyName: propertyOf(line.categoryId), fixed: line.fixed })));
      if (problem) return setProblem(problem);
    }
    const checked = checkTerms(payments, noCancellation ? [] : cancellations, "CLIENT_CANCELLATION");
    if (typeof checked === "string") return setProblem(checked);
    const values = { salesRequestId, responseId: offer ? offer.responseId : context.responseId, currency, validUntil, inclusions, conditions, lines: linesOut, extras: extrasOut, ...checked, noCancellation, options: choosing, optionInclusions: choosing ? optionInclusions : {}, optionLabels: choosing ? optionLabels : {} };
    if (offer) update.mutate({ ...values, id: offer.id });
    else create.mutate(values);
  };

  return (
    <div className="space-y-5">
      {context.contracting.tradeName && context.contracting.signatory ? (
        <p className="rounded-xl bg-[#e3f8ee] px-5 py-3 text-[13px] text-[#0a7a47]">
          ✓ Contracting details are in — {context.contracting.tradeName}, signed by {context.contracting.signatory}. The agreement can be drawn up.
        </p>
      ) : (
        <p className="rounded-xl border border-[#f0d9a8] bg-[#fdf6e7] px-5 py-3 text-[13px] text-[#7a5410]">
          <span className="font-semibold">{context.contracting.tradeName ? "No signatory yet." : "No contracting details yet."}</span> The agreement needs the
          client&rsquo;s company and who signs. Their rate card asks them for these; you can also send them the contracting link from the request.
        </p>
      )}
      <div className="rounded-xl bg-white px-5 py-4">
        <h3 className="text-ink-900 mb-1 text-[15px] font-semibold">Rooms for {context.clientName}</h3>
        <p className="text-ink-500 mb-3 text-xs font-light">
          {context.responseId ? "From their rate card answer — change anything." : "They have not answered a rate card — add the rooms you are offering."}
        </p>
        <div className="space-y-3">
          {groups.map(({ first, last }, groupIndex) => {
            const head = lines[first]!;
            const property = head.property ?? propertyOf(head.categoryId);
            const indices = Array.from({ length: last - first + 1 }, (_, i) => first + i);
            // A change to the room type is every period's (2026-11-18); with several periods, each has its own rooms (2026-11-27).
            const setGroup = (change: Partial<LineDraft>) => setLines((current) => current.map((line, i) => (i >= first && i <= last ? { ...line, ...change } : line)));
            return (
              <div key={first} className={groupIndex > 0 ? "border-ink-200/60 border-t pt-3" : ""}>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4.5rem_auto] sm:items-center">
                  <Combobox
                    value={property}
                    onChange={(chosen) => {
                      const types = byProperty[chosen] ?? [];
                      // One room type at the property: chosen with it.
                      setGroup({ property: chosen, categoryId: types.length === 1 ? types[0]!.id : "" });
                    }}
                    options={Object.keys(byProperty).map((name) => ({ id: name, label: name, detail: `${byProperty[name]!.length} room ${byProperty[name]!.length === 1 ? "type" : "types"}` }))}
                    placeholder="Search the property…"
                  />
                  <Select value={head.categoryId} onChange={(e) => setGroup({ categoryId: e.target.value })} aria-label={`Line ${groupIndex + 1} room type`} disabled={!property}>
                    <option value="">{property ? "Choose the room type…" : "Choose the property first"}</option>
                    {(byProperty[property] ?? []).map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </Select>
                  {indices.length > 1 ? (
                    <span className="text-ink-500 text-[11px] leading-tight font-light">Rooms per period ↓</span>
                  ) : (
                    <Input value={head.rooms} onChange={(e) => setGroup({ rooms: e.target.value })} inputMode="numeric" aria-label={`Line ${groupIndex + 1} rooms`} placeholder="Rooms" />
                  )}
                  {groups.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => setLines((current) => current.filter((_, i) => i < first || i > last))}
                      className="text-ink-400 text-lg leading-none hover:text-[#c03654]"
                      aria-label={`Remove line ${groupIndex + 1}`}
                      title="Remove these rooms, every period"
                    >
                      ×
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
                <div className="mt-2 space-y-2">
                  {indices.map((index, periodIndex) => {
                    const line = lines[index]!;
                    return (
                      <div key={index} className="flex flex-wrap items-center gap-2">
                        {indices.length > 1 && (
                          <span className="flex items-center gap-1">
                            <Input
                              value={line.rooms}
                              onChange={(e) => setLine(index, { rooms: e.target.value })}
                              inputMode="numeric"
                              aria-label={`Line ${groupIndex + 1} period ${periodIndex + 1} rooms`}
                              placeholder="10"
                              className="w-16 px-2 text-right"
                            />
                            <span className="text-ink-500 text-[12px]">{Number(line.rooms) === 1 ? "room" : "rooms"}</span>
                          </span>
                        )}
                        <Input type="date" value={line.checkIn} onChange={(e) => setLine(index, { checkIn: e.target.value })} aria-label={`Line ${groupIndex + 1} period ${periodIndex + 1} arrival`} className="w-40 px-2" />
                        <span className="text-ink-400">→</span>
                        <Input type="date" value={line.checkOut} onChange={(e) => setLine(index, { checkOut: e.target.value })} aria-label={`Line ${groupIndex + 1} period ${periodIndex + 1} departure`} className="w-40 px-2" />
                        <span className="flex items-center gap-1">
                          <Input value={line.rate} onChange={(e) => setLine(index, { rate: e.target.value })} inputMode="decimal" aria-label={`Line ${groupIndex + 1} period ${periodIndex + 1} rate per night`} placeholder="500" className="w-24 px-2" />
                          <span className="text-ink-500 text-[12px]">{currency} / night</span>
                        </span>
                        <span className="text-ink-500 text-xs font-light">
                          {nightsOf(line) > 0 && toCents(line.rate) !== null && Number(line.rooms) > 0
                            ? `${nightsOf(line)} nights = ${formatMoney(Number(line.rooms) * nightsOf(line) * toCents(line.rate)!, currency)}`
                            : ""}
                        </span>
                        {indices.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                            className="text-ink-400 ml-auto text-base leading-none hover:text-[#c03654]"
                            aria-label={`Remove line ${groupIndex + 1} period ${periodIndex + 1}`}
                            title="Remove this period"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-4 text-xs">
                  {/* Another period for the same rooms at its own rate, starting when the last ends (2026-11-18). */}
                  <button
                    type="button"
                    onClick={() =>
                      setLines((current) => {
                        const previous = current[last]!;
                        const next = { ...previous, checkIn: previous.checkOut, checkOut: "", rate: "" };
                        return [...current.slice(0, last + 1), next, ...current.slice(last + 1)];
                      })
                    }
                    disabled={!head.categoryId}
                    className="text-brand-700 font-medium hover:underline disabled:text-ink-400 disabled:no-underline"
                    aria-label={`Add a period to line ${groupIndex + 1}`}
                  >
                    + Add a period at another rate
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setLines((current) => {
                        const block = newBlock();
                        return [...current.slice(0, last + 1), ...current.slice(first, last + 1).map((line) => ({ ...line, categoryId: "", property, block })), ...current.slice(last + 1)];
                      })
                    }
                    className="text-brand-700 font-medium hover:underline"
                    aria-label={`Duplicate line ${groupIndex + 1}`}
                    title="The same periods and rates for another room type at this property"
                  >
                    Duplicate for another room type
                  </button>
                  {/* A base package with a choice on top (2026-12-18): these rooms in every option. */}
                  {choosing && (
                    <label className="text-ink-700 flex items-center gap-1.5 font-medium" title="In every option's total — not one of the options to choose between">
                      <input type="checkbox" className="accent-brand-400 h-3.5 w-3.5" checked={Boolean(head.fixed)} onChange={(e) => setGroup({ fixed: e.target.checked })} />
                      Included in every option
                    </label>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {extras.length > 0 && (
          <div className="border-ink-200/60 mt-3 space-y-3 border-t pt-3">
            <p className="text-ink-900 text-[13px] font-semibold">
              Parking and other charges <span className="text-ink-500 font-light">— besides the rooms; in the total, the payments and the agreement</span>
            </p>
            {extras.map((extra, index) => {
              const terms = extraOf(extra);
              const units = terms ? extraUnits(terms) : 0;
              return (
                <div key={index} className="space-y-2 rounded-lg bg-[#f8f7fb] px-3 py-2.5">
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] sm:items-center">
                    <Input value={extra.name} onChange={(e) => setExtra(index, { name: e.target.value })} aria-label={`Extra charge ${index + 1}: what`} placeholder="Parking" />
                    <Input value={extra.forWhat} onChange={(e) => setExtra(index, { forWhat: e.target.value })} aria-label={`Extra charge ${index + 1}: for whom`} placeholder="For whom — e.g. Rooms 1, 2 and 9" />
                    <button
                      type="button"
                      onClick={() => setExtras((current) => current.filter((_, i) => i !== index))}
                      className="text-ink-400 text-lg leading-none hover:text-[#c03654]"
                      aria-label={`Remove extra charge ${index + 1}`}
                      title="Remove this charge"
                    >
                      ×
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1">
                      <Input value={extra.quantity} onChange={(e) => setExtra(index, { quantity: e.target.value })} inputMode="numeric" aria-label={`Extra charge ${index + 1}: how many`} placeholder="5" className="w-16 px-2 text-right" />
                      <span className="text-ink-500 text-[12px]">×</span>
                    </span>
                    <Input type="date" value={extra.fromDate} onChange={(e) => setExtra(index, { fromDate: e.target.value })} aria-label={`Extra charge ${index + 1}: from`} className="w-40 px-2" />
                    <span className="text-ink-400">→</span>
                    <Input type="date" value={extra.untilDate} onChange={(e) => setExtra(index, { untilDate: e.target.value })} aria-label={`Extra charge ${index + 1}: until`} className="w-40 px-2" />
                    <span className="flex items-center gap-1">
                      <Input value={extra.rate} onChange={(e) => setExtra(index, { rate: e.target.value })} inputMode="decimal" aria-label={`Extra charge ${index + 1}: rate`} placeholder="25" className="w-24 px-2" />
                      <span className="text-ink-500 text-[12px]">{currency} each per</span>
                    </span>
                    <Select value={extra.per} onChange={(e) => setExtra(index, { per: e.target.value as ExtraDraft["per"] })} aria-label={`Extra charge ${index + 1}: charged per`} className="w-28">
                      <option value="NIGHT">night</option>
                      <option value="DAY">day</option>
                    </Select>
                    <span className="text-ink-500 text-xs font-light">
                      {terms && units > 0 ? `${units} ${extra.per === "DAY" ? (units === 1 ? "day" : "days") : units === 1 ? "night" : "nights"} = ${formatMoney(extraTotal(terms), currency)}` : ""}
                    </span>
                    {choosing && (
                      <Select value={extra.optionPropertyId} onChange={(e) => setExtra(index, { optionPropertyId: e.target.value })} aria-label={`Extra charge ${index + 1}: in which option`} className="w-56">
                        <option value="">In every option</option>
                        {optionTotals.map((option) => (
                          <option key={option.id} value={option.id}>
                            Only {optionTitle(option)} — {option.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>
                  <p className="text-ink-400 text-[11px] font-light">
                    {extra.per === "NIGHT" ? "By the night, like a room: from the first night to the departure day." : "By the day: the first and the last day both counted — a meeting room."}
                  </p>
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-3">
          <span className="flex flex-wrap gap-4">
            <button
              type="button"
              onClick={() => setLines((current) => [...current, { ...current.at(-1)!, categoryId: "", rate: "", property: "", block: newBlock() }])}
              className="text-brand-700 text-xs font-medium hover:underline"
            >
              + Add a line
            </button>
            <button
              type="button"
              onClick={() =>
                setExtras((current) => [...current, { name: "Parking", forWhat: "", quantity: "1", per: "NIGHT", fromDate: lines[0]?.checkIn ?? "", untilDate: lines[0]?.checkOut ?? "", rate: "", optionPropertyId: "" }])
              }
              className="text-brand-700 text-xs font-medium hover:underline"
              title="Parking, a meeting room — anything charged besides the rooms"
            >
              + Add parking or another charge
            </button>
          </span>
          {choosing ? (
            <span className="text-ink-700 text-right text-[13px]">
              {optionTotals.fixedCents > 0 && (
                <span className="text-ink-500 block text-xs font-light">
                  In every option: {fixedNames.join(", ")} · {formatMoney(optionTotals.fixedCents + optionTotals.sharedExtrasCents, currency)}
                </span>
              )}
              {optionTotals.map((option) => (
                <span key={option.id} className="block">
                  {optionTitle(option)} — {option.name}: <strong className="font-semibold">{formatMoney(option.totalCents, currency)}</strong>
                  {optionTotals.fixedCents > 0 && <span className="text-ink-500 text-xs font-light"> (its own {formatMoney(option.subtotalCents, currency)})</span>}
                </span>
              ))}
            </span>
          ) : (
            <span className="text-ink-700 text-[13px]">
              Total <strong className="font-semibold">{formatMoney(total, currency)}</strong>
            </span>
          )}
        </div>
        {offered.length > 1 && (
          <label className="border-ink-200/60 mt-3 flex items-start gap-2 border-t pt-3 text-[13px]">
            <input type="checkbox" className="accent-brand-400 mt-0.5 h-4 w-4" checked={options} onChange={(e) => setOptions(e.target.checked)} />
            <span>
              <span className="text-ink-900 font-medium">The client chooses one property</span>
              <span className="text-ink-500 block text-xs font-light">
                Each property is an option with its own total — never added together. Tick <em>Included in every option</em> on rooms the client has whichever they choose
                — a base package. Once they choose, mark it on the offer: the other options&apos; rooms go back.
              </span>
            </span>
          </label>
        )}
      </div>

      <div className="grid gap-3 rounded-xl bg-white px-5 py-4 sm:grid-cols-[11rem_7rem_1fr]">
        <Field label="The offer is valid until">
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
        <Field label="Currency">
          <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {[...new Set([currency, ...CURRENCIES])].map((code) => (
              <option key={code}>{code}</option>
            ))}
          </Select>
        </Field>
        <p className="text-ink-500 self-end pb-2 text-xs font-light">Seven days from today to start. The rooms are not blocked — subject to availability, first come, first served — unless you click Block the rooms now; past this date, the offer is flagged for you to extend or withdraw.</p>
      </div>

      <div className="space-y-4 rounded-xl bg-white px-5 py-4">
        {!offer && context.termsFrom && <p className="text-ink-500 text-xs font-light">Terms from the last offer on {context.event.name} — change them for this client if needed.</p>}
        <TermsEditor
          payments={payments}
          setPayments={setPayments}
          cancellations={cancellations}
          setCancellations={setCancellations}
          roomTypes={lines.map((line) => context.categories.find((category) => category.id === line.categoryId)?.name ?? "").filter(Boolean)}
          noCancellation={{ value: noCancellation, set: setNoCancellation }}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          {choosing ? (
            <div className="space-y-3">
              <Field label="Every option includes — one per line">
                <Textarea rows={2} value={inclusions} onChange={(e) => setInclusions(e.target.value)} placeholder={"Daily housekeeping\nComplimentary Wi-Fi"} />
              </Field>
              {optionTotals.map((option) => (
                <div key={option.id} className="space-y-1.5 rounded-lg bg-[#f8f7fb] px-3 py-2.5">
                  <Field label={`${option.letter} — ${option.name}: its name for the client (optional)`}>
                    <Input
                      value={optionLabels[option.id] ?? ""}
                      onChange={(e) => setOptionLabels((current) => ({ ...current, [option.id]: e.target.value }))}
                      placeholder={`Shows as "Option ${option.letter}: …" — e.g. Wilshire`}
                    />
                  </Field>
                  <Field label="This option also includes — one per line">
                    <Textarea
                      rows={2}
                      value={optionInclusions[option.id] ?? ""}
                      onChange={(e) => setOptionInclusions((current) => ({ ...current, [option.id]: e.target.value }))}
                      placeholder="Breakfast"
                    />
                  </Field>
                </div>
              ))}
            </div>
          ) : (
            <Field label="The rate includes — one per line">
              <Textarea rows={3} value={inclusions} onChange={(e) => setInclusions(e.target.value)} placeholder={"Daily housekeeping\nComplimentary Wi-Fi\nTaxes at current levels"} />
            </Field>
          )}
          <Field label="Special conditions — one per line, optional">
            <Textarea rows={3} value={conditions} onChange={(e) => setConditions(e.target.value)} placeholder="Breakfast available at a discounted rate" />
          </Field>
        </div>
      </div>

      <div className="space-y-2">
        {offer?.agreementText && (
          <p className="text-[12px] font-light text-[#7a5410]">
            The agreement&rsquo;s wording was changed by hand for this client — check it still matches once the offer is saved.
          </p>
        )}
        <FormError message={problem ?? (create.error ?? update.error ? friendlyError((create.error ?? update.error)!) : null)} />
        <Button type="button" onClick={submit} disabled={saving}>
          {saving ? (offer ? "Saving the offer…" : "Requesting the rooms…") : offer ? "Save the offer" : "Make the offer"}
        </Button>
      </div>
    </div>
  );
}

/**
 * Take the offer's rooms again after some were released or withdrawn on the stock sheet
 * (the owner, 2026-12-07): blocked if the agreement has gone or the rest of the offer is blocked.
 */
function RetakeRooms({ offer, onDone }: { offer: Offer; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const retake = api.offer.retake.useMutation({ onSuccess: () => (setAsking(false), onDone()) });
  if (!offer.roomsLetGo.length) return null;
  const names = offer.roomsLetGo.map((one) => one.name).join(", ");
  if (!asking)
    return (
      <button type="button" onClick={() => setAsking(true)} className="text-brand-700 font-medium hover:underline" title="Hold this offer's rooms for the client again">
        Take the rooms again
      </button>
    );
  return (
    <span className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-[#f3eefc] px-3 py-2">
      <span className="text-ink-900">
        Take the offer&rsquo;s {names} rooms again, line by line as offered, until {formatDate(offer.validUntil)}? If any are no longer free, nothing changes.
      </span>
      <Button type="button" onClick={() => retake.mutate({ id: offer.id })} disabled={retake.isPending}>
        {retake.isPending ? "Taking them…" : "Take them"}
      </Button>
      <button type="button" onClick={() => setAsking(false)} className="text-ink-500 hover:underline">
        Cancel
      </button>
      {retake.error && <FormError message={friendlyError(retake.error)} />}
    </span>
  );
}

/**
 * Block the offer's rooms now (the owner, 2026-12-01: "a button somewhere that allows us to block it at
 * the offer level if we like"): its requested rooms become a block for the client until the offer
 * holds. Nothing else blocks them (2026-12-18: first come, first served).
 */
function BlockNow({ offer, onDone }: { offer: Offer; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const block = api.offer.blockNow.useMutation({ onSuccess: () => (setAsking(false), onDone()) });
  if (!offer.roomsRequested) return null;
  if (!asking)
    return (
      <button type="button" onClick={() => setAsking(true)} className="text-brand-700 font-medium hover:underline" title="Hold the rooms for this client now, before the agreement is sent">
        Block the rooms now
      </button>
    );
  return (
    <span className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-[#f3eefc] px-3 py-2">
      <span className="text-ink-900">Block this offer&rsquo;s rooms for the client until {formatDate(offer.validUntil)}? Nobody else can be offered them.</span>
      <Button type="button" onClick={() => block.mutate({ id: offer.id })} disabled={block.isPending}>
        {block.isPending ? "Blocking…" : "Block them"}
      </Button>
      <button type="button" onClick={() => setAsking(false)} className="text-ink-500 hover:underline">
        Cancel
      </button>
      {block.error && <FormError message={friendlyError(block.error)} />}
    </span>
  );
}

/**
 * The offer's link for the client (doc §4.11, 2026-11-27): copy it into an
 * email, open it to save it as a PDF, or switch it off.
 */
function SharedOfferLink({ offer, onChange }: { offer: Offer; onChange: () => void }) {
  const [copied, setCopied] = useState(false);
  const share = api.offer.share.useMutation({ onSuccess: onChange });
  const unshare = api.offer.unshare.useMutation({ onSuccess: onChange });
  const url = offer.shareToken && typeof window !== "undefined" ? `${window.location.origin}/offer/${offer.shareToken}` : null;
  return (
    <div className="bg-brand-50/70 mt-3 rounded-lg px-3 py-2.5 text-[13px]">
      <p className="text-ink-900 font-medium">
        {offer.shareToken ? "✓ Shared with the client" : "The client's link is switched off"}
        <span className="text-ink-500 ml-2 text-xs font-light">first shared {formatDate(offer.sharedAt!)}</span>
      </p>
      {url ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="The offer's link" className="min-w-0 flex-1 px-2 py-1 text-xs sm:max-w-sm" />
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(url).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
            className="text-brand-700 font-medium hover:underline"
          >
            {copied ? "✓ Copied" : "Copy the link"}
          </button>
          <a href={url} target="_blank" rel="noreferrer" className="text-brand-700 font-medium hover:underline">
            Open — or save as PDF ↗
          </a>
          <button type="button" onClick={() => unshare.mutate({ id: offer.id })} disabled={unshare.isPending} className="text-ink-500 hover:underline">
            Switch the link off
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => share.mutate({ id: offer.id })} disabled={share.isPending} className="text-brand-700 mt-1 font-medium hover:underline">
          Make a new link
        </button>
      )}
      <p className="text-ink-500 mt-1 text-xs font-light">Edits to the offer show on the same link.</p>
    </div>
  );
}

const offerState = (offer: Offer) =>
  offer.status === "WITHDRAWN"
    ? { label: "Withdrawn — rooms released", style: "bg-ink-100 text-ink-500" }
    : offer.status === "SIGNED"
      ? { label: "Signed", style: "bg-[#e3f8ee] text-[#0a7a47]" }
      : offer.status === "TRUSTED"
        ? { label: "Trusted — will sign", style: "bg-[#e3f8ee] text-[#0a7a47]" }
        : offer.roomsLetGo.length
          ? { label: `Open — ${offer.roomsLetGo.map((one) => one.name).join(", ")} no longer held for the client (let go on the stock sheet) — take the rooms again or edit the offer`, style: "bg-[#fde8ec] text-[#c03654]" }
        : offer.runOut
          ? { label: `Ran out on ${formatDate(offer.validUntil)} — extend or withdraw`, style: "bg-[#fde8ec] text-[#c03654]" }
          : offer.agreementSentOn
            ? { label: `Open — agreement sent; ${offer.roomsRequested ? "rooms requested, not blocked — first come, first served" : "rooms blocked"} (valid until ${formatDate(offer.validUntil)})`, style: "bg-brand-50 text-brand-800" }
            : { label: `Open — rooms requested, not blocked — first come, first served (valid until ${formatDate(offer.validUntil)})`, style: "bg-brand-50 text-brand-800" };

/** The request's offers (doc §4.11): what was offered, until when, and extending or withdrawing one. */
export function RequestOffers({ salesRequestId }: { salesRequestId: string }) {
  const offers = api.offer.forRequest.useQuery({ salesRequestId });
  const [making, setMaking] = useState(false);
  if (!offers.data?.length) return null;
  const live = offers.data.some((offer) => offer.status !== "WITHDRAWN");
  return (
    <section
      className={`rounded-2xl bg-white px-6 py-5 ${live ? "border-brand-300 border-2 shadow-[0_2px_10px_rgba(115,72,214,0.10)]" : "shadow-[0_1px_3px_rgba(0,0,0,0.06)]"}`}
    >
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-lg font-semibold">{offers.data.length === 1 ? "The contract" : "Contracts"}</h2>
        <button type="button" onClick={() => setMaking(true)} className="text-brand-700 text-[13px] font-medium hover:underline">
          + Make another offer
        </button>
      </div>
      <ul className="space-y-4">
        {offers.data.map((offer) => (
          <OfferItem key={offer.id} offer={offer} />
        ))}
      </ul>
      {making && <OfferPopup salesRequestId={salesRequestId} responseId={null} onClose={() => setMaking(false)} />}
    </section>
  );
}

function OfferItem({ offer }: { offer: Offer }) {
  const utils = api.useUtils();
  const router = useRouter();
  const [extending, setExtending] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [editing, setEditing] = useState(false);
  /** Registering the signed agreement: when, and the signed copy. */
  const [signing, setSigning] = useState<{ signedOn: string; documentUrl: string } | null>(null);
  const [trusting, setTrusting] = useState(false);
  const me = api.user.me.useQuery(undefined, { staleTime: 60_000 });
  const done = () => {
    void utils.offer.invalidate();
    void utils.sales.invalidate();
    void utils.inventory.invalidate();
    router.refresh();
  };
  const extend = api.offer.extend.useMutation({ onSuccess: () => (setExtending(null), done()) });
  const withdraw = api.offer.withdraw.useMutation({ onSuccess: () => (setWithdrawing(false), done()) });
  // Just signed with an uploaded PDF: it is read at once against the terms copied from the offer (2026-12-16).
  const [justSigned, setJustSigned] = useState(false);
  const sign = api.offer.sign.useMutation({
    onSuccess: (_, input) => (setJustSigned(isStoredLink(input.documentUrl)), setSigning(null), done(), void utils.task.invalidate()),
  });
  const trust = api.offer.trust.useMutation({ onSuccess: () => (setTrusting(false), done(), void utils.task.invalidate()) });
  const signedAfterTrust = api.offer.signedAfterTrust.useMutation({ onSuccess: (_, input) => (setJustSigned(isStoredLink(input.documentUrl)), setSigning(null), done()) });
  const share = api.offer.share.useMutation({ onSuccess: done });
  const choose = api.offer.chooseOption.useMutation({ onSuccess: done });
  const [choosing, setChoosing] = useState<{ propertyId: string; name: string } | null>(null);
  // Shared with the client first, then the contracting (the owner, 2026-11-27); offers already in the contracting carry on.
  const shared = Boolean(offer.sharedAt) || Boolean(offer.agreementSentOn);
  const state = offerState(offer);
  const rooms = offer.lines.reduce((sum, line) => sum + line.rooms, 0);

  return (
    <li className={`border-ink-200/70 rounded-xl border px-4 py-3 ${offer.status === "WITHDRAWN" ? "opacity-70" : ""}`}>
      {editing && <OfferPopup salesRequestId={offer.salesRequestId} responseId={offer.responseId} offer={offer} onClose={() => setEditing(false)} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-900 text-[14px] font-medium">
          {offer.choices
            ? `${offer.choices.length} options · ${offer.choices.map((choice) => `${choice.letter} ${formatMoney(choice.totalCents, offer.currency)}`).join(" or ")}${offer.lines.some((line) => line.fixed) ? " (each with what is in every option)" : ""}`
            : `${rooms} ${rooms === 1 ? "room" : "rooms"} · ${formatMoney(offer.totalCents, offer.currency)}`}
          <span className="text-ink-500 ml-2 text-xs font-light">
            made {formatDate(offer.createdAt)}
            {offer.createdBy?.name ? ` by ${offer.createdBy.name}` : ""}
          </span>
        </p>
        <span className="flex flex-wrap items-center gap-2">
          {offer.agreementSentOn && <span className="rounded-full bg-[#e3f8ee] px-2.5 py-0.5 text-[11px] font-medium text-[#0a7a47]">Agreement sent {formatDate(offer.agreementSentOn)}</span>}
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${state.style}`}>{state.label}</span>
        </span>
      </div>
      <ul className="mt-2 space-y-0.5 text-[13px]">
        {/* The lines in every option first, then each option's own (2026-12-18). */}
        {[...offer.lines].sort((a, b) => Number(offer.choices ? b.fixed : 0) - Number(offer.choices ? a.fixed : 0)).map((line, index, sorted) => (
          <li key={line.id} className="text-ink-700 font-light">
            {offer.choices && line.fixed && index === 0 && (
              <span className="text-brand-700 mt-1.5 block text-[11px] font-medium tracking-wide uppercase">In every option</span>
            )}
            {offer.choices && !line.fixed && sorted.findIndex((one) => !one.fixed && one.category.property.id === line.category.property.id) === index && (
              <span className="text-brand-700 mt-1.5 block text-[11px] font-medium tracking-wide uppercase">
                {offer.choices.find((choice) => choice.propertyId === line.category.property.id)?.title} — {line.category.property.name}
                {(() => {
                  const choice = offer.choices.find((one) => one.propertyId === line.category.property.id);
                  return choice ? ` · ${formatMoney(choice.totalCents, offer.currency)}${choice.inclusions ? ` · includes ${choice.inclusions.split("\n").filter(Boolean).join(", ")}` : ""}` : "";
                })()}
              </span>
            )}
            <span className="text-ink-900 font-medium">
              {line.rooms} × {line.category.name}
            </span>{" "}
            at {line.category.property.name} · {formatRange(line.checkIn, line.checkOut)} · {formatMoney(line.rateCents, offer.currency)} a night
          </li>
        ))}
        {offer.extras.map((extra) => (
          <li key={extra.id} className="text-ink-700 font-light">
            <span className="text-ink-900 font-medium">
              {extra.quantity} × {extra.name}
            </span>
            {extra.forWhat ? ` for ${extra.forWhat}` : ""} · {formatRange(extra.fromDate, extra.untilDate)} · {formatMoney(extra.rateCents, offer.currency)} a {extra.per === "DAY" ? "day" : "night"} ={" "}
            {formatMoney(extraTotal(extra), offer.currency)}
            {offer.choices && extra.optionPropertyId && ` · only ${offer.choices.find((choice) => choice.propertyId === extra.optionPropertyId)?.title ?? "one option"}`}
          </li>
        ))}
      </ul>
      {(offer.payments.length > 0 || offer.cancellations.length > 0 || offer.noCancellation) && (
        <p className="text-ink-500 mt-2 text-xs font-light">
          {offer.payments.map((payment) => `${percent(payment.percentBasisPoints)} ${payment.onSignature ? "on signature" : `by ${formatDate(payment.dueOn!)}`}`).join(" · ")}
          {offer.noCancellation && (
            <>
              {offer.payments.length > 0 && <br />}
              Cancellation: none allowed
            </>
          )}
          {!offer.noCancellation && offer.cancellations.length > 0 && (
            <>
              {offer.payments.length > 0 && <br />}
              Cancellation:{" "}
              {offer.cancellations
                .map(cutSummary)
                .join(" · ")}
            </>
          )}
        </p>
      )}
      {offer.status === "OPEN" && offer.sharedAt && <SharedOfferLink offer={offer} onChange={done} />}
      {offer.status === "OPEN" && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px]">
          {choosing ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-ink-900">
                The client chose {choosing.name}? The other options&apos; rooms go back; what is in every option stays, and the offer carries on with this one.
              </span>
              <Button type="button" onClick={() => choose.mutate({ id: offer.id, propertyId: choosing.propertyId }, { onSuccess: () => setChoosing(null) })} disabled={choose.isPending}>
                {choose.isPending ? "Saving…" : "Yes, they chose it"}
              </Button>
              <button type="button" onClick={() => setChoosing(null)} className="text-ink-500 hover:underline">
                Cancel
              </button>
            </span>
          ) : extending !== null ? (
            <span className="flex flex-wrap items-center gap-2">
              Hold until
              <Input type="date" value={extending} onChange={(e) => setExtending(e.target.value)} aria-label="Hold until" className="w-40 px-2" />
              <Button type="button" onClick={() => extend.mutate({ id: offer.id, validUntil: extending })} disabled={extend.isPending || !extending}>
                {extend.isPending ? "Extending…" : "Extend"}
              </Button>
              <button type="button" onClick={() => setExtending(null)} className="text-ink-500 hover:underline">
                Cancel
              </button>
            </span>
          ) : withdrawing ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-[#c03654]">Withdraw the offer and let its rooms go for others?</span>
              <Button type="button" variant="danger" onClick={() => withdraw.mutate({ id: offer.id })} disabled={withdraw.isPending}>
                {withdraw.isPending ? "Releasing…" : "Yes, withdraw it"}
              </Button>
              <button type="button" onClick={() => setWithdrawing(false)} className="text-ink-500 hover:underline">
                Keep it
              </button>
            </span>
          ) : signing ? (
            <SignedForm
              value={signing}
              onChange={setSigning}
              pending={sign.isPending}
              label="Register — sell the rooms"
              onSave={() => sign.mutate({ id: offer.id, ...signing })}
              onCancel={() => setSigning(null)}
            />
          ) : trusting ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-ink-900">Sell the rooms and secure the hotels now, before the signed agreement is back?</span>
              <Button type="button" onClick={() => trust.mutate({ id: offer.id })} disabled={trust.isPending}>
                {trust.isPending ? "Selling…" : "Yes — trust guarantee"}
              </Button>
              <button type="button" onClick={() => setTrusting(false)} className="text-ink-500 hover:underline">
                Cancel
              </button>
            </span>
          ) : !shared ? (
            <>
              {/* Step one: the offer to the client, as a link or a PDF — the contracting follows (2026-11-27). */}
              <Button type="button" onClick={() => share.mutate({ id: offer.id })} disabled={share.isPending}>
                {share.isPending ? "Making the link…" : "Share the offer with the client →"}
              </Button>
              <button type="button" onClick={() => setEditing(true)} className="text-brand-700 font-medium hover:underline">
                Edit the offer
              </button>
              <button type="button" onClick={() => setExtending(dayKey(offer.validUntil))} className="text-brand-700 font-medium hover:underline">
                Extend the hold
              </button>
              {!offer.choices && <BlockNow offer={offer} onDone={done} />}
              <RetakeRooms offer={offer} onDone={done} />
              <button type="button" onClick={() => setWithdrawing(true)} className="text-[#c03654] hover:underline">
                Withdraw
              </button>
              <span className="text-ink-500 w-full text-xs font-light">
                A page with the rooms, rates and terms, for the client to look at or save as a PDF. Once they agree, draw up the agreement.
              </span>
              {share.error && <FormError message={friendlyError(share.error)} />}
            </>
          ) : offer.choices ? (
            <>
              <span className="text-ink-900 font-medium">They chose:</span>
              {offer.choices.map((choice) => (
                <button
                  key={choice.propertyId}
                  type="button"
                  onClick={() => setChoosing({ propertyId: choice.propertyId, name: `${choice.title} — ${choice.propertyName}` })}
                  className="border-brand-300 text-brand-700 hover:bg-brand-50 rounded-full border px-4 py-1.5 font-medium"
                >
                  {choice.title} — {choice.propertyName}
                </button>
              ))}
              <button type="button" onClick={() => setEditing(true)} className="text-brand-700 font-medium hover:underline">
                Edit the offer
              </button>
              <button type="button" onClick={() => setExtending(dayKey(offer.validUntil))} className="text-brand-700 font-medium hover:underline">
                Extend the hold
              </button>
              <button type="button" onClick={() => setWithdrawing(true)} className="text-[#c03654] hover:underline">
                Withdraw
              </button>
              <span className="text-ink-500 w-full text-xs font-light">
                The client chooses one option. Once they have, mark it — the agreement, signing and blocking follow with that property only.
              </span>
            </>
          ) : (
            <>
              <Link href={`/offers/${offer.id}/agreement`} className="bg-brand-400 hover:bg-brand-500 rounded-full px-4 py-1.5 font-medium text-white">
                {/* Once drawn up — its wording saved, or sent — it is there to view, not to draw up again (the owner, 2026-12-08). */}
                {offer.agreementSentOn
                  ? `View the agreement — sent ${formatDate(offer.agreementSentOn)}`
                  : offer.agreementText !== null
                    ? "View the agreement →"
                    : "Draw up the agreement →"}
              </Link>
              <button
                type="button"
                onClick={() => setSigning({ signedOn: dayKey(today()), documentUrl: "" })}
                className="border-brand-300 text-brand-700 rounded-full border px-4 py-1.5 font-medium hover:bg-brand-50"
              >
                ✓ Client signed
              </button>
              <button
                type="button"
                onClick={() => setTrusting(true)}
                disabled={!canTrust(me.data?.email)}
                title={canTrust(me.data?.email) ? "Sell the rooms before the signed agreement is back" : "Only Volki can give the trust guarantee"}
                className="text-brand-700 font-medium hover:underline disabled:cursor-not-allowed disabled:text-ink-400 disabled:no-underline"
              >
                Trust guarantee
              </button>
              <button type="button" onClick={() => setEditing(true)} className="text-brand-700 font-medium hover:underline">
                Edit the offer
              </button>
              <button type="button" onClick={() => setExtending(dayKey(offer.validUntil))} className="text-brand-700 font-medium hover:underline">
                Extend the hold
              </button>
              <BlockNow offer={offer} onDone={done} />
              <RetakeRooms offer={offer} onDone={done} />
              <button type="button" onClick={() => setWithdrawing(true)} className="text-[#c03654] hover:underline">
                Withdraw
              </button>
            </>
          )}
        </div>
      )}
      {(offer.status === "SIGNED" || offer.status === "TRUSTED") && offer.contract && (
        <div className="border-ink-200/60 mt-3 space-y-2 border-t pt-3 text-[13px]">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-ink-500 w-16 shrink-0 text-xs">Client</span>
            {offer.contract.signedOn ? (
              <span className="text-[#0a7a47]">✓ Signed {formatDate(offer.contract.signedOn)}</span>
            ) : (
              <span className="text-[#7a5410]">
                Trust guarantee{offer.closedBy?.name ? ` by ${offer.closedBy.name}` : ""}
                {offer.closedAt ? ` on ${formatDate(offer.closedAt)}` : ""} — waiting for the signed agreement
              </span>
            )}
            {offer.contract.documentUrl && (
              <a href={offer.contract.documentUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                Signed copy ↗
              </a>
            )}
            <Link href={contractHref(offer.contract.eventId, offer.contract.id)} className="text-brand-700 hover:underline">
              Contract in Finances →
            </Link>
            {offer.status === "TRUSTED" && !signing && (
              <button type="button" onClick={() => setSigning({ signedOn: dayKey(today()), documentUrl: "" })} className="text-brand-700 font-medium hover:underline">
                Add the signed agreement
              </button>
            )}
          </p>
          {offer.status === "TRUSTED" && signing && (
            <SignedForm
              value={signing}
              onChange={setSigning}
              pending={signedAfterTrust.isPending}
              label="Save"
              onSave={() => signedAfterTrust.mutate({ id: offer.id, ...signing })}
              onCancel={() => setSigning(null)}
            />
          )}
          {justSigned && offer.contract.documentUrl && <SignedPdfCheck contractId={offer.contract.id} documentUrl={offer.contract.documentUrl} auto />}
          <HotelsBehind salesRequestId={offer.salesRequestId} clientSigned={Boolean(offer.contract.signedOn)} />
        </div>
      )}
      {(extend.error ?? withdraw.error ?? sign.error ?? trust.error ?? signedAfterTrust.error ?? choose.error) && (
        <p className="mt-2 text-xs text-[#c03654]">{friendlyError((extend.error ?? withdraw.error ?? sign.error ?? trust.error ?? signedAfterTrust.error ?? choose.error)!)}</p>
      )}
    </li>
  );
}

/** When the client signed, and the signed copy — uploaded, or a pasted link. */
function SignedForm({
  value,
  onChange,
  pending,
  label,
  onSave,
  onCancel,
}: {
  value: { signedOn: string; documentUrl: string };
  onChange: (value: { signedOn: string; documentUrl: string }) => void;
  pending: boolean;
  label: string;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <span className="flex w-full flex-wrap items-center gap-2">
      Signed on
      <Input type="date" value={value.signedOn} onChange={(e) => onChange({ ...value, signedOn: e.target.value })} aria-label="Signed on" className="w-40 px-2" />
      <FileField value={value.documentUrl} onChange={(documentUrl) => onChange({ ...value, documentUrl })} label="The signed agreement" placeholder="…or paste a link to the signed agreement" />
      <Button type="button" onClick={onSave} disabled={pending || !value.signedOn}>
        {pending ? "Saving…" : label}
      </Button>
      <button type="button" onClick={onCancel} className="text-ink-500 hover:underline">
        Cancel
      </button>
    </span>
  );
}

/** The hotels behind a signed offer: each one's contract, pending or signed (doc §4.11). */
function HotelsBehind({ salesRequestId, clientSigned }: { salesRequestId: string; clientSigned: boolean }) {
  const hotels = api.offer.hotels.useQuery({ salesRequestId });
  if (!hotels.data?.length) return null;
  const allSigned = hotels.data.every((hotel) => hotel.contract?.signedOn);
  return (
    <>
      {hotels.data.map((hotel) => (
        <p key={hotel.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-ink-500 w-16 shrink-0 text-xs">Hotel</span>
          <span className="text-ink-900">{hotel.name}</span>
          {hotel.contract?.signedOn ? (
            <span className="text-[#0a7a47]">✓ Signed {formatDate(hotel.contract.signedOn)} — rooms bought</span>
          ) : (
            <span className="text-[#7a5410]">Contract pending{hotel.contract ? " — made, not signed yet" : ""}</span>
          )}
          {hotel.task && (
            <Link href={`/tasks/${hotel.task.id}`} className="text-brand-700 hover:underline">
              Acquire task{hotel.task.status === "DONE" ? " (done)" : hotel.task.assignees.length ? ` · ${hotel.task.assignees.map((person) => person.name).join(", ")}` : ""} →
            </Link>
          )}
          {hotel.contract && (
            <Link href={contractHref(hotel.contract.eventId, hotel.contract.id)} className="text-brand-700 hover:underline">
              Contract →
            </Link>
          )}
        </p>
      ))}
      {allSigned && clientSigned && <p className="rounded-lg bg-[#e3f8ee] px-3 py-2 text-[#0a7a47]">✓ All clear — the client and every hotel have signed.</p>}
    </>
  );
}

/**
 * The contract task, step by step (doc §4.11): the contracting details, then
 * the offer — made, its agreement sent, signed — all from the task.
 */
export function ContractPanel({ salesRequestId }: { salesRequestId: string }) {
  const status = api.offer.contractTask.useQuery({ salesRequestId });
  const offers = api.offer.forRequest.useQuery({ salesRequestId });
  const [making, setMaking] = useState(false);
  const box = "border-ink-200/60 rounded-xl border bg-white p-5";
  if (!status.data) return null;
  const detailsIn = Boolean(status.data.tradeName && status.data.signatory);
  return (
    <>
      <div className={box}>
        <h2 className="text-ink-900 mb-1 text-[15px] font-medium">1. Their contracting details</h2>
        {detailsIn ? (
          <p className="text-[13px] text-[#0a7a47]">
            ✓ In — {status.data.tradeName}, signed by {status.data.signatory}.
          </p>
        ) : (
          <p className="text-[13px] text-[#7a5410]">
            {status.data.tradeName ? "No signatory yet." : "Not in yet."} Their rate card asks them for these; you can also send the contracting link from{" "}
            <Link href={`/sales/${salesRequestId}`} className="underline">
              the sales request
            </Link>
            .
          </p>
        )}
      </div>
      {offers.data?.length ? (
        <RequestOffers salesRequestId={salesRequestId} />
      ) : (
        <div className={box}>
          <h2 className="text-ink-900 mb-1 text-[15px] font-medium">2. The offer</h2>
          <p className="text-ink-500 mb-3 text-[13px] font-light">
            Made from what they chose on the rate card. Making it requests the rooms for them; share it with them as a link or PDF; once they agree, draw up the agreement and mark it sent; then register it signed, which sells them. Nothing is blocked — first come, first served — unless you click Block the rooms now.
          </p>
          <Button type="button" onClick={() => setMaking(true)}>
            Make an offer →
          </Button>
        </div>
      )}
      {making && <OfferPopup salesRequestId={salesRequestId} responseId={status.data.responseId} onClose={() => setMaking(false)} />}
    </>
  );
}
