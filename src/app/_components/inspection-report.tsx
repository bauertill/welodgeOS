"use client";

import Link from "next/link";

import { BackButton } from "~/app/_components/back-button";
import { useState } from "react";

import { DefectBadge, ReadinessBadge } from "~/app/_components/operations";
import { PrintButton } from "~/app/_components/print-button";
import { formatDate } from "~/lib/format";
import { blocksCheckIn, defectStatusText, readinessLabels, type Readiness } from "~/lib/inspections";
import { api, type RouterOutputs } from "~/trpc/react";

type Report = RouterOutputs["inspection"]["propertyReport"];
type Room = Report["rooms"][number];
type Defect = Room["defects"][number];

const firstName = (person: { name: string | null; email: string | null } | null | undefined) => person?.name?.split(" ")[0] ?? person?.email ?? null;

/**
 * A property's inspection report (doc §6.10): every room in the building's order, where it stands,
 * what was found and what is being done about it — to read here, or print and send as a PDF.
 * Open defects only, or the whole record; the photo dump of each room when wanted.
 */
export function InspectionReport({ eventId, propertyId }: { eventId: string; propertyId: string }) {
  const report = api.inspection.propertyReport.useQuery({ eventId, propertyId });
  const [openOnly, setOpenOnly] = useState(true);
  const [withPhotos, setWithPhotos] = useState(false);
  if (report.isLoading) return <p className="text-ink-500 text-sm font-light">Loading the report…</p>;
  if (!report.data) return <p className="text-ink-500 text-sm">This report could not be made.</p>;
  const { event, property, rooms } = report.data;

  // Open: still to be fixed — not fixed and checked, and not just on record.
  const isOpen = (defect: Defect) => defect.status !== "CHECKED" && defect.severity !== "DOCUMENT";
  const allDefects = rooms.flatMap((room) => room.defects);
  const open = allDefects.filter(isOpen);
  const counts = new Map<Readiness, number>();
  for (const room of rooms) counts.set(room.readiness, (counts.get(room.readiness) ?? 0) + 1);
  const shown = openOnly ? rooms.filter((room) => room.defects.some(isOpen) || room.readiness !== "READY") : rooms;
  const word = property.isApartment ? "apartment" : "room";

  return (
    <div className="mx-auto max-w-4xl space-y-5 print:max-w-none print:space-y-4">
      {/* Controls — not printed */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <BackButton fallback={`/events/${eventId}/operations/reports`} />
        <div className="flex flex-wrap items-center gap-2">
          <div className="border-ink-200 flex rounded-full border bg-white p-0.5 text-[12px]">
            {[
              [true, "Open defects"],
              [false, "Everything"],
            ].map(([value, label]) => (
              <button
                key={String(value)}
                type="button"
                onClick={() => setOpenOnly(value as boolean)}
                className={`rounded-full px-3 py-1 ${openOnly === value ? "bg-ink-900 text-white" : "text-ink-600"}`}
              >
                {label as string}
              </button>
            ))}
          </div>
          <label className="text-ink-700 flex items-center gap-1.5 text-[12px]">
            <input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} className="accent-brand-500" />
            Every photo
          </label>
          <PrintButton />
        </div>
      </div>

      {/* Heading */}
      <div className="rounded-2xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:p-0 print:shadow-none">
        <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">We Lodge · Inspection report{openOnly ? " · open defects" : ""}</p>
        <h1 className="text-ink-900 mt-1 text-2xl font-semibold">{property.name}</h1>
        <p className="text-ink-500 mt-1 text-[13px] font-light">
          {[property.address, property.city].filter(Boolean).join(", ") || null}
          {property.provider ? `${property.address || property.city ? " · " : ""}${property.provider.name}` : ""}
        </p>
        <p className="text-ink-500 mt-0.5 text-[13px] font-light">
          {event.name} · {formatDate(report.data.generatedAt)}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label={`${word[0]!.toUpperCase()}${word.slice(1)}s`} value={rooms.length} />
          <Tile label="Ready for check-in" value={counts.get("READY") ?? 0} tone="good" />
          <Tile label="Open defects" value={open.length} tone={open.length ? "bad" : undefined} />
          <Tile label="Stop a check-in" value={open.filter(blocksCheckIn).length} tone={open.some(blocksCheckIn) ? "bad" : undefined} />
        </div>
        {rooms.length > 0 && (
          <p className="text-ink-500 mt-3 text-[12px] font-light">
            {(["NOT_PLANNED", "PLANNED", "IN_PROGRESS", "TO_FIX", "TO_CHECK", "READY"] as Readiness[])
              .filter((readiness) => counts.get(readiness))
              .map((readiness) => `${readinessLabels[readiness]}: ${counts.get(readiness)}`)
              .join(" · ")}
          </p>
        )}
      </div>

      {shown.length === 0 && (
        <div className="rounded-2xl bg-white p-6 text-[13px] font-light shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
          {rooms.length ? `Every ${word} is ready for check-in, with nothing open.` : `No ${word}s held here at this event.`}
        </div>
      )}

      {shown.map((room) => (
        <RoomSection key={room.slotId} room={room} openOnly={openOnly} withPhotos={withPhotos} isOpen={isOpen} />
      ))}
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

function RoomSection({ room, openOnly, withPhotos, isOpen }: { room: Room; openOnly: boolean; withPhotos: boolean; isOpen: (defect: Defect) => boolean }) {
  // Open ones first, then on record, then those fixed.
  const rank = (defect: Defect) => (defect.status === "CHECKED" ? 2 : defect.severity === "DOCUMENT" ? 1 : 0);
  const defects = (openOnly ? room.defects.filter(isOpen) : room.defects).map((defect, index) => ({ defect, index })).sort((a, b) => rank(a.defect) - rank(b.defect) || a.index - b.index).map((one) => one.defect);
  const inspection = room.inspection;
  return (
    <section className="overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:break-inside-avoid-page print:rounded-none print:border-t print:border-ink-300 print:shadow-none">
      <div className="border-ink-200/60 flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3 print:px-0">
        <div>
          <h2 className="text-ink-900 text-[17px] font-semibold">
            {inspection ? (
              <Link href={`/inspections/${inspection.id}/report`} className="hover:underline">
                {room.unit}
              </Link>
            ) : (
              room.unit
            )}{" "}
            <span className="text-ink-500 text-[13px] font-light">· {room.roomType}</span>
          </h2>
          <p className="text-ink-500 text-[12px] font-light">
            {inspection
              ? inspection.finishedAt
                ? `Inspected ${formatDate(inspection.finishedAt)}${inspection.inspector ? ` by ${inspection.inspector.name ?? inspection.inspector.email}` : ""} · ${inspection.checked} of ${inspection.items} items checked`
                : `Inspection ${inspection.status === "IN_PROGRESS" ? "under way" : `planned${inspection.scheduledOn ? ` for ${formatDate(inspection.scheduledOn)}` : ""}`}${inspection.inspector ? ` · ${inspection.inspector.name ?? inspection.inspector.email}` : ""}`
              : "Not inspected yet"}
            {inspection && (
              <>
                {" · "}
                <Link href={`/inspections/${inspection.id}`} className="text-brand-700 hover:underline print:hidden">
                  open the inspection
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {inspection?.status === "DONE" && (
            <Link href={`/inspections/${inspection.id}/report`} className="border-brand-300 text-brand-700 hover:bg-brand-50 rounded-full border px-3 py-1 text-[12px] font-medium print:hidden">
              Room report →
            </Link>
          )}
          <ReadinessBadge readiness={room.readiness} />
        </div>
      </div>

      <div className="space-y-4 px-5 py-4 print:px-0">
        {defects.length > 0 ? (
          <ol className="space-y-3">
            {defects.map((defect, index) => (
              <li key={defect.id} className="flex gap-3">
                <span className="text-ink-400 w-5 shrink-0 pt-0.5 text-right text-[12px] tabular-nums">{index + 1}.</span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={`text-[14px] font-medium ${defect.status === "CHECKED" ? "text-ink-500" : "text-ink-900"}`}>{defect.headline}</span>
                    <DefectBadge defect={defect} />
                  </p>
                  <p className="text-ink-500 mt-0.5 text-[12px] font-light">
                    {[
                      defect.area,
                      defect.status === "CHECKED" ? null : defectStatusText(defect),
                      defect.task ? `${defect.task.type?.name ?? "Task"}${defect.task.assignees.length ? ` with ${defect.task.assignees.map(firstName).join(", ")}` : ""}${defect.task.deadline ? ` by ${formatDate(defect.task.deadline)}` : ""}` : defect.status === "OPEN" && defect.severity !== "DOCUMENT" ? "No task yet" : null,
                      defect.checkedAt ? `fixed and checked ${formatDate(defect.checkedAt)}${defect.checkedBy ? ` by ${firstName(defect.checkedBy)}` : ""}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {defect.photos.length > 0 && <Thumbs photos={defect.photos} size="md" />}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-ink-500 text-[13px] font-light">{room.defects.length ? "Nothing to fix — every defect is fixed, or just on record." : inspection?.finishedAt ? "No defects found." : "No defects recorded yet."}</p>
        )}

        {inspection && inspection.notes.length > 0 && (
          <div>
            <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">Notes</p>
            <ul className="mt-1 space-y-0.5 text-[13px] font-light">
              {inspection.notes.map((note, index) => (
                <li key={index}>
                  <span className="text-ink-900 font-medium">{note.label ?? "An item"}</span>
                  {note.area ? <span className="text-ink-500"> ({note.area})</span> : null}: {note.note}
                </li>
              ))}
            </ul>
          </div>
        )}

        {inspection && (inspection.speedTests.length > 0 || inspection.notApplicable.length > 0 || inspection.memo) && (
          <div className="text-ink-700 space-y-1 text-[13px] font-light">
            {inspection.speedTests.map((test, index) => (
              <p key={index} className="flex flex-wrap items-center gap-2">
                <span className="text-ink-900 font-medium">{test.label}:</span>
                {test.downloadMbps !== null ? `${test.downloadMbps} Mbps down` : null}
                {test.uploadMbps !== null ? ` · ${test.uploadMbps} Mbps up` : null}
                {test.screenshotUrl && (
                  <a href={test.screenshotUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline print:hidden">
                    screenshot
                  </a>
                )}
              </p>
            ))}
            {!openOnly && inspection.notApplicable.length > 0 && (
              <p>
                <span className="text-ink-900 font-medium">Not applicable:</span> {inspection.notApplicable.join(", ")}
              </p>
            )}
            {inspection.memo && (
              <p>
                <span className="text-ink-900 font-medium">Memo:</span> {inspection.memo}
              </p>
            )}
          </div>
        )}

        {withPhotos && inspection && inspection.photos.length > 0 && (
          <div>
            <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">Photos · {inspection.photos.length}</p>
            <Thumbs photos={inspection.photos} size="sm" />
          </div>
        )}
      </div>
    </section>
  );
}

function Thumbs({ photos, size }: { photos: { url: string; name?: string | null }[]; size: "sm" | "md" }) {
  return (
    <div className={`mt-2 grid gap-1.5 ${size === "md" ? "grid-cols-4 sm:grid-cols-6" : "grid-cols-5 sm:grid-cols-8"}`}>
      {photos.map((photo, index) => (
        <a key={`${photo.url}-${index}`} href={photo.url} target="_blank" rel="noreferrer" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt={photo.name ?? ""} loading="lazy" className="aspect-square w-full rounded-lg object-cover print:rounded-sm" />
        </a>
      ))}
    </div>
  );
}
