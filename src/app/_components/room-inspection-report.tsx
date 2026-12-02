"use client";

import Link from "next/link";

import { BackButton } from "~/app/_components/back-button";
import { useState } from "react";

import { DefectBadge, ReadinessBadge } from "~/app/_components/operations";
import { PrintButton } from "~/app/_components/print-button";
import { formatDate } from "~/lib/format";
import { byArea, defectStatusText, isSpeedTest } from "~/lib/inspections";
import { api } from "~/trpc/react";

/**
 * One room's inspection report (doc §6.10, the owner 2026-11-29: "we should be able to open the
 * reports from here"): the whole sheet as it was walked — every area, what works and how many of
 * each, N/A, notes, the speed test — with its defects and photos; to read, print or send.
 */
export function RoomInspectionReport({ id }: { id: string }) {
  const query = api.inspection.byId.useQuery({ id });
  const [withPhotos, setWithPhotos] = useState(true);
  if (query.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the report…</p>;
  const data = query.data;
  if (!data) return <p className="text-ink-500 text-sm">This inspection no longer exists.</p>;
  const answers = new Map(data.results.map((result) => [result.itemId, result]));
  const own = data.defects.filter((defect) => defect.inspectionId === id || !defect.inspectionId);
  const byItem = new Map(own.filter((defect) => defect.itemId).map((defect) => [defect.itemId!, defect]));
  const items = data.checklist.flatMap((section) => section.items);
  const checked = items.filter((item) => {
    const answer = answers.get(item.id);
    return answer && (answer.ok !== null || answer.count !== null || answer.notApplicable);
  }).length;
  const propertyId = data.slot.category.property.id;
  const [property, ...rest] = data.unit.split(" · ");

  return (
    <div className="mx-auto max-w-4xl space-y-5 print:max-w-none print:space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          <BackButton fallback={`/events/${data.event.id}/operations/reports/${propertyId}`} />
          <Link href={`/inspections/${id}`} className="text-brand-700 hover:underline">
            Open the inspection
          </Link>
        </div>
        <div className="flex items-center gap-3">
          <label className="text-ink-700 flex items-center gap-1.5 text-[12px]">
            <input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} className="accent-brand-500" />
            Photos
          </label>
          <PrintButton />
        </div>
      </div>

      <div className="rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:p-0 print:shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">We Lodge · Inspection report</p>
            <h1 className="text-ink-900 mt-1 text-2xl font-semibold">{rest.join(" · ") || data.unit}</h1>
            <p className="text-ink-700 text-[14px]">
              {property} · {data.slot.category.name}
            </p>
            <p className="text-ink-500 mt-1 text-[13px] font-light">
              {data.event.name}
              {data.finishedAt ? ` · inspected ${formatDate(data.finishedAt)}` : data.scheduledOn ? ` · planned ${formatDate(data.scheduledOn)}` : ""}
              {data.inspector ? ` by ${data.inspector.name ?? data.inspector.email}` : ""} · {checked} of {items.length} items checked
            </p>
          </div>
          <ReadinessBadge readiness={data.readiness} />
        </div>
        {data.memo && <p className="text-ink-700 bg-ink-50 mt-4 rounded-xl px-4 py-3 text-[13px] whitespace-pre-line">{data.memo}</p>}
      </div>

      {own.length > 0 && (
        <section className="rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:break-inside-avoid-page print:p-0 print:shadow-none">
          <h2 className="text-ink-900 text-[16px] font-semibold">Defects · {own.length}</h2>
          <ol className="mt-3 space-y-3">
            {own.map((defect, index) => (
              <li key={defect.id} className="flex gap-3">
                <span className="text-ink-400 w-5 shrink-0 pt-0.5 text-right text-[12px] tabular-nums">{index + 1}.</span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={`text-[14px] font-medium ${defect.status === "CHECKED" ? "text-ink-500" : "text-ink-900"}`}>{defect.headline}</span>
                    <DefectBadge defect={defect} />
                  </p>
                  <p className="text-ink-500 mt-0.5 text-[12px] font-light">
                    {[defect.area, defect.status === "CHECKED" ? (defect.checkedAt ? `fixed and checked ${formatDate(defect.checkedAt)}` : "fixed") : defectStatusText(defect)].filter(Boolean).join(" · ")}
                  </p>
                  {withPhotos && defect.photos.length > 0 && <Thumbs photos={defect.photos} />}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {byArea(data.checklist).map((room) => (
        <section key={room.area} className="overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:break-inside-avoid-page print:rounded-none print:shadow-none">
          <div className="bg-ink-900 px-5 py-2.5 text-white print:bg-transparent print:px-0 print:text-black">
            <p className="font-semibold">{room.area}</p>
          </div>
          {[room.facility, room.inventory]
            .filter((one): one is NonNullable<typeof one> => one !== null)
            .map((section) => (
              <div key={section.kind}>
                <p className="text-ink-500 bg-ink-50 px-5 py-1.5 text-[10px] font-semibold tracking-wider uppercase print:px-0">{section.kind === "facility" ? "What works" : "What's there"}</p>
              <table className="w-full text-left text-[13px]">
                <tbody className="divide-ink-100 divide-y">
                  {section.items.map((item) => {
                    const answer = answers.get(item.id);
                    const defect = byItem.get(item.id);
                    const short = section.kind === "inventory" && item.expected !== null && answer?.count != null && answer.count < item.expected;
                    return (
                      <tr key={item.id} className={answer?.notApplicable ? "text-ink-400" : ""}>
                        <td className="px-5 py-2 print:px-0">
                          <span className={answer?.notApplicable ? "line-through" : "text-ink-900"}>{item.label}</span>
                          {answer?.note && <span className="text-ink-500 block text-[12px] italic">{answer.note}</span>}
                          {isSpeedTest(item) && (answer?.downloadMbps != null || answer?.uploadMbps != null) && (
                            <span className="text-ink-500 block text-[12px]">
                              Speed test: {answer.downloadMbps ?? "—"} Mbps down · {answer.uploadMbps ?? "—"} Mbps up
                              {answer.screenshotUrl && (
                                <>
                                  {" · "}
                                  <a href={answer.screenshotUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline print:hidden">
                                    screenshot
                                  </a>
                                </>
                              )}
                            </span>
                          )}
                          {defect && <span className="mt-0.5 block text-[12px]">{defect.status === "CHECKED" ? <span className="text-[#0a7a47]">✓ {defect.headline} — fixed</span> : <span className="text-[#c03654]">{defect.headline}</span>}</span>}
                        </td>
                        <td className="w-40 px-5 py-2 text-right font-medium whitespace-nowrap print:px-0">
                          {answer?.notApplicable ? (
                            "N/A"
                          ) : section.kind === "facility" ? (
                            answer?.ok === true ? <span className="text-[#0a7a47]">✓ Works</span> : answer?.ok === false ? <span className="text-[#c03654]">✗ Not right</span> : <span className="text-ink-300">—</span>
                          ) : answer?.count != null ? (
                            <span className={short ? "text-[#c03654]" : "text-ink-900"}>
                              {answer.count}
                              {item.expected !== null ? <span className="text-ink-400 font-light"> / {item.expected}</span> : null}
                            </span>
                          ) : (
                            <span className="text-ink-300">—{item.expected !== null ? ` / ${item.expected}` : ""}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            ))}
        </section>
      ))}

      {withPhotos && data.photos.length > 0 && (
        <section className="rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:p-0 print:shadow-none">
          <h2 className="text-ink-900 text-[16px] font-semibold">Photos · {data.photos.length}</h2>
          <Thumbs photos={data.photos} />
        </section>
      )}
    </div>
  );
}

function Thumbs({ photos }: { photos: { url: string; name?: string | null }[] }) {
  return (
    <div className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6">
      {photos.map((photo, index) => (
        <a key={`${photo.url}-${index}`} href={photo.url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt={photo.name ?? ""} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
        </a>
      ))}
    </div>
  );
}
