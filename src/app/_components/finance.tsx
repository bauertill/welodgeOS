"use client";

import { keepPreviousData } from "@tanstack/react-query";
import type { CancellationKind, ContractParty, PaymentStatus } from "generated/prisma";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Manager } from "~/app/_components/client-list";
import { Combobox } from "~/app/_components/combobox";
import { Button, Field, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { Card, EmptyState } from "~/app/_components/ui";
import { daysUntil, dayKey } from "~/lib/dates";
import { formatDate, formatMoney } from "~/lib/format";
import {
  cancellationKindHints,
  cancellationKindLabels,
  cancellationKindOrder,
  isSettled,
  partyLabels,
  paymentStatusLabels,
  paymentStatusOrder,
  paymentStatusStyles,
  contractBack,
  contractHref,
  newContractHref,
  paymentAmount,
  paymentsAgainstTotal,
  percent,
  REMINDER_PRESETS,
  reminderWords,
  withTaxes,
} from "~/lib/finance";
import { api, type RouterOutputs } from "~/trpc/react";
import { CURRENCIES } from "~/lib/currency";
import { FileField } from "~/app/_components/file-field";
import { InvoicePopup } from "~/app/_components/invoice-popup";
import { ContractStock } from "~/app/_components/contract-stock";
import { SignedPdfCheck } from "~/app/_components/signed-pdf-check";
import { linkLabel } from "~/lib/file-link";

type FullContract = NonNullable<RouterOutputs["finance"]["contract"]>;
type Payment = FullContract["payments"][number];
type Cancellation = FullContract["cancellations"][number];

const th = "text-ink-500 border-ink-200/60 border-b px-3 py-2 text-[10px] font-medium tracking-wider whitespace-nowrap uppercase";
const td = "border-ink-200/40 border-b px-3 py-2.5 align-top text-[13px] font-light";

const money = (cents: number | null, currency: string | null) =>
  cents === null || !currency ? "—" : formatMoney(cents, currency);
const dayInput = (value: Date | null) => (value ? dayKey(value) : "");
/** "20" or "20.5" for a box, from hundredths of a percent. */
const shareInput = (basisPoints: number | null) => (basisPoints === null ? "" : String(basisPoints / 100));
const parseShare = (value: string) => {
  if (!value.trim()) return null;
  const n = Number(value.replace(",", ".").replace("%", ""));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : NaN;
};
const parseMoney = (value: string) => {
  if (!value.trim()) return null;
  const n = Number(value.replace(/[’'\s,]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
};

/** "In 5 days", "Today", "3 days overdue" — coloured once it matters. */
export function DueIn({ on, settled }: { on: Date; settled?: boolean }) {
  const days = daysUntil(on);
  if (settled) return <span className="text-ink-500 whitespace-nowrap">{formatDate(on)}</span>;
  const words = days === 0 ? "Today" : days > 0 ? `In ${days} day${days === 1 ? "" : "s"}` : `${-days} day${days === -1 ? "" : "s"} overdue`;
  const tone = days < 0 ? "font-medium text-[#c03654]" : days <= 7 ? "font-medium text-[#9a6512]" : "";
  return (
    <span className={`whitespace-nowrap ${tone}`}>
      <span className={`text-sm font-semibold ${tone ? "" : "text-ink-900"}`}>{formatDate(on)}</span>
      <span className={`block text-xs font-light ${days > 7 ? "text-ink-500" : ""}`}>{words}</span>
    </span>
  );
}

function Tabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div className="bg-ink-50 flex rounded-lg p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={`rounded-md px-3 py-1.5 text-[13px] ${
            value === option.value ? "text-ink-900 bg-white font-medium shadow-sm" : "text-ink-500 hover:text-ink-900 font-light"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function EventFilter({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const events = api.event.list.useQuery();
  return (
    <div className="w-52">
      <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Event">
        <option value="">Every event</option>
        {(events.data ?? []).map((event) => (
          <option key={event.id} value={event.id}>
            {event.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/**
 * Who a row is with — the property, provider or client (the team, 2026-12-17: "Can we have a filter
 * here for provider/property name?") — chosen from those on the board.
 */
function NameFilter({ names, value, onChange, every }: { names: string[]; value: string; onChange: (name: string) => void; every: string }) {
  const options = [...new Set(names)].sort((a, b) => a.localeCompare(b));
  return (
    <div className="w-64">
      <Select value={options.includes(value) ? value : ""} onChange={(e) => onChange(e.target.value)} aria-label={every}>
        <option value="">{every}</option>
        {options.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/** Per currency, never converted (doc §7). */
function Totals({ rows }: { rows: { cents: number | null; currency: string | null }[] }) {
  const sums = new Map<string, number>();
  for (const row of rows) if (row.cents !== null && row.currency) sums.set(row.currency, (sums.get(row.currency) ?? 0) + row.cents);
  if (sums.size === 0) return null;
  return <span>{[...sums].map(([currency, cents]) => formatMoney(cents, currency)).join(" · ")}</span>;
}

// --- Payments -----------------------------------------------------------------------

/** Money we owe suppliers, or clients owe us, soonest first (doc §7.1). */
export function PaymentsBoard({ eventId: fixedEvent }: { eventId?: string } = {}) {
  const [party, setParty] = useState<ContractParty>("SUPPLIER");
  const [show, setShow] = useState<"open" | "settled" | "all">("open");
  const [chosenEvent, setEventId] = useState("");
  const eventId = fixedEvent ?? chosenEvent;
  const utils = api.useUtils();
  const payments = api.finance.payments.useQuery({ party, show, eventId: eventId || undefined }, { placeholderData: keepPreviousData });
  const setStatus = api.finance.setPaymentStatus.useMutation({ onSuccess: () => void utils.finance.invalidate() });
  const [name, setName] = useState("");
  const all = payments.data ?? [];
  // A name not on this side (switched to clients, another event) filters nothing.
  const rows = name && all.some((row) => row.counterparty === name) ? all.filter((row) => row.counterparty === name) : all;
  const overdue = rows.filter((row) => !isSettled(row.status) && daysUntil(row.dueOn) < 0);
  const soon = rows.filter((row) => !isSettled(row.status) && daysUntil(row.dueOn) >= 0 && daysUntil(row.dueOn) <= 7);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          value={party}
          onChange={setParty}
          options={[
            { value: "SUPPLIER", label: "To suppliers" },
            { value: "CLIENT", label: "From clients" },
          ]}
        />
        <div className="w-32">
          <Select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Which payments">
            <option value="open">Open</option>
            <option value="settled">Paid</option>
            <option value="all">All</option>
          </Select>
        </div>
        {!fixedEvent && <EventFilter value={eventId} onChange={setEventId} />}
        <NameFilter names={all.map((row) => row.counterparty)} value={name} onChange={setName} every={party === "SUPPLIER" ? "Every property or provider" : "Every client"} />
      </div>

      {(overdue.length > 0 || soon.length > 0) && (
        <p className={`rounded-lg px-3 py-2 text-[13px] ${overdue.length ? "bg-[#fde8ec] text-[#a3243d]" : "bg-[#fdf1dc] text-[#8a5a0f]"}`}>
          {overdue.length > 0 && (
            <>
              <span className="font-medium">{overdue.length} overdue</span> (
              <Totals rows={overdue.map((row) => ({ cents: row.amount, currency: row.contract.currency }))} />)
            </>
          )}
          {overdue.length > 0 && soon.length > 0 && " · "}
          {soon.length > 0 && (
            <>
              <span className="font-medium">{soon.length} due in the next 7 days</span> (
              <Totals rows={soon.map((row) => ({ cents: row.amount, currency: row.contract.currency }))} />)
            </>
          )}
        </p>
      )}

      {rows.length === 0 && !payments.isLoading ? (
        <EmptyState
          title={show === "settled" ? "Nothing paid yet" : "No open payments"}
          description="Payments come from a contract's payment terms — open a contract to add them."
        />
      ) : (
        <div className="border-ink-200/60 overflow-x-auto rounded-xl border bg-white">
          <table data-row-click className="w-full text-left">
            <thead className="bg-ink-50/60">
              <tr>
                <th className={th}>Due</th>
                <th className={th}>{party === "SUPPLIER" ? "Supplier" : "Client"}</th>
                {!fixedEvent && <th className={th}>Event</th>}
                <th className={th}>Payment</th>
                <th className={th}>Share</th>
                <th className={th}>Amount</th>
                <th className={th}>Status</th>
                <th className={th}>Documents</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className={td}>
                    <DueIn on={row.dueOn} settled={isSettled(row.status)} />
                  </td>
                  <td className={`${td} text-ink-900`}>
                    <Link href={contractHref(row.contract.event.id, row.contract.id)} className="hover:text-brand-700 text-sm font-semibold">
                      {row.counterparty}
                    </Link>
                    <span className="text-ink-500 block text-xs">{row.contract.name}</span>
                  </td>
                  {!fixedEvent && (
                    <td className={`${td} whitespace-nowrap`}>
                      <span className="bg-brand-50 text-brand-700 rounded-full px-2.5 py-0.5 text-xs font-semibold">{row.contract.event.name}</span>
                    </td>
                  )}
                  <td className={`${td} max-w-72`}>
                    <span className="line-clamp-2">{row.description}</span>
                    {row.beneficiary && <span className="text-ink-500 block text-xs">To {row.beneficiary}</span>}
                    {row.contract.paymentInstructions && <PaymentInstructions text={row.contract.paymentInstructions} party={party} compact className="mt-1" />}
                  </td>
                  <td className={td}>{percent(row.percentBasisPoints) ?? "Set amount"}</td>
                  <td className={`${td} whitespace-nowrap`}>{money(row.amount, row.contract.currency)}</td>
                  <td className={td}>
                    <Select
                      value={row.status}
                      onChange={(e) => setStatus.mutate({ id: row.id, status: e.target.value as PaymentStatus })}
                      aria-label="Status"
                      className={`w-40 py-1 text-[12px] ${paymentStatusStyles[row.status]}`}
                    >
                      {paymentStatusOrder[party].map((status) => (
                        <option key={status} value={status}>
                          {paymentStatusLabels[status]}
                        </option>
                      ))}
                    </Select>
                    {row.paidOn && <span className="text-ink-500 mt-1 block text-xs">on {formatDate(row.paidOn)}</span>}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>
                    {row.invoiceUrl && (
                      <a href={row.invoiceUrl} target="_blank" rel="noreferrer" className="text-brand-700 mr-2 text-xs hover:underline">
                        Invoice ↗
                      </a>
                    )}
                    {row.proofUrl && (
                      <a href={row.proofUrl} target="_blank" rel="noreferrer" className="text-brand-700 text-xs hover:underline">
                        Proof ↗
                      </a>
                    )}
                    {!row.invoiceUrl && !row.proofUrl && <span className="text-ink-500">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {setStatus.error && <FormError message={friendlyError(setStatus.error)} />}
      <p className="text-ink-500 text-xs font-light">
        Each payment is a share of its contract&apos;s total, worked out from the total each time — change the total on
        the contract and every share follows. Totals are per currency, never converted.
      </p>
    </div>
  );
}

/**
 * Where an invoice must go, or how to be paid (the owner, 2026-11-24:
 * "sometimes they have specific instructions like send to this email address
 * or upload to this system, we need to remember this") — a reminder, kept in view.
 */
function PaymentInstructions({ text, party, compact, className = "", onAdd }: { text: string | null; party: ContractParty; compact?: boolean; className?: string; onAdd?: () => void }) {
  const label = party === "CLIENT" ? "Where the invoice goes" : "How to pay them";
  if (!text) {
    return onAdd ? (
      <button type="button" onClick={onAdd} className={`text-brand-700 text-xs font-light hover:underline ${className}`}>
        + {label}
      </button>
    ) : null;
  }
  return (
    <div className={`rounded-lg border border-[#f0d9a8] bg-[#fdf6e7] text-[#6b4a07] ${compact ? "px-2 py-1 text-xs" : "px-3 py-2 text-[13px]"} ${className}`}>
      <span className="font-medium">📌 {label}:</span> <span className="font-light break-words whitespace-pre-line">{linkify(text)}</span>
    </div>
  );
}

/** The instructions above a contract's payments — added and changed right there. */
function EditInstructions({ contract }: { contract: FullContract }) {
  const saved = useSaved();
  const [draft, setDraft] = useState<string | null>(null);
  const update = api.finance.updateContract.useMutation({ onSuccess: () => (saved(), setDraft(null)) });
  const label = contract.party === "CLIENT" ? "Where the invoice goes" : "How to pay them";
  if (draft === null) {
    return (
      <div className="mb-3 flex items-start gap-2">
        {contract.paymentInstructions ? (
          <>
            <PaymentInstructions text={contract.paymentInstructions} party={contract.party} className="flex-1" />
            <button type="button" onClick={() => setDraft(contract.paymentInstructions ?? "")} className="text-brand-700 mt-2 text-xs font-light hover:underline">
              Change
            </button>
          </>
        ) : (
          <PaymentInstructions text={null} party={contract.party} onAdd={() => setDraft("")} />
        )}
      </div>
    );
  }
  return (
    <form
      className="border-ink-200/60 mb-3 space-y-2 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate({ id: contract.id, paymentInstructions: draft });
      }}
    >
      <Field label={label} hint="Shown on every payment reminder and on the Payments sheet — and remembered for their next contract.">
        <Textarea
          rows={2}
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={contract.party === "CLIENT" ? "Email invoices to ap@client.com, quoting PO 4500123 — or: upload to their Coupa portal, link…" : "Pay through their portal, link… — or: send remittance to accounts@hotel.com"}
        />
      </Field>
      <FormError message={update.error ? friendlyError(update.error) : null} />
      <div className="flex gap-2">
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Web links in the instructions open in a new tab. */
function linkify(text: string) {
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
    /^https?:\/\//.test(part) ? (
      <a key={i} href={part} target="_blank" rel="noreferrer" className="underline">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

// --- Cancellations --------------------------------------------------------------------

/** Cut-offs by which rooms may be given back — ours with suppliers, clients' with us (doc §7.1). */
export function CancellationsBoard({ eventId: fixedEvent }: { eventId?: string } = {}) {
  // Both sides on one page, every deadline shown at first (the team, 2026-12-15).
  const [show, setShow] = useState<"open" | "handled" | "all">("all");
  const [chosenEvent, setEventId] = useState("");
  const eventId = fixedEvent ?? chosenEvent;
  const rows = api.finance.cancellations.useQuery({ show, eventId: eventId || undefined }, { placeholderData: keepPreviousData });
  const [name, setName] = useState("");
  const named = name && (rows.data ?? []).some((row) => row.counterparty === name);
  const data = (rows.data ?? []).filter((row) => !named || row.counterparty === name);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-36">
          <Select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Which deadlines">
            <option value="all">All</option>
            <option value="open">Still open</option>
            <option value="handled">Dealt with</option>
          </Select>
        </div>
        {!fixedEvent && <EventFilter value={eventId} onChange={setEventId} />}
        <NameFilter names={(rows.data ?? []).map((row) => row.counterparty)} value={name} onChange={setName} every="Every property, provider or client" />
      </div>

      {(["SUPPLIER", "CLIENT"] as const).map((party) => (
        <CancellationSide
          key={party}
          party={party}
          rows={data.filter((row) => row.contract.party === party)}
          loading={rows.isLoading}
          show={show}
          withEvent={!fixedEvent}
        />
      ))}
      <p className="text-ink-500 text-xs font-light">
        A cut-off is a reminder: nothing is released or cancelled on its own. Tick it once someone has dealt with it. The numbers
        are the cut-off&apos;s share of what its contract holds today — bought from the supplier, sold to the client — rounded
        down; the contract&apos;s own wording, under Remarks, is what counts.
      </p>
    </div>
  );
}

type CancellationRow = RouterOutputs["finance"]["cancellations"][number];

/** Supplier side in our stock's green, client side in the sold purple — as on the stock sheet. */
const sideLook = {
  SUPPLIER: {
    title: "With suppliers",
    blurb: "What we may give back to hotels and landlords",
    band: "bg-[#dcf4eb] text-[#0b6e48]",
    strong: "text-[#0b6e48]",
    word: "we may give back",
  },
  CLIENT: {
    title: "With clients",
    blurb: "What clients may give back to us",
    band: "bg-brand-50 text-brand-800",
    strong: "text-brand-700",
    word: "the client may give back",
  },
} as const;

/**
 * What a cut-off lets go, as the board counts it (the team, 2026-12-16): the agreement's own number
 * when one was written, else the share of what is held — in whole rooms or units for their stay,
 * in room-nights, or both when the line does not say.
 */
function cancellableFigures(row: CancellationRow) {
  const amount = row.amount;
  const counts = row.counts;
  if (row.agreedQuantity !== null)
    return counts === "NIGHTS" ? { nights: row.agreedQuantity, units: null } : { nights: null, units: row.agreedQuantity };
  if (!amount) return { nights: null, units: null };
  return { nights: counts === "UNITS" ? null : amount.nights, units: counts === "NIGHTS" ? null : amount.rooms };
}

function CancellationSide({
  party,
  rows,
  loading,
  show,
  withEvent,
}: {
  party: ContractParty;
  rows: CancellationRow[];
  loading: boolean;
  show: "open" | "handled" | "all";
  withEvent: boolean;
}) {
  const utils = api.useUtils();
  const handled = api.finance.setHandled.useMutation({ onSuccess: () => void utils.finance.invalidate() });
  const look = sideLook[party];
  const open = rows.filter((row) => row.handledOn === null);
  const next = open[0];
  const soon = open.filter((row) => daysUntil(row.cutoffOn) <= 30).length;
  const nights = open.reduce((sum, row) => sum + (cancellableFigures(row).nights ?? 0), 0);
  const rooms = open.reduce((sum, row) => sum + (cancellableFigures(row).units ?? 0), 0);

  return (
    <section className="border-ink-200/60 overflow-hidden rounded-xl border bg-white">
      <div className={`flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-5 py-4 ${look.band}`}>
        <div>
          <h2 className="text-base font-semibold">{look.title}</h2>
          <p className="text-[13px] font-light opacity-80">{look.blurb}</p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-2 text-[13px]">
          <Figure label="Open cut-offs" value={String(open.length)} />
          <Figure label="Passed or within 30 days" value={String(soon)} warn={soon > 0} />
          <Figure label="Next" value={next ? formatDate(next.cutoffOn) : "—"} />
          <Figure
            label={party === "SUPPLIER" ? "We could give back" : "Could come back"}
            value={nights > 0 ? `${nights.toLocaleString("en-GB")} room-nights` : "—"}
            note={rooms > 0 ? `${rooms.toLocaleString("en-GB")} ${rooms === 1 ? "unit" : "units"}` : undefined}
          />
        </dl>
      </div>

      {rows.length === 0 && !loading ? (
        <p className="text-ink-500 px-5 py-6 text-[13px] font-light">
          {show === "handled" ? "Nothing dealt with yet." : "No cancellation deadlines."} They come from a contract&apos;s cancellation
          terms — open a contract to add them.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table data-row-click className="w-full text-left">
            <thead className="bg-ink-50/60">
              <tr>
                <th className={th}>Cut-off</th>
                <th className={th}>{party === "SUPPLIER" ? "Supplier" : "Client"}</th>
                {withEvent && <th className={th}>Event</th>}
                <th className={th}>Kind</th>
                <th className={th}>Share</th>
                <th className={th}>Can be cancelled</th>
                <th className={th}>Applies to</th>
                <th className={th}>Fee</th>
                <th className={th}>Remarks</th>
                <th className={th}>Dealt with</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const days = daysUntil(row.cutoffOn);
                const done = row.handledOn !== null;
                // A coloured edge says at a glance how close each cut-off is.
                const edge = done ? "border-l-ink-200" : days < 0 ? "border-l-[#c03654]" : days <= 30 ? "border-l-[#e0a43a]" : "border-l-transparent";
                return (
                  <tr key={row.id} className={done ? "opacity-60" : ""}>
                    <td className={`${td} border-l-4 ${edge}`}>
                      <DueIn on={row.cutoffOn} settled={done} />
                    </td>
                    <td className={`${td} text-ink-900`}>
                      <Link href={contractHref(row.contract.event.id, row.contract.id)} className="hover:text-brand-700 text-sm font-semibold">
                        {row.counterparty}
                      </Link>
                      <span className="text-ink-500 block text-xs">{row.contract.name}</span>
                    </td>
                    {withEvent && (
                    <td className={`${td} whitespace-nowrap`}>
                      <span className="bg-brand-50 text-brand-700 rounded-full px-2.5 py-0.5 text-xs font-semibold">{row.contract.event.name}</span>
                    </td>
                  )}
                    <td className={td} title={cancellationKindHints[row.kind]}>
                      {cancellationKindLabels[row.kind]}
                    </td>
                    <td className={td}>{percent(row.percentBasisPoints) ?? "—"}</td>
                    <td className={`${td} whitespace-nowrap`}>
                      {row.agreedQuantity !== null ? (
                        // The agreement's own number, said as it is (Moxie: "3 rooms"); the share of what is held beside it.
                        <>
                          <span className={`font-semibold ${look.strong}`}>
                            {row.agreedQuantity.toLocaleString("en-GB")}{" "}
                            {row.counts === "NIGHTS" ? "room-nights" : row.agreedQuantity === 1 ? "room or unit" : "rooms or units"}
                          </span>
                          <span className="block text-xs">as the agreement says{row.counts !== "NIGHTS" ? ", for their whole stay" : ""}</span>
                          {row.amount && (
                            <span className="text-ink-500 block text-xs">
                              {row.counts === "NIGHTS" ? `${row.amount.heldNights.toLocaleString("en-GB")} room-nights` : `${row.amount.heldRooms} ${row.amount.heldRooms === 1 ? "unit" : "units"}`}{" "}
                              {party === "SUPPLIER" ? "bought" : "sold"} on the stock sheet
                            </span>
                          )}
                        </>
                      ) : row.amount && row.amount.nights !== null && row.amount.rooms !== null ? (
                        <>
                          {row.counts === "UNITS" ? (
                            <>
                              <span className={`font-semibold ${look.strong}`}>
                                {row.amount.rooms} of {row.amount.heldRooms} {row.amount.heldRooms === 1 ? "unit" : "units"}
                              </span>
                              <span className="block text-xs">whole units, for their whole stay</span>
                            </>
                          ) : (
                            <>
                              <span className={`font-semibold ${look.strong}`}>{row.amount.nights.toLocaleString("en-GB")} room-nights</span>
                              {row.counts !== "NIGHTS" && (
                                <span className="block text-xs">
                                  {row.amount.rooms} of {row.amount.heldRooms} {row.amount.heldRooms === 1 ? "unit" : "units"}
                                </span>
                              )}
                            </>
                          )}
                          <span className="text-ink-500 block text-xs">
                            of {row.amount.heldNights.toLocaleString("en-GB")} {party === "SUPPLIER" ? "bought" : "sold"}
                            {row.amount.typeMatched === false && " · every room type"}
                            {row.amount.untied && (
                              <span
                                className="block"
                                title={
                                  party === "SUPPLIER"
                                    ? "Some rooms were bought with no contract chosen: those at the hotels this contract covers count under it, as one agreement shares its terms."
                                    : "These rooms were sold before contracts were tied to rooms: counted from the deal's sold rooms."
                                }
                              >
                                {party === "SUPPLIER" ? "some at its hotels" : "on this deal"}, not tied to the contract
                              </span>
                            )}
                          </span>
                        </>
                      ) : (
                        <span className="text-ink-500 text-xs" title={row.percentBasisPoints == null ? "No share or number set on this cut-off" : "No rooms on this contract yet"}>
                          {row.percentBasisPoints == null ? "No share set" : `No rooms ${party === "SUPPLIER" ? "bought" : "sold"} on it yet`}
                        </span>
                      )}
                    </td>
                    <td className={`${td} max-w-56`}>
                      {row.appliesTo ?? "—"}
                      {row.roomType && <span className="text-ink-500 block text-xs">{row.roomType}</span>}
                    </td>
                    <td className={td}>{percent(row.feeBasisPoints) ?? "—"}</td>
                    <td className={`${td} max-w-64`}>
                      <span className="line-clamp-2" title={row.remarks ?? undefined}>
                        {row.remarks ?? "—"}
                      </span>
                    </td>
                    <td className={td}>
                      <label className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          className="accent-brand-400 h-4 w-4"
                          checked={done}
                          onChange={(e) => handled.mutate({ id: row.id, handled: e.target.checked })}
                        />
                        {row.handledOn ? formatDate(row.handledOn) : "Not yet"}
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Figure({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-[10px] font-medium tracking-wider uppercase opacity-70">{label}</dt>
      <dd className={`font-semibold ${warn ? "text-[#9a6512]" : ""}`}>
        {value}
        {note && <span className="ml-1.5 text-xs font-light">· {note}</span>}
      </dd>
    </div>
  );
}

// --- Contracts ------------------------------------------------------------------------

/** An event's contracts, flagging the ones still missing their terms. */
export function ContractsList({ eventId }: { eventId: string }) {
  const [party, setParty] = useState<ContractParty | "">("");
  const contracts = api.finance.contracts.useQuery({ party: party || undefined, eventId }, { placeholderData: keepPreviousData });
  const rows = contracts.data ?? [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          value={party}
          onChange={setParty}
          options={[
            { value: "", label: "All" },
            { value: "SUPPLIER", label: "Suppliers" },
            { value: "CLIENT", label: "Clients" },
          ]}
        />
        <Link href={newContractHref(eventId)} className="bg-brand-400 hover:bg-brand-500 ml-auto rounded-full px-5 py-2.5 text-[13px] font-medium text-white">
          + New contract
        </Link>
      </div>
      {rows.length === 0 && !contracts.isLoading ? (
        <EmptyState title="No contracts for this event yet" description="Add one with + New contract — or from a sales request, for a client." />
      ) : (
        <div className="border-ink-200/60 overflow-x-auto rounded-xl border bg-white">
          <table data-row-click className="w-full text-left">
            <thead className="bg-ink-50/60">
              <tr>
                <th className={th}>Contract</th>
                <th className={th}>With</th>
                <th className={th}>Total</th>
                <th className={th}>Terms</th>
                <th className={th}>PDF</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((contract) => (
                <tr key={contract.id}>
                  <td className={`${td} text-ink-900`}>
                    <Link href={contractHref(contract.event.id, contract.id)} className="hover:text-brand-700 font-medium">
                      {contract.name}
                    </Link>
                    <span className="text-ink-500 block text-xs">{partyLabels[contract.party]}</span>
                  </td>
                  <td className={td}>
                    {contract.property?.name ?? contract.client?.name ?? "—"}
                    {contract.alsoCovers.length > 0 && (
                      <span className="text-ink-500 block text-xs">also {contract.alsoCovers.map((property) => property.name).join(", ")}</span>
                    )}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{money(withTaxes(contract), contract.currency)}</td>
                  <td className={td}>
                    {contract.missing.length ? (
                      <span className="font-medium text-[#c03654]">Missing {contract.missing.join(", ")}</span>
                    ) : (
                      <span className="text-[#0a7a47]">
                        {contract._count.payments} payment{contract._count.payments === 1 ? "" : "s"} ·{" "}
                        {contract.noCancellationTerms ? "no cancellation terms" : `${contract._count.cancellations} cancellation deadline${contract._count.cancellations === 1 ? "" : "s"}`}
                      </span>
                    )}
                  </td>
                  <td className={td}>
                    {contract.documentUrl ? (
                      <a href={contract.documentUrl} target="_blank" rel="noreferrer" className="text-brand-700 text-xs hover:underline">
                        Open ↗
                      </a>
                    ) : (
                      <span className="text-ink-500">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * A hotel's contracts, on the property's page (doc §7.1) — where they live
 * while the event's Contracts tab is hidden. One list per event the hotel is
 * on, each with its own + New contract; accepting a quotation adds one too.
 */
export function PropertyContracts({ propertyId, contractorId, events }: { propertyId?: string; contractorId?: string; events: { id: string; name: string }[] }) {
  // The same list serves a contractor's page (doc §3.11), for its one event.
  const contracts = api.finance.contracts.useQuery({ propertyId, contractorId, party: "SUPPLIER" });
  const rows = contracts.data ?? [];
  if (events.length === 0) {
    return (
      <p className="text-ink-500 text-sm font-light">
        {contractorId ? "Put the contractor on an event to add its contract for that event." : "Put the property on an event's list to add its contract for that event."}
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {events.map((event) => {
        const own = rows.filter((contract) => contract.event.id === event.id);
        return (
          <div key={event.id}>
            <div className="mb-3 flex items-baseline justify-between gap-3">
              <h3 className="text-ink-700 text-[13px] font-medium">{events.length > 1 ? `For ${event.name}` : ""}</h3>
              <Link href={newContractHref(event.id, contractorId ? `?contractor=${contractorId}` : `?property=${propertyId}`)} className="text-brand-700 text-[13px] font-medium hover:underline">
                + New contract
              </Link>
            </div>
            {own.length === 0 ? (
              <p className="text-ink-500 text-[13px] font-light">
                {contracts.isLoading ? "…" : contractorId ? "None yet. Add the signed contract with + New contract." : "None yet. Add the signed contract with + New contract — or accept a quotation, which makes one."}
              </p>
            ) : (
              <div className="border-ink-200/60 overflow-x-auto rounded-lg border">
                <table data-row-click className="w-full text-left">
                  <thead className="bg-ink-50/60">
                    <tr>
                      <th className={th}>Contract</th>
                      <th className={th}>Total</th>
                      <th className={th}>Terms</th>
                      <th className={th}>PDF</th>
                    </tr>
                  </thead>
                  <tbody>
                    {own.map((contract) => (
                      <tr key={contract.id}>
                        <td className={`${td} text-ink-900`}>
                          <Link href={contractHref(contract.event.id, contract.id)} className="hover:text-brand-700 font-medium">
                            {contract.name}
                          </Link>
                          {contract.signedOn && <span className="text-ink-500 block text-xs">Signed {formatDate(contract.signedOn)}</span>}
                        </td>
                        <td className={`${td} whitespace-nowrap`}>{money(withTaxes(contract), contract.currency)}</td>
                        <td className={td}>
                          {contract.missing.length ? (
                            <span className="font-medium text-[#c03654]">Missing {contract.missing.join(", ")}</span>
                          ) : (
                            <span className="text-[#0a7a47]">
                              {contract._count.payments} payment{contract._count.payments === 1 ? "" : "s"} ·{" "}
                              {contract.noCancellationTerms ? "no cancellation terms" : `${contract._count.cancellations} cancellation deadline${contract._count.cancellations === 1 ? "" : "s"}`}
                            </span>
                          )}
                        </td>
                        <td className={td}>
                          {contract.documentUrl ? (
                            <a href={contract.documentUrl} target="_blank" rel="noreferrer" className="text-brand-700 text-xs hover:underline">
                              Open ↗
                            </a>
                          ) : (
                            <span className="text-ink-500">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A new contract: who it is with, for which event, the total and the PDF.
 * Its payment and cancellation terms are added on its page, after.
 */
export function NewContractForm({
  preset,
}: {
  /** The event it is for — always set, as a contract is added from its event. */
  preset: {
    party?: ContractParty;
    eventId: string;
    eventName: string;
    clientId?: string;
    propertyId?: string;
    /** A furniture, cleaning… company (doc §3.11): a supplier contract not with a hotel. */
    contractorId?: string;
    salesRequestId?: string;
    /** Registered to mark its sales request Signed: saving it does both (doc §4.11). */
    markRequestSigned?: boolean;
    totalCents?: number | null;
    currency?: string | null;
  };
}) {
  const router = useRouter();
  const utils = api.useUtils();
  // A contractor's contract is a supplier contract, with the contractor in the hotel's place (doc §3.11).
  const [party, setParty] = useState<ContractParty | "CONTRACTOR">(preset?.contractorId ? "CONTRACTOR" : (preset?.party ?? "SUPPLIER"));
  const eventId = preset?.eventId ?? "";
  const [withId, setWithId] = useState(preset?.clientId ?? preset?.propertyId ?? preset?.contractorId ?? "");
  const [name, setName] = useState("");
  const [documentUrl, setDocumentUrl] = useState("");
  const [signedOn, setSignedOn] = useState("");
  const [total, setTotal] = useState(preset?.totalCents != null ? (preset.totalCents / 100).toFixed(2) : "");
  const [currency, setCurrency] = useState(preset?.currency ?? "USD");
  const [problem, setProblem] = useState<string | null>(null);
  const [alsoIds, setAlsoIds] = useState<string[]>([]);
  const options = api.finance.counterparties.useQuery({ eventId, party }, { enabled: Boolean(eventId) });
  // The same provider's other properties on this event, which one signed contract may also cover (doc §7.1).
  const chosenHotel = party === "SUPPLIER" ? options.data?.find((option) => option.id === withId) : undefined;
  const siblings =
    chosenHotel && "providerId" in chosenHotel && chosenHotel.providerId
      ? (options.data ?? []).filter((option) => "providerId" in option && option.providerId === chosenHotel.providerId && option.id !== withId)
      : [];
  const create = api.finance.createContract.useMutation({
    onSuccess: (contract) => {
      void utils.finance.invalidate();
      void utils.sales.invalidate();
      router.push(contractHref(contract.eventId, contract.id));
    },
  });

  return (
    <Card>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          setProblem(null);
          const cents = parseMoney(total);
          if (Number.isNaN(cents)) return setProblem("The total should be a number, like 198450.");
          create.mutate({
            party: party === "CONTRACTOR" ? "SUPPLIER" : party,
            eventId,
            ...(party === "SUPPLIER"
              ? { propertyId: withId, alsoPropertyIds: alsoIds.filter((id) => siblings.some((sibling) => sibling.id === id)) }
              : party === "CONTRACTOR"
                ? { contractorId: withId }
                : { clientId: withId, salesRequestId: preset?.salesRequestId, markRequestSigned: preset?.markRequestSigned }),
            name,
            documentUrl,
            signedOn,
            totalCents: cents,
            currency,
          });
        }}
      >
        <Field label="With">
          <Tabs
            value={party}
            onChange={(value) => {
              setParty(value);
              setWithId("");
              setAlsoIds([]);
            }}
            options={[
              { value: "SUPPLIER", label: "A hotel" },
              { value: "CONTRACTOR", label: "A contractor" },
              { value: "CLIENT", label: "A client" },
            ]}
          />
        </Field>
        <Field label="Event">
          {/* A contract is always for an event: the one it is added from. */}
          <p className="text-ink-900 py-2 text-sm">{preset.eventName}</p>
        </Field>
        <div className="sm:col-span-2">
          <span className="text-ink-700 mb-1.5 block text-[13px] font-medium">{party === "SUPPLIER" ? "Hotel" : party === "CONTRACTOR" ? "Contractor" : "Client"}</span>
          <Combobox
            value={withId}
            onChange={(id) => {
              setWithId(id);
              setAlsoIds([]);
            }}
            placeholder={eventId ? (party === "SUPPLIER" ? "Choose a hotel on this event" : party === "CONTRACTOR" ? "Choose a contractor — furniture, cleaning…" : "Choose a client") : "Choose the event first"}
            options={options.data ?? []}
          />
        </div>
        {siblings.length > 0 && chosenHotel && (
          <div className="sm:col-span-2">
            <AlsoCoversPicker provider={chosenHotel.detail} siblings={siblings} value={alsoIds} onChange={setAlsoIds} />
          </div>
        )}
        <Field label="Contract name" className="sm:col-span-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Group Sales Agreement" />
        </Field>
        <Field label="Signed PDF — upload it, or paste a link" className="sm:col-span-2">
          <FileField value={documentUrl} onChange={setDocumentUrl} label="Signed PDF" />
        </Field>
        <Field label="Signed on">
          <Input type="date" value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
        </Field>
        <Field label="Total of the contract" hint="What the whole contract is worth. Every payment is a share of this.">
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <Input value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" placeholder="198450" aria-label="Total" />
            </div>
            <div className="w-24 shrink-0">
              <Select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
                {CURRENCIES.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </Select>
            </div>
          </div>
        </Field>
        <div className="space-y-2 sm:col-span-2">
          <FormError message={problem ?? (create.error ? friendlyError(create.error) : null)} />
          <Button type="submit" disabled={create.isPending || !eventId || !withId || !name.trim()}>
            {create.isPending ? "Adding…" : preset?.markRequestSigned ? "Add contract and mark contracted" : "Add contract"}
          </Button>
          <p className="text-ink-500 text-xs font-light">Its payment and cancellation terms are added on the next page.</p>
        </div>
      </form>
    </Card>
  );
}

// --- One contract -----------------------------------------------------------------------

function useSaved() {
  const router = useRouter();
  const utils = api.useUtils();
  return () => {
    void utils.finance.invalidate();
    void utils.audit.invalidate();
    router.refresh();
  };
}

/**
 * Where the signed PDF goes, said and done in one place (2026-11-09: "it says it's missing but
 * there is no clear place to add it"). Uploaded to the site's file store, or a pasted link.
 */
function AddSignedPdf({ contract, compact = false }: { contract: FullContract; compact?: boolean }) {
  const saved = useSaved();
  const [url, setUrl] = useState("");
  const update = api.finance.updateContract.useMutation({ onSuccess: saved });
  return (
    <form
      className={compact ? "space-y-1.5" : "mt-2 flex flex-wrap items-start gap-2"}
      onSubmit={(e) => {
        e.preventDefault();
        update.mutate({ id: contract.id, documentUrl: url });
      }}
    >
      <div className={compact ? "" : "min-w-64 flex-1"}>
        <FileField value={url} onChange={setUrl} label="Signed PDF" />
      </div>
      <Button type="submit" disabled={!url.trim() || update.isPending}>
        {update.isPending ? "Saving…" : "Add the signed PDF"}
      </Button>
      {update.error && <FormError message={friendlyError(update.error)} />}
    </form>
  );
}

/**
 * The agreement against the stock sheet (the team, 2026-12-16: "we need to come up with some ideas to
 * avoid a discrepancy between what's on the agreement and what's on the OS"): the rooms or units and
 * room-nights written from the signed PDF, against those held under the contract.
 */
function AgreementCheck({ contract }: { contract: FullContract }) {
  const check = contract.agreement;
  if (!check) return null;
  const held = contract.party === "SUPPLIER" ? "bought" : "sold";
  const parts = [
    check.agreedUnits !== null ? { what: "rooms or units", agreed: check.agreedUnits, have: check.units } : null,
    check.agreedNights !== null ? { what: "room-nights", agreed: check.agreedNights, have: check.nights } : null,
  ].filter((part): part is { what: string; agreed: number; have: number } => part !== null);
  const where = check.untied ? (contract.party === "SUPPLIER" ? " at its hotels" : " on its deal") : " under it";
  if (check.matches)
    return (
      <p className="rounded-xl bg-[#e3f8ee] px-4 py-3 text-[13px] text-[#0a7a47]">
        ✓ The stock sheet matches the agreement: {parts.map((part) => `${part.agreed.toLocaleString("en-GB")} ${part.what}`).join(" and ")} {held}
        {where}. Parking spaces are not counted.
      </p>
    );
  return (
    <div className="rounded-xl border-2 border-[#c03654] bg-[#fde8ec] px-4 py-3 text-[13px] text-[#8e1f36]">
      <p className="font-semibold">The stock sheet does not match the agreement.</p>
      <ul className="mt-1 list-disc pl-5">
        {parts
          .filter((part) => part.agreed !== part.have)
          .map((part) => (
            <li key={part.what}>
              The agreement has {part.agreed.toLocaleString("en-GB")} {part.what}; the stock sheet has {part.have.toLocaleString("en-GB")} {held}
              {where}.
            </li>
          ))}
      </ul>
      <p className="mt-1 text-xs font-light">
        Correct the stock sheet, or the agreement&apos;s numbers under Contract → Edit if they were written wrong. Parking spaces are not counted; each room or apartment on the
        sheet counts as one unit.
      </p>
    </div>
  );
}

export function ContractView({ contract }: { contract: FullContract }) {
  const pdfMissing = !contract.documentUrl;
  return (
    <div className="space-y-5">
      {contract.missing.length > 0 && (
        <div className="rounded-xl border-2 border-[#c03654] bg-[#fde8ec] px-4 py-3 text-[13px] text-[#8e1f36]">
          <p>
            <span className="font-semibold">This contract is missing {contract.missing.join(", ")}.</span> Rooms can be bought or
            sold under it meanwhile, but it stays flagged until {contract.missing.length === 1 ? "it is" : "they are"} added
            {contract.missing.some((item) => item !== "the signed PDF") ? " — payment and cancellation terms below, the total under Contract → Edit" : ""}.
          </p>
          {pdfMissing && <AddSignedPdf contract={contract} />}
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {contract.party === "SUPPLIER" && <ContractStock contractId={contract.id} />}
          <AgreementCheck contract={contract} />
          {/* What the signed PDF says, against what the contract holds (doc §7.1, 2026-12-16). */}
          <SignedPdfCheck contractId={contract.id} documentUrl={contract.documentUrl} />
          <PaymentsCard contract={contract} />
          <CancellationsCard contract={contract} />
        </div>
        <ContractDetails contract={contract} />
      </div>
    </div>
  );
}

/**
 * Ticks for the provider's other properties one signed contract also covers (the team,
 * 2026-12-15): its payments and cancellation deadlines are then shared between them, while
 * each keeps its own rows on the stock sheet (doc §7.1).
 */
function AlsoCoversPicker({
  provider,
  siblings,
  value,
  onChange,
}: {
  provider: string | null;
  siblings: { id: string; label: string }[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset className="border-ink-200/60 rounded-lg border p-3">
      <legend className="text-ink-700 px-1 text-[13px] font-medium">Also covers{provider ? ` — ${provider}'s other properties` : ""}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {siblings.map((sibling) => (
          <label key={sibling.id} className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              className="accent-brand-400 h-4 w-4"
              checked={value.includes(sibling.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, sibling.id] : value.filter((id) => id !== sibling.id))}
            />
            {sibling.label}
          </label>
        ))}
      </div>
      <p className="text-ink-500 mt-2 text-xs font-light">
        One signed contract for all of them: payments and cancellation deadlines are shared; each property keeps its own rooms on the stock
        sheet.
      </p>
    </fieldset>
  );
}

/** On a supplier contract's page: every property it covers, and a way to change which (doc §7.1). */
function CoversRow({ contract }: { contract: FullContract }) {
  const saved = useSaved();
  const [editing, setEditing] = useState(false);
  const [ids, setIds] = useState<string[]>(contract.alsoCovers.map((property) => property.id));
  const options = api.finance.counterparties.useQuery({ eventId: contract.event.id, party: "SUPPLIER" }, { enabled: editing });
  const own = options.data?.find((option) => option.id === contract.property?.id);
  const providerId = own && "providerId" in own ? own.providerId : null;
  const siblings = providerId
    ? (options.data ?? []).filter((option) => "providerId" in option && option.providerId === providerId && option.id !== contract.property?.id)
    : [];
  const update = api.finance.updateContract.useMutation({
    onSuccess: () => {
      setEditing(false);
      saved();
    },
  });
  const names = [contract.property!.name, ...contract.alsoCovers.map((property) => property.name)];
  return (
    <div className="flex gap-3">
      <dt className="text-ink-500 w-32 shrink-0">Covers</dt>
      <dd className="text-ink-900 min-w-0 flex-1">
        {!editing ? (
          <>
            {names.join(", ")}
            <button type="button" onClick={() => setEditing(true)} className="text-brand-700 ml-2 text-xs hover:underline">
              Change
            </button>
          </>
        ) : options.isLoading ? (
          <span className="text-ink-500 text-xs">Loading…</span>
        ) : siblings.length === 0 ? (
          <span className="text-ink-500 text-xs">
            {providerId ? "Its provider has no other property on this event." : "This property has no provider, so the contract covers only it."}{" "}
            <button type="button" onClick={() => setEditing(false)} className="text-brand-700 hover:underline">
              Close
            </button>
          </span>
        ) : (
          <div className="space-y-2">
            <AlsoCoversPicker provider={own?.detail ?? null} siblings={siblings} value={ids} onChange={setIds} />
            <div className="flex items-center gap-2">
              <Button type="button" disabled={update.isPending} onClick={() => update.mutate({ id: contract.id, alsoPropertyIds: ids })}>
                {update.isPending ? "Saving…" : "Save"}
              </Button>
              <button type="button" onClick={() => setEditing(false)} className="text-ink-500 text-[13px] hover:underline">
                Cancel
              </button>
            </div>
            {update.error && <FormError message={friendlyError(update.error)} />}
          </div>
        )}
      </dd>
    </div>
  );
}

function Row({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="text-ink-500 w-32 shrink-0">{label}</dt>
      <dd className="text-ink-900 min-w-0 break-words whitespace-pre-line">{value ?? "—"}</dd>
    </div>
  );
}

function ContractDetails({ contract }: { contract: FullContract }) {
  const [editing, setEditing] = useState(false);
  const saved = useSaved();
  const people = api.user.list.useQuery();
  const update = api.finance.updateContract.useMutation({
    onSuccess: () => {
      saved();
      setEditing(false);
    },
  });
  const [draft, setDraft] = useState({
    name: contract.name,
    documentUrl: contract.documentUrl ?? "",
    signedOn: dayInput(contract.signedOn),
    total: contract.totalCents !== null ? (contract.totalCents / 100).toFixed(2) : "",
    taxes: contract.taxCents !== null ? (contract.taxCents / 100).toFixed(2) : "",
    currency: contract.currency ?? "USD",
    ownerId: contract.owner?.id ?? "",
    notes: contract.notes ?? "",
    paymentInstructions: contract.paymentInstructions ?? "",
    noCancellationTerms: contract.noCancellationTerms,
    reminderDays: contract.reminderDays.filter((n) => REMINDER_PRESETS.some((preset) => preset.days === n)),
    otherDays: contract.reminderDays.filter((n) => !REMINDER_PRESETS.some((preset) => preset.days === n)).join(", "),
    agreedUnits: contract.agreedUnits !== null ? String(contract.agreedUnits) : "",
    agreedNights: contract.agreedNights !== null ? String(contract.agreedNights) : "",
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof typeof draft) => (value: string | boolean) => setDraft((current) => ({ ...current, [key]: value }));
  const togglePreset = (days: number, on: boolean) =>
    setDraft((current) => ({ ...current, reminderDays: on ? [...current.reminderDays, days] : current.reminderDays.filter((n) => n !== days) }));

  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">Contract</h2>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className="text-brand-700 text-[13px] font-light hover:underline">
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setProblem(null);
            const cents = parseMoney(draft.total);
            if (Number.isNaN(cents)) return setProblem("The total should be a number, like 198450.");
            const taxCents = parseMoney(draft.taxes);
            if (Number.isNaN(taxCents)) return setProblem("The taxes should be a number, like 80822.85.");
            const other = draft.otherDays.split(/[\s,]+/).filter(Boolean).map(Number);
            if (other.some((n) => !Number.isInteger(n) || n < 0 || n > 365)) return setProblem("Other reminder days should be whole numbers of days before, like 14 or 60, 3.");
            const whole = (value: string) => (value.trim() === "" ? null : Number(value.replace(/[\s',]/g, "")));
            const agreedUnits = whole(draft.agreedUnits);
            const agreedNights = whole(draft.agreedNights);
            if ([agreedUnits, agreedNights].some((n) => n !== null && (!Number.isInteger(n) || n < 0))) return setProblem("The agreement's rooms and room-nights are whole numbers, like 15 and 450.");
            update.mutate({
              id: contract.id,
              name: draft.name,
              documentUrl: draft.documentUrl,
              signedOn: draft.signedOn,
              totalCents: cents,
              taxCents,
              currency: draft.currency,
              ownerId: draft.ownerId || null,
              notes: draft.notes,
              paymentInstructions: draft.paymentInstructions,
              noCancellationTerms: draft.noCancellationTerms,
              reminderDays: [...draft.reminderDays, ...other],
              agreedUnits,
              agreedNights,
            });
          }}
        >
          <Field label="Name">
            <Input value={draft.name} onChange={(e) => set("name")(e.target.value)} />
          </Field>
          <Field label="Signed PDF — upload it, or paste a link">
            <FileField value={draft.documentUrl} onChange={set("documentUrl")} label="Signed PDF" />
          </Field>
          <Field label="Signed on">
            <Input type="date" value={draft.signedOn} onChange={(e) => set("signedOn")(e.target.value)} />
          </Field>
          <Field label="Total — the rooms, before tax" hint="Payment shares are shares of this.">
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <Input value={draft.total} onChange={(e) => set("total")(e.target.value)} inputMode="decimal" aria-label="Total" />
              </div>
              <div className="w-24 shrink-0">
                <Select value={draft.currency} onChange={(e) => set("currency")(e.target.value)} aria-label="Currency">
                  {CURRENCIES.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </Select>
              </div>
            </div>
          </Field>
          <Field label="Taxes on top — optional" hint="Like $80,822.85: the city tax on the whole contract. A payment can take all of it.">
            <Input value={draft.taxes} onChange={(e) => set("taxes")(e.target.value)} inputMode="decimal" placeholder="—" aria-label="Taxes on top" />
          </Field>
          {!contract.contractor && (
            // Written once from the signed PDF, then checked against the stock sheet (the team, 2026-12-16).
            <Field label="What the agreement covers — optional" hint="As the signed agreement counts them. Checked against the stock sheet; left blank, nothing is checked.">
              <div className="flex gap-2">
                <Input value={draft.agreedUnits} onChange={(e) => set("agreedUnits")(e.target.value)} inputMode="numeric" placeholder="Rooms or units" aria-label="Rooms or units in the agreement" />
                <Input value={draft.agreedNights} onChange={(e) => set("agreedNights")(e.target.value)} inputMode="numeric" placeholder="Room-nights" aria-label="Room-nights in the agreement" />
              </div>
            </Field>
          )}
          <Field label="Account manager">
            <Select value={draft.ownerId} onChange={(e) => set("ownerId")(e.target.value)}>
              <option value="">Nobody yet</option>
              {(people.data ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name ?? person.email}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Email reminders to the account manager" hint="Before each payment's due date and each cancellation deadline. Untick all for none.">
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {REMINDER_PRESETS.map((preset) => (
                <label key={preset.days} className="flex items-center gap-2 text-[13px] font-light">
                  <input
                    type="checkbox"
                    className="accent-brand-400 h-4 w-4"
                    checked={draft.reminderDays.includes(preset.days)}
                    onChange={(e) => togglePreset(preset.days, e.target.checked)}
                  />
                  {preset.label}
                </label>
              ))}
            </div>
            <div className="mt-2">
              <Input value={draft.otherDays} onChange={(e) => set("otherDays")(e.target.value)} placeholder="Other days before — like 14 or 60, 3" aria-label="Other reminder days" />
            </div>
          </Field>
          <Field
            label={contract.party === "CLIENT" ? "Where the invoice goes" : "How to pay them"}
            hint="Shown on every payment reminder and on the Payments sheet — and remembered for this client's next contract."
          >
            <Textarea
              rows={2}
              value={draft.paymentInstructions}
              onChange={(e) => set("paymentInstructions")(e.target.value)}
              placeholder={contract.party === "CLIENT" ? "Email invoices to ap@client.com, quoting PO 4500123 — or: upload to their Coupa portal, link…" : "Pay through their portal, link… — or: send remittance to accounts@hotel.com"}
            />
          </Field>
          <Field label="Notes">
            <Textarea rows={3} value={draft.notes} onChange={(e) => set("notes")(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-[13px] font-light">
            <input
              type="checkbox"
              className="accent-brand-400 mt-0.5 h-4 w-4"
              checked={draft.noCancellationTerms}
              onChange={(e) => set("noCancellationTerms")(e.target.checked)}
            />
            This contract has no cancellation deadlines at all
          </label>
          <FormError message={problem ?? (update.error ? friendlyError(update.error) : null)} />
          <div className="flex gap-2">
            <Button type="submit" disabled={update.isPending}>
              {update.isPending ? "Saving…" : "Save"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <dl className="space-y-2 text-sm font-light">
          {contract.party === "SUPPLIER" && contract.property && <CoversRow contract={contract} />}
          <Row label="With" value={contract.contractor ? <Link href={`/contractors/${contract.contractor.id}`} className="text-brand-700 hover:underline">{contract.contractor.name} (contractor)</Link> : `${contract.property?.name ?? contract.client?.name ?? "—"} (${partyLabels[contract.party].toLowerCase()})`} />
          <Row
            label="Event"
            value={
              <Link href={`/events/${contract.event.id}/inventory`} className="text-brand-700 hover:underline">
                {contract.event.name}
              </Link>
            }
          />
          {contract.salesRequest && (
            <Row
              label="Sales request"
              value={
                <Link href={`/sales/${contract.salesRequest.id}`} className="text-brand-700 hover:underline">
                  Open the request
                </Link>
              }
            />
          )}
          <Row label={contract.taxCents ? "Rooms" : "Total"} value={money(contract.totalCents, contract.currency)} />
          {contract.taxCents !== null && contract.taxCents > 0 && (
            <>
              <Row label="Taxes" value={money(contract.taxCents, contract.currency)} />
              <Row label="Total payable" value={<strong className="font-medium">{money(withTaxes(contract), contract.currency)}</strong>} />
            </>
          )}
          <Row
            label="Signed PDF"
            value={
              contract.documentUrl ? (
                <a href={contract.documentUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                  {linkLabel(contract.documentUrl, "Open ↗")}
                </a>
              ) : (
                <AddSignedPdf contract={contract} compact />
              )
            }
          />
          <Row label="Signed on" value={contract.signedOn ? formatDate(contract.signedOn) : null} />
          {contract.currency && contract.currency !== "USD" && (
            <Row
              label="Rate to US$"
              value={
                contract.lockedRateMicros !== null && contract.lockedRateCurrency === contract.currency && contract.lockedRateOn ? (
                  <span title="Locked on the day the contract was signed — the European Central Bank's rate for that day (the business day before, at a weekend). It changes only if the signing date or the currency does.">
                    US$ 1 = {(contract.lockedRateMicros / 1_000_000).toFixed(4)} {contract.currency}
                    <span className="text-ink-500 ml-1.5 text-xs font-light">locked at signing · ECB rate of {formatDate(contract.lockedRateOn)}</span>
                  </span>
                ) : (
                  <span className="text-ink-500 font-light">{contract.signedOn ? "Not locked yet — the signing day's rate could not be fetched; tried again when the contract is opened" : "Locked on the day it is signed; until then the margin uses today's rate"}</span>
                )
              }
            />
          )}
          <Row label="Account manager" value={contract.owner ? <Manager person={contract.owner} /> : null} />
          <Row
            label="Reminders"
            value={
              contract.reminderDays.length === 0 ? (
                <span className="text-ink-500">None</span>
              ) : contract.owner ? (
                <span title="Emailed before each payment's due date and each cancellation deadline, until it is paid or handled; overdue payments every Friday morning.">
                  Emailed {reminderWords(contract.reminderDays)}
                </span>
              ) : (
                <span className="text-[#a3243d]">Nobody gets them — choose an account manager</span>
              )
            }
          />
          {!contract.contractor && <Row label="Room-nights" value={String(contract.party === "SUPPLIER" ? contract._count.acquisitionNights : contract._count.salesNights)} />}
          {contract.agreement && (
            <Row
              label="In the agreement"
              value={[
                contract.agreement.agreedUnits !== null ? `${contract.agreement.agreedUnits} rooms or units` : null,
                contract.agreement.agreedNights !== null ? `${contract.agreement.agreedNights.toLocaleString("en-GB")} room-nights` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          )}
          {contract.notes && <Row label="Notes" value={contract.notes} />}
        </dl>
      )}

      {!editing && <DeleteContract contract={contract} />}
    </Card>
  );
}

/** Deleting a contract made by mistake or twice (doc §7.1); the server refuses one that is relied on, saying why. */
function DeleteContract({ contract }: { contract: FullContract }) {
  const router = useRouter();
  const utils = api.useUtils();
  const remove = api.finance.removeContract.useMutation({
    onSuccess: () => {
      void utils.finance.invalidate();
      void utils.quotation.invalidate();
      router.push(contractBack(contract).href);
      router.refresh();
    },
  });
  return (
    <div className="border-ink-200/60 mt-4 border-t pt-3">
      <button
        type="button"
        disabled={remove.isPending}
        onClick={() => {
          if (window.confirm(`Delete “${contract.name}”, with its payments and cancellation deadlines? Use this for a contract made by mistake or twice.`)) {
            remove.mutate({ id: contract.id });
          }
        }}
        className="text-[13px] font-light text-[#c03654] hover:underline"
      >
        {remove.isPending ? "Deleting…" : "Delete this contract"}
      </button>
      {remove.error && <FormError message={friendlyError(remove.error)} />}
    </div>
  );
}

function PaymentsCard({ contract }: { contract: FullContract }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  // A client's invoice made in AbaNinja from a payment (doc §7.2, 2026-12-14).
  const [invoicing, setInvoicing] = useState<string | null>(null);
  const client = contract.party === "CLIENT";
  const saved = useSaved();
  const setStatus = api.finance.setPaymentStatus.useMutation({ onSuccess: saved });
  const check = paymentsAgainstTotal(contract, contract.payments);
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">Payment terms</h2>
        {editing === null && (
          <button type="button" onClick={() => setEditing("new")} className="text-brand-700 text-[13px] font-medium hover:underline">
            + Add payment
          </button>
        )}
      </div>
      <EditInstructions contract={contract} />
      {editing === "new" && <PaymentEditor contract={contract} onDone={() => setEditing(null)} />}
      {contract.payments.length === 0 ? (
        editing !== "new" && (
          <p className="text-sm font-light text-[#c03654]">
            No payment terms yet. Add each payment in the contract — a share of the total and its due date.
          </p>
        )
      ) : (
        <div className="border-ink-200/60 overflow-x-auto rounded-lg border">
          <table data-row-click className="w-full text-left">
            <thead className="bg-ink-50/60">
              <tr>
                <th className={th}>Due</th>
                <th className={th}>Payment</th>
                <th className={th}>Share</th>
                <th className={th}>Amount</th>
                <th className={th}>Status</th>
                {client && <th className={th}>Invoice</th>}
                <th className={th}>{""}</th>
              </tr>
            </thead>
            <tbody>
              {contract.payments.map((payment) =>
                editing === payment.id ? (
                  <tr key={payment.id}>
                    <td colSpan={client ? 7 : 6} className="border-ink-200/40 bg-brand-50/40 border-b p-3">
                      <PaymentEditor contract={contract} payment={payment} onDone={() => setEditing(null)} />
                    </td>
                  </tr>
                ) : (
                  <tr key={payment.id}>
                    <td className={td}>
                      <DueIn on={payment.dueOn} settled={isSettled(payment.status)} />
                    </td>
                    <td className={`${td} max-w-64`}>{payment.description}</td>
                    <td className={td}>
                      {percent(payment.percentBasisPoints) ?? (payment.deposit ? "Deposit" : "Set amount")}
                      {payment.plusTaxes && <span className="text-ink-500 block text-xs">+ all taxes</span>}
                      {payment.deposit && <span className="text-ink-500 block text-xs">on top of the total</span>}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{money(payment.amount, contract.currency)}</td>
                    <td className={td}>
                      <Select
                        value={payment.status}
                        onChange={(e) => setStatus.mutate({ id: payment.id, status: e.target.value as PaymentStatus })}
                        aria-label="Status"
                        className={`w-40 py-1 text-[12px] ${paymentStatusStyles[payment.status]}`}
                      >
                        {paymentStatusOrder[contract.party].map((status) => (
                          <option key={status} value={status}>
                            {paymentStatusLabels[status]}
                          </option>
                        ))}
                      </Select>
                    </td>
                    {client && (
                      <td className={`${td} whitespace-nowrap`}>
                        {payment.invoiceNumber ? (
                          payment.invoiceUrl ? (
                            <a href={payment.invoiceUrl} target="_blank" rel="noreferrer" className="text-brand-700 text-xs font-medium hover:underline">
                              {payment.invoiceNumber} · PDF
                            </a>
                          ) : (
                            <span className="text-ink-700 text-xs">{payment.invoiceNumber}</span>
                          )
                        ) : (
                          <button type="button" onClick={() => setInvoicing(payment.id)} className="border-brand-300 text-brand-700 hover:bg-brand-50 rounded-md border px-2 py-0.5 text-xs font-medium">
                            Create invoice
                          </button>
                        )}
                      </td>
                    )}
                    <td className={td}>
                      {editing === null && (
                        <button type="button" onClick={() => setEditing(payment.id)} className="text-brand-700 text-xs hover:underline">
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {invoicing && <InvoicePopup paymentId={invoicing} onClose={() => setInvoicing(null)} />}
      {/* The payments against the total, in money, set amounts included (the team, 2026-12-16). */}
      {contract.payments.length > 0 && (
        <PaymentsCheck contract={contract} check={check} />
      )}
    </Card>
  );
}

function PaymentsCheck({ contract, check }: { contract: FullContract; check: ReturnType<typeof paymentsAgainstTotal> }) {
  if (!check) return <p className="text-ink-500 mt-2 text-xs font-light">Give the contract its total (Contract → Edit) to check the payments against it.</p>;
  const total = `${money(check.payable, contract.currency)}${(contract.taxCents ?? 0) > 0 ? " with taxes" : ""}`;
  const deposits = check.deposits ? ` Deposits on top of it: ${money(check.deposits, contract.currency)}, ${money(check.payable + check.deposits, contract.currency)} in all.` : "";
  if (check.gap === 0)
    return (
      <p className="mt-2 text-xs text-[#0a7a47]">
        ✓ The payments add up to the contract&apos;s total, {total}.{deposits}
      </p>
    );
  return (
    <p className="mt-2 rounded-lg bg-[#fde8ec] px-3 py-2 text-xs text-[#8e1f36]">
      <span className="font-semibold">
        The payments add up to {money(check.scheduled, contract.currency)}, {money(Math.abs(check.gap), contract.currency)} {check.gap > 0 ? "less" : "more"} than the contract&apos;s total of {total}.
      </span>{" "}
      {check.gap > 0 ? "Add the payment that is missing, or correct one" : "Correct a payment, or the total"} — a deposit paid on top of the total is ticked as a deposit.{deposits}
    </p>
  );
}

function PaymentEditor({ contract, payment, onDone }: { contract: FullContract; payment?: Payment; onDone: () => void }) {
  const saved = useSaved();
  const [draft, setDraft] = useState({
    description: payment?.description ?? "",
    dueOn: dayInput(payment?.dueOn ?? null),
    share: shareInput(payment?.percentBasisPoints ?? null),
    amount: payment?.amountCents != null ? (payment.amountCents / 100).toFixed(2) : "",
    status: payment?.status ?? ("TO_BE_PAID" as PaymentStatus),
    paidOn: dayInput(payment?.paidOn ?? null),
    invoiceUrl: payment?.invoiceUrl ?? "",
    proofUrl: payment?.proofUrl ?? "",
    beneficiary: payment?.beneficiary ?? "",
    plusTaxes: payment?.plusTaxes ?? false,
    deposit: payment?.deposit ?? false,
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: Exclude<keyof typeof draft, "plusTaxes" | "deposit">) => (value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const save = api.finance.savePayment.useMutation({ onSuccess: () => { saved(); onDone(); } });
  const remove = api.finance.removePayment.useMutation({ onSuccess: () => { saved(); onDone(); } });
  const share = parseShare(draft.share);
  const preview =
    share !== null && !Number.isNaN(share) && contract.totalCents !== null
      ? money(paymentAmount({ percentBasisPoints: share, amountCents: null, plusTaxes: draft.plusTaxes }, contract), contract.currency)
      : null;
  // What is left of the total once the other payments are counted, to fill in in one click.
  const others = contract.payments.filter((one) => one.id !== payment?.id);
  const left = paymentsAgainstTotal(contract, others);
  const leftShare =
    left && left.gap > 0 && contract.totalCents && !(contract.taxCents ?? 0) && (left.gap * 10_000) % contract.totalCents === 0 ? (left.gap * 10_000) / contract.totalCents : null;

  return (
    <form
      className="mb-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        const amount = parseMoney(draft.amount);
        if (Number.isNaN(share)) return setProblem("The share should be a percentage between 0 and 100, like 20.");
        if (Number.isNaN(amount)) return setProblem("The amount should be a number, like 39690.");
        if (share === null && amount === null) return setProblem("Give the payment's share of the total, like 20 — or a set amount.");
        if (!draft.dueOn) return setProblem("Give the date the payment is due.");
        save.mutate({
          contractId: contract.id,
          id: payment?.id,
          payment: {
            description: draft.description,
            dueOn: draft.dueOn,
            percentBasisPoints: share,
            amountCents: share !== null ? null : amount,
            plusTaxes: draft.plusTaxes,
            deposit: draft.deposit,
            status: draft.status,
            paidOn: draft.paidOn,
            invoiceUrl: draft.invoiceUrl,
            proofUrl: draft.proofUrl,
            beneficiary: draft.beneficiary,
          },
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-6">
        <Field label="Payment" className="sm:col-span-3">
          <Input value={draft.description} onChange={(e) => set("description")(e.target.value)} placeholder="1st deposit" autoFocus />
        </Field>
        <Field label="Due on" className="sm:col-span-3">
          <Input type="date" value={draft.dueOn} onChange={(e) => set("dueOn")(e.target.value)} />
        </Field>
        <Field label="Share of the total, %" hint={preview ? `= ${preview}` : contract.totalCents === null ? "Give the contract its total to see the amount." : undefined} className="sm:col-span-2">
          <Input value={draft.share} onChange={(e) => set("share")(e.target.value)} inputMode="decimal" placeholder="20" />
        </Field>
        <Field label="Or a set amount" hint="Only where it is not a plain share, like a tax." className="sm:col-span-2">
          <Input value={draft.amount} onChange={(e) => set("amount")(e.target.value)} inputMode="decimal" placeholder="—" disabled={draft.share.trim() !== ""} />
        </Field>
        {!draft.deposit && left && left.gap > 0 && (
          <p className="text-ink-500 self-end pb-2 text-xs font-light sm:col-span-2">
            Left to schedule: {money(left.gap, contract.currency)}
            {leftShare !== null ? ` (${percent(leftShare)})` : ""}.{" "}
            <button
              type="button"
              className="text-brand-700 font-medium hover:underline"
              onClick={() =>
                setDraft((current) => ({ ...current, share: leftShare !== null ? String(leftShare / 100) : "", amount: leftShare !== null ? "" : (left.gap / 100).toFixed(2), plusTaxes: false }))
              }
            >
              Fill it in
            </button>
          </p>
        )}
        <label className="text-ink-700 flex items-center gap-2 text-[13px] font-light sm:col-span-6">
          <input type="checkbox" className="accent-brand-400 h-4 w-4" checked={draft.deposit} onChange={(e) => setDraft((current) => ({ ...current, deposit: e.target.checked }))} />
          A deposit, on top of the contract&apos;s total — like a security deposit or one covering a tax. Not counted against the total.
        </label>
        {(contract.taxCents ?? 0) > 0 && (
          <label className="text-ink-700 flex items-center gap-2 text-[13px] font-light sm:col-span-6">
            <input type="checkbox" className="accent-brand-400 h-4 w-4" checked={draft.plusTaxes} onChange={(e) => setDraft((current) => ({ ...current, plusTaxes: e.target.checked }))} />
            Plus all of the taxes ({money(contract.taxCents, contract.currency)}) — like &ldquo;30% + tax 100%&rdquo;
          </label>
        )}
        <Field label="Status" className="sm:col-span-2">
          <Select value={draft.status} onChange={(e) => set("status")(e.target.value)}>
            {paymentStatusOrder[contract.party].map((status) => (
              <option key={status} value={status}>
                {paymentStatusLabels[status]}
              </option>
            ))}
          </Select>
        </Field>
        {isSettled(draft.status) && (
          <Field label="Paid on" className="sm:col-span-2">
            <Input type="date" value={draft.paidOn} onChange={(e) => set("paidOn")(e.target.value)} />
          </Field>
        )}
        <Field label={contract.party === "SUPPLIER" ? "Invoice from the supplier" : "Our invoice"} className="sm:col-span-3">
          <FileField value={draft.invoiceUrl} onChange={set("invoiceUrl")} label="Invoice" />
        </Field>
        <Field label="Proof of payment" className="sm:col-span-3">
          <FileField value={draft.proofUrl} onChange={set("proofUrl")} label="Proof of payment" />
        </Field>
        {contract.party === "SUPPLIER" && (
          <Field label="Beneficiary" className="sm:col-span-6">
            <Input value={draft.beneficiary} onChange={(e) => set("beneficiary")(e.target.value)} placeholder="The account holder's name" />
          </Field>
        )}
      </div>
      <FormError message={problem ?? (save.error ? friendlyError(save.error) : remove.error ? friendlyError(remove.error) : null)} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : payment ? "Save" : "Add payment"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {payment && (
          <button
            type="button"
            onClick={() => window.confirm(`Remove “${payment.description}”?`) && remove.mutate({ id: payment.id })}
            className="ml-auto text-xs font-light text-[#c03654] hover:underline"
          >
            Remove payment
          </button>
        )}
      </div>
    </form>
  );
}

function CancellationsCard({ contract }: { contract: FullContract }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const saved = useSaved();
  const handled = api.finance.setHandled.useMutation({ onSuccess: saved });
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">Cancellation terms</h2>
        {editing === null && (
          <button type="button" onClick={() => setEditing("new")} className="text-brand-700 text-[13px] font-medium hover:underline">
            + Add deadline
          </button>
        )}
      </div>
      {editing === "new" && <CancellationEditor contract={contract} onDone={() => setEditing(null)} />}
      {contract.cancellations.length === 0 ? (
        editing !== "new" && (
          <p className={`text-sm font-light ${contract.noCancellationTerms ? "text-ink-500" : "text-[#c03654]"}`}>
            {contract.noCancellationTerms
              ? "This contract has no cancellation deadlines."
              : "No cancellation deadlines yet. Add each one in the contract — or, under Edit, say it has none."}
          </p>
        )
      ) : (
        <div className="border-ink-200/60 overflow-x-auto rounded-lg border">
          <table data-row-click className="w-full text-left">
            <thead className="bg-ink-50/60">
              <tr>
                <th className={th}>Cut-off</th>
                <th className={th}>Kind</th>
                <th className={th}>Share</th>
                <th className={th}>Applies to</th>
                <th className={th}>Fee</th>
                <th className={th}>Dealt with</th>
                <th className={th}>{""}</th>
              </tr>
            </thead>
            <tbody>
              {contract.cancellations.map((cancellation) =>
                editing === cancellation.id ? (
                  <tr key={cancellation.id}>
                    <td colSpan={7} className="border-ink-200/40 bg-brand-50/40 border-b p-3">
                      <CancellationEditor contract={contract} cancellation={cancellation} onDone={() => setEditing(null)} />
                    </td>
                  </tr>
                ) : (
                  <tr key={cancellation.id}>
                    <td className={td}>
                      <DueIn on={cancellation.cutoffOn} settled={cancellation.handledOn !== null} />
                    </td>
                    <td className={td} title={cancellationKindHints[cancellation.kind]}>
                      {cancellationKindLabels[cancellation.kind]}
                      {cancellation.remarks && <span className="text-ink-500 line-clamp-2 block text-xs">{cancellation.remarks}</span>}
                    </td>
                    <td className={td}>
                      {cancellation.agreedQuantity !== null
                        ? `${cancellation.agreedQuantity} ${cancellation.counts === "NIGHTS" ? "room-nights" : cancellation.agreedQuantity === 1 ? "room or unit" : "rooms or units"}`
                        : (percent(cancellation.percentBasisPoints) ?? "—")}
                      {cancellation.agreedQuantity !== null && cancellation.percentBasisPoints !== null && (
                        <span className="text-ink-500 block text-xs">{percent(cancellation.percentBasisPoints)}</span>
                      )}
                      {cancellation.counts && (
                        <span className="text-ink-500 block text-xs">{cancellation.counts === "UNITS" ? "whole units" : "room-nights"}</span>
                      )}
                    </td>
                    <td className={`${td} max-w-48`}>
                      {cancellation.appliesTo ?? "—"}
                      {cancellation.roomType && <span className="text-ink-500 block text-xs">{cancellation.roomType}</span>}
                    </td>
                    <td className={td}>{percent(cancellation.feeBasisPoints) ?? "—"}</td>
                    <td className={td}>
                      <input
                        type="checkbox"
                        className="accent-brand-400 h-4 w-4"
                        checked={cancellation.handledOn !== null}
                        onChange={(e) => handled.mutate({ id: cancellation.id, handled: e.target.checked })}
                        aria-label="Dealt with"
                      />
                    </td>
                    <td className={td}>
                      {editing === null && (
                        <button type="button" onClick={() => setEditing(cancellation.id)} className="text-brand-700 text-xs hover:underline">
                          Edit
                        </button>
                      )}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function CancellationEditor({
  contract,
  cancellation,
  onDone,
}: {
  contract: FullContract;
  cancellation?: Cancellation;
  onDone: () => void;
}) {
  const saved = useSaved();
  const kinds = cancellationKindOrder[contract.party];
  const [draft, setDraft] = useState({
    kind: cancellation?.kind ?? kinds[0]!,
    cutoffOn: dayInput(cancellation?.cutoffOn ?? null),
    share: shareInput(cancellation?.percentBasisPoints ?? null),
    appliesTo: cancellation?.appliesTo ?? "",
    roomType: cancellation?.roomType ?? "",
    fee: shareInput(cancellation?.feeBasisPoints ?? null),
    remarks: cancellation?.remarks ?? "",
    counts: (cancellation?.counts ?? "") as "" | "UNITS" | "NIGHTS",
    agreed: cancellation?.agreedQuantity != null ? String(cancellation.agreedQuantity) : "",
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: Exclude<keyof typeof draft, "counts">) => (value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const save = api.finance.saveCancellation.useMutation({ onSuccess: () => { saved(); onDone(); } });
  const remove = api.finance.removeCancellation.useMutation({ onSuccess: () => { saved(); onDone(); } });

  return (
    <form
      className="mb-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        const share = parseShare(draft.share);
        const fee = parseShare(draft.fee);
        if (Number.isNaN(share) || Number.isNaN(fee)) return setProblem("Shares and fees are percentages between 0 and 100, like 10.");
        if (!draft.cutoffOn) return setProblem("Give the cut-off date.");
        const agreed = draft.agreed.trim() === "" ? null : Number(draft.agreed.replace(/[\s',]/g, ""));
        if (agreed !== null && (!Number.isInteger(agreed) || agreed < 0)) return setProblem("The number that may go is a whole number, like 3.");
        save.mutate({
          contractId: contract.id,
          id: cancellation?.id,
          cancellation: {
            kind: draft.kind as CancellationKind,
            cutoffOn: draft.cutoffOn,
            percentBasisPoints: share,
            appliesTo: draft.appliesTo,
            roomType: draft.roomType,
            feeBasisPoints: fee,
            remarks: draft.remarks,
            counts: draft.counts === "" ? null : draft.counts,
            agreedQuantity: agreed,
          },
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-6">
        <Field label="Kind" hint={cancellationKindHints[draft.kind as CancellationKind]} className="sm:col-span-3">
          <Select value={draft.kind} onChange={(e) => set("kind")(e.target.value)}>
            {kinds.map((kind) => (
              <option key={kind} value={kind}>
                {cancellationKindLabels[kind]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Cut-off date" className="sm:col-span-3">
          <Input type="date" value={draft.cutoffOn} onChange={(e) => set("cutoffOn")(e.target.value)} />
        </Field>
        {/* What can go, and how many — the agreement's own number when it gives one (the team, 2026-12-16). */}
        <Field label="What can be cancelled" hint="Whole rooms or units go for their whole stay; room-nights can go one by one." className="sm:col-span-6">
          <Select value={draft.counts} onChange={(e) => setDraft((current) => ({ ...current, counts: e.target.value as "" | "UNITS" | "NIGHTS" }))}>
            <option value="">Not said — show both</option>
            <option value="UNITS">Whole rooms or units, for their whole stay</option>
            <option value="NIGHTS">Room-nights</option>
          </Select>
        </Field>
        <Field label="Share that may go, %" hint="Worked out from what the stock sheet holds under the contract." className="sm:col-span-2">
          <Input value={draft.share} onChange={(e) => set("share")(e.target.value)} inputMode="decimal" placeholder="10" />
        </Field>
        <Field label={draft.counts === "NIGHTS" ? "Or the agreement's number of room-nights" : "Or the agreement's number of rooms or units"} hint="Used instead of the share, as the agreement says it." className="sm:col-span-2">
          <Input value={draft.agreed} onChange={(e) => set("agreed")(e.target.value)} inputMode="numeric" placeholder="3" />
        </Field>
        <Field label="Applies to (as written)" hint="A note from the agreement — not counted." className="sm:col-span-2">
          <Input value={draft.appliesTo} onChange={(e) => set("appliesTo")(e.target.value)} placeholder="63 room-nights" />
        </Field>
        <Field label="Fee, %" className="sm:col-span-3">
          <Input value={draft.fee} onChange={(e) => set("fee")(e.target.value)} inputMode="decimal" placeholder="30" />
        </Field>
        <Field label="Room type" className="sm:col-span-3">
          <Input value={draft.roomType} onChange={(e) => set("roomType")(e.target.value)} placeholder="ROH (King)" />
        </Field>
        <Field label="Remarks" className="sm:col-span-6">
          <Input value={draft.remarks} onChange={(e) => set("remarks")(e.target.value)} placeholder="630 room-nights in total" />
        </Field>
      </div>
      <FormError message={problem ?? (save.error ? friendlyError(save.error) : remove.error ? friendlyError(remove.error) : null)} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Saving…" : cancellation ? "Save" : "Add deadline"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {cancellation && (
          <button
            type="button"
            onClick={() => window.confirm("Remove this cancellation deadline?") && remove.mutate({ id: cancellation.id })}
            className="ml-auto text-xs font-light text-[#c03654] hover:underline"
          >
            Remove deadline
          </button>
        )}
      </div>
    </form>
  );
}
