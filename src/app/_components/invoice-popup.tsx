"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Combobox } from "~/app/_components/combobox";
import { Button, Field, FormError, friendlyError, Input, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { dayKey } from "~/lib/dates";
import { invoiceMoney } from "~/lib/invoice";
import { api } from "~/trpc/react";

/**
 * Make a client's invoice in AbaNinja from one payment of their contract (doc §7.2, the owner
 * 2026-12-14). The invoice is worded as the team writes it — event code, rooms, total, settlement
 * date, the instalment, 0% VAT — on the event's AbaNinja product; it is checked here, then made,
 * and its PDF, with the schedule behind it, kept on the payment.
 */
export function InvoicePopup({ paymentId, onClose }: { paymentId: string; onClose: () => void }) {
  const router = useRouter();
  const utils = api.useUtils();
  const [invoiceDate, setInvoiceDate] = useState(dayKey(new Date()));
  const draft = api.invoice.draft.useQuery({ paymentId, invoiceDate });
  const [text, setText] = useState("");
  const [reference, setReference] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [touched, setTouched] = useState(false);
  const [done, setDone] = useState<{ number: string; url: string | null; pdfError: string | null } | null>(null);

  // The worded invoice, until it is changed by hand.
  useEffect(() => {
    if (!draft.data || touched) return;
    setText(draft.data.text);
    setReference(draft.data.reference);
    setDueOn(draft.data.dueOn);
  }, [draft.data, touched]);

  const create = api.invoice.create.useMutation({
    onSuccess: (result) => {
      setDone(result);
      void utils.finance.invalidate();
      router.refresh();
    },
  });
  const refreshPdf = api.invoice.refreshPdf.useMutation({
    onSuccess: ({ url }) => {
      setDone((current) => (current ? { ...current, url, pdfError: null } : current));
      router.refresh();
    },
  });

  const data = draft.data;
  const label = "text-ink-500 text-[11px] font-medium tracking-wider uppercase";

  return (
    <Popup title="Create invoice in AbaNinja" subtitle={data ? `${data.clientName ?? ""} · ${data.description}` : undefined} size="large" onClose={onClose}>
      {draft.isLoading && <p className="text-ink-500 text-sm font-light">Working out the invoice…</p>}
      <FormError message={friendlyError(draft.error)} />
      {done ? (
        <div className="space-y-3">
          <p className="text-ink-900 text-[15px]">
            Invoice <strong className="font-semibold">{done.number}</strong> was made in AbaNinja, and the payment is now <em>Invoice issued</em>.
          </p>
          {done.url ? (
            <a href={done.url} target="_blank" rel="noreferrer" className="bg-brand-600 hover:bg-brand-700 inline-block rounded-lg px-4 py-2 text-sm font-medium text-white">
              Open the PDF
            </a>
          ) : (
            <div className="space-y-2">
              <p className="text-sm font-light text-[#9a6512]">The invoice is made, but its PDF could not be fetched: {done.pdfError}</p>
              <Button type="button" onClick={() => refreshPdf.mutate({ paymentId })} disabled={refreshPdf.isPending}>
                {refreshPdf.isPending ? "Fetching…" : "Get the PDF"}
              </Button>
              <FormError message={friendlyError(refreshPdf.error)} />
            </div>
          )}
          <p className="text-ink-500 text-xs font-light">The PDF is AbaNinja&apos;s invoice with the schedule behind it — send it to the client as you do today.</p>
        </div>
      ) : (
        data && (
          <div className="space-y-4">
            {!data.configured && <p className="rounded-lg bg-[#fdf3e4] px-3 py-2 text-sm text-[#9a6512]">AbaNinja is not connected on this site yet.</p>}
            {data.blocked && (
              <p className="rounded-lg bg-[#fdf3e4] px-3 py-2 text-sm text-[#9a6512]">
                This is a test site connected to We Lodge AG&apos;s real AbaNinja: you can check the invoice here, but it is only made on the live site — or here once this site is pointed at the AbaNinja test company.
              </p>
            )}
            {data.configured && !data.blocked && data.company === "the test company" && (
              <p className="text-ink-500 text-xs font-light">Connected to the AbaNinja test company — nothing made here reaches the real books.</p>
            )}
            {data.problems.length > 0 && (
              <ul className="space-y-1 rounded-lg bg-[#fde8ec] px-3 py-2 text-sm text-[#a3243d]">
                {data.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
            {data.clientId && <CustomerLink clientId={data.clientId} clientName={data.clientName ?? ""} customer={data.customer} onLinked={() => void draft.refetch()} />}

            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <p className={label}>Product</p>
                <p className="text-ink-900 mt-1 text-sm font-medium">{data.productCode ?? "—"}</p>
                <p className="text-ink-500 text-xs font-light">0% VAT</p>
              </div>
              <div>
                <p className={label}>Amount</p>
                <p className="text-ink-900 mt-1 text-sm font-medium">{invoiceMoney(data.amountCents, data.currency)}</p>
                <p className="text-ink-500 text-xs font-light">{data.currency}</p>
              </div>
              <Field label="Invoice date">
                <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              </Field>
              <Field label="Due date" hint={data.onSignature ? "On signature: 7 days after the invoice." : "The payment's due date."}>
                <Input
                  type="date"
                  value={dueOn}
                  onChange={(e) => {
                    setTouched(true);
                    setDueOn(e.target.value);
                  }}
                />
              </Field>
            </div>
            <Field label="Reference" hint="The client's PO, when they give one.">
              <Input
                value={reference}
                onChange={(e) => {
                  setTouched(true);
                  setReference(e.target.value);
                }}
                placeholder="PO4300207642"
              />
            </Field>
            <Field label="Description on the invoice" hint={data.lines === 0 ? "No rooms were found under this contract — write them in." : "Worded from the contract; change anything before making it."}>
              <Textarea
                rows={16}
                value={text}
                onChange={(e) => {
                  setTouched(true);
                  setText(e.target.value);
                }}
                className="font-mono text-[12.5px]"
              />
            </Field>
            {touched && (
              <button type="button" onClick={() => setTouched(false)} className="text-brand-700 text-xs hover:underline">
                Start again from the contract
              </button>
            )}
            <FormError message={friendlyError(create.error)} />
            <div className="flex items-center gap-3">
              <Button
                type="button"
                disabled={!data.configured || data.blocked || data.problems.length > 0 || !data.customer || create.isPending || !text.trim() || !dueOn}
                onClick={() => create.mutate({ paymentId, text, reference, invoiceDate, dueOn })}
              >
                {create.isPending ? "Making the invoice…" : "Create invoice in AbaNinja"}
              </Button>
              <span className="text-ink-500 text-xs font-light">AbaNinja gives it the next invoice number. It cannot be undone from here.</span>
            </div>
          </div>
        )
      )}
    </Popup>
  );
}

/** The client's AbaNinja customer: shown, or chosen once from AbaNinja's list. */
function CustomerLink({
  clientId,
  clientName,
  customer,
  onLinked,
}: {
  clientId: string;
  clientName: string;
  customer: { number: string; name: string | null } | null;
  onLinked: () => void;
}) {
  const [changing, setChanging] = useState(!customer);
  const [chosen, setChosen] = useState("");
  const customers = api.invoice.customers.useQuery(undefined, { enabled: changing });
  const link = api.invoice.linkClient.useMutation({
    onSuccess: () => {
      setChanging(false);
      onLinked();
    },
  });
  if (!changing && customer)
    return (
      <p className="text-ink-700 text-sm font-light">
        Made out to AbaNinja customer <strong className="text-ink-900 font-medium">{customer.number}</strong> {customer.name}.{" "}
        <button type="button" onClick={() => setChanging(true)} className="text-brand-700 text-xs hover:underline">
          Change
        </button>
      </p>
    );
  const options = (customers.data ?? []).map((one) => ({ id: `${one.kind}:${one.companyUuid}`, label: one.name, detail: [one.customerNumber, one.city].filter(Boolean).join(" · ") }));
  const picked = customers.data?.find((one) => `${one.kind}:${one.companyUuid}` === chosen);
  return (
    <div className="border-brand-200 bg-brand-50/40 space-y-2 rounded-lg border p-3">
      <p className="text-ink-900 text-sm">
        Which AbaNinja customer is <strong className="font-medium">{clientName}</strong>? Chosen once; their invoices are made out to it.
      </p>
      {customers.isLoading && <p className="text-ink-500 text-xs font-light">Reading AbaNinja&apos;s customers…</p>}
      <FormError message={friendlyError(customers.error) ?? friendlyError(link.error)} />
      <div className="flex flex-wrap items-center gap-2">
        <Combobox value={chosen} onChange={setChosen} options={options} placeholder="Search AbaNinja's customers…" className="min-w-72 flex-1" />
        <Button
          type="button"
          disabled={!picked || link.isPending}
          onClick={() =>
            picked &&
            link.mutate({ clientId, companyUuid: picked.companyUuid, addressUuid: picked.addressUuid, customerNumber: picked.customerNumber, name: picked.name, kind: picked.kind })
          }
        >
          {link.isPending ? "Linking…" : "Link"}
        </Button>
        {customer && (
          <button type="button" onClick={() => setChanging(false)} className="text-ink-500 text-xs hover:underline">
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
