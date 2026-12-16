"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button, FormError, friendlyError } from "~/app/_components/form";
import { formatDate } from "~/lib/format";
import { cancellationKindLabels } from "~/lib/finance";
import { isStoredLink } from "~/lib/file-link";
import type { SignedTerms } from "~/lib/signed-terms";
import { api } from "~/trpc/react";

/**
 * Check a contract against its signed PDF (doc §7.1, the owner 2026-12-16: "build the one where it
 * reads the PDF"). The contract's terms are copied from the offer, but an agreement is sometimes
 * corrected by hand before it is signed. Claude reads the signed PDF; the differences are listed,
 * and the person chooses to take the PDF's terms or keep the contract as it is.
 */

const day = (key: string | null) => (key ? formatDate(new Date(`${key}T00:00:00Z`)) : "no date");

function PdfTerms({ terms }: { terms: SignedTerms }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <p className="text-ink-700 mb-1 text-xs font-medium">Payments in the signed PDF</p>
        {terms.payments.length === 0 ? (
          <p className="text-ink-500 text-xs font-light">None found.</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {terms.payments.map((payment, i) => (
              <li key={i}>
                {payment.clause && <span className="text-ink-500">{payment.clause} · </span>}
                {payment.onSignature ? "On signature" : day(payment.dueOn)}: <span className="font-medium">{payment.percent !== null ? `${payment.percent}%` : (payment.amount ?? "—")}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="text-ink-700 mb-1 text-xs font-medium">Cancellation in the signed PDF</p>
        {terms.noCancellation ? (
          <p className="text-xs">No cancellation permitted.</p>
        ) : terms.cancellations.length === 0 ? (
          <p className="text-ink-500 text-xs font-light">None found.</p>
        ) : (
          <ul className="space-y-1.5 text-xs">
            {terms.cancellations.map((cut, i) => (
              <li key={i}>
                {cut.clause && <span className="text-ink-500">{cut.clause} · </span>}
                <span className="font-medium">{cancellationKindLabels[cut.kind]}</span>, {cut.cutoffOn ? day(cut.cutoffOn) : "no date"}
                {cut.percent !== null && `, up to ${cut.percent}%`}
                {cut.feePercent !== null && `, fee ${cut.feePercent}%`}
                {cut.remarks && <span className="text-ink-500 block font-light">{cut.remarks}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function SignedPdfCheck({ contractId, documentUrl, auto = false }: { contractId: string; documentUrl: string | null; auto?: boolean }) {
  const router = useRouter();
  const utils = api.useUtils();
  const read = api.finance.readSignedPdf.useMutation();
  const use = api.finance.useSignedTerms.useMutation({
    onSuccess: () => {
      setTaken(true);
      void utils.finance.invalidate();
      void utils.offer.invalidate();
      void utils.audit.invalidate();
      router.refresh();
    },
  });
  const [dismissed, setDismissed] = useState(false);
  const [taken, setTaken] = useState(false);
  const started = useRef(false);
  const readable = isStoredLink(documentUrl);
  useEffect(() => {
    if (auto && readable && !started.current) {
      started.current = true;
      read.mutate({ id: contractId });
    }
  }, [auto, readable, contractId, read]);

  if (!documentUrl || dismissed) return null;
  const result = read.data;
  const noKey = read.error?.data?.code === "PRECONDITION_FAILED";

  return (
    <div className="border-ink-200/70 rounded-xl border bg-white px-4 py-3 text-[13px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-ink-900 font-medium">Check against the signed PDF</p>
        {!read.isPending && !result && readable && !noKey && (
          <Button type="button" variant="ghost" onClick={() => read.mutate({ id: contractId })}>
            Read the signed PDF
          </Button>
        )}
      </div>
      {!result && !read.isPending && !read.error && (
        <p className="text-ink-500 mt-1 text-xs font-light">
          {readable
            ? "The payment and cancellation terms were copied from the offer. An agreement corrected by hand can say something else: this reads the signed PDF and lists any difference."
            : "The signed copy is a link to elsewhere. Upload the PDF to this contract so it can be read, or check the terms against it by hand."}
        </p>
      )}
      {read.isPending && <p className="text-ink-500 mt-1 text-xs">Reading the signed PDF… this takes up to a minute.</p>}
      {read.error && (
        <div className="mt-1 space-y-1">
          <FormError message={friendlyError(read.error)} />
          {noKey ? (
            <p className="text-ink-500 text-xs font-light">Until then, check the payment and cancellation terms against the signed PDF by hand.</p>
          ) : (
            <button type="button" onClick={() => read.mutate({ id: contractId })} className="text-brand-700 text-xs hover:underline">
              Try again
            </button>
          )}
        </div>
      )}
      {result && taken && <p className="mt-1 text-xs text-[#0a7a47]">✓ Taken from the signed PDF. The change is in the contract&apos;s history.</p>}
      {result && !taken && (
        <div className="mt-2 space-y-3">
          {result.differences.length === 0 ? (
            <p className="rounded-lg bg-[#e3f8ee] px-3 py-2 text-xs text-[#0a7a47]">✓ The signed PDF matches the contract&apos;s payment and cancellation terms.</p>
          ) : (
            <div className="rounded-lg bg-[#fff4dc] px-3 py-2 text-xs text-[#7a5410]">
              <p className="mb-1 font-medium">The signed PDF differs from the contract:</p>
              <ul className="list-disc space-y-0.5 pl-4">
                {result.differences.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          <PdfTerms terms={result.terms} />
          {result.terms.doubts.length > 0 && (
            <div className="text-ink-500 text-xs font-light">
              <p className="font-medium">Not sure of:</p>
              <ul className="list-disc pl-4">
                {result.terms.doubts.map((doubt) => (
                  <li key={doubt}>{doubt}</li>
                ))}
              </ul>
            </div>
          )}
          {result.differences.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                disabled={use.isPending}
                onClick={() => window.confirm("Replace the contract's cancellation lines with the signed PDF's?") && use.mutate({ id: contractId, payments: false, cancellations: true, terms: result.terms })}
              >
                Use the PDF&apos;s cancellation terms
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={use.isPending || !result.paymentsReplaceable}
                title={result.paymentsReplaceable ? undefined : "A payment is already invoiced or paid: change the payments one by one"}
                onClick={() => window.confirm("Replace the contract's payments with the signed PDF's?") && use.mutate({ id: contractId, payments: true, cancellations: false, terms: result.terms })}
              >
                Use the PDF&apos;s payment terms
              </Button>
              <button type="button" onClick={() => setDismissed(true)} className="text-ink-500 text-xs hover:underline">
                Keep the contract as it is
              </button>
            </div>
          )}
          <FormError message={use.error ? friendlyError(use.error) : null} />
          <p className="text-ink-400 text-[11px] font-light">Read by Claude from the PDF. Check anything that matters against the document itself.</p>
        </div>
      )}
    </div>
  );
}
