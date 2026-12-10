"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";

import { Button, Field, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { PrintButton } from "~/app/_components/print-button";
import { inClientCurrency, markupOf, paymentLabel, rateOf, rateText, serviceStatuses, servicePayments, serviceTotals, serviceUnits, statusOf, withMarkup, type ServicePaymentKey, type ServiceStatusKey } from "~/lib/client-services";
import { CURRENCIES } from "~/lib/currency";
import { formatDate, formatMoney } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Service = RouterOutputs["clientService"]["list"][number];
type Suppliers = RouterOutputs["clientService"]["suppliers"];

const cents = (text: string) => {
  const value = Number(text.replace(/[^\d.,-]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", "."));
  return Number.isFinite(value) ? Math.round(value * 100) : NaN;
};
const amount = (value: number) => (value / 100).toFixed(2);
const percent = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
};

/**
 * Services for the client besides the rooms (doc §4.15, the owner 2026-12-10: "sometimes they
 * require additional services, and we may contract those services with a third party"): airport
 * transfers, a meeting room, parking, catering. Each is supplied by one of the event's
 * contractors, a property, or someone named; sold through us with a markup, or arranged by us
 * and paid by the client to the supplier directly. Proposed to the client on a page of its own.
 */
export function ClientServices({ salesRequestId }: { salesRequestId: string }) {
  const services = api.clientService.list.useQuery({ salesRequestId });
  const agreementCurrency = api.clientService.agreementCurrency.useQuery({ salesRequestId }).data ?? null;
  const [editing, setEditing] = useState<Service | "new" | null>(null);
  const rows = services.data ?? [];
  /** Options of a choice, numbered in the order added (doc §4.15). */
  const choices = [...new Set(rows.map((service) => service.choice).filter((one): one is string => Boolean(one)))];
  /** Proposal headings over several services, in the order first used. */
  const sections = [...new Set(rows.map((service) => service.section).filter((one): one is string => Boolean(one)))];
  const optionOf = (service: Service) => (service.choice ? rows.filter((one) => one.choice === service.choice).indexOf(service) + 1 : null);
  const shown = rows.filter((service) => service.status === "PROPOSED" || service.status === "ACCEPTED");

  // What we earn on what the client accepted, per currency — never added across currencies.
  const earned = new Map<string, { price: number; margin: number }>();
  for (const service of rows) {
    if (service.status !== "ACCEPTED" || service.payment !== "THROUGH_US") continue;
    const totals = serviceTotals(service.lines, service.payment, rateOf(service));
    const sum = earned.get(service.currency) ?? { price: 0, margin: 0 };
    earned.set(service.currency, { price: sum.price + totals.priceCents, margin: sum.margin + totals.marginCents });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-ink-500 max-w-2xl text-[13px] font-light">
          Anything the client needs besides the rooms: transfers, a meeting room, parking, catering. Price it from a contractor's quote, a property or any supplier, then sell it with our markup, or arrange it for the client
          to pay the supplier directly.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {shown.length > 0 && <ClientLink salesRequestId={salesRequestId} />}
          {shown.length > 0 && (
            <Link href={`/sales/${salesRequestId}/services`} target="_blank" className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-4 py-2 text-[13px] font-light">
              Proposal for the client →
            </Link>
          )}
          <Button onClick={() => setEditing("new")}>+ Add a service</Button>
        </div>
      </div>

      {earned.size > 0 && (
        <p className="text-ink-700 text-[13px]">
          Accepted, sold through us:{" "}
          {[...earned].map(([currency, sum]) => `${formatMoney(sum.price, currency)} (margin ${formatMoney(sum.margin, currency)})`).join(" · ")}
        </p>
      )}

      {services.isLoading ? (
        <p className="text-ink-500 text-[13px] font-light">Loading…</p>
      ) : rows.length === 0 ? (
        <button
          type="button"
          onClick={() => setEditing("new")}
          className="border-ink-300 text-ink-500 hover:border-brand-300 hover:text-brand-700 w-full rounded-xl border border-dashed px-4 py-10 text-[13px] font-light"
        >
          No services yet. Add airport transfers, a meeting room, parking or catering for this client.
        </button>
      ) : (
        <>
          {/* Under each proposal heading, its services and options; then those on their own. */}
          {[...sections, null].map((section) => {
            const these = rows.filter((service) => (service.section ?? null) === section);
            if (!these.length) return null;
            // In the order added; a choice's options together where its first one was added.
            const block = (
              <>
                {these.map((service, index) => {
                  if (!service.choice)
                    return <ServiceCard key={service.id} service={service} salesRequestId={salesRequestId} agreementCurrency={agreementCurrency} onEdit={() => setEditing(service)} />;
                  if (these.findIndex((one) => one.choice === service.choice) !== index) return null;
                  const options = rows.filter((one) => one.choice === service.choice);
                  const chosen = options.find((one) => one.status === "ACCEPTED");
                  return (
                    <div key={`choice-${service.choice}`} className="border-brand-200 space-y-3 rounded-2xl border border-dashed p-3">
                      <p className="text-ink-900 px-1 text-[13px] font-medium">
                        {service.choice} — {options.length} {options.length === 1 ? "option" : "options"}, the client chooses one
                        {chosen && <span className="text-[#1f7a4d]"> · chose {chosen.title}</span>}
                      </p>
                      {options.map((one) => (
                        <ServiceCard key={one.id} service={one} option={optionOf(one)} salesRequestId={salesRequestId} agreementCurrency={agreementCurrency} onEdit={() => setEditing(one)} />
                      ))}
                    </div>
                  );
                })}
              </>
            );
            return section ? (
              <div key={section} className="space-y-3">
                <h3 className="text-ink-900 border-ink-200 border-b pb-1 text-[15px] font-semibold">{section}</h3>
                {block}
              </div>
            ) : (
              <Fragment key="alone">{block}</Fragment>
            );
          })}
        </>
      )}

      {rows.length > 0 && <ProposalPage salesRequestId={salesRequestId} />}

      {editing && <ServiceEditor salesRequestId={salesRequestId} service={editing === "new" ? null : editing} agreementCurrency={agreementCurrency} choices={choices} sections={sections} onClose={() => setEditing(null)} />}
    </div>
  );
}

/**
 * The client's link to the proposal (2026-12-10): made with one click and copied; it shows the
 * proposal as it is now, without sign-in, until turned off.
 */
function ClientLink({ salesRequestId }: { salesRequestId: string }) {
  const utils = api.useUtils();
  const page = api.clientService.page.useQuery({ salesRequestId });
  const [copied, setCopied] = useState(false);
  const url = (token: string) => `${window.location.origin}/services/${token}`;
  const copy = (token: string) => void navigator.clipboard?.writeText(url(token)).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)));
  const share = api.clientService.share.useMutation({
    onSuccess: ({ token }) => (copy(token), void utils.clientService.page.invalidate({ salesRequestId }), void utils.audit.invalidate()),
  });
  const unshare = api.clientService.unshare.useMutation({ onSuccess: () => (void utils.clientService.page.invalidate({ salesRequestId }), void utils.audit.invalidate()) });
  const token = page.data?.shareToken;
  if (!page.data) return null;
  if (!token)
    return (
      <button
        type="button"
        disabled={share.isPending}
        onClick={() => share.mutate({ salesRequestId })}
        className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-4 py-2 text-[13px] font-light disabled:opacity-50"
      >
        Client link
      </button>
    );
  return (
    <span className="border-brand-200 bg-brand-50 flex items-center gap-2 rounded-full border px-3 py-1.5 text-[13px]">
      <a href={url(token)} target="_blank" rel="noreferrer" className="text-brand-700 max-w-[180px] truncate hover:underline" title={url(token)}>
        Client link
      </a>
      <button type="button" onClick={() => copy(token)} className="text-ink-700 hover:underline">
        {copied ? "Copied ✓" : "Copy"}
      </button>
      <button
        type="button"
        disabled={unshare.isPending}
        onClick={() => window.confirm("Turn the client link off? It stops working for anyone who has it.") && unshare.mutate({ salesRequestId })}
        className="text-[#c03654] hover:underline"
      >
        Turn off
      </button>
    </span>
  );
}

/**
 * The proposal page's own text, for all its services (doc §4.15, 2026-12-10): an opening section,
 * notes shown once at the bottom (Vehicles, Included, To book…), and whether the total shows.
 */
function ProposalPage({ salesRequestId }: { salesRequestId: string }) {
  const page = api.clientService.page.useQuery({ salesRequestId });
  const [open, setOpen] = useState(false);
  if (!page.data) return null;
  const { introTitle, intro, notes, hideTotal } = page.data;
  const empty = !intro && notes.length === 0 && !hideTotal;
  return (
    <section className="border-ink-200/70 rounded-xl border border-dashed bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-ink-900 text-[15px] font-medium">Text for the whole proposal</h3>
          <p className="text-ink-500 mt-0.5 text-xs font-light">An opening at the top and notes once at the bottom of the client's proposal, for all the services: vehicles, what is included, how to book, conditions.</p>
        </div>
        <button type="button" onClick={() => setOpen(true)} className="text-brand-700 text-[13px] hover:underline">
          {empty ? "+ Add text" : "Edit"}
        </button>
      </div>
      {!empty && (
        <div className="text-ink-700 mt-3 space-y-1 text-[13px] font-light">
          {intro && (
            <p>
              <span className="text-ink-900 font-medium">{introTitle || "The service"}:</span> {intro.length > 160 ? `${intro.slice(0, 160)}…` : intro}
            </p>
          )}
          {notes.length > 0 && (
            <p>
              <span className="text-ink-900 font-medium">Notes:</span> {notes.map((note) => `${note.heading || "Untitled"} (${note.points.length})`).join(" · ")}
            </p>
          )}
          {hideTotal && <p className="text-ink-500">The total We Lodge invoices is hidden from the client.</p>}
        </div>
      )}
      {open && <ProposalPageEditor salesRequestId={salesRequestId} page={page.data} onClose={() => setOpen(false)} />}
    </section>
  );
}

type PageData = RouterOutputs["clientService"]["page"];

function ProposalPageEditor({ salesRequestId, page, onClose }: { salesRequestId: string; page: PageData; onClose: () => void }) {
  const utils = api.useUtils();
  const save = api.clientService.savePage.useMutation({
    onSuccess: () => {
      void utils.clientService.page.invalidate({ salesRequestId });
      void utils.audit.invalidate();
      onClose();
    },
  });
  const [introTitle, setIntroTitle] = useState(page.introTitle ?? "");
  const [intro, setIntro] = useState(page.intro ?? "");
  const [hideTotal, setHideTotal] = useState(page.hideTotal);
  const [notes, setNotes] = useState(page.notes.length ? page.notes.map((note) => ({ heading: note.heading, points: note.points.join("\n") })) : [{ heading: "", points: "" }]);
  const setNote = (index: number, change: Partial<{ heading: string; points: string }>) => setNotes(notes.map((note, i) => (i === index ? { ...note, ...change } : note)));
  const move = (index: number, by: number) => {
    const next = [...notes];
    const [one] = next.splice(index, 1);
    next.splice(index + by, 0, one!);
    setNotes(next);
  };

  return (
    <Popup title="Text for the whole proposal" subtitle="Shown once on the client's proposal, for all the services." onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
          <Field label="Opening heading — optional" hint="The service, when left empty.">
            <Input value={introTitle} onChange={(e) => setIntroTitle(e.target.value)} placeholder="The service" />
          </Field>
          <Field label="Opening text — optional" hint="At the top of the page, before the services.">
            <Textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={3} placeholder="Private transfers between the airport and the hotel, operated through the hotel's concierge. Your driver waits in the arrivals hall with a name sign." />
          </Field>
        </div>

        <div>
          <span className="text-ink-700 mb-1 block text-[13px] font-medium">Notes at the bottom</span>
          <p className="text-ink-500 mb-2 text-xs font-light">Each with a heading and its points, one per line. Shown side by side, after the last service.</p>
          <div className="space-y-3">
            {notes.map((note, index) => (
              <div key={index} className="border-ink-200 rounded-lg border p-3">
                <div className="flex items-center gap-2">
                  <Input value={note.heading} onChange={(e) => setNote(index, { heading: e.target.value })} placeholder={["Vehicles", "Included", "To book", "Conditions"][index % 4]} aria-label="Heading" className="flex-1" />
                  <button type="button" disabled={index === 0} onClick={() => move(index, -1)} className="text-ink-500 px-1 disabled:opacity-30" aria-label="Move up">
                    ↑
                  </button>
                  <button type="button" disabled={index === notes.length - 1} onClick={() => move(index, 1)} className="text-ink-500 px-1 disabled:opacity-30" aria-label="Move down">
                    ↓
                  </button>
                  <button type="button" onClick={() => setNotes(notes.filter((_, i) => i !== index))} className="text-ink-400 px-1 text-lg leading-none hover:text-[#c03654]" aria-label="Remove section">
                    ×
                  </button>
                </div>
                <Textarea value={note.points} onChange={(e) => setNote(index, { points: e.target.value })} rows={3} placeholder={"One point per line\nAnother point"} aria-label="Points" className="mt-2" />
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setNotes([...notes, { heading: "", points: "" }])} className="text-brand-700 mt-2 text-[13px] hover:underline">
            + Add a section
          </button>
        </div>

        <label className="flex cursor-pointer items-start gap-2 text-[13px]">
          <input type="checkbox" checked={hideTotal} onChange={(e) => setHideTotal(e.target.checked)} className="accent-brand-600 mt-0.5" />
          <span>
            <span className="text-ink-900 font-medium">Hide the total We Lodge invoices</span>
            <span className="text-ink-500 block text-xs font-light">For prices the client picks per group, where adding them up would confuse.</span>
          </span>
        </label>

        <FormError message={friendlyError(save.error)} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={save.isPending}
            onClick={() =>
              save.mutate({
                salesRequestId,
                introTitle: introTitle.trim() || null,
                intro: intro.trim() || null,
                notes: notes.map((note) => ({ heading: note.heading.trim(), points: note.points.split("\n").map((line) => line.replace(/^[\s•\-*]+/, "").trim()).filter(Boolean) })),
                hideTotal,
              })
            }
          >
            Save
          </Button>
        </div>
      </div>
    </Popup>
  );
}

function ServiceCard({ service, option = null, salesRequestId, agreementCurrency, onEdit }: { service: Service; option?: number | null; salesRequestId: string; agreementCurrency: string | null; onEdit: () => void }) {
  const utils = api.useUtils();
  const refresh = () => (void utils.clientService.list.invalidate({ salesRequestId }), void utils.audit.invalidate());
  const setStatus = api.clientService.setStatus.useMutation({ onSuccess: refresh });
  const remove = api.clientService.remove.useMutation({ onSuccess: refresh });
  const direct = service.payment === "DIRECT";
  const rate = rateOf(service);
  const supplierCurrency = service.supplierCurrency ?? service.currency;
  const twoCurrencies = supplierCurrency !== service.currency;
  const totals = serviceTotals(service.lines, service.payment, rate);
  const status = statusOf(service.status);
  const supplier = service.contractor ? (
    <Link href={`/events/${service.contractor.eventId}/contractors/${service.contractor.id}`} className="text-brand-700 hover:underline">
      {service.contractor.name}
    </Link>
  ) : service.property ? (
    <Link href={`/properties/${service.property.id}`} className="text-brand-700 hover:underline">
      {service.property.name}
    </Link>
  ) : (
    (service.supplierName ?? "no supplier chosen")
  );
  const next: { to: ServiceStatusKey; label: string }[] =
    service.status === "DRAFT"
      ? [{ to: "PROPOSED", label: "Mark as proposed" }]
      : service.status === "PROPOSED"
        ? [
            { to: "ACCEPTED", label: service.choice ? "Client chose this" : "Client accepted" },
            { to: "DECLINED", label: "Client declined" },
          ]
        : [{ to: "PROPOSED", label: "Back to proposed" }];
  const th = "text-ink-500 px-2 py-1.5 text-left text-[11px] font-medium tracking-wide uppercase";
  const td = "px-2 py-1.5 align-top";

  return (
    <section className="border-ink-200/70 rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-ink-900 text-[15px] font-medium">
              {option !== null && <span className="text-brand-700">Option {option} — </span>}
              {service.title}
            </h3>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${status.style}`}>{status.label}</span>
            <span className={`rounded-full border px-2 py-0.5 text-[11px] ${direct ? "border-[#f5c27a] text-[#8a4b00]" : "border-brand-200 text-brand-700"}`}>{paymentLabel(service.payment)}</span>
            {service.inAgreement && <span className="bg-brand-50 text-brand-800 rounded-full px-2 py-0.5 text-[11px]">In the agreement</span>}
          </div>
          <p className="text-ink-500 mt-0.5 text-xs font-light">
            Supplier: {supplier}
            {service.quote && <> · from their quote “{service.quote.title}”</>} · added by {service.createdBy?.name ?? service.createdBy?.email ?? "someone"}, {formatDate(service.createdAt)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-ink-900 text-[16px] font-medium">{formatMoney(totals.priceCents, service.currency)}</p>
          <p className="text-ink-500 text-xs font-light">
            {direct
              ? "paid by the client to the supplier"
              : `we pay ${formatMoney(totals.costCents, supplierCurrency)}${twoCurrencies ? ` (${formatMoney(totals.costInClientCents, service.currency)})` : ""} · margin ${formatMoney(totals.marginCents, service.currency)}${totals.costInClientCents ? ` (${percent((totals.marginCents / totals.costInClientCents) * 100)})` : ""}`}
          </p>
          {twoCurrencies && !direct && <p className="text-ink-500 text-xs font-light">priced at {rateText(supplierCurrency, service.currency, rate)}</p>}
        </div>
      </div>

      {service.inAgreement && agreementCurrency && agreementCurrency !== service.currency && (
        <p className="mt-2 rounded-md border border-[#f5c27a] bg-[#fff8ec] px-2 py-1 text-xs text-[#8a4b00]">
          The agreement is in {agreementCurrency} and this service in {service.currency}: it is left out of the agreement until both are in the same currency.
        </p>
      )}
      {service.inAgreement && !agreementCurrency && <p className="text-ink-500 mt-2 text-xs font-light">Goes into the agreement once the client has an offer.</p>}
      {service.description && <p className="text-ink-700 mt-2 text-[13px] font-light whitespace-pre-line">{service.description}</p>}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-ink-200/70 border-b">
              <th className={`${th} w-12`}>Qty</th>
              <th className={th}>What</th>
              <th className={`${th} text-right`}>{direct ? "Supplier's price" : "We pay"}</th>
              {!direct && <th className={`${th} text-right`}>Client price</th>}
              {!direct && <th className={`${th} text-right`}>Markup</th>}
              <th className={`${th} text-right`}>Client total</th>
            </tr>
          </thead>
          <tbody>
            {service.lines.map((line) => {
              const markup = markupOf(line, rate);
              return (
                <tr key={line.id} className="border-ink-100 border-b last:border-0">
                  <td className={`${td} text-ink-700`}>{line.quantity} ×</td>
                  <td className={`${td} text-ink-900`}>
                    {line.description}
                    {line.unit && <span className="text-ink-500 font-light"> · {line.unit}</span>}
                  </td>
                  <td className={`${td} text-ink-700 text-right whitespace-nowrap`}>
                    {formatMoney(line.costCents, supplierCurrency)}
                    {twoCurrencies && <span className="text-ink-500 block text-xs font-light">{formatMoney(inClientCurrency(line.costCents, rate), service.currency)}</span>}
                  </td>
                  {!direct && <td className={`${td} text-ink-900 text-right whitespace-nowrap`}>{formatMoney(line.priceCents, service.currency)}</td>}
                  {!direct && <td className={`${td} text-right whitespace-nowrap ${markup !== null && markup < 0 ? "text-[#c03654]" : "text-ink-500"}`}>{markup === null ? "—" : percent(markup)}</td>}
                  <td className={`${td} text-ink-900 text-right whitespace-nowrap`}>{formatMoney(line.quantity * line.priceCents, service.currency)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {service.notes && <p className="text-ink-500 mt-2 text-xs font-light whitespace-pre-line">Our notes: {service.notes}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
        <button type="button" onClick={onEdit} className="text-brand-700 hover:underline">
          Edit
        </button>
        {next.map((one) => (
          <button key={one.to} type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: service.id, status: one.to })} className="text-brand-700 font-medium hover:underline disabled:opacity-50">
            {one.label}
          </button>
        ))}
        <Link href={`/sales/${salesRequestId}/services?ids=${service.id}`} target="_blank" className="text-ink-700 hover:underline">
          Preview for the client
        </Link>
        <button type="button" onClick={() => window.confirm(`Remove “${service.title}”?`) && remove.mutate({ id: service.id })} className="text-[#c03654] hover:underline">
          Remove
        </button>
      </div>
    </section>
  );
}

type LineDraft = { description: string; unit: string; quantity: string; cost: string; price: string };
const emptyLine = (): LineDraft => ({ description: "", unit: "per trip", quantity: "1", cost: "", price: "" });

function ServiceEditor({
  salesRequestId,
  service,
  agreementCurrency,
  choices,
  sections,
  onClose,
}: {
  salesRequestId: string;
  service: Service | null;
  agreementCurrency: string | null;
  choices: string[];
  sections: string[];
  onClose: () => void;
}) {
  const utils = api.useUtils();
  const suppliers = api.clientService.suppliers.useQuery({ salesRequestId });
  const save = api.clientService.save.useMutation({
    onSuccess: () => {
      void utils.clientService.list.invalidate({ salesRequestId });
      void utils.audit.invalidate();
      onClose();
    },
  });
  const [title, setTitle] = useState(service?.title ?? "");
  const [payment, setPayment] = useState<ServicePaymentKey>(service?.payment ?? "THROUGH_US");
  const [supplier, setSupplier] = useState(service?.contractorId ? `c:${service.contractorId}` : service?.propertyId ? `p:${service.propertyId}` : service?.supplierName ? "other" : "");
  const [supplierName, setSupplierName] = useState(service?.supplierName ?? "");
  const [quoteId, setQuoteId] = useState(service?.quoteId ?? "");
  const [currency, setCurrency] = useState(service?.currency ?? "USD");
  const [description, setDescription] = useState(service?.description ?? "");
  const [notes, setNotes] = useState(service?.notes ?? "");
  const [markup, setMarkup] = useState("");
  const [inAgreement, setInAgreement] = useState(service?.inAgreement ?? false);
  const [supplierCurrency, setSupplierCurrency] = useState(service?.supplierCurrency ?? service?.currency ?? "USD");
  const [rateInput, setRateInput] = useState(service?.exchangeRate ? String(service.exchangeRate) : "");
  const [choice, setChoice] = useState(service?.choice ?? "");
  const [section, setSection] = useState(service?.section ?? "");
  const [lines, setLines] = useState<LineDraft[]>(
    service?.lines.map((line) => ({ description: line.description, unit: line.unit ?? "", quantity: String(line.quantity), cost: amount(line.costCents), price: amount(line.priceCents) })) ?? [emptyLine()],
  );
  const [problem, setProblem] = useState<string | null>(null);

  const direct = payment === "DIRECT";
  // A supplier paid in another currency than the client's: priced at a rate (2026-12-10).
  const twoCurrencies = !direct && supplierCurrency !== currency;
  const todays = api.clientService.rate.useQuery({ from: supplierCurrency, to: currency }, { enabled: twoCurrencies });
  useEffect(() => {
    if (twoCurrencies && !rateInput && todays.data) setRateInput(String(Number(todays.data.rate.toPrecision(6))));
  }, [twoCurrencies, rateInput, todays.data]);
  const rateValue = twoCurrencies ? Number(rateInput.replace(",", ".")) : 1;
  const rate = Number.isFinite(rateValue) && rateValue > 0 ? rateValue : null;
  const supplierCur = direct ? currency : supplierCurrency;
  const contractor = supplier.startsWith("c:") ? suppliers.data?.contractors.find((one) => one.id === supplier.slice(2)) : undefined;
  const markupValue = markup.trim() === "" ? null : Number(markup.replace(",", "."));
  const priced = (line: LineDraft, value = markupValue, at = rate) =>
    value !== null && Number.isFinite(value) && at !== null && line.cost.trim() && Number.isFinite(cents(line.cost)) ? amount(withMarkup(cents(line.cost), value, at)) : line.price;
  // A new rate carries the markup to the client's prices.
  useEffect(() => {
    if (markupValue !== null && rate !== null) setLines((now) => now.map((line) => ({ ...line, price: priced(line, markupValue, rate) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the rate changes
  }, [rate]);
  const setLine = (index: number, change: Partial<LineDraft>) =>
    setLines(lines.map((line, i) => {
      if (i !== index) return line;
      const next = { ...line, ...change };
      // A new supplier price carries the markup to the client's price.
      return "cost" in change && markupValue !== null ? { ...next, price: priced(next) } : next;
    }));

  /** A contractor's quote: its lines become the service's, at the supplier's prices. */
  const fromQuote = (id: string) => {
    setQuoteId(id);
    const quote = contractor?.quotes.find((one) => one.id === id);
    if (!quote) return;
    // The quote's currency is the supplier's; the client's stays as chosen.
    setSupplierCurrency(quote.currency);
    if (quote.currency !== supplierCurrency) setRateInput("");
    if (!title.trim()) setTitle(quote.title);
    // In another currency, the client's prices wait for the rate.
    const same = quote.currency === currency;
    const copied: LineDraft[] = quote.lines.length
      ? quote.lines.map((line) => ({ description: line.description, unit: line.unit ?? "", quantity: String(line.quantity), cost: amount(line.unitPriceCents), price: same ? amount(line.unitPriceCents) : "" }))
      : [{ description: quote.title, unit: "once", quantity: "1", cost: amount(quote.amountCents ?? 0), price: same ? amount(quote.amountCents ?? 0) : "" }];
    setLines(markupValue !== null && same ? copied.map((line) => ({ ...line, price: priced(line, markupValue, 1) })) : copied);
  };

  const submit = () => {
    setProblem(null);
    const parsed = lines
      .filter((line) => line.description.trim() || line.cost.trim() || line.price.trim())
      .map((line) => ({
        description: line.description.trim(),
        unit: line.unit.trim() || undefined,
        quantity: Number(line.quantity),
        costCents: cents(line.cost || "0"),
        priceCents: direct ? cents(line.cost || "0") : line.price ? cents(line.price) : inClientCurrency(cents(line.cost || "0"), rate ?? 1),
      }));
    if (parsed.some((line) => !Number.isInteger(line.quantity) || line.quantity < 1)) return setProblem("Each line needs a whole number of at least 1.");
    if (parsed.some((line) => !Number.isFinite(line.costCents) || !Number.isFinite(line.priceCents))) return setProblem("A price could not be read — type it like 367.50.");
    if (twoCurrencies && rate === null) return setProblem(`Give the rate from ${supplierCurrency} to ${currency}, like 0.18.`);
    save.mutate({
      id: service?.id,
      salesRequestId,
      title: title.trim(),
      payment,
      contractorId: supplier.startsWith("c:") ? supplier.slice(2) : null,
      propertyId: supplier.startsWith("p:") ? supplier.slice(2) : null,
      supplierName: supplier === "other" ? supplierName.trim() || undefined : undefined,
      quoteId: supplier.startsWith("c:") && quoteId ? quoteId : null,
      currency,
      supplierCurrency: twoCurrencies ? supplierCurrency : null,
      exchangeRate: twoCurrencies ? rate : null,
      inAgreement: payment === "THROUGH_US" && inAgreement,
      choice: choice.trim() || undefined,
      section: section.trim() || undefined,
      description: description.trim() || undefined,
      notes: notes.trim() || undefined,
      lines: parsed,
    });
  };

  const totals = serviceTotals(
    lines.map((line) => {
      const cost = cents(line.cost || "0") || 0;
      return { quantity: Number(line.quantity) || 0, costCents: cost, priceCents: direct ? cost : line.price ? cents(line.price) || 0 : inClientCurrency(cost, rate ?? 1) };
    }),
    payment,
    rate ?? 1,
  );
  const cell = "border-ink-200 focus:border-brand-400 w-full min-w-0 rounded-md border bg-white px-2 py-1.5 text-[13px] outline-none";

  return (
    <Popup title={service ? "Edit service" : "Add a service"} subtitle="Something the client needs besides the rooms, from a contractor, a property or another supplier." onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
          <Field label="What it is">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Airport transfers GIG ⇄ hotel" />
          </Field>
          <Field label={direct ? "Currency" : "Client's currency"}>
            <Select
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value);
                setRateInput("");
              }}
            >
              {CURRENCIES.map((one) => (
                <option key={one}>{one}</option>
              ))}
            </Select>
          </Field>
        </div>

        <fieldset>
          <legend className="text-ink-700 mb-1.5 text-[13px] font-medium">Who the client pays</legend>
          <div className="grid gap-2 md:grid-cols-2">
            {servicePayments.map((one) => (
              <label key={one.key} className={`flex cursor-pointer gap-2 rounded-lg border px-3 py-2 text-[13px] ${payment === one.key ? "border-brand-400 bg-brand-50" : "border-ink-200 bg-white"}`}>
                <input type="radio" name="payment" checked={payment === one.key} onChange={() => setPayment(one.key)} className="accent-brand-600 mt-0.5" />
                <span>
                  <span className="text-ink-900 block font-medium">{one.label}</span>
                  <span className="text-ink-500 block text-xs font-light">{one.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Supplier">
            <Select
              value={supplier}
              onChange={(e) => {
                setSupplier(e.target.value);
                setQuoteId("");
              }}
            >
              <option value="">Choose…</option>
              {(suppliers.data?.contractors.length ?? 0) > 0 && (
                <optgroup label="Contractors at this event">
                  {suppliers.data!.contractors.map((one) => (
                    <option key={one.id} value={`c:${one.id}`}>
                      {one.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {(suppliers.data?.properties.length ?? 0) > 0 && (
                <optgroup label="Properties at this event">
                  {suppliers.data!.properties.map((one) => (
                    <option key={one.id} value={`p:${one.id}`}>
                      {one.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="other">Someone else — type the name</option>
            </Select>
          </Field>
          {supplier === "other" ? (
            <Field label="Supplier's name">
              <Input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="Rio Catering Ltda." />
            </Field>
          ) : contractor ? (
            <Field label="Start from their quote — optional" hint={contractor.quotes.length ? "Its lines and prices are copied in; change them as you like." : "This contractor has no quotes yet."}>
              <Select value={quoteId} onChange={(e) => fromQuote(e.target.value)} disabled={!contractor.quotes.length}>
                <option value="">No quote</option>
                {contractor.quotes.map((quote) => (
                  <option key={quote.id} value={quote.id}>
                    {quote.title}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <div />
          )}
        </div>

        {!direct && (
          <div className="grid gap-3 md:grid-cols-[1fr_2fr]">
            <Field label="Supplier's currency" hint="The currency of their quote, when it is not the client's.">
              <Select
                value={supplierCurrency}
                onChange={(e) => {
                  setSupplierCurrency(e.target.value);
                  setRateInput("");
                }}
              >
                {CURRENCIES.map((one) => (
                  <option key={one}>{one}</option>
                ))}
              </Select>
            </Field>
            {twoCurrencies && (
              <Field
                label="Exchange rate"
                hint={todays.data ? `Today's rate is ${rateText(supplierCurrency, currency, todays.data.rate)} (European Central Bank, ${todays.data.date}). Change it to the rate you will pay at: the margin is worked out at this rate and kept.` : "Type the rate you will pay at: the margin is worked out at it and kept."}
              >
                <div className="flex items-center gap-2 text-[13px]">
                  <span className="text-ink-500 whitespace-nowrap">1 {supplierCurrency} =</span>
                  <Input value={rateInput} onChange={(e) => setRateInput(e.target.value)} inputMode="decimal" className="w-32" />
                  <span className="text-ink-500">{currency}</span>
                </div>
              </Field>
            )}
          </div>
        )}

        {!direct && (
          <Field label="Markup — optional" hint="Applied to each line's supplier price (in the client's currency, at the rate) to give the client's price. A client price can still be changed by hand." className="max-w-xs">
            <div className="flex items-center gap-2">
              <Input
                value={markup}
                onChange={(e) => {
                  setMarkup(e.target.value);
                  const value = e.target.value.trim() === "" ? null : Number(e.target.value.replace(",", "."));
                  if (value !== null && Number.isFinite(value)) setLines(lines.map((line) => ({ ...line, price: priced(line, value) })));
                }}
                placeholder="15"
                inputMode="decimal"
                className="w-24"
              />
              <span className="text-ink-500 text-[13px]">%</span>
            </div>
          </Field>
        )}

        <div>
          <span className="text-ink-700 mb-1.5 block text-[13px] font-medium">Lines</span>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-ink-500 text-left text-[11px] font-medium tracking-wide uppercase">
                  <th className="w-16 px-1 py-1">Qty</th>
                  <th className="px-1 py-1">What</th>
                  <th className="w-32 px-1 py-1">Unit</th>
                  <th className="w-28 px-1 py-1">{direct ? "Supplier's price" : `We pay (each, ${supplierCur})`}</th>
                  {!direct && <th className="w-28 px-1 py-1">Client price (each, {currency})</th>}
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {lines.map((line, index) => (
                  <tr key={index}>
                    <td className="px-1 py-1">
                      <input value={line.quantity} onChange={(e) => setLine(index, { quantity: e.target.value })} inputMode="numeric" aria-label="Quantity" className={cell} />
                    </td>
                    <td className="px-1 py-1">
                      <input value={line.description} onChange={(e) => setLine(index, { description: e.target.value })} placeholder="Car, GIG airport → hotel, up to 4 pax" aria-label="What" className={cell} />
                    </td>
                    <td className="px-1 py-1">
                      <input value={line.unit} onChange={(e) => setLine(index, { unit: e.target.value })} list="service-units" aria-label="Unit" className={cell} />
                    </td>
                    <td className="px-1 py-1">
                      <input value={line.cost} onChange={(e) => setLine(index, { cost: e.target.value })} inputMode="decimal" placeholder="0.00" aria-label="Supplier price" className={cell} />
                    </td>
                    {!direct && (
                      <td className="px-1 py-1">
                        <input
                          value={line.price}
                          onChange={(e) => setLine(index, { price: e.target.value })}
                          inputMode="decimal"
                          placeholder={line.cost && rate !== null ? amount(inClientCurrency(cents(line.cost), rate)) : "0.00"}
                          aria-label="Client price"
                          className={cell}
                        />
                      </td>
                    )}
                    <td className="px-1 py-1 text-center">
                      {lines.length > 1 && (
                        <button type="button" onClick={() => setLines(lines.filter((_, i) => i !== index))} className="text-ink-400 text-lg leading-none hover:text-[#c03654]" aria-label="Remove line">
                          ×
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <datalist id="service-units">
              {serviceUnits.map((unit) => (
                <option key={unit} value={unit} />
              ))}
            </datalist>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
            <button type="button" onClick={() => setLines([...lines, emptyLine()])} className="text-brand-700 text-[13px] hover:underline">
              + Add a line
            </button>
            <p className="text-ink-700 text-[13px]">
              Client pays <span className="font-medium">{formatMoney(totals.priceCents, currency)}</span>
              {!direct && (
                <>
                  {" "}
                  · we pay {formatMoney(totals.costCents, supplierCur)}
                  {twoCurrencies && rate !== null && ` (${formatMoney(totals.costInClientCents, currency)})`} · margin{" "}
                  <span className={totals.marginCents < 0 ? "text-[#c03654]" : "text-[#0a7a47]"}>
                    {formatMoney(totals.marginCents, currency)}
                    {totals.costInClientCents > 0 && ` (${percent((totals.marginCents / totals.costInClientCents) * 100)})`}
                  </span>
                </>
              )}
              {direct && " — to the supplier, directly"}
            </p>
          </div>
        </div>

        {!direct && (
          <label className="flex cursor-pointer items-start gap-2 text-[13px]">
            <input type="checkbox" checked={inAgreement} onChange={(e) => setInAgreement(e.target.checked)} className="accent-brand-600 mt-0.5" />
            <span>
              <span className="text-ink-900 font-medium">Put it in the client's agreement</span>
              <span className="text-ink-500 block text-xs font-light">
                Listed with the rooms in Schedule 2 and 2.1 and added to the agreement's total, so the payments cover it. Signing the agreement accepts it.
                {agreementCurrency && agreementCurrency !== currency ? ` The agreement is in ${agreementCurrency}: the service must be too.` : ""}
              </span>
            </span>
          </label>
        )}

        <Field
          label="Heading on the proposal — optional"
          hint="Services with the same heading are shown under it, like Airport transfers GIG ⇄ Othon Palace over Group A, Group B and Group C. Then name the service by what is its own: Group A — 3 passengers."
        >
          <Input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Airport transfers GIG ⇄ hotel" list="service-sections" />
          <datalist id="service-sections">
            {sections.map((one) => (
              <option key={one} value={one} />
            ))}
          </datalist>
        </Field>

        <Field
          label="One of several options — optional"
          hint="Give options the client chooses between the same name, like Group B: car or van. They are shown as Option 1, 2… and never added together; when the client chooses one, the others are declined."
        >
          <Input value={choice} onChange={(e) => setChoice(e.target.value)} placeholder="Group B" list="service-choices" />
          <datalist id="service-choices">
            {choices.map((one) => (
              <option key={one} value={one} />
            ))}
          </datalist>
        </Field>

        <Field label="For the client — optional" hint="Shown on the proposal: when, for whom, what is included.">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="Arrivals 30 Jun – 3 Jul. Prices include all taxes, waiting time up to 60 minutes." />
        </Field>
        <Field label="Our notes — optional" hint="Never shown to the client.">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
        </Field>

        <FormError message={problem ?? friendlyError(save.error)} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={save.isPending || !title.trim()}>
            {save.isPending ? "Saving…" : service ? "Save" : "Add service"}
          </Button>
        </div>
      </div>
    </Popup>
  );
}

/**
 * The proposal for the client (doc §4.15): the services at the client's prices, in our look, to
 * print or save as a PDF and send. What a supplier charges us and our margin never show; a service
 * the client pays for directly shows the supplier's price and who to pay.
 */
/**
 * The client's proposal for services, in the same look as the room offer (doc §4.11, the owner
 * 2026-12-10: "we need to keep a standard look for offers"): white page, Offer eyebrow, event,
 * prepared for, logo on the right; tables with a purple head and a light total row; a closing box.
 */
export function ServicesProposal({ salesRequestId, ids }: { salesRequestId: string; ids?: string[] }) {
  const proposal = api.clientService.proposal.useQuery({ salesRequestId, ids });
  if (proposal.isLoading) return <p className="text-ink-500 p-10 text-sm font-light">Loading…</p>;
  if (!proposal.data) return <p className="p-10 text-sm text-[#c03654]">{proposal.error?.message ?? "Not found."}</p>;
  return <ServicesProposalView data={proposal.data} />;
}

export type ProposalData = RouterOutputs["clientService"]["proposal"];

/** The proposal itself — for the team signed in, and for the client from their link (doc §4.15). */
export function ServicesProposalView({ data }: { data: ProposalData }) {
  const { client, contact, event, services, introTitle, intro, notes, hideTotal } = data;
  // Options of one choice are never added together: only an option chosen, or the only one left, counts.
  const optionsOf = (choice: string) => services.filter((one) => one.choice === choice);
  const undecided = [...new Set(services.map((one) => one.choice).filter((one): one is string => Boolean(one)))].filter((choice) => optionsOf(choice).length > 1);
  // A choice's options together, where its first one was added; then each heading's services together.
  const byChoice = services.flatMap((service, index) => (!service.choice ? [service] : services.findIndex((one) => one.choice === service.choice) === index ? optionsOf(service.choice) : []));
  const ordered = byChoice.flatMap((service, index) => (!service.section ? [service] : byChoice.findIndex((one) => one.section === service.section) === index ? byChoice.filter((one) => one.section === service.section) : []));
  const ours = new Map<string, number>();
  for (const service of services) {
    if (service.payment !== "THROUGH_US") continue;
    if (service.choice && undecided.includes(service.choice)) continue;
    ours.set(service.currency, (ours.get(service.currency) ?? 0) + service.lines.reduce((sum, line) => sum + line.quantity * line.priceCents, 0));
  }
  const th = "px-3 py-2.5 text-[11px] font-medium tracking-wide text-white uppercase whitespace-nowrap";
  const td = "px-3 py-2.5 align-top text-[13px]";
  // On a phone only the service and its subtotal are columns; the rest is said under it (2026-12-10).
  const wide = "hidden sm:table-cell";

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 pt-6 pb-20 sm:px-8 sm:pt-10 print:max-w-none print:p-0">
      <div className="flex justify-end print:hidden">
        <PrintButton label="Save as PDF or print" />
      </div>
      <article className="rounded-2xl bg-white px-5 py-7 shadow-[0_1px_3px_rgba(0,0,0,0.06)] sm:px-8 sm:py-9 print:rounded-none print:px-0 print:py-0 print:shadow-none">
        <header className="border-ink-200/70 flex flex-wrap items-start justify-between gap-6 border-b pb-6">
          <div>
            <p className="text-brand-700 text-[11px] font-medium tracking-[0.18em] uppercase">Offer · Additional services</p>
            <h1 className="text-ink-900 mt-1 text-2xl font-semibold">{event ?? "Additional services"}</h1>
            <p className="text-ink-500 mt-1 text-sm font-light">
              Prepared for {client}
              {contact ? `, attention of ${contact}` : ""} on {formatDate(new Date())}
            </p>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- an SVG needs no optimisation */}
          <img src="/welodge-logo.svg" alt="We Lodge" width={784} height={146} className="mt-1 h-7 w-auto shrink-0" />
        </header>

        {/* The page's opening, for all its services (doc §4.15). */}
        {intro && (
          <section className="mt-6 break-inside-avoid">
            <h2 className="text-ink-900 mb-1 text-[15px] font-semibold">{introTitle || "The service"}</h2>
            <p className="text-ink-700 text-[13px] leading-relaxed font-light whitespace-pre-line">{intro}</p>
          </section>
        )}

        {services.length === 0 ? (
          <p className="text-ink-700 mt-6 text-[14px] font-light">No services are proposed yet.</p>
        ) : (
          ordered.map((service, index) => {
            const options = service.choice ? optionsOf(service.choice) : [];
            const option = options.length > 1 ? options.indexOf(service) + 1 : null;
            const total = service.lines.reduce((sum, line) => sum + line.quantity * line.priceCents, 0);
            const money = (cents: number) => formatMoney(cents, service.currency);
            // A heading over several services (2026-12-10): "Airport transfers GIG ⇄ hotel", then its groups.
            const opensSection = Boolean(service.section) && ordered[index - 1]?.section !== service.section;
            const under = Boolean(service.section);
            // One of each line: no quantity column, the price says its unit ("Price per trip"), as on the PDF offers.
            const single = service.lines.every((line) => line.quantity === 1);
            const units = [...new Set(service.lines.map((line) => line.unit ?? ""))];
            const priceHeading = single && units.length === 1 && units[0] ? `Price ${units[0]}` : "Price";
            const short = service.description && service.description.length <= 90 && !service.description.includes("\n");
            const Heading = under ? "h3" : "h2";
            return (
              <Fragment key={service.id}>
              {opensSection && (
                <h2 className="text-ink-900 border-ink-200/70 mt-8 border-b pb-2 text-[18px] font-semibold first:mt-6">{service.section}</h2>
              )}
              {option === 1 && (
                <p className="bg-brand-50 text-ink-900 mt-6 rounded-xl px-5 py-3 text-[14px] font-medium">
                  {service.choice}: {options.length} options, choose one. Each has its own price.
                </p>
              )}
              <section className="mt-6 break-inside-avoid">
                <Heading className="text-ink-900 mb-2 text-[15px] font-semibold">
                  {/* "Group B · Option 1 — Car": the choice's name up to its dash, as on the PDF offers. */}
                  {option !== null ? `${service.choice!.split(" — ")[0]} · Option ${option} — ` : ""}
                  {service.title}
                  {short && <span className="text-ink-500 ml-2 text-[13px] font-light">{service.description}</span>}
                </Heading>
                {service.description && !short && <p className="text-ink-700 -mt-1 mb-2 text-[13px] font-light whitespace-pre-line">{service.description}</p>}
                <div className="overflow-x-auto rounded-xl print:overflow-visible">
                  {single ? (
                    <table className="w-full text-left">
                      <thead className="bg-brand-500">
                        <tr>
                          <th className={th}>Service</th>
                          <th className={`${th} text-right`}>{priceHeading}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-ink-200/70 divide-y">
                        {service.lines.map((line, l) => (
                          <tr key={l}>
                            <td className={`${td} text-ink-900 font-medium`}>
                              {line.description}
                              {units.length > 1 && line.unit && <span className="text-ink-500 font-light"> · {line.unit}</span>}
                            </td>
                            <td className={`${td} text-ink-900 text-right font-medium whitespace-nowrap`}>{money(line.priceCents)}</td>
                          </tr>
                        ))}
                      </tbody>
                      {service.lines.length > 1 && (
                        <tfoot>
                          <tr className="bg-brand-50">
                            <td className={`${td} text-ink-900 font-semibold`}>Total</td>
                            <td className={`${td} text-ink-900 text-right text-[15px] font-semibold whitespace-nowrap`}>{money(total)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  ) : (
                  <table className="w-full text-left sm:min-w-[560px] print:min-w-0">
                    <thead className="bg-brand-500">
                      <tr>
                        <th className={th}>Service</th>
                        <th className={`${th} ${wide}`}>Unit</th>
                        <th className={`${th} ${wide} text-right`}>Quantity</th>
                        <th className={`${th} ${wide} text-right`}>Price each</th>
                        <th className={`${th} text-right`}>Subtotal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-ink-200/70 divide-y">
                      {service.lines.map((line, l) => (
                        <tr key={l}>
                          <td className={`${td} text-ink-900 font-medium`}>
                            {line.description}
                            <span className="text-ink-500 mt-0.5 block text-xs font-light sm:hidden">
                              {line.quantity} × {money(line.priceCents)}
                              {line.unit ? ` ${line.unit}` : ""}
                            </span>
                          </td>
                          <td className={`${td} ${wide} text-ink-700`}>{line.unit}</td>
                          <td className={`${td} ${wide} text-right`}>{line.quantity}</td>
                          <td className={`${td} ${wide} text-right whitespace-nowrap`}>{money(line.priceCents)}</td>
                          <td className={`${td} text-ink-900 text-right font-medium whitespace-nowrap`}>{money(line.quantity * line.priceCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-brand-50">
                        <td className={`${td} text-ink-900 font-semibold`}>Total</td>
                        <td className={`${td} ${wide}`} colSpan={3} />
                        <td className={`${td} text-ink-900 text-right text-[15px] font-semibold whitespace-nowrap`}>{money(total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                  )}
                </div>
                {service.payment === "DIRECT" && (
                  <p className="text-ink-700 mt-2 text-[13px] font-light">
                    Arranged by We Lodge, payable directly to {service.supplier ?? "the supplier"} at their price. Not invoiced by We Lodge.
                  </p>
                )}
              </section>
              </Fragment>
            );
          })
        )}

        {/* Notes for all the services, once: Vehicles, Included, To book… side by side. */}
        {notes.length > 0 && (
          <div className="mt-6 grid gap-6 sm:grid-cols-2 print:grid-cols-2">
            {notes.map((note, index) => (
              <section key={index} className="break-inside-avoid">
                {note.heading && <h2 className="text-ink-900 mb-2 text-[15px] font-semibold">{note.heading}</h2>}
                <ul className="text-ink-700 list-outside list-disc space-y-0.5 pl-4 text-[13px] font-light">
                  {note.points.map((point, p) => (
                    <li key={p}>{point}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}

        <section className="bg-brand-50/70 mt-6 rounded-xl px-5 py-4 break-inside-avoid">
          {!hideTotal && ours.size > 0 && (
            <p className="text-ink-900 text-[14px] font-medium">
              Invoiced by We Lodge: {[...ours].map(([currency, sum]) => formatMoney(sum, currency)).join(" + ")}
              {undecided.length > 0 && `, plus the option chosen for ${undecided.join(" and ")}`}
            </p>
          )}
          {!hideTotal && ours.size === 0 && undecided.length > 0 && <p className="text-ink-900 text-[14px] font-medium">Invoiced by We Lodge: the option chosen for {undecided.join(" and ")}.</p>}
          <p className="text-ink-700 mt-1 text-[13px] font-light">Once you are happy with it, tell your contact at We Lodge and we confirm each service with the supplier.</p>
          <p className="text-ink-500 mt-2 text-[11px] font-light">Prices as quoted on the date above, subject to availability until confirmed. We Lodge · welodge.net</p>
        </section>
      </article>
    </div>
  );
}
