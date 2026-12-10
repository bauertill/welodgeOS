"use client";

import type { Cleaning, QuotationStatus, RateInclusion, TaxKind } from "generated/prisma";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { PeriodChips } from "~/app/_components/period-chips";
import { Combobox } from "~/app/_components/combobox";
import { InUsd, useUsd } from "~/app/_components/in-usd";
import { Button, Field, FormError, friendlyError, Input, Label, Select, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { RateIncludesPicker } from "~/app/_components/room-categories";
import { checkTerms, TermsEditor, toCancellationDraft, toPercent, type CancellationDraft, type PaymentDraft } from "~/app/_components/terms-editor";
import { quantityText, unitWord, type Per } from "~/lib/charged-per";

/** Parking said as spaces: "3 rooms" → "3 spaces", "room-nights" → "space-nights". */
const spaces = (parking: boolean, text: string) => (parking ? text.replace(/\broom(s?)\b/g, "space$1").replace(/room-/g, "space-") : text);
import { dayKey } from "~/lib/dates";
import { cutSummary } from "~/lib/cancellation";
import { formatDate, formatMoney, formatRange } from "~/lib/format";
import { currencyOptions } from "~/lib/currency";
import { contractHref, percent } from "~/lib/finance";
import { describeRateIncludes } from "~/lib/scouting";
import { extrasLabel, ExtrasLabel, taxesPerNight, taxKindLabels, taxKinds, taxName } from "~/lib/taxes";
import { api, type RouterOutputs } from "~/trpc/react";
import { FileField } from "~/app/_components/file-field";

/**
 * The Quotations tab of a property's page (doc §3.10): its quotations for
 * each event it is on, the event it was opened from first. Each is one tinted
 * line until opened, so many of them still fit on a screen.
 */
export function PropertyQuotations({
  entries,
  categories,
}: {
  entries: { id: string; event: { id: string; name: string; startDate: Date; endDate: Date } }[];
  categories: Category[];
}) {
  return (
    <div>
      {entries.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">Put the property on an event&apos;s list to record what it quotes for that event.</p>
      ) : (
        <div className="space-y-6">
          {entries.map((entry) => (
            <QuotationsSection
              key={entry.id}
              scoutingEntryId={entry.id}
              eventId={entry.event.id}
              eventName={entries.length > 1 ? entry.event.name : null}
              categories={categories}
              stay={{ checkIn: dayKey(entry.event.startDate), checkOut: dayKey(entry.event.endDate) }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * A hotel's quotations for one event (doc §3.10): each one a scenario — a group,
 * periods and room categories with rooms and rates, and the terms offered —
 * kept apart from the hotel's general details. An accepted one becomes the
 * supplier contract.
 */

type Quotation = RouterOutputs["quotation"]["forEntry"][number];
type Category = { id: string; name: string };

const th = "text-ink-500 border-ink-200/60 border-b px-3 py-2 text-[10px] font-medium tracking-wider whitespace-nowrap uppercase";
const td = "border-ink-200/40 border-b px-3 py-2 align-top text-[13px] font-light";

export const quotationStatusLabels: Record<QuotationStatus, string> = {
  RECEIVED: "Received",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
};
const statusStyles: Record<QuotationStatus, string> = {
  RECEIVED: "bg-[#e6f0fb] text-[#1d5fa8]",
  ACCEPTED: "bg-[#e3f8ee] text-[#0a7a47]",
  DECLINED: "bg-ink-50 text-ink-500",
};

export function QuotationsSection({
  scoutingEntryId,
  eventId,
  eventName,
  categories,
  stay,
}: {
  scoutingEntryId: string;
  eventId: string;
  /** Named only when the property is on more than one event. */
  eventName: string | null;
  categories: Category[];
  /** The event's own dates, as a starting point for a new line. */
  stay: { checkIn: string; checkOut: string };
}) {
  const quotations = api.quotation.forEntry.useQuery({ scoutingEntryId });
  // Which clients each room type is for — sold, blocked, requested, offered (the owner, 2026-12-08).
  const interest = api.quotation.interestFor.useQuery({ scoutingEntryId });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const rows = quotations.data ?? [];
  return (
    <div>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-ink-700 text-[13px] font-medium">
          {eventName && `For ${eventName}`}
          {eventName && rows.length > 0 && <span className="text-ink-500 ml-1.5 text-xs font-light">{rows.length}</span>}
        </h3>
        {editing === null && (
          <button type="button" onClick={() => setEditing("new")} className="text-brand-700 text-[13px] font-medium hover:underline">
            + Add quotation
          </button>
        )}
      </div>
      {editing === "new" && (
        <QuotationEditor scoutingEntryId={scoutingEntryId} eventId={eventId} categories={categories} stay={stay} onDone={() => setEditing(null)} />
      )}
      {rows.length === 0 && editing !== "new" ? (
        <p className="text-ink-500 text-[13px] font-light">
          None yet. Add each quotation the hotel sends — different periods, rooms or groups are separate scenarios.
        </p>
      ) : (
        <div className="space-y-5">
          {groupQuotations(rows).map((group) => (
            <QuotationGroup
              key={group.key}
              group={group}
              interest={interestOf(interest.data, group.items[0]!)}
              render={(quotation, earlier, before) =>
                editing === quotation.id ? (
                  <QuotationEditor
                    key={quotation.id}
                    scoutingEntryId={scoutingEntryId}
                    eventId={eventId}
                    categories={categories}
                    stay={stay}
                    quotation={quotation}
                    onDone={() => setEditing(null)}
                  />
                ) : (
                  <QuotationCard
                    key={quotation.id}
                    quotation={quotation}
                    eventId={eventId}
                    earlier={earlier}
                    changes={changesFrom(quotation, before)}
                    startOpen={rows.length === 1}
                    onEdit={() => setEditing(quotation.id)}
                  />
                )
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

type Interest = RouterOutputs["quotation"]["interestFor"];
type Interested = Interest[string];

/**
 * Quotations side by side by what they cover — the same room types — so a
 * hotel's second version sits with its first (the owner, 2026-12-08: "it's
 * quite complicated to see what each option is for"). In each group the
 * accepted one, else the newest, leads; the rest are earlier versions.
 */
function groupQuotations(rows: Quotation[]) {
  const received = (quotation: Quotation) => (quotation.receivedOn ?? quotation.createdAt).getTime();
  // Dates that overlap are the same stay asked again; apart, they are another scenario (pre-event, say).
  const overlaps = (a: Quotation, b: Quotation) => !a.from || !a.to || !b.from || !b.to || (a.from <= b.to && b.from <= a.to);
  const sorted = [...rows].sort(
    (a, b) => Number(b.status === "ACCEPTED") - Number(a.status === "ACCEPTED") || received(b) - received(a),
  );
  const groups: { key: string; title: string; types: string; items: Quotation[] }[] = [];
  for (const quotation of sorted) {
    const types = [...new Set(quotation.lines.map((line) => line.category.id))].sort().join("|") || `none-${quotation.id}`;
    const group = groups.find((g) => g.types === types && overlaps(g.items[0]!, quotation));
    if (group) group.items.push(quotation);
    else groups.push({ key: quotation.id, types, title: roomTypesOf(quotation) || "No room types yet", items: [quotation] });
  }
  return groups.sort((a, b) => received(b.items[0]!) - received(a.items[0]!));
}

/** The clients interested in any of the room types a quotation covers, each once at its furthest step. */
function interestOf(interest: Interest | undefined, quotation: Quotation): Interested {
  if (!interest) return [];
  const best = new Map<string, Interested[number]>();
  for (const id of new Set(quotation.lines.map((line) => line.category.id))) {
    for (const client of interest[id] ?? []) {
      if (!best.has(client.clientId)) best.set(client.clientId, client);
    }
  }
  return [...best.values()];
}

const stepStyles: Record<Interested[number]["step"], string> = {
  Sold: "bg-brand-500 text-white",
  Blocked: "bg-brand-100 text-brand-800",
  Signed: "bg-brand-100 text-brand-800",
  Offered: "bg-[#fff4dc] text-[#8a5a00]",
  Requested: "bg-ink-50 text-ink-700",
  "On a rate card": "bg-ink-50 text-ink-500",
};

function QuotationGroup({
  group,
  interest,
  render,
}: {
  group: { key: string; title: string; types: string; items: Quotation[] };
  interest: Interested;
  render: (quotation: Quotation, earlier: boolean, before: Quotation | undefined) => React.ReactNode;
}) {
  const [showEarlier, setShowEarlier] = useState(false);
  const [lead, ...earlier] = group.items;
  return (
    <section>
      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h4 className="text-ink-900 text-[14px] font-semibold">{group.title}</h4>
        <span className="text-ink-500 flex flex-wrap items-center gap-1.5 text-xs font-light">
          {interest.length ? (
            <>
              Clients on it:
              {interest.map((client) => (
                <span key={client.clientId} className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${stepStyles[client.step]}`} title={`${client.name}: ${client.step.toLowerCase()} on this room type at this event`}>
                  {client.name} · {client.step.toLowerCase()}
                </span>
              ))}
            </>
          ) : (
            "No client on it yet"
          )}
        </span>
      </div>
      <div className="space-y-2">
        {render(lead!, false, earlier[0])}
        {earlier.length > 0 && (
          <>
            <button type="button" onClick={() => setShowEarlier(!showEarlier)} className="text-brand-700 ml-1 text-xs font-medium hover:underline">
              {showEarlier ? "Hide" : "Show"} {earlier.length === 1 ? "the earlier version" : `${earlier.length} earlier versions`}
            </button>
            {showEarlier && earlier.map((quotation, i) => render(quotation, true, earlier[i + 1]))}
          </>
        )}
      </div>
    </section>
  );
}

/**
 * What this quotation changes from the one before it for the same rooms (the
 * owner, 2026-12-08: "we can't tell the difference with the quotes"): dates,
 * rooms, total, rates or terms — in a few words, or null when nothing shows.
 */
function changesFrom(quotation: Quotation, before: Quotation | undefined) {
  if (!before) return null;
  const said: string[] = [];
  const range = (q: Quotation) => (q.from && q.to ? formatRange(q.from, q.to) : "");
  if (range(quotation) !== range(before)) said.push(`dates (were ${range(before) || "none"})`);
  if ((quotation.rooms ?? 0) !== (before.rooms ?? 0)) said.push(`rooms (were ${before.rooms ?? "not said"})`);
  const rates = (q: Quotation) => q.lines.map((line) => `${line.category.id}:${line.rateCents}`).sort().join();
  if (rates(quotation) !== rates(before) || quotation.currency !== before.currency) said.push("rates");
  if (quotation.payableCents !== before.payableCents || quotation.currency !== before.currency) {
    said.push(`total (was ${formatMoney(before.payableCents, before.currency)})`);
  }
  const payments = (q: Quotation) =>
    JSON.stringify([q.paymentTerms ?? "", q.payments.map((p) => [p.onSignature, p.dueOn && dayKey(p.dueOn), p.percentBasisPoints, p.plusTaxes])]);
  if (payments(quotation) !== payments(before)) said.push("payment terms");
  const cancellations = (q: Quotation) =>
    JSON.stringify([q.cancellationTerms ?? "", q.cancellations.map((c) => [c.kind, c.cutoffOn && dayKey(c.cutoffOn), c.percentBasisPoints, c.rooms, c.roomType])]);
  if (cancellations(quotation) !== cancellations(before)) said.push("cancellation terms");
  return said.length ? `Changed from the version before: ${said.join(", ")}` : "Same dates, rates and terms as the version before";
}

/** Where a quotation stands, in a word a rep reads at a glance. */
function standing(quotation: Quotation): { label: string; style: string } {
  if (quotation.status === "ACCEPTED") return { label: "Accepted", style: "bg-[#e3f8ee] text-[#0a7a47]" };
  if (quotation.status === "DECLINED") return { label: "Declined", style: "bg-ink-50 text-ink-500" };
  if (quotation.validUntil && dayKey(quotation.validUntil) < dayKey(new Date())) {
    return { label: `Expired ${formatDate(quotation.validUntil)}`, style: "bg-[#fdecef] text-[#b4234a]" };
  }
  return {
    label: quotation.validUntil ? `Open until ${formatDate(quotation.validUntil)}` : "Open",
    style: "bg-[#e6f0fb] text-[#1d5fa8]",
  };
}

/**
 * The terms a quotation offers, leaving out what it does not say (Ami,
 * 2026-11-25: "too many words and difficult to pick up the information"):
 * `key` is one short line each — payments, cancellation, what the rate
 * includes, what is added on top; `more` is the hotel's terms in full, shown
 * on a click.
 */
function quotationTerms(quotation: Quotation): { key: [string, string][]; more: [string, string][] } {
  const present = (rows: [string, string | null][]) => rows.filter(([, value]) => value?.trim()) as [string, string][];
  return {
    key: present([
      [
        "Payments",
        quotation.payments
          .map((payment) => `${percent(payment.percentBasisPoints)}${payment.plusTaxes ? " + all taxes" : ""} ${payment.onSignature ? "on signature" : `on ${formatDate(payment.dueOn!)}`}`)
          .join(" · ") || null,
      ],
      [
        "Cancellation",
        quotation.cancellations
          .map((cut) => cutSummary({ ...cut, remarks: null }))
          .filter(Boolean)
          .join(" · ") || null,
      ],
      ["Rate includes", describeRateIncludes(quotation.rateIncludes, quotation.rateIncludesOther, quotation.cleaning, quotation.cleaningOther)],
      [
        quotation.taxesIncluded ? "Taxes" : "Added on top",
        quotation.taxesIncluded
          ? "Included in the rate"
          : quotation.taxes.map((tax) => `${taxName(tax)} ${tax.basisPoints !== null ? percent(tax.basisPoints) : `${formatMoney(tax.amountCents!, quotation.currency)} per room per night`}`).join(" · ") || null,
      ],
    ]),
    more: present([
      ["Payment terms", quotation.paymentTerms],
      [
        "Cancellation terms",
        [quotation.cancellationTerms, ...quotation.cancellations.filter((cut) => cut.cutoffOn && cut.remarks?.trim()).map((cut) => cut.remarks!.trim())]
          .filter((text) => text?.trim())
          .join("\n") || null,
      ],
      ["Other taxes", quotation.otherTaxes],
      ["Notes", quotation.notes],
    ]),
  };
}

/** Short label/value rows. */
function TermRows({ rows, wide }: { rows: [string, string][]; wide?: boolean }) {
  return (
    <dl className="space-y-1.5 text-[13px] font-light">
      {rows.map(([label, value]) => (
        <div key={label} className="flex gap-3">
          <dt className={`text-ink-500 shrink-0 ${wide ? "w-36" : "w-28"}`}>{label}</dt>
          <dd className="text-ink-900 min-w-0 whitespace-pre-line">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "King, Queen and Suite" — the room types a quotation covers, each once. */
function roomTypesOf(quotation: Quotation) {
  const names = [...new Set(quotation.lines.map((line) => line.category.name))];
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function QuotationCard({
  quotation,
  eventId,
  startOpen,
  earlier,
  changes,
  onEdit,
}: {
  quotation: Quotation;
  eventId: string;
  /** A lone quotation shows in full; several start as one line each. */
  startOpen: boolean;
  /** Replaced by a later quotation for the same rooms: shown quieter. */
  earlier?: boolean;
  /** What it changes from the version before it, if there is one. */
  changes?: string | null;
  onEdit: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const router = useRouter();
  const utils = api.useUtils();
  const refresh = () => {
    void utils.quotation.invalidate();
    void utils.scouting.listForEvent.invalidate();
    void utils.finance.invalidate();
  };
  const setStatus = api.quotation.setStatus.useMutation({ onSuccess: refresh });
  const remove = api.quotation.remove.useMutation({ onSuccess: refresh });
  const makeContract = api.quotation.makeContract.useMutation({
    onSuccess: (contract) => {
      refresh();
      router.push(contractHref(contract.eventId, contract.id));
    },
  });
  const buyRooms = api.quotation.buyRooms.useMutation({
    onSuccess: () => {
      refresh();
      void utils.inventory.invalidate();
    },
  });
  // Room types loaded short of what the hotel quoted (doc §3.10): asked once, updated in one click.
  const raise = api.quotation.raiseRoomTypes.useMutation({
    onSuccess: () => {
      refresh();
      void utils.property.invalidate();
      void utils.inventory.invalidate();
    },
  });
  const short = quotation.shortfall;
  const shortWords = short.map((room) => `${room.name} ${room.has} → ${room.quoted}`).join(", ");
  const error = setStatus.error ?? remove.error ?? makeContract.error ?? buyRooms.error ?? raise.error;
  const terms = quotationTerms(quotation);
  const [full, setFull] = useState(false);
  // What is added on top of each night, if anything (Ami: "not sure if it's added to the per night rate").
  const extra = quotation.taxCents > 0;
  // Charged by the night, by the day (a meeting room), or both on one quote (doc §3.10).
  const perWord = unitHeading(quotation);
  // A short heading, so the all-in column stays in view: "+ 12%", else "+ fees".
  const percents = quotation.taxes.every((tax) => tax.basisPoints !== null);
  const extraName = percents ? quotation.taxes.map((tax) => percent(tax.basisPoints!)).join(" + ") : extrasLabel(quotation.taxes).split(" ").length > 2 ? "taxes, fees" : extrasLabel(quotation.taxes).toLowerCase();
  const extraWhat =
    quotation.taxes.length === 1
      ? `${taxName(quotation.taxes[0]!)}${quotation.taxes[0]!.basisPoints !== null ? ` (${percent(quotation.taxes[0]!.basisPoints)})` : ""}`
      : `${ExtrasLabel(quotation.taxes)} (${quotation.taxes.map((tax) => (tax.basisPoints !== null ? `${taxName(tax)} ${percent(tax.basisPoints)}` : taxName(tax))).join(", ")})`;

  return (
    <div
      className={`rounded-lg border ${
        earlier ? "border-ink-200 bg-white" : "border-brand-200 bg-brand-50/60"
      } ${quotation.status === "DECLINED" || earlier ? "opacity-70" : ""}`}
    >
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="hover:bg-brand-50 flex w-full items-start justify-between gap-3 rounded-lg p-3 text-left"
      >
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <svg
            viewBox="0 0 16 16"
            fill="none"
            className={`text-brand-700 mt-1 h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
            aria-hidden
          >
            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className="min-w-0">
          {/* What it is for first — dates and rooms — then where it stands and who asked (the owner, 2026-12-08). */}
          <p className="text-ink-900 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] font-medium">
            <span>
              {/* A quote for parking alone says spaces, not rooms (doc §3.9, 2026-12-10). */}
              {spaces(
                quotation.lines.length > 0 && quotation.lines.every((line) => line.category.kind === "PARKING"),
                [
                  quotation.from && quotation.to ? formatRange(quotation.from, quotation.to) : null,
                  quotation.rooms ? `${quotation.rooms} ${quotation.rooms === 1 ? "room" : "rooms"}` : null,
                  quantityText(quotation.roomNights, quotation.roomDays),
                ]
                  .filter(Boolean)
                  .join(" · "),
              )}
            </span>
            {earlier && <span className="bg-ink-50 text-ink-500 rounded-full px-2 py-0.5 text-[11px] font-medium">Earlier version</span>}
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${standing(quotation).style}`}>{standing(quotation).label}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${quotation.salesRequest ? "bg-brand-100 text-brand-800" : "bg-ink-50 text-ink-500"}`}
              title={quotation.salesRequest ? "Asked of the hotel for this client's request" : "Asked of the hotel for the event, not for one client — the clients on these rooms are named above"}
            >
              {quotation.salesRequest ? `Asked for ${quotation.salesRequest.client.name}` : "Asked for the event"}
            </span>
          </p>
          <p className="text-ink-500 mt-0.5 text-xs font-light">
            {[`“${quotation.name}”`, quotation.receivedOn ? `received ${formatDate(quotation.receivedOn)}` : null].filter(Boolean).join(" · ")}
          </p>
          {changes && <p className="text-brand-800 mt-1 text-xs font-medium">{changes}</p>}
          </div>
        </div>
        <p className="text-ink-900 shrink-0 text-right text-[15px] font-semibold whitespace-nowrap">
          {formatMoney(quotation.payableCents, quotation.currency)}
          {quotation.taxCents > 0 && (
            <span className="text-ink-500 block text-xs font-light">
              {formatMoney(quotation.totalCents, quotation.currency)} + {formatMoney(quotation.taxCents, quotation.currency)} {extrasLabel(quotation.taxes)}
            </span>
          )}
          <InUsd cents={quotation.payableCents} currency={quotation.currency} />
        </p>
      </button>

      {open && (
      <div className="px-3 pb-3">
      <div className="border-ink-200/60 overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-left">
          <thead className="bg-ink-50/60">
            <tr>
              <th className={th}>Room type</th>
              <th className={th}>Dates and rooms</th>
              {extra ? (
                <>
                  <th className={`${th} text-right`}>Rate</th>
                  <th className={`${th} text-right`}>+ {extraName}</th>
                  <th className={`${th} text-ink-900 bg-brand-50 text-right`}>All-in{perWord ? ` / ${perWord}` : ""}</th>
                </>
              ) : (
                <th className={`${th} text-ink-900 bg-brand-50 text-right`}>{perWord ? `Per ${perWord}` : "Rate"}</th>
              )}
              <th className={`${th} text-right`}>Total</th>
            </tr>
          </thead>
          <tbody>
            {quotation.lines.map((line) => (
              <tr key={line.id}>
                <td className={`${td} text-ink-900 min-w-24`}>
                  {line.category.name}
                  {line.occupancy && <span className="text-ink-500 block text-xs whitespace-nowrap">{line.occupancy} per room</span>}
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  {formatRange(line.checkIn, line.checkOut)}
                  <span className="text-ink-500 block text-xs">
                    {spaces(line.category.kind === "PARKING", `${line.rooms} ${line.rooms === 1 ? "room" : "rooms"}`)} × {line.nights} {unitWord(line.per, line.nights)}
                  </span>
                </td>
                {extra && (
                  <>
                    <td className={`${td} text-right whitespace-nowrap`}>{formatMoney(line.rateCents, quotation.currency)}</td>
                    <td className={`${td} text-right whitespace-nowrap`}>{formatMoney(line.taxPerNightCents, quotation.currency)}</td>
                  </>
                )}
                <td className={`${td} bg-brand-50/60 text-right whitespace-nowrap`}>
                  <span className="text-ink-900 text-[14px] font-semibold">{formatMoney(line.rateCents + line.taxPerNightCents, quotation.currency)}</span>
                  <InUsd cents={line.rateCents + line.taxPerNightCents} currency={quotation.currency} />
                  {!perWord && <span className="text-ink-500 block text-xs">per {unitWord(line.per, 1)}</span>}
                </td>
                <td className={`${td} text-right whitespace-nowrap`}>
                  {formatMoney(line.totalCents + line.taxCents, quotation.currency)}
                  <span className="text-ink-500 block text-xs">
                    {line.roomNights} {spaces(line.category.kind === "PARKING", line.per === "DAY" ? "room-days" : "room-nights")}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-ink-500 mt-1.5 text-xs font-light">
        {extra
          ? `${extraWhat} is added on top of the rate — the all-in price per ${perWord ?? "night or day"} and the totals include it.`
          : quotation.taxesIncluded
            ? "Taxes are included in the rate."
            : "Nothing is added on top of the rate."}
      </p>

      {terms.key.length > 0 && (
        <div className="mt-3">
          <TermRows rows={terms.key} />
        </div>
      )}
      {terms.more.length > 0 && (
        <div className="mt-2">
          <button type="button" onClick={() => setFull(!full)} aria-expanded={full} className="text-brand-700 text-xs font-medium hover:underline">
            {full ? "▾ Hide the full terms and notes" : "▸ Full terms and notes"}
          </button>
          {full && (
            <div className="border-ink-200/60 mt-2 rounded-lg border bg-white p-3">
              <TermRows rows={terms.more} wide />
            </div>
          )}
        </div>
      )}

      {short.length > 0 && quotation.status !== "DECLINED" && (
        <div className="mt-3 rounded-lg bg-[#fff4e0] px-3 py-2.5 text-[13px] font-light text-[#8a5a00]">
          <p>
            This quote has more rooms than the hotel&rsquo;s room types on the system:{" "}
            {short.map((room, index) => (
              <span key={room.categoryId}>
                {index > 0 && "; "}
                <strong className="font-medium">{room.name}</strong> has {room.has}, the quote asks for {room.quoted}
              </span>
            ))}
            .
          </p>
          <button type="button" disabled={raise.isPending} onClick={() => raise.mutate({ id: quotation.id })} className="mt-1.5 font-medium underline">
            {raise.isPending ? "Updating…" : short.length === 1 ? "Update the room type to match the quote" : "Update the room types to match the quote"}
          </button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        {quotation.documentUrl && (
          <a href={quotation.documentUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
            Open the quotation ↗
          </a>
        )}
        <button type="button" onClick={onEdit} className="text-brand-700 hover:underline">
          Edit
        </button>
        {quotation.contract ? (
          <>
            <Link href={contractHref(quotation.contract.eventId, quotation.contract.id)} className="text-brand-700 font-medium hover:underline">
              Open its contract →
            </Link>
            {/* Accepted is bought (doc §3.10): for a quote accepted before that, or tied to a contract made by hand. Doing it twice buys nothing more. */}
            {buyRooms.data ? (
              <span className="text-[#0a7a47]">
                {buyRooms.data.bought ? `✓ ${buyRooms.data.bought} room-nights bought on the stock sheet` : "✓ Its rooms are already bought"}
              </span>
            ) : (
              <button
                type="button"
                disabled={buyRooms.isPending}
                onClick={() =>
                  (!short.length || window.confirm(`The room types will first be updated to match the quote: ${shortWords}. Go ahead?`)) &&
                  buyRooms.mutate({ id: quotation.id, raiseRoomTypes: short.length > 0 })
                }
                className="text-brand-700 font-medium hover:underline"
              >
                {buyRooms.isPending ? "Buying…" : "Buy its rooms on the stock sheet"}
              </button>
            )}
          </>
        ) : (
          <>
            {quotation.status !== "DECLINED" && (
              <button
                type="button"
                disabled={makeContract.isPending}
                onClick={() =>
                  window.confirm(
                    `Accept "${quotation.name}" and make it the supplier contract, worth ${formatMoney(quotation.payableCents, quotation.currency)}${quotation.taxCents > 0 ? ` with ${extrasLabel(quotation.taxes)}` : ""}?${
                      short.length ? `\n\nThe hotel's room types will be updated to match the quote first: ${shortWords}.` : ""
                    }`,
                  ) && makeContract.mutate({ id: quotation.id, raiseRoomTypes: short.length > 0 })
                }
                className="text-brand-700 font-medium hover:underline"
              >
                {makeContract.isPending ? "Making the contract…" : "Accept and make the contract"}
              </button>
            )}
            {quotation.status === "RECEIVED" ? (
              <button type="button" onClick={() => setStatus.mutate({ id: quotation.id, status: "DECLINED" })} className="text-ink-500 hover:underline">
                Decline
              </button>
            ) : (
              <button type="button" onClick={() => setStatus.mutate({ id: quotation.id, status: "RECEIVED" })} className="text-ink-500 hover:underline">
                Back to received
              </button>
            )}
            <button
              type="button"
              onClick={() => window.confirm(`Remove the quotation "${quotation.name}"?`) && remove.mutate({ id: quotation.id })}
              className="ml-auto text-[#c03654] hover:underline"
            >
              Remove
            </button>
          </>
        )}
      </div>
      {error && <FormError message={friendlyError(error)} />}
      </div>
      )}
    </div>
  );
}

/**
 * A hotel's quotations at a glance, in the Properties tab's quick view (doc
 * §3.9, the team 2026-11-17): for each, who it was for — a client, or a general
 * enquiry — and its lines by period, room type and rooms, which are what
 * matter most when several are held at once. The rest (rates include, taxes,
 * payment and cancellation terms, notes) opens on a click; editing stays on the
 * property's page.
 */
export function QuotationsGlance({ scoutingEntryId, propertyHref }: { scoutingEntryId: string; propertyHref: string }) {
  const quotations = api.quotation.forEntry.useQuery({ scoutingEntryId });
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (quotations.isLoading) return <p className="text-ink-500 text-sm font-light">Loading…</p>;
  const rows = quotations.data ?? [];
  if (rows.length === 0)
    return (
      <p className="text-ink-500 text-sm font-light">
        No quotation for this event yet.{" "}
        <Link href={propertyHref} className="text-brand-700 hover:underline">
          Add one on the property&apos;s page
        </Link>
        .
      </p>
    );
  return (
    <div className="space-y-3">
      {rows.map((quotation) => {
        const opened = open.has(quotation.id);
        const terms = quotationTerms(quotation);
        return (
          <div key={quotation.id} className={`border-ink-200/60 rounded-xl border bg-white p-4 ${quotation.status === "DECLINED" ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-ink-900 text-[14px] font-medium">
                {quotation.name}
                <span className={`ml-2 rounded-full px-2 py-0.5 align-middle text-[11px] font-medium ${statusStyles[quotation.status]}`}>
                  {quotationStatusLabels[quotation.status]}
                </span>
              </p>
              <span className={`text-xs font-medium ${quotation.salesRequest ? "text-brand-700" : "text-ink-500"}`}>
                {quotation.salesRequest ? `For ${quotation.salesRequest.client.name}` : "General enquiry"}
              </span>
            </div>
            <p className="text-ink-500 mt-0.5 text-xs font-light">
              {[
                quotation.receivedOn ? `Received ${formatDate(quotation.receivedOn)}` : null,
                quotation.validUntil ? `valid until ${formatDate(quotation.validUntil)}` : null,
                quotation.rooms ? `${quotation.rooms} rooms in all` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <table className="mt-2 w-full text-left">
              <thead>
                <tr>
                  <th className={`${th} pl-0`}>Period</th>
                  <th className={th}>Room type</th>
                  <th className={th}>Rooms</th>
                  <th className={`${th} pr-0 text-right`}>
                    {quotation.taxCents > 0 ? "All-in" : ""} {unitHeading(quotation) ? `per ${unitHeading(quotation)}` : quotation.taxCents > 0 ? "" : "Rate"}
                  </th>
                </tr>
              </thead>
              <tbody>
                {quotation.lines.map((line) => (
                  <tr key={line.id}>
                    <td className={`${td} pl-0 whitespace-nowrap`}>
                      {formatRange(line.checkIn, line.checkOut)}
                      <span className="text-ink-500 block text-xs">
                        {line.nights} {unitWord(line.per, line.nights)}
                      </span>
                    </td>
                    <td className={`${td} text-ink-900`}>{line.category.name}</td>
                    <td className={td}>{line.rooms}</td>
                    <td className={`${td} pr-0 text-right whitespace-nowrap`}>
                      <span className="text-ink-900 font-medium">{formatMoney(line.rateCents + line.taxPerNightCents, quotation.currency)}</span>
                      {line.taxPerNightCents > 0 && (
                        <span className="text-ink-500 block text-xs">
                          {formatMoney(line.rateCents, quotation.currency)} + {formatMoney(line.taxPerNightCents, quotation.currency)}
                        </span>
                      )}
                      <InUsd cents={line.rateCents + line.taxPerNightCents} currency={quotation.currency} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button
              type="button"
              onClick={() =>
                setOpen((current) => {
                  const next = new Set(current);
                  if (next.has(quotation.id)) next.delete(quotation.id);
                  else next.add(quotation.id);
                  return next;
                })
              }
              aria-expanded={opened}
              className="text-brand-700 mt-2 text-[13px] font-light hover:underline"
            >
              {opened ? "Fewer details" : "Terms, taxes and total"}
            </button>
            {opened && (
              <div className="mt-2 space-y-2">
                <p className="text-[13px] font-light">
                  <span className="text-ink-500">Total </span>
                  <span className="text-ink-900 font-medium">{formatMoney(quotation.payableCents, quotation.currency)}</span>
                  <span className="text-ink-500">
                    {" "}
                    · {quantityText(quotation.roomNights, quotation.roomDays)}
                    {quotation.taxCents > 0 && ` · incl. ${formatMoney(quotation.taxCents, quotation.currency)} ${extrasLabel(quotation.taxes)}`}
                  </span>
                  <InUsd cents={quotation.payableCents} currency={quotation.currency} className="text-ink-500 ml-1 text-xs font-light" />
                </p>
                {terms.key.length > 0 && <TermRows rows={terms.key} />}
                {terms.more.length > 0 && (
                  <details className="text-[13px]">
                    <summary className="text-brand-700 cursor-pointer text-xs font-medium">Full terms and notes</summary>
                    <div className="mt-2">
                      <TermRows rows={terms.more} wide />
                    </div>
                  </details>
                )}
                <div className="flex flex-wrap gap-x-4 text-xs">
                  {quotation.documentUrl && (
                    <a href={quotation.documentUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                      Open the quotation ↗
                    </a>
                  )}
                  <Link href={propertyHref} className="text-brand-700 hover:underline">
                    Edit or accept it on the property&apos;s page
                  </Link>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

type TaxDraft = { kind: TaxKind; label: string; how: "PERCENT" | "FIXED"; value: string };

/** A tax line as typed, read: a percentage in hundredths or an amount in cents — null when not a number. */
function readTax(tax: TaxDraft) {
  const value = Number(tax.value.replace(",", ".").replace("%", "").trim());
  if (!tax.value.trim() || !Number.isFinite(value) || value < 0) return null;
  return tax.how === "PERCENT" ? { basisPoints: Math.round(value * 100), amountCents: null } : { basisPoints: null, amountCents: Math.round(value * 100) };
}

/**
 * The taxes and fees on top of the rates (doc §3.10): a line each — what it is,
 * from the list, and a % of the rate or an amount per room per night. When the
 * rates include taxes, nothing is added and the lines are not asked for.
 */
function TaxesEditor({ taxes, setTaxes, currency, included }: { taxes: TaxDraft[]; setTaxes: (next: TaxDraft[]) => void; currency: string; included: boolean }) {
  const change = (index: number, patch: Partial<TaxDraft>) => setTaxes(taxes.map((tax, i) => (i === index ? { ...tax, ...patch } : tax)));
  return (
    <div>
      <Label>Taxes and fees on top of the rates</Label>
      {included ? (
        <p className="text-ink-500 text-xs font-light">The rates include taxes (ticked under Rates include), so nothing is added on top.</p>
      ) : (
        <>
          <p className="text-ink-500 mb-2 text-xs font-light">
            Rates are taken as before tax. Each tax is worked out on the rate and added to the total — a percentage is always of the rate itself, not of the rate
            plus another tax.
          </p>
          {taxes.length > 0 && (
            <div className="space-y-2">
              {taxes.map((tax, index) => (
                <div key={index} className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_8.5rem_5.5rem_auto] sm:items-center">
                  <Select value={tax.kind} onChange={(e) => change(index, { kind: e.target.value as TaxKind })} aria-label={`Tax ${index + 1}`} className="col-span-2 sm:col-span-1">
                    {taxKinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {taxKindLabels[kind]}
                      </option>
                    ))}
                  </Select>
                  <Input
                    value={tax.label}
                    onChange={(e) => change(index, { label: e.target.value })}
                    placeholder={tax.kind === "OTHER" ? "Its name — Taxa de turismo" : "Detail, optional"}
                    aria-label={`Tax ${index + 1} name`}
                    className="col-span-2 sm:col-span-1"
                  />
                  <Select value={tax.how} onChange={(e) => change(index, { how: e.target.value as TaxDraft["how"] })} aria-label={`Tax ${index + 1} kind of amount`}>
                    <option value="PERCENT">% of rate</option>
                    <option value="FIXED">{currency} / room / night</option>
                  </Select>
                  <Input
                    value={tax.value}
                    onChange={(e) => change(index, { value: e.target.value })}
                    inputMode="decimal"
                    placeholder={tax.how === "PERCENT" ? "5.00" : "12.50"}
                    aria-label={`Tax ${index + 1} ${tax.how === "PERCENT" ? "percentage" : "amount"}`}
                  />
                  <button type="button" onClick={() => setTaxes(taxes.filter((_, i) => i !== index))} className="text-xs text-[#c03654] hover:underline">
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => setTaxes([...taxes, { kind: taxes.length ? "OTHER" : "OCCUPANCY", label: "", how: "PERCENT", value: "" }])}
            className="text-brand-700 mt-2 text-xs font-medium hover:underline"
          >
            + Add a tax or fee
          </button>
        </>
      )}
    </div>
  );
}

type LineDraft = { categoryId: string; per: Per; checkIn: string; checkOut: string; rooms: string; rate: string; occupancy: string };

/** The unit for a quotation's headings: night, day, or none when it mixes both (doc §3.10). */
function unitHeading(quotation: { allDays: boolean; lines: { per: Per }[] }) {
  return quotation.allDays ? "day" : quotation.lines.some((line) => line.per === "DAY") ? null : "night";
}

/** How many nights, or days, a line's typed dates come to — a day line counts its last day too. */
function typedUnits(line: Pick<LineDraft, "per" | "checkIn" | "checkOut">) {
  if (!line.checkIn || !line.checkOut) return 0;
  const between = Math.round((Date.parse(line.checkOut) - Date.parse(line.checkIn)) / 86_400_000);
  return Math.max(0, line.per === "DAY" ? between + 1 : between);
}
function QuotationEditor({
  scoutingEntryId,
  categories,
  stay,
  quotation,
  forRequestId,
  onDone,
  eventId,
}: {
  scoutingEntryId: string;
  /** For the event's named periods, one click each for a line's dates (doc §3.10). */
  eventId?: string;
  categories: Category[];
  stay: { checkIn: string; checkOut: string };
  quotation?: Quotation;
  /** A new quotation's sales request, when it is made from that request's task. */
  forRequestId?: string | null;
  onDone: () => void;
}) {
  const utils = api.useUtils();
  const eventPeriods = api.event.periods.useQuery({ eventId: eventId ?? "" }, { enabled: Boolean(eventId) }).data ?? [];
  const [draft, setDraft] = useState({
    name: quotation?.name ?? "",
    receivedOn: quotation?.receivedOn ? dayKey(quotation.receivedOn) : "",
    validUntil: quotation?.validUntil ? dayKey(quotation.validUntil) : "",
    rooms: quotation?.rooms?.toString() ?? "",
    currency: quotation?.currency ?? "USD",
    paymentTerms: quotation?.paymentTerms ?? "",
    cancellationTerms: quotation?.cancellationTerms ?? "",
    rateIncludesOther: quotation?.rateIncludesOther ?? "",
    cleaningOther: quotation?.cleaningOther ?? "",
    otherTaxes: quotation?.otherTaxes ?? "",
    documentUrl: quotation?.documentUrl ?? "",
    notes: quotation?.notes ?? "",
  });
  // The taxes and fees on top, a line each, picked from the list (doc §3.10).
  const [taxes, setTaxes] = useState<TaxDraft[]>(
    quotation?.taxes.map((tax) => ({
      kind: tax.kind,
      label: tax.label ?? "",
      how: tax.basisPoints !== null ? "PERCENT" : "FIXED",
      value: tax.basisPoints !== null ? (tax.basisPoints / 100).toFixed(2) : ((tax.amountCents ?? 0) / 100).toFixed(2),
    })) ?? [],
  );
  const toUsd = useUsd();
  const [agreementOn, setAgreementOn] = useState<"HOTEL" | "WE_LODGE" | null>(quotation?.agreementOn ?? null);
  // Which client's request it was quoted for (doc §4.11) — for a new one, the request its open contact task is about.
  const requests = api.quotation.requestsFor.useQuery({ scoutingEntryId });
  // The hotel's room categories, as they are now — one can be added right here, from a line (doc §3.10).
  const context = api.quotation.formContext.useQuery({ scoutingEntryId });
  const cats = context.data?.property.categories ?? categories;
  const [addingFor, setAddingFor] = useState<number | null>(categories.length === 0 ? 0 : null);
  const [salesRequestId, setSalesRequestId] = useState<string | null>(quotation ? quotation.salesRequestId : (forRequestId ?? null));
  const [requestTouched, setRequestTouched] = useState(Boolean(quotation) || Boolean(forRequestId));
  const forRequest = requestTouched ? salesRequestId : (requests.data?.likely ?? null);
  // What the rates include, the same choice as on a room category (§3.9).
  const [includes, setIncludes] = useState<RateInclusion[]>(quotation?.rateIncludes ?? []);
  const [cleaningIncluded, setCleaningIncluded] = useState(quotation?.cleaning != null);
  const [cleaning, setCleaning] = useState<Cleaning | "">(quotation?.cleaning ?? "");
  const blankLine = (from?: LineDraft): LineDraft => ({
    categoryId: from?.categoryId ?? cats[0]?.id ?? "",
    per: from?.per ?? "NIGHT",
    checkIn: from?.checkOut ?? stay.checkIn,
    checkOut: stay.checkOut,
    rooms: from?.rooms ?? "",
    rate: "",
    occupancy: "",
  });
  const [lines, setLines] = useState<LineDraft[]>(
    quotation?.lines.map((line) => ({
      categoryId: line.categoryId,
      per: line.per,
      checkIn: dayKey(line.checkIn),
      checkOut: dayKey(line.checkOut),
      rooms: String(line.rooms),
      rate: (line.rateCents / 100).toFixed(2),
      occupancy: line.occupancy?.toString() ?? "",
    })) ?? [blankLine()],
  );
  // A new quotation starts from what is already on the hotel (the owner, 2026-11-06, doc §3.10): a line per
  // room category with rooms — its count, the event's dates, its people per room and its rate on this event —
  // and the rates' currency, inclusions and taxes. A quote that differs is the exception: change or remove lines.
  const [prefilled, setPrefilled] = useState(false);
  const [startedFromHotel, setStartedFromHotel] = useState(false);
  useEffect(() => {
    if (quotation || prefilled || !context.data) return;
    setPrefilled(true);
    // In the event's currency to start — BRL for the Women's World Cup (doc §2.3).
    const eventCurrency = context.data.event.currency;
    setDraft((current) => ({ ...current, currency: eventCurrency }));
    const withRooms = context.data.property.categories.filter((category) => category.unitCount > 0);
    if (withRooms.length === 0) return;
    // Only while the form is as it opened: nothing typed into the lines yet.
    const untouched = lines.length === 1 && !lines[0]!.rooms && !lines[0]!.rate;
    if (!untouched) return;
    setLines(
      withRooms.map((category) => {
        const rate = category.categoryContracts[0];
        return {
          categoryId: category.id,
          per: "NIGHT" as const,
          checkIn: stay.checkIn,
          checkOut: stay.checkOut,
          rooms: String(category.unitCount),
          rate: rate?.ratePerNightCents != null ? (rate.ratePerNightCents / 100).toFixed(2) : "",
          occupancy: category.capacity ? String(category.capacity) : "",
        };
      }),
    );
    const rates = withRooms.map((category) => category.categoryContracts[0]).filter((rate) => rate !== undefined);
    const priced = rates.find((rate) => rate.ratePerNightCents != null && rate.rateCurrency);
    const included = rates.find((rate) => rate.rateIncludes.length > 0 || rate.rateIncludesOther || rate.cleaning);
    const taxed = rates.find((rate) => rate.totBasisPoints != null || rate.otherTaxes);
    setDraft((current) => ({
      ...current,
      rooms: current.rooms || String(withRooms.reduce((sum, category) => sum + category.unitCount, 0)),
      currency: priced?.rateCurrency ?? eventCurrency,
      rateIncludesOther: current.rateIncludesOther || (included?.rateIncludesOther ?? ""),
      cleaningOther: current.cleaningOther || (included?.cleaningOther ?? ""),
      otherTaxes: current.otherTaxes || (taxed?.otherTaxes ?? ""),
    }));
    if (taxed?.totBasisPoints != null) {
      const bp = taxed.totBasisPoints;
      setTaxes((current) => (current.length ? current : [{ kind: "OCCUPANCY", label: "", how: "PERCENT", value: (bp / 100).toFixed(2) }]));
    }
    if (included) {
      setIncludes(included.rateIncludes);
      if (included.cleaning) {
        setCleaningIncluded(true);
        setCleaning(included.cleaning);
      }
    }
    setStartedFromHotel(true);
  }, [context.data, quotation, prefilled, lines, stay]);
  const [problem, setProblem] = useState<string | null>(null);
  // Payments and cancellation cut-offs, line by line (doc §3.10) — one to start, more when quoted.
  const [payments, setPayments] = useState<PaymentDraft[]>(
    quotation?.payments.length
      ? quotation.payments.map((payment) => ({ onSignature: payment.onSignature, dueOn: payment.dueOn ? dayKey(payment.dueOn) : "", percent: toPercent(payment.percentBasisPoints), plusTaxes: payment.plusTaxes }))
      : [{ onSignature: true, dueOn: "", percent: "" }],
  );
  const [cancellations, setCancellations] = useState<CancellationDraft[]>(
    quotation?.cancellations.length
      ? quotation.cancellations.map((cut) => toCancellationDraft(cut, dayKey))
      : [{ kind: "FEE", cutoffOn: "", percent: "", remarks: "" }],
  );
  const set = (key: keyof typeof draft) => (value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const setLine = (index: number, key: keyof LineDraft, value: string) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, [key]: value } : line)));
  const save = api.quotation.save.useMutation({
    onSuccess: () => {
      void utils.quotation.invalidate();
      void utils.scouting.listForEvent.invalidate();
      void utils.sales.sourcing.invalidate();
      // Its contact task may have moved to In progress (doc §4.11).
      void utils.task.invalidate();
      void utils.audit.invalidate();
      onDone();
    },
  });

  // What the lines come to, as they are typed: the rooms, and the taxes on top worked out as the hotel does (doc §3.10).
  const taxesIncluded = includes.includes("TAXES");
  const typedTaxes = taxesIncluded ? [] : taxes.map(readTax).filter((tax) => tax !== null);
  const sums = lines.reduce(
    (sum, line) => {
      const nights = typedUnits(line);
      const rate = Number(line.rate.replace(",", "."));
      if (!Number.isFinite(rate)) return sum;
      const rateCents = Math.round(rate * 100);
      const roomNights = nights * (Number(line.rooms) || 0);
      return { rooms: sum.rooms + roomNights * rateCents, taxes: sum.taxes + roomNights * taxesPerNight(rateCents, typedTaxes) };
    },
    { rooms: 0, taxes: 0 },
  );

  return (
    <form
      className="border-brand-300 space-y-4 rounded-lg border bg-white p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        if (!draft.name.trim()) return setProblem("Give the quotation a name — the group or scenario, like Austria House staff.");
        const parsed = [];
        for (const [i, line] of lines.entries()) {
          const rooms = Number(line.rooms);
          const rate = Number(line.rate.replace(",", "."));
          if (!line.categoryId) return setProblem(`Line ${i + 1}: choose the room category.`);
          if (line.per === "DAY" ? !line.checkIn || !line.checkOut || line.checkOut < line.checkIn : !line.checkIn || !line.checkOut || line.checkOut <= line.checkIn)
            return setProblem(line.per === "DAY" ? `Line ${i + 1}: give the first day and the last day, on or after it.` : `Line ${i + 1}: give a check-in and a check-out after it.`);
          if (!Number.isInteger(rooms) || rooms < 1) return setProblem(`Line ${i + 1}: say how many rooms, like 20.`);
          if (!line.rate.trim() || !Number.isFinite(rate) || rate < 0) return setProblem(`Line ${i + 1}: give the rate per ${line.per === "DAY" ? "day" : "night"}, like 315.`);
          const occupancy = line.occupancy.trim() ? Number(line.occupancy) : null;
          if (occupancy !== null && (!Number.isInteger(occupancy) || occupancy < 1)) return setProblem(`Line ${i + 1}: people per room should be a whole number.`);
          parsed.push({ categoryId: line.categoryId, per: line.per, checkIn: line.checkIn, checkOut: line.checkOut, rooms, rateCents: Math.round(rate * 100), occupancy });
        }
        const rooms = draft.rooms.trim() ? Number(draft.rooms) : null;
        if (rooms !== null && (!Number.isInteger(rooms) || rooms < 0)) return setProblem("Rooms should be a whole number, like 40.");
        if (cleaningIncluded && !cleaning) return setProblem("Say how often the rooms are cleaned, or untick cleaning.");
        const taxesOut = [];
        for (const [i, tax] of (taxesIncluded ? [] : taxes).entries()) {
          const read = readTax(tax);
          const name = tax.kind === "OTHER" ? tax.label.trim() || `Tax ${i + 1}` : taxKindLabels[tax.kind];
          if (tax.kind === "OTHER" && !tax.label.trim()) return setProblem(`Tax ${i + 1}: name the tax, or choose it from the list.`);
          if (!read) return setProblem(tax.how === "PERCENT" ? `${name}: give the percentage, like 5.` : `${name}: give the amount per room per night, like 12.50.`);
          if (read.basisPoints !== null && read.basisPoints > 10_000) return setProblem(`${name}: a percentage is at most 100.`);
          taxesOut.push({ kind: tax.kind, label: tax.label, ...read });
        }
        const terms = checkTerms(payments, cancellations, "OTHER");
        if (typeof terms === "string") return setProblem(terms);
        const { payments: paymentsOut, cancellations: cancellationsOut } = terms;
        const fields = draft;
        save.mutate({
          scoutingEntryId,
          id: quotation?.id,
          quotation: {
            ...fields,
            rooms,
            rateIncludes: includes,
            cleaning: cleaningIncluded && cleaning ? cleaning : null,
            taxes: taxesOut,
            salesRequestId: forRequest,
            agreementOn,
            lines: parsed,
            payments: paymentsOut,
            cancellations: cancellationsOut,
          },
        });
      }}
    >
      <Field label="For which sales request — search by client, or leave it general">
        <Combobox
          value={forRequest ?? ""}
          onChange={(value) => {
            setRequestTouched(true);
            setSalesRequestId(value || null);
          }}
          placeholder="None — a general quote for the event"
          options={[
            ...(requests.data?.requests ?? []).map((request) => ({ id: request.id, label: request.name, detail: request.description?.slice(0, 60) ?? null })),
            ...(quotation?.salesRequest && !requests.data?.requests.some((request) => request.id === quotation.salesRequest!.id)
              ? [{ id: quotation.salesRequest.id, label: quotation.salesRequest.client.name }]
              : []),
          ]}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9.5rem_9.5rem_5.5rem]">
        <Field label="Name — the group or scenario">
          <Input value={draft.name} onChange={(e) => set("name")(e.target.value)} placeholder="Austria House staff" autoFocus />
        </Field>
        <Field label="Received on">
          <Input type="date" value={draft.receivedOn} onChange={(e) => set("receivedOn")(e.target.value)} />
        </Field>
        <Field label="Valid until">
          <Input type="date" value={draft.validUntil} onChange={(e) => set("validUntil")(e.target.value)} />
        </Field>
        <Field label="Rooms">
          <Input value={draft.rooms} onChange={(e) => set("rooms")(e.target.value)} inputMode="numeric" placeholder="40" />
        </Field>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-3">
          <span className="text-ink-700 text-[13px] font-medium">Rooms and rates — a line per room category and period</span>
          <div className="w-24">
            <Select value={draft.currency} onChange={(e) => set("currency")(e.target.value)} aria-label="Currency" className="py-1 text-xs">
              {currencyOptions(draft.currency).map((code) => (
                <option key={code}>{code}</option>
              ))}
            </Select>
          </div>
        </div>
        {startedFromHotel && (
          <p className="text-ink-500 mb-2 text-xs font-light">
            Started from the hotel&rsquo;s room categories — their rooms, the event&rsquo;s dates and the rates on this event where set. Change what the hotel quoted
            differently, and remove the lines it did not quote.
          </p>
        )}
        <div className="space-y-2">
          {lines.map((line, index) => (
            <div key={index} className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_8.75rem_8.75rem_4.5rem_5.5rem_4.5rem_auto] sm:items-end">
              <label className="col-span-2 min-w-0 sm:col-span-1">
                <span className="text-ink-500 mb-1 block text-[11px]">Room category</span>
                <Select
                  value={line.categoryId}
                  onChange={(e) => (e.target.value === NEW_CATEGORY ? setAddingFor(index) : setLine(index, "categoryId", e.target.value))}
                  aria-label={`Line ${index + 1} category`}
                >
                  {!line.categoryId && <option value="">Add a room category →</option>}
                  {cats.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                  <option value={NEW_CATEGORY}>+ New room category…</option>
                </Select>
              </label>
              <label className="min-w-0">
                <span className="text-ink-500 mb-1 block text-[11px]">{line.per === "DAY" ? "First day" : "Check-in"}</span>
                <Input type="date" value={line.checkIn} onChange={(e) => setLine(index, "checkIn", e.target.value)} aria-label={`Line ${index + 1} check-in`} className="px-2" />
              </label>
              <label className="min-w-0">
                <span className="text-ink-500 mb-1 block text-[11px] whitespace-nowrap">
                  {line.per === "DAY" ? "Last day" : "Check-out"}
                  {typedUnits(line) > 0 && ` · ${typedUnits(line)} ${unitWord(line.per, typedUnits(line))}`}
                </span>
                <Input type="date" value={line.checkOut} onChange={(e) => setLine(index, "checkOut", e.target.value)} aria-label={`Line ${index + 1} check-out`} className="px-2" />
              </label>
              <label className="min-w-0">
                <span className="text-ink-500 mb-1 block text-[11px]">Rooms</span>
                <Input value={line.rooms} onChange={(e) => setLine(index, "rooms", e.target.value)} inputMode="numeric" placeholder="20" aria-label={`Line ${index + 1} rooms`} className="px-2" />
              </label>
              <div className="min-w-0">
                {/* Charged by the night, or by the day — a meeting room (doc §3.10). */}
                <select
                  value={line.per}
                  onChange={(e) => setLine(index, "per", e.target.value)}
                  aria-label={`Line ${index + 1} charged per night or per day`}
                  className="text-brand-700 mb-1 block cursor-pointer bg-transparent text-[11px] font-medium outline-none"
                >
                  <option value="NIGHT">Per night ▾</option>
                  <option value="DAY">Per day ▾</option>
                </select>
                <Input value={line.rate} onChange={(e) => setLine(index, "rate", e.target.value)} inputMode="decimal" placeholder="315.00" aria-label={`Line ${index + 1} rate`} className="px-2" />
              </div>
              <label className="min-w-0">
                <span className="text-ink-500 mb-1 block text-[11px]">People/room</span>
                <Input value={line.occupancy} onChange={(e) => setLine(index, "occupancy", e.target.value)} inputMode="numeric" placeholder="2" aria-label={`Line ${index + 1} people per room`} className="px-2" />
              </label>
              <span className="flex gap-2 pb-2 text-xs">
                {lines.length > 1 && (
                  <button type="button" onClick={() => setLines((current) => current.filter((_, i) => i !== index))} className="text-[#c03654] hover:underline">
                    Remove
                  </button>
                )}
              </span>
              {eventPeriods.length > 0 && (
                <div className="col-span-2 sm:col-span-7 sm:-mt-1">
                  <PeriodChips
                    periods={eventPeriods}
                    checkIn={line.checkIn}
                    checkOut={line.checkOut}
                    onPick={(checkIn, checkOut) => setLines((current) => current.map((row, i) => (i === index ? { ...row, checkIn, checkOut } : row)))}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
        {addingFor !== null && context.data && (
          <NewCategory
            propertyId={context.data.property.id}
            propertyName={context.data.property.name}
            first={cats.length === 0}
            onCancel={cats.length ? () => setAddingFor(null) : undefined}
            onAdded={(id) => {
              const index = addingFor;
              setAddingFor(null);
              void context.refetch();
              setLines((current) => current.map((line, i) => (i === index || !line.categoryId ? { ...line, categoryId: id } : line)));
            }}
          />
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <button type="button" onClick={() => setLines((current) => [...current, blankLine(current.at(-1))])} className="text-brand-700 font-medium hover:underline">
            + Add a line — another room category, or a pre or post period
          </button>
          <span className="text-ink-700">
            {sums.taxes > 0 ? (
              <>
                Rooms {formatMoney(sums.rooms, draft.currency)} + taxes {formatMoney(sums.taxes, draft.currency)} ={" "}
                <strong className="font-semibold">{formatMoney(sums.rooms + sums.taxes, draft.currency)}</strong>
              </>
            ) : (
              <>
                Comes to <strong className="font-semibold">{formatMoney(sums.rooms, draft.currency)}</strong>
              </>
            )}
            {toUsd(sums.rooms + sums.taxes, draft.currency) !== null && (
              <span className="text-ink-500 ml-1">≈ {formatMoney(toUsd(sums.rooms + sums.taxes, draft.currency)!, "USD")}</span>
            )}
          </span>
        </div>
      </div>

      <div className="space-y-4">
        <TermsEditor
          payments={payments}
          setPayments={setPayments}
          cancellations={cancellations}
          setCancellations={setCancellations}
          taxes
          roomTypes={lines.map((line) => cats.find((category) => category.id === line.categoryId)?.name ?? "").filter(Boolean)}
        />
        <label className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-ink-700 font-medium">The contract will be on</span>
          <Select value={agreementOn ?? ""} onChange={(e) => setAgreementOn((e.target.value || null) as "HOTEL" | "WE_LODGE" | null)} className="w-52" aria-label="Whose agreement">
            <option value="">Not known yet — ask them</option>
            <option value="HOTEL">Their agreement</option>
            <option value="WE_LODGE">Our agreement</option>
          </Select>
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Other payment terms, in words — optional">
          <Textarea rows={2} value={draft.paymentTerms} onChange={(e) => set("paymentTerms")(e.target.value)} placeholder="Deposit by bank transfer only…" />
        </Field>
        <Field label="Other cancellation terms, in words — optional">
          <Textarea rows={2} value={draft.cancellationTerms} onChange={(e) => set("cancellationTerms")(e.target.value)} placeholder="Name changes free until 14 days before arrival…" />
        </Field>
        {/* Not a Field: a label around the list would tick the first item
            on any click inside it. */}
        <div>
          <Label>Rates include</Label>
          <RateIncludesPicker
            value={includes}
            onChange={setIncludes}
            other={draft.rateIncludesOther}
            onOtherChange={set("rateIncludesOther")}
            cleaningIncluded={cleaningIncluded}
            onCleaningIncludedChange={setCleaningIncluded}
            cleaning={cleaning}
            onCleaningChange={setCleaning}
            cleaningOther={draft.cleaningOther}
            onCleaningOtherChange={set("cleaningOther")}
          />
        </div>
        <div className="sm:col-span-2">
          <TaxesEditor taxes={taxes} setTaxes={setTaxes} currency={draft.currency} included={taxesIncluded} />
        </div>
        <Field label="Anything else about the taxes, in words — optional">
          <Input value={draft.otherTaxes} onChange={(e) => set("otherTaxes")(e.target.value)} placeholder="TMD: 6.25 USD (ADR 200–300)" aria-label="Other applicable tax" />
        </Field>
        <Field label="The quotation — upload it, or paste a link">
          <FileField value={draft.documentUrl} onChange={set("documentUrl")} label="The quotation" />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea rows={2} value={draft.notes} onChange={(e) => set("notes")(e.target.value)} />
        </Field>
      </div>

      <FormError message={problem ?? (save.error ? friendlyError(save.error) : null)} />
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : quotation ? "Save" : "Add quotation"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Register a hotel's quotation from elsewhere — its contact task (doc §4.11) —
 * in a popup, so the task stays where it is. It is saved on the property's
 * Quotations tab for the event, like one added there.
 */
export function QuotationPopup({ scoutingEntryId, forRequestId, onClose }: { scoutingEntryId: string; forRequestId: string | null; onClose: () => void }) {
  const context = api.quotation.formContext.useQuery({ scoutingEntryId });
  const c = context.data;
  return (
    <Popup title={c ? `Their quote — ${c.property.name}` : "Their quote"} subtitle={c ? `For ${c.event.name}. Saved on the property's Quotations tab.` : undefined} size="large" onClose={onClose}>
      {!c ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : (
        <QuotationEditor
          scoutingEntryId={scoutingEntryId}
          categories={c.property.categories}
          eventId={c.event.id}
          stay={{ checkIn: dayKey(c.event.startDate), checkOut: dayKey(c.event.endDate) }}
          forRequestId={forRequestId}
          onDone={onClose}
        />
      )}
    </Popup>
  );
}

const NEW_CATEGORY = "__new__";

/**
 * A room category added from the quotation form (doc §3.10): a hotel's quote
 * often comes before its room categories are on the property. Name, how many
 * rooms, how many they sleep — the rest on the property's page later.
 */
function NewCategory({
  propertyId,
  propertyName,
  first,
  onAdded,
  onCancel,
}: {
  propertyId: string;
  propertyName: string;
  first: boolean;
  onAdded: (id: string) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState("");
  const [rooms, setRooms] = useState("");
  const [sleeps, setSleeps] = useState("2");
  const save = api.property.saveCategory.useMutation({ onSuccess: (category) => onAdded(category.id) });
  const add = () => {
    if (!name.trim()) return;
    save.mutate({ propertyId, category: { name: name.trim(), unitCount: Math.max(0, Math.round(Number(rooms) || 0)), capacity: Math.max(1, Math.round(Number(sleeps) || 2)) } });
  };
  return (
    <div className="bg-brand-50/60 border-brand-200 mt-2 rounded-lg border p-3">
      <p className="text-ink-900 text-[13px] font-medium">{first ? `${propertyName} has no room categories yet — add the one quoted` : "New room category"}</p>
      <p className="text-ink-500 mb-2 text-xs font-light">Saved on the property, where its beds, size and the rest can be filled in later.</p>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_auto] sm:items-end">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Standard King" autoFocus onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} />
        </Field>
        <Field label="Rooms it has">
          <Input value={rooms} onChange={(e) => setRooms(e.target.value)} inputMode="numeric" placeholder="40" />
        </Field>
        <Field label="Sleeps">
          <Input value={sleeps} onChange={(e) => setSleeps(e.target.value)} inputMode="numeric" />
        </Field>
        <span className="flex items-center gap-3 pb-1">
          <Button type="button" disabled={save.isPending || !name.trim()} onClick={add}>
            {save.isPending ? "Adding…" : "Add"}
          </Button>
          {onCancel && (
            <button type="button" onClick={onCancel} className="text-ink-500 text-xs hover:underline">
              Cancel
            </button>
          )}
        </span>
      </div>
      {save.error && <p className="mt-1 text-xs text-[#c03654]">{friendlyError(save.error)}</p>}
    </div>
  );
}

/**
 * The quotations hotels sent for a client's request (doc §4.11) — a card on
 * its sourcing task and on its page: which hotel, for what, at what rate,
 * each opening on the hotel's Quotations tab.
 */
export function QuotesReceived({ salesRequestId }: { salesRequestId: string }) {
  const quotes = api.quotation.forRequest.useQuery({ salesRequestId });
  const list = quotes.data ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const opened = list.find((quote) => quote.id === open) ?? null;
  return (
    <div className="border-ink-200/60 rounded-xl border bg-white p-5">
      <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Quotes received{list.length ? ` (${list.length})` : ""}</h2>
      {list.length === 0 ? (
        <p className="text-ink-500 text-[13px] font-light">{quotes.isLoading ? "…" : "None yet. A hotel's quote registered for this request shows here."}</p>
      ) : (
        <ul className="space-y-2">
          {list.map((quote) => (
            <li key={quote.id}>
              <button
                type="button"
                onClick={() => setOpen(quote.id)}
                className={`border-brand-200 bg-brand-50/50 hover:border-brand-400 block w-full rounded-lg border px-3 py-2.5 text-left text-[13px] transition-colors ${quote.status === "DECLINED" ? "opacity-60" : ""}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-ink-900 min-w-0 truncate font-medium">{quote.property.name}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${statusStyles[quote.status]}`}>{quotationStatusLabels[quote.status]}</span>
                </span>
                <span className="text-ink-500 block truncate text-xs font-light">{quote.name}</span>
                <span className="text-ink-700 mt-1 block text-xs">
                  {[
                    quote.from && quote.to ? formatRange(quote.from, quote.to) : null,
                    quote.rooms ? `${quote.rooms} rooms` : quantityText(quote.roomNights, quote.roomDays),
                    quote.lowestRateCents !== null ? `from ${formatMoney(quote.lowestRateCents, quote.currency)} a ${quote.allDays ? "day" : "night"}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="text-ink-900 mt-0.5 block text-[13px] font-semibold">{formatMoney(quote.payableCents, quote.currency)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {opened && <QuotePopup quote={opened} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** One quotation in full, over the page (doc §4.11): its lines and terms, changed or accepted right there. */
function QuotePopup({ quote, onClose }: { quote: RouterOutputs["quotation"]["forRequest"][number]; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const context = api.quotation.formContext.useQuery({ scoutingEntryId: quote.scoutingEntryId });
  const c = context.data;
  return (
    <Popup
      title={`${quote.property.name} — ${quote.name}`}
      subtitle={
        <Link href={`/properties/${quote.property.id}?back=${encodeURIComponent(`/events/${quote.eventId}`)}#quotations`} className="text-brand-700 hover:underline">
          Open the hotel&apos;s page →
        </Link>
      }
      size="large"
      onClose={onClose}
    >
      {editing ? (
        c ? (
          <QuotationEditor
            scoutingEntryId={quote.scoutingEntryId}
            categories={c.property.categories}
            eventId={c.event.id}
            stay={{ checkIn: dayKey(c.event.startDate), checkOut: dayKey(c.event.endDate) }}
            quotation={quote}
            onDone={() => setEditing(false)}
          />
        ) : (
          <p className="text-ink-500 text-sm font-light">Loading…</p>
        )
      ) : (
        <QuotationCard quotation={quote} eventId={quote.eventId} startOpen onEdit={() => setEditing(true)} />
      )}
    </Popup>
  );
}
