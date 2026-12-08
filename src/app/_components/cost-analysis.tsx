"use client";

import { useState } from "react";

import { CostAnalysisDocument } from "~/app/_components/cost-analysis-document";
import { Button, FormError, friendlyError, Input } from "~/app/_components/form";
import { Card } from "~/app/_components/ui";
import { formatDate, formatMoney } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Version = RouterOutputs["costAnalysis"]["forRequest"]["versions"][number];

/**
 * The request's Cost analysis tab (doc §4.14, the owner 2026-12-08): the booking as it stands,
 * worked out from the rooms sold under each agreement; what changed since the last saved
 * version; and every version, each with what it changed and a link for the client.
 */
export function RequestCostAnalysis({ salesRequestId }: { salesRequestId: string }) {
  const utils = api.useUtils();
  const data = api.costAnalysis.forRequest.useQuery({ salesRequestId });
  const [note, setNote] = useState("");
  const save = api.costAnalysis.saveVersion.useMutation({
    onSuccess: () => {
      setNote("");
      void utils.costAnalysis.forRequest.invalidate();
    },
  });

  if (data.isLoading) return <p className="text-ink-500 text-sm font-light">Loading…</p>;
  if (data.error) return <FormError message={friendlyError(data.error)} />;
  const { now, versions, changesSinceLast, isRoot } = data.data!;
  const last = versions[0];
  const empty = now.sections.length === 0;

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className="text-ink-900 text-[15px] font-medium">Cost analysis</h2>
            <p className="text-ink-500 mt-0.5 text-[13px] font-light">
              What the booking comes to now, from the rooms sold under each agreement — the main agreement, then each addendum — and anything held for{" "}
              {now.clientName} not yet under one.
              {!isRoot && " This is an addendum: it shows the whole booking, with the main agreement."}
            </p>
          </div>
          {now.totals.map((total) => (
            <div key={total.currency} className="text-right">
              <p className="text-ink-900 text-xl font-semibold">{formatMoney(total.grossCents, total.currency)}</p>
              <p className="text-ink-500 text-xs font-light">
                {total.roomNights} room-nights{total.taxCents > 0 ? " · with taxes" : ""}
              </p>
            </div>
          ))}
        </div>

        {!empty && (
          <div className="border-ink-200/70 mt-4 border-t pt-4">
            {last ? (
              changesSinceLast && changesSinceLast.length > 0 ? (
                <div className="rounded-lg bg-[#fff6e0] px-3 py-2.5">
                  <p className="text-[13px] font-medium text-[#7a5600]">
                    Changed since version {last.number} ({formatDate(last.createdAt)}) — save a new version before you send it
                  </p>
                  <ul className="mt-1 list-inside list-disc text-[13px] font-light text-[#7a5600]">
                    {changesSinceLast.map((change, index) => (
                      <li key={index}>{change}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-[13px] font-light text-[#1f7a4a]">
                  The same as version {last.number}, saved {formatDate(last.createdAt)}.
                </p>
              )
            ) : (
              <p className="text-ink-500 text-[13px] font-light">No version saved yet. Save one when you send it to the client, so the next can show what changed.</p>
            )}
            <form
              className="mt-3 flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate({ salesRequestId, note: note || undefined });
              }}
            >
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why — e.g. Addendum 1 signed (optional)" className="max-w-sm min-w-[220px] flex-1" />
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? "Saving…" : `Save as version ${(last?.number ?? 0) + 1}`}
              </Button>
            </form>
            <FormError message={friendlyError(save.error)} />
          </div>
        )}
      </Card>

      <Card>
        {empty ? (
          <p className="text-ink-500 text-sm font-light">
            Nothing yet. The cost analysis fills itself once the client&rsquo;s agreement is registered and its rooms sold under it — and shows rooms blocked
            or requested for them before that.
          </p>
        ) : (
          <CostAnalysisDocument snapshot={now} />
        )}
      </Card>

      {versions.length > 0 && (
        <Card>
          <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Versions</h2>
          <ul className="divide-ink-200/60 divide-y">
            {versions.map((version) => (
              <VersionRow key={version.id} version={version} />
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function VersionRow({ version }: { version: Version }) {
  const utils = api.useUtils();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const refresh = () => void utils.costAnalysis.forRequest.invalidate();
  const share = api.costAnalysis.share.useMutation({
    onSuccess: async ({ shareToken }) => {
      refresh();
      try {
        await navigator.clipboard.writeText(linkOf(shareToken));
        setCopied(true);
      } catch {
        // The link is shown to copy by hand.
      }
    },
  });
  const unshare = api.costAnalysis.unshare.useMutation({ onSuccess: refresh });
  const total = version.snapshot.totals.map((t) => formatMoney(t.grossCents, t.currency)).join(" + ");

  return (
    <li className="py-3 text-[13px]">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-ink-900 font-medium">Version {version.number}</span>
        <span className="text-ink-500 font-light">
          {formatDate(version.createdAt)}
          {version.createdBy && ` · ${version.createdBy.name ?? version.createdBy.email}`}
        </span>
        {version.note && <span className="text-ink-700 font-light">· {version.note}</span>}
        <span className="text-ink-900 ml-auto">{total}</span>
      </div>
      <p className="text-ink-500 mt-1 text-xs font-light">
        {version.changes === null ? "The first version." : version.changes.length === 0 ? "No change from the version before." : version.changes.join(" · ")}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <button type="button" onClick={() => setOpen(!open)} className="text-brand-700 hover:underline">
          {open ? "▾ Hide it" : "▸ Show it"}
        </button>
        {version.shareToken ? (
          <>
            <span className="text-[#1f7a4a]">✓ Shared with the client{copied ? " — link copied" : ""}</span>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(linkOf(version.shareToken!)).then(() => setCopied(true))}
              className="text-brand-700 hover:underline"
            >
              Copy link
            </button>
            <a href={linkOf(version.shareToken)} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
              Open — or save as PDF
            </a>
            <button type="button" disabled={unshare.isPending} onClick={() => unshare.mutate({ id: version.id })} className="text-[#c03654] hover:underline">
              Switch off
            </button>
          </>
        ) : (
          <button type="button" disabled={share.isPending} onClick={() => share.mutate({ id: version.id })} className="text-brand-700 font-medium hover:underline">
            {share.isPending ? "Making the link…" : "Share with the client — link or PDF"}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3">
          <CostAnalysisDocument snapshot={version.snapshot} />
        </div>
      )}
    </li>
  );
}

const linkOf = (token: string) => `${typeof window === "undefined" ? "" : window.location.origin}/cost-analysis/${token}`;
