"use client";

import Link from "next/link";

import { BackButton } from "~/app/_components/back-button";
import { PrintButton } from "~/app/_components/print-button";
import { formatDate } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Report = RouterOutputs["inspection"]["checkoutReport"];
type Finding = Report["findings"][number];

const calls = [
  { call: "CHARGE", label: "The guests' doing — charge", on: "bg-[#c03654] text-white border-[#c03654]" },
  { call: "WEAR", label: "Wear and tear", on: "bg-ink-700 text-white border-ink-700" },
  { call: "BEFORE", label: "Was there before", on: "bg-[#1d5fa8] text-white border-[#1d5fa8]" },
] as const;
const kindWords: Record<Finding["kind"], string> = { broken: "Not working any more", missing: "Missing", damage: "New damage" };

/**
 * The check-out report (doc §6.12): the stay; every difference between the room as the guests found
 * it and as they left it — at check-in, at check-out, the photos — with the office's call on each;
 * what the guests told us themselves; to print or send to the client.
 */
export function CheckoutReport({ id }: { id: string }) {
  const report = api.inspection.checkoutReport.useQuery({ id });
  const utils = api.useUtils();
  const decide = api.inspection.decideCheckout.useMutation({ onSuccess: () => void utils.inspection.checkoutReport.invalidate({ id }) });
  if (report.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the report…</p>;
  const data = report.data;
  if (!data) return null;
  const [property, ...rest] = data.unit.split(" · ");
  const charged = data.findings.filter((finding) => finding.decision?.call === "CHARGE");
  const open = data.findings.filter((finding) => !finding.decision).length;

  return (
    <div className="mx-auto max-w-4xl space-y-5 print:max-w-none print:space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <BackButton fallback={`/events/${data.event.id}/operations/check-out`} />
          <Link href={`/inspections/${id}`} className="text-brand-700 hover:underline">
            Open the inspection
          </Link>
        </div>
        <PrintButton />
      </div>

      <div className="rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:p-0 print:shadow-none">
        <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">We Lodge · Check-out report</p>
        <h1 className="text-ink-900 mt-1 text-2xl font-semibold">{rest.join(" · ") || data.unit}</h1>
        <p className="text-ink-700 text-[14px]">
          {property} · {data.roomType}
        </p>
        {data.stay && (
          <p className="text-ink-700 mt-2 text-[14px]">
            <strong className="font-semibold">{data.stay.client}</strong> · {data.stay.guests.join(", ") || "No names"} · {formatDate(data.stay.checkIn)} – {formatDate(data.stay.checkOut)}
          </p>
        )}
        <p className="text-ink-500 mt-1 text-[13px] font-light">
          {data.baseline ? `As found: inspected ${data.baseline.finishedAt ? formatDate(data.baseline.finishedAt) : ""}${data.baseline.inspector ? ` by ${data.baseline.inspector.name ?? data.baseline.inspector.email}` : ""}` : "No inspection before the stay to compare with"}
          {" · "}
          {data.status === "DONE" ? `As left: inspected ${data.finishedAt ? formatDate(data.finishedAt) : ""}${data.inspector ? ` by ${data.inspector.name ?? data.inspector.email}` : ""}` : "Check-out inspection under way"}
          {data.stay?.keyHandedOver ? ` · key ${data.stay.keyReturned ? "returned" : "NOT returned"}` : ""}
        </p>
        <div className="mt-4 grid grid-cols-3 gap-3">
          <Tile label="Differences" value={data.findings.length} tone={data.findings.length ? "bad" : "good"} />
          <Tile label="The guests' doing" value={charged.length} tone={charged.length ? "bad" : undefined} />
          <Tile label="Still to decide" value={open} />
        </div>
        {data.memo && <p className="text-ink-700 bg-ink-50 mt-4 rounded-xl px-4 py-3 text-[13px] whitespace-pre-line">{data.memo}</p>}
      </div>

      {data.findings.length === 0 ? (
        <div className="rounded-2xl bg-white p-6 text-[14px] shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
          {data.status === "DONE" ? "✓ The room was left as the guests found it." : "Nothing found so far — the inspection is still under way."}
        </div>
      ) : (
        <section className="rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:p-0 print:shadow-none">
          <h2 className="text-ink-900 text-[16px] font-semibold">What changed during the stay</h2>
          <ol className="divide-ink-100 mt-2 divide-y">
            {data.findings.map((finding, index) => (
              <li key={finding.key} className="py-3 print:break-inside-avoid">
                <div className="flex gap-3">
                  <span className="text-ink-400 w-5 shrink-0 pt-0.5 text-right text-[12px] tabular-nums">{index + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-ink-900 text-[15px] font-medium">
                      {finding.label}
                      {finding.area && <span className="text-ink-500 font-light"> · {finding.area}</span>}
                    </p>
                    <p className="mt-0.5 text-[13px]">
                      <span className="font-semibold text-[#c03654]">{kindWords[finding.kind]}</span>
                      {finding.before !== null && (
                        <span className="text-ink-700">
                          {" "}
                          — at check-in: <strong className="font-semibold">{finding.before}</strong>, at check-out: <strong className="font-semibold">{finding.after}</strong>
                        </span>
                      )}
                    </p>
                    {finding.defects.map((defect) => (
                      <div key={defect.id} className="mt-1">
                        {finding.kind !== "damage" && <p className="text-ink-700 text-[13px]">{defect.headline}</p>}
                        {defect.photos.length > 0 && (
                          <div className="mt-1.5 grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                            {defect.photos.map((photo, photoIndex) => (
                              <a key={`${photo.url}-${photoIndex}`} href={photo.url} target="_blank" rel="noreferrer">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={photo.url} alt="" className="aspect-square w-full rounded-lg object-cover" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                    <div className="mt-2 flex flex-wrap gap-1.5 print:hidden">
                      {calls.map((one) => {
                        const on = finding.decision?.call === one.call;
                        return (
                          <button
                            key={one.call}
                            type="button"
                            disabled={decide.isPending}
                            onClick={() => decide.mutate({ inspectionId: id, key: finding.key, call: on ? null : one.call })}
                            className={`rounded-full border px-3 py-1 text-[12px] font-medium ${on ? one.on : "border-ink-200 text-ink-700 bg-white"}`}
                          >
                            {one.label}
                          </button>
                        );
                      })}
                    </div>
                    {finding.decision && (
                      <p className="text-ink-500 mt-1 text-[12px] font-light">
                        <span className="hidden print:inline">{calls.find((one) => one.call === finding.decision!.call)?.label} · </span>
                        decided {formatDate(finding.decision.decidedAt)}
                        {finding.decision.decidedBy ? ` by ${finding.decision.decidedBy.name ?? finding.decision.decidedBy.email}` : ""}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {data.reported.length > 0 && (
        <section className="rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:p-0 print:shadow-none">
          <h2 className="text-ink-900 text-[16px] font-semibold">What the guests told us</h2>
          <p className="text-ink-500 text-[12px] font-light">On their room page — at check-in, within its 24 hours, things were already so; during the stay, problems they reported.</p>
          <ul className="mt-2 space-y-2">
            {data.reported.map((one) => (
              <li key={one.id} className="text-[13px]">
                <span className="mr-2 rounded-full bg-[#efe9ff] px-2 py-0.5 text-[10px] font-bold tracking-wide text-[#5b3fd0] uppercase">{one.source === "GUEST_CHECK_IN" ? "At check-in" : "During the stay"}</span>
                <span className="text-ink-900">{one.description}</span>
                <span className="text-ink-500 font-light">
                  {one.area ? ` · ${one.area}` : ""} · {formatDate(one.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: number; tone?: "good" | "bad" }) {
  return (
    <div className="border-ink-200/70 rounded-xl border px-3 py-2.5">
      <p className={`text-xl font-semibold ${tone === "bad" ? "text-[#c03654]" : tone === "good" ? "text-[#0a7a47]" : "text-ink-900"}`}>{value}</p>
      <p className="text-ink-500 text-[11px] leading-tight">{label}</p>
    </div>
  );
}
