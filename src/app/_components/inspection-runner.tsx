"use client";

import type { DefectSeverity } from "generated/prisma";
import { upload } from "@vercel/blob/client";
import Link from "next/link";

import { BackButton } from "~/app/_components/back-button";
import { useEffect, useRef, useState } from "react";

import { Button, FormError, friendlyError, Input, Textarea } from "~/app/_components/form";
import { DefectBadge, DefectTaskPopup, ReadinessBadge, SeverityBadge } from "~/app/_components/operations";
import { formatDate } from "~/lib/format";
import { byArea, defectStatusLabels, defectStatusText, hintOf, inspectionStatusLabels, isSpeedTest, type SheetAnswer, missingText, severityHints, severityLabels, severityOrder, speedTestUrl, type ChecklistItem, type ChecklistSection, type Readiness } from "~/lib/inspections";
import { api, type RouterOutputs } from "~/trpc/react";

/**
 * An apartment inspection, walked on a phone (doc §6.10): the photo dump, the
 * facility check ticked, the inventory counted, a defect for anything not
 * right — with how serious, or "not sure" — then Finish. Ready for check-in
 * gets its moment.
 */

type Inspection = NonNullable<RouterOutputs["inspection"]["byId"]>;
type Defect = Inspection["defects"][number];
type Photo = { url: string; name?: string | null };
type Answer = { ok: boolean | null; count: number | null; na?: boolean };
type Result = Inspection["results"][number];
type Suggestion = Inspection["suggestions"][number];

/** A photo into the site's private store; its link back. */
function useUploader() {
  const record = api.files.record.useMutation();
  return async (file: File): Promise<Photo> => {
    const blob = await upload(`uploads/${file.name}`, file, { access: "private", handleUploadUrl: "/api/files/upload", clientPayload: "store", multipart: file.size > 8 * 1024 * 1024 });
    const saved = await record.mutateAsync({ pathname: blob.pathname, name: file.name });
    return { url: saved.url, name: file.name };
  };
}

export function InspectionRunner({ id }: { id: string }) {
  const query = api.inspection.byId.useQuery({ id });
  const utils = api.useUtils();
  const refresh = () => void utils.inspection.byId.invalidate({ id });
  const start = api.inspection.start.useMutation({ onSuccess: refresh });
  const setResult = api.inspection.setResult.useMutation();
  const finish = api.inspection.finish.useMutation();
  const reopen = api.inspection.reopen.useMutation({ onSuccess: refresh });
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [memo, setMemo] = useState<string | null>(null);
  const [celebrate, setCelebrate] = useState(false);
  const [adding, setAdding] = useState(false);
  const data = query.data;

  useEffect(() => {
    if (!data) return;
    setAnswers(Object.fromEntries(data.results.map((result) => [result.itemId, { ok: result.ok, count: result.count, na: result.notApplicable }])));
  }, [data?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (query.isLoading) return <p className="text-ink-500 p-4 text-sm font-light">Loading the inspection…</p>;
  if (!data) return <p className="text-ink-500 p-4 text-sm">This inspection no longer exists.</p>;

  const editable = data.status === "IN_PROGRESS";
  const answer = (item: ChecklistItem, change: Partial<Answer>) => {
    // Not applicable clears the answer; any answer clears not applicable.
    const next: Answer = change.na ? { ok: null, count: null, na: true } : { ok: null, count: null, ...answers[item.id], ...change, na: false };
    setAnswers((current) => ({ ...current, [item.id]: next }));
    setResult.mutate({ inspectionId: id, itemId: item.id, ok: next.ok, count: next.count, notApplicable: next.na === true });
  };
  const suggestionOf = (item: ChecklistItem) => (item.suggestionId ? data.suggestions.find((one) => one.id === item.suggestionId) : undefined);
  const allItems = data.checklist.flatMap((section) => section.items);
  const answered = allItems.filter((item) => {
    const a = answers[item.id];
    return a && (a.ok !== null || a.count !== null || a.na === true);
  }).length;
  const defectFor = (itemId: string) => data.defects.find((defect) => defect.itemId === itemId && defect.inspectionId === id && defect.status !== "CHECKED");
  const looseDefects = data.defects.filter((defect) => !defect.itemId || defect.inspectionId !== id);

  return (
    <div className="mx-auto max-w-3xl space-y-5 pb-28">
      <BackButton fallback={`/events/${data.event.id}/operations/rooms`} />
      {/* Header */}
      <div className="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)] md:p-5">
        <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">
          <Link href={`/events/${data.event.id}/operations`} className="hover:underline">
            {data.event.name} · Operations
          </Link>
        </p>
        {data.kind === "CHECK_OUT" && (
          <p className="mt-1 inline-block rounded-full bg-[#efe9ff] px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-[#5b3fd0] uppercase">
            Check-out{data.stay ? ` · ${data.stay.client} · ${formatDate(data.stay.checkIn)} – ${formatDate(data.stay.checkOut)}` : ""}
          </p>
        )}
        <h1 className="text-ink-900 mt-1 text-xl leading-tight font-semibold md:text-2xl">{data.unit}</h1>
        {data.kind === "CHECK_OUT" && (
          <p className="text-ink-700 mt-1 text-[13px]">
            {data.stay?.guests.length ? `${data.stay.guests.join(", ")} — ` : ""}what does not work any more, what is missing, any new damage. Each item shows what it was when they arrived.
          </p>
        )}
        <p className="text-ink-500 mt-1 text-[13px] font-light">
          {[data.slot.category.name, data.scheduledOn ? formatDate(data.scheduledOn) : null, data.inspector?.name ?? data.inspector?.email, inspectionStatusLabels[data.status]].filter(Boolean).join(" · ")}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <ReadinessBadge readiness={data.readiness} />
          {editable && (
            <span className="text-ink-500 text-[12px] font-light">
              {answered} of {allItems.length} checked
            </span>
          )}
        </div>
        {data.status === "PLANNED" && (
          <Button type="button" className="mt-4 w-full justify-center py-3 text-[15px] font-medium md:w-auto" onClick={() => start.mutate({ id })} disabled={start.isPending}>
            Start the inspection
          </Button>
        )}
        {data.status === "DONE" && (
          <p className="text-ink-500 mt-3 text-[12px] font-light">
            <Link href={data.kind === "CHECK_OUT" ? `/inspections/${id}/checkout` : `/inspections/${id}/report`} className="text-brand-700 mr-2 font-medium hover:underline">
              {data.kind === "CHECK_OUT" ? "Check-out report →" : "Full report →"}
            </Link>
            Finished {data.finishedAt ? formatDate(data.finishedAt) : ""}.{" "}
            <button type="button" className="text-brand-700 hover:underline" onClick={() => reopen.mutate({ id })}>
              Reopen to change it
            </button>
          </p>
        )}
      </div>

      <Photos inspectionId={id} photos={data.photos} editable={editable} onChange={refresh} />

      {byArea(data.checklist).map((room) => (
        <AreaCard key={room.area} room={room} answers={answers} editable={editable}>
          {(section) => (
            <>
              {section.items.map((item) =>
                section.kind === "facility" ? (
                  <FacilityRow
                    key={item.id}
                    item={item}
                    answer={answers[item.id]}
                    editable={editable}
                    defect={defectFor(item.id)}
                    onAnswer={(ok) => answer(item, { ok })}
                    was={data.kind === "CHECK_OUT" ? (data.baselineAnswers[item.id] ?? null) : undefined}
                    onNotApplicable={() => answer(item, { na: true })}
                    suggestion={suggestionOf(item)}
                    result={data.results.find((one) => one.itemId === item.id)}
                    inspectionId={id}
                    area={section.area}
                    onSaved={refresh}
                  />
                ) : (
                  <InventoryRow
                    key={item.id}
                    item={item}
                    answer={answers[item.id]}
                    editable={editable}
                    defect={defectFor(item.id)}
                    onCount={(count) => answer(item, { count, ok: item.expected === null ? null : count >= item.expected })}
                    was={data.kind === "CHECK_OUT" ? (data.baselineAnswers[item.id] ?? null) : undefined}
                    onNotApplicable={() => answer(item, { na: true })}
                    suggestion={suggestionOf(item)}
                    result={data.results.find((one) => one.itemId === item.id)}
                    inspectionId={id}
                    area={section.area}
                    onSaved={refresh}
                  />
                ),
              )}
              {editable && (
                <li>
                  <SuggestItem inspectionId={id} kind={section.kind} area={section.area} onDone={refresh} />
                </li>
              )}
            </>
          )}
        </AreaCard>
      ))}

      {editable && (
        <div className="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
          <p className="text-ink-900 font-semibold">Something in an area not on the list?</p>
          <p className="text-ink-500 text-[12px] font-light">A terrace, a second bathroom — suggest it with what is there. The office approves it onto this property&rsquo;s list.</p>
          <SuggestItem inspectionId={id} areas={[...new Set(data.checklist.map((section) => section.area))]} onDone={refresh} />
        </div>
      )}

      {/* Other defects: cleaning, smells, damage not on the list */}
      <div className="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
        <div className="flex items-center justify-between gap-2">
          <p className="text-ink-900 font-semibold">Other defects</p>
          {editable && !adding && (
            <button type="button" onClick={() => setAdding(true)} className="text-brand-700 text-[13px] font-medium">
              + Add a defect
            </button>
          )}
        </div>
        <p className="text-ink-500 text-[12px] font-light">Cleaning needed, a bad smell, a scratch — anything not on the checklist.</p>
        {adding && (
          <DefectForm
            inspectionId={id}
            areas={[...new Set(data.checklist.map((section) => section.area))]}
            onDone={() => {
              setAdding(false);
              refresh();
            }}
            onCancel={() => setAdding(false)}
          />
        )}
        <ul className="mt-2 space-y-2">
          {looseDefects.map((defect) => (
            <DefectCard key={defect.id} defect={defect} onChange={refresh} />
          ))}
        </ul>
      </div>

      {/* Fixed, waiting to be checked — and every defect of this apartment */}
      {data.defects.some((defect) => defect.status !== "OPEN" || defect.task) && (
        <div className="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
          <p className="text-ink-900 font-semibold">Being fixed and to check</p>
          <ul className="mt-2 space-y-2">
            {data.defects
              .filter((defect) => defect.status !== "OPEN" || defect.task)
              .map((defect) => (
                <DefectCard key={defect.id} defect={defect} onChange={refresh} onReadiness={(readiness) => readiness === "READY" && setCelebrate(true)} />
              ))}
          </ul>
        </div>
      )}

      {editable && (
        <div className="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
          <p className="text-ink-900 font-semibold">Memo</p>
          <Textarea rows={3} className="mt-2" value={memo ?? data.memo ?? ""} onChange={(e) => setMemo(e.target.value)} placeholder="Anything else the team should know about this apartment" />
          <FormError message={finish.error ? friendlyError(finish.error) : null} />
          <Button
            type="button"
            className="mt-3 w-full justify-center py-3 text-[15px] font-medium"
            disabled={finish.isPending}
            onClick={() =>
              finish.mutate(
                { id, memo: memo ?? data.memo ?? "" },
                {
                  onSuccess: (result) => {
                    if (result.readiness === "READY") setCelebrate(true);
                    refresh();
                  },
                },
              )
            }
          >
            {finish.isPending ? "Finishing…" : "Finish the inspection"}
          </Button>
          {answered < allItems.length && <p className="text-ink-500 mt-2 text-center text-[12px] font-light">{allItems.length - answered} items not checked yet.</p>}
        </div>
      )}

      {celebrate && <ReadyCelebration unit={data.unit} onClose={() => setCelebrate(false)} />}
    </div>
  );
}

/**
 * One room of the unit (the owner 2026-11-30: stay in one room before moving on): what should work and
 * what should be there, as two tabs under the room's name, each with how many are done.
 */
function AreaCard({
  room,
  answers,
  editable,
  children,
}: {
  room: { area: string; facility: ChecklistSection | null; inventory: ChecklistSection | null };
  answers: Record<string, Answer>;
  editable: boolean;
  children: (section: ChecklistSection) => React.ReactNode;
}) {
  const tabs = [room.facility, room.inventory].filter((one): one is ChecklistSection => one !== null);
  const [tab, setTab] = useState(tabs[0]!.kind);
  const shown = tabs.find((one) => one.kind === tab) ?? tabs[0]!;
  const done = (section: ChecklistSection) => section.items.filter((item) => {
    const a = answers[item.id];
    return a && (a.ok !== null || a.count !== null || a.na === true);
  }).length;
  const all = tabs.every((section) => done(section) === section.items.length);
  return (
    <div className="overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
      <div className="bg-ink-900 flex items-center justify-between gap-2 px-4 pt-2.5 text-white">
        <p className="pb-2 font-semibold">
          {room.area}
          {editable && all && <span className="ml-2 text-[12px] font-normal text-[#bef264]">✓ done</span>}
        </p>
      </div>
      <div className="bg-ink-900 flex gap-1 px-2">
        {tabs.map((section) => {
          const on = section.kind === shown.kind;
          const count = done(section);
          return (
            <button
              key={section.kind}
              type="button"
              onClick={() => setTab(section.kind)}
              className={`rounded-t-lg px-3 py-2 text-[13px] font-medium ${on ? "text-ink-900 bg-white" : "text-white/70 hover:text-white"}`}
            >
              {section.kind === "facility" ? "What works" : "What's there"}
              <span className={`ml-1.5 text-[11px] ${count === section.items.length ? (on ? "text-[#0a7a47]" : "text-[#bef264]") : on ? "text-ink-400" : "text-white/50"}`}>
                {count}/{section.items.length}
              </span>
            </button>
          );
        })}
      </div>
      <ul className="divide-ink-200/50 divide-y">{children(shown)}</ul>
    </div>
  );
}

function FacilityRow({
  item,
  answer,
  editable,
  defect,
  onAnswer,
  onNotApplicable,
  suggestion,
  result,
  was,
  inspectionId,
  area,
  onSaved,
}: {
  item: ChecklistItem;
  answer?: Answer;
  editable: boolean;
  defect?: Defect;
  onAnswer: (ok: boolean) => void;
  onNotApplicable: () => void;
  suggestion?: Suggestion;
  result?: Result;
  was?: SheetAnswer | null;
  inspectionId: string;
  area: string;
  onSaved: () => void;
}) {
  const ok = answer?.ok ?? null;
  const na = answer?.na === true;
  return (
    <li className={`px-4 py-3 ${na ? "bg-ink-50/60" : ""}`}>
      <div className="flex items-center gap-3">
        <span className={`min-w-0 flex-1 text-[14px] ${na ? "text-ink-500 line-through decoration-ink-300" : "text-ink-900"}`}>
          {item.label}
          <SuggestedTag suggestion={suggestion} editable={editable} onChange={onSaved} />
          {hintOf(item) && !na && <span className="text-ink-500 mt-0.5 block text-[12px] leading-snug font-light">{hintOf(item)}</span>}
          {was !== undefined && <WasAtCheckIn text={was === null ? "not checked" : was.notApplicable ? "N/A" : was.ok === true ? "✓ worked" : was.ok === false ? "✗ already not right" : "not checked"} />}
        </span>
        <div className="flex shrink-0 gap-2">
          <NotApplicableButton on={na} editable={editable} onClick={onNotApplicable} label={item.label} />
          <button
            type="button"
            disabled={!editable}
            onClick={() => onAnswer(true)}
            className={`h-10 w-12 rounded-xl border text-[18px] transition-colors ${ok === true ? "border-[#0a7a47] bg-[#0a7a47] text-white" : "border-ink-200 text-ink-500"} disabled:opacity-60`}
            aria-label={`${item.label} works`}
          >
            ✓
          </button>
          <button
            type="button"
            disabled={!editable}
            onClick={() => onAnswer(false)}
            className={`h-10 w-12 rounded-xl border text-[18px] transition-colors ${ok === false ? "border-[#c03654] bg-[#c03654] text-white" : "border-ink-200 text-ink-500"} disabled:opacity-60`}
            aria-label={`${item.label} not right`}
          >
            ✗
          </button>
        </div>
      </div>
      {isSpeedTest(item) && !na && <SpeedTest inspectionId={inspectionId} itemId={item.id} result={result} editable={editable} onSaved={onSaved} />}
      {defect ? (
        <DefectSummary defect={defect} editable={editable} onChange={onSaved} />
      ) : ok === false && editable ? (
        <DefectForm inspectionId={inspectionId} itemId={item.id} area={area} initial={`${item.label} — not working`} onDone={onSaved} />
      ) : null}
      {!na && <ItemExtras inspectionId={inspectionId} item={item} area={area} note={result?.note ?? null} editable={editable} canReport={!defect && ok !== false} onSaved={onSaved} />}
    </li>
  );
}

/**
 * The Wi-Fi's speed test (doc §6.10): run it on the speed test site, type in what it
 * measured, and add a screenshot of the result — on record for the guest and the owner.
 */
function SpeedTest({ inspectionId, itemId, result, editable, onSaved }: { inspectionId: string; itemId: string; result?: Result; editable: boolean; onSaved: () => void }) {
  const save = api.inspection.setResult.useMutation({ onSuccess: onSaved });
  const uploadPhoto = useUploader();
  const input = useRef<HTMLInputElement>(null);
  const [down, setDown] = useState(result?.downloadMbps?.toString() ?? "");
  const [up, setUp] = useState(result?.uploadMbps?.toString() ?? "");
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState(false);
  const asNumber = (value: string) => (value.trim() === "" ? null : Math.max(0, Number(value.replace(",", "."))) || 0);
  const store = (change: { downloadMbps?: number | null; uploadMbps?: number | null; screenshotUrl?: string | null; screenshotName?: string | null }) =>
    save.mutate({ inspectionId, itemId, ...change });
  const field = (label: string, value: string, setValue: (value: string) => void, key: "downloadMbps" | "uploadMbps", saved: number | null | undefined) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">{label}</span>
      <span className="flex items-center gap-1.5">
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          disabled={!editable}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => asNumber(value) !== (saved ?? null) && store({ [key]: asNumber(value) })}
          placeholder="0"
          className="border-ink-200 focus:border-brand-400 w-full min-w-0 rounded-xl border px-3 py-2 text-[15px] outline-none disabled:bg-transparent"
        />
        <span className="text-ink-500 shrink-0 text-[12px]">Mbps</span>
      </span>
    </label>
  );
  return (
    <div className="bg-ink-50/70 mt-3 rounded-xl p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-ink-900 text-[13px] font-medium">Speed test</p>
        {editable && (
          <a href={speedTestUrl} target="_blank" rel="noreferrer" className="text-brand-700 text-[13px] font-medium hover:underline">
            Run the speed test ↗
          </a>
        )}
      </div>
      {editable && <p className="text-ink-500 mt-0.5 text-[12px] font-light">Connected to the apartment&rsquo;s Wi-Fi, run the test, then type in the result and add a screenshot of it.</p>}
      <div className="mt-2 flex gap-3">
        {field("Download", down, setDown, "downloadMbps", result?.downloadMbps)}
        {field("Upload", up, setUp, "uploadMbps", result?.uploadMbps)}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {result?.screenshotUrl && (
          <a href={result.screenshotUrl} target="_blank" rel="noreferrer" className="shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={result.screenshotUrl} alt="Speed test result" className="border-ink-200 h-20 w-20 rounded-lg border object-cover" />
          </a>
        )}
        {editable && (
          <>
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={uploading}
              className="border-ink-200 text-ink-700 rounded-xl border bg-white px-3 py-2 text-[13px] disabled:opacity-60"
            >
              {uploading ? "Uploading…" : result?.screenshotUrl ? "📷 Change the screenshot" : "📷 Add the screenshot"}
            </button>
            {result?.screenshotUrl && (
              <button type="button" onClick={() => store({ screenshotUrl: null, screenshotName: null })} className="text-ink-500 text-[12px] hover:text-[#c03654] hover:underline">
                Remove
              </button>
            )}
          </>
        )}
        {!editable && !result?.screenshotUrl && <p className="text-ink-500 text-[12px] font-light">No screenshot.</p>}
      </div>
      {failed && <p className="mt-2 text-[12px] text-[#c03654]">The screenshot could not be uploaded — try again.</p>}
      <FormError message={save.error ? friendlyError(save.error) : null} />
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setUploading(true);
          setFailed(false);
          try {
            const photo = await uploadPhoto(file);
            store({ screenshotUrl: photo.url, screenshotName: photo.name ?? null });
          } catch {
            setFailed(true);
          }
          setUploading(false);
        }}
      />
    </div>
  );
}

function InventoryRow({
  item,
  answer,
  editable,
  defect,
  onCount,
  onNotApplicable,
  suggestion,
  result,
  was,
  inspectionId,
  area,
  onSaved,
}: {
  item: ChecklistItem;
  answer?: Answer;
  editable: boolean;
  defect?: Defect;
  onCount: (count: number) => void;
  onNotApplicable: () => void;
  suggestion?: Suggestion;
  result?: Result;
  was?: SheetAnswer | null;
  inspectionId: string;
  area: string;
  onSaved: () => void;
}) {
  const na = answer?.na === true;
  const count = na ? null : (answer?.count ?? null);
  const missing = item.expected !== null && count !== null ? item.expected - count : 0;
  return (
    <li className={`px-4 py-3 ${na ? "bg-ink-50/60" : ""}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={`min-w-0 flex-1 text-[14px] ${na ? "text-ink-500 line-through decoration-ink-300" : "text-ink-900"}`}>
          {item.label}
          <SuggestedTag suggestion={suggestion} editable={editable} onChange={onSaved} />
          {item.expected !== null && <span className="text-ink-500 block text-[12px] font-light no-underline">should be {item.expected}</span>}
          {was !== undefined && <WasAtCheckIn text={was === null || was.count === null ? (was?.notApplicable ? "N/A" : "not counted") : `${was.count} there`} />}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <NotApplicableButton on={na} editable={editable} onClick={onNotApplicable} label={item.label} />
          {item.expected !== null && (
            <button
              type="button"
              disabled={!editable}
              onClick={() => onCount(item.expected!)}
              className={`h-10 rounded-xl border px-2.5 text-[12px] ${count !== null && count >= item.expected ? "border-[#0a7a47] bg-[#0a7a47] text-white" : "border-ink-200 text-ink-500"} disabled:opacity-60`}
            >
              All there
            </button>
          )}
          <button type="button" disabled={!editable || (count ?? item.expected ?? 0) <= 0} onClick={() => onCount(Math.max(0, (count ?? item.expected ?? 0) - 1))} className="border-ink-200 text-ink-700 h-10 w-10 rounded-xl border text-[18px] disabled:opacity-40" aria-label="One fewer">
            −
          </button>
          <span className={`w-8 text-center text-[16px] font-semibold ${missing > 0 ? "text-[#c03654]" : "text-ink-900"}`}>{count ?? "–"}</span>
          <button type="button" disabled={!editable} onClick={() => onCount(count === null ? (item.expected ?? 1) : count + 1)} className="border-ink-200 text-ink-700 h-10 w-10 rounded-xl border text-[18px] disabled:opacity-40" aria-label="One more">
            +
          </button>
        </div>
      </div>
      {defect ? (
        <DefectSummary defect={defect} editable={editable} onChange={onSaved} />
      ) : missing > 0 && editable ? (
        <DefectForm key={missing} inspectionId={inspectionId} itemId={item.id} area={area} initial={missingText(item.label, missing, area)} onDone={onSaved} />
      ) : null}
      {!na && <ItemExtras inspectionId={inspectionId} item={item} area={area} note={result?.note ?? null} editable={editable} canReport={!defect && missing <= 0} onSaved={onSaved} />}
    </li>
  );
}

/** The kinds of problem an item can have when it is there and works — each pre-writes the defect. */
const problems: { label: string; text: (item: string) => string; severity: DefectSeverity | null }[] = [
  { label: "Needs cleaning", text: (item) => `${item} — needs cleaning`, severity: "BEFORE_CHECK_IN" },
  { label: "Damaged", text: (item) => `${item} — damaged`, severity: null },
  { label: "Not working properly", text: (item) => `${item} — not working properly`, severity: null },
  { label: "Something else", text: (item) => `${item} — `, severity: null },
];

/**
 * Below every item (doc §6.10, the owner 2026-11-29: "the fridge is there, but it needs to be
 * cleaned"): a note, kept with the answer — and a problem with something that is there and
 * works, which becomes a defect like any other (a cleaning one goes to a Cleaning task).
 */
function ItemExtras({
  inspectionId,
  item,
  area,
  note,
  editable,
  canReport,
  onSaved,
}: {
  inspectionId: string;
  item: ChecklistItem;
  area: string;
  note: string | null;
  editable: boolean;
  canReport: boolean;
  onSaved: () => void;
}) {
  const save = api.inspection.setResult.useMutation({ onSuccess: onSaved });
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState(note ?? "");
  const [problem, setProblem] = useState<(typeof problems)[number] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const saveNote = () => {
    const value = text.trim() || null;
    if (value !== (note ?? null)) save.mutate({ inspectionId, itemId: item.id, note: value });
    setWriting(false);
  };
  if (!editable) return note ? <p className="text-ink-700 mt-2 text-[13px] font-light italic">&ldquo;{note}&rdquo;</p> : null;
  return (
    <div className="mt-2">
      {writing ? (
        <div className="flex items-start gap-2">
          <Textarea rows={2} autoFocus value={text} onChange={(e) => setText(e.target.value)} onBlur={saveNote} placeholder={`A note on the ${item.label.toLowerCase()}`} className="text-[13px]" />
        </div>
      ) : note ? (
        <button type="button" onClick={() => setWriting(true)} className="text-ink-700 text-left text-[13px] font-light italic">
          &ldquo;{note}&rdquo; <span className="text-brand-700 not-italic">Change</span>
        </button>
      ) : null}
      {!writing && !problem && (
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          {!note && (
            <button type="button" onClick={() => setWriting(true)} className="text-ink-500 hover:text-brand-700 text-[12px]">
              + Note
            </button>
          )}
          {canReport && !choosing && (
            <button type="button" onClick={() => setChoosing(true)} className="text-ink-500 text-[12px] hover:text-[#c03654]">
              ⚠ Report a problem
            </button>
          )}
          {canReport &&
            choosing &&
            problems.map((one) => (
              <button
                key={one.label}
                type="button"
                onClick={() => {
                  setProblem(one);
                  setChoosing(false);
                }}
                className="border-ink-200 text-ink-700 rounded-full border bg-white px-3 py-1 text-[12px]"
              >
                {one.label}
              </button>
            ))}
          {choosing && (
            <button type="button" onClick={() => setChoosing(false)} className="text-ink-500 text-[12px] hover:underline">
              Cancel
            </button>
          )}
        </div>
      )}
      {problem && (
        <DefectForm
          inspectionId={inspectionId}
          itemId={item.id}
          area={area}
          initial={problem.text(item.label)}
          initialSeverity={problem.severity}
          onDone={() => {
            setProblem(null);
            onSaved();
          }}
          onCancel={() => setProblem(null)}
        />
      )}
    </div>
  );
}

/** On a check-out inspection: what the item was when the guests arrived. */
function WasAtCheckIn({ text }: { text: string }) {
  return <span className="block text-[12px] font-medium text-[#5b3fd0] no-underline">At check-in: {text}</span>;
}

/** N/A: not in this apartment, not this kind of room — checked, with no defect. */
function NotApplicableButton({ on, editable, onClick, label }: { on: boolean; editable: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      disabled={!editable}
      onClick={onClick}
      className={`h-10 rounded-xl border px-2.5 text-[12px] font-medium transition-colors ${on ? "border-ink-700 bg-ink-700 text-white" : "border-ink-200 text-ink-500"} disabled:opacity-60`}
      aria-label={`${label} not applicable`}
      title="Not applicable — not in this apartment"
    >
      N/A
    </button>
  );
}

/**
 * Words to describe a problem with one tap (Ami, 2026-12-11: "for non-native English speakers it'd
 * help to have a word list for issues, to avoid misunderstanding") — the same words every time.
 */
const issueWords = ["not working", "broken", "missing", "dirty", "stained", "scratched", "cracked", "chipped", "leaking", "loose", "bad smell", "mould", "noisy", "no hot water", "blocked / clogged", "burnt-out bulb", "low battery", "too weak"];

function IssueWords({ onPick }: { onPick: (word: string) => void }) {
  return (
    <div>
      <p className="text-ink-500 mb-1 text-[11px] font-medium tracking-wider uppercase">Tap to add</p>
      <div className="flex flex-wrap gap-1.5">
        {issueWords.map((word) => (
          <button key={word} type="button" onClick={() => onPick(word)} className="border-ink-200 text-ink-700 hover:border-brand-300 rounded-full border bg-white px-2.5 py-1 text-[12px]">
            {word}
          </button>
        ))}
      </div>
    </div>
  );
}

/** An item the inspector added: waiting for the office, on the list, or not added. */
function SuggestedTag({ suggestion, editable, onChange }: { suggestion?: Suggestion; editable: boolean; onChange: () => void }) {
  const withdraw = api.inspection.withdrawSuggestion.useMutation({ onSuccess: onChange });
  if (!suggestion) return null;
  const [text, style] =
    suggestion.status === "PENDING"
      ? ["Suggested · waiting for approval", "bg-[#e6f0fb] text-[#1d5fa8]"]
      : suggestion.status === "APPROVED"
        ? ["Added to the list", "bg-[#d9f99d] text-[#2f4a00]"]
        : ["Not added to the list", "bg-ink-50 text-ink-500 ring-1 ring-ink-200"];
  return (
    <>
      <span className={`ml-2 inline-block rounded-full px-2 py-0.5 align-middle text-[10px] font-semibold whitespace-nowrap no-underline ${style}`}>{text}</span>
      {/* Added in the wrong place, or by mistake: take it off again while it waits (Ami, 2026-12-11). */}
      {editable && suggestion.status === "PENDING" && (
        <button
          type="button"
          disabled={withdraw.isPending}
          onClick={() => window.confirm(`Take "${suggestion.label}" off this inspection? The suggestion is withdrawn.`) && withdraw.mutate({ id: suggestion.id })}
          className="text-ink-500 ml-2 align-middle text-[12px] font-normal hover:text-[#c03654] hover:underline"
        >
          {withdraw.isPending ? "Removing…" : "Remove"}
        </button>
      )}
    </>
  );
}

/**
 * Suggest an item the checklist does not have (doc §6.10): what it is and, for the inventory, how
 * many are there. In an area of the list, or a new one. On this inspection at once; on the
 * property's list once the office approves it.
 */
function SuggestItem({ inspectionId, kind: fixedKind, area: fixedArea, areas, onDone }: { inspectionId: string; kind?: ChecklistSection["kind"]; area?: string; areas?: string[]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<ChecklistSection["kind"]>(fixedKind ?? "inventory");
  const [area, setArea] = useState(fixedArea ?? "");
  const [label, setLabel] = useState("");
  const [count, setCount] = useState(1);
  const suggest = api.inspection.suggestItem.useMutation({
    onSuccess: () => {
      setOpen(false);
      setLabel("");
      setCount(1);
      if (!fixedArea) setArea("");
      onDone();
    },
  });
  if (!open)
    return (
      <div className={fixedArea ? "px-4 py-2.5" : "mt-2"}>
        <button type="button" onClick={() => setOpen(true)} className="text-brand-700 text-[13px] font-medium">
          + Suggest an item{fixedArea ? "" : " in another area"}
        </button>
      </div>
    );
  return (
    <form
      className={`space-y-2.5 ${fixedArea ? "bg-brand-50/40 px-4 py-3" : "mt-3"}`}
      onSubmit={(e) => {
        e.preventDefault();
        suggest.mutate({ inspectionId, kind, area, label, expected: kind === "inventory" ? count : null });
      }}
    >
      {!fixedKind && (
        <div className="flex gap-2">
          {(["inventory", "facility"] as const).map((one) => (
            <button
              key={one}
              type="button"
              onClick={() => setKind(one)}
              className={`rounded-full border px-3 py-1 text-[12px] ${kind === one ? "border-brand-500 bg-brand-50 text-brand-800 font-medium" : "border-ink-200 text-ink-700"}`}
            >
              {one === "inventory" ? "Something to count" : "Something that should work"}
            </button>
          ))}
        </div>
      )}
      {!fixedArea && (
        <>
          <Input value={area} onChange={(e) => setArea(e.target.value)} placeholder="Area — Terrace, Second bathroom…" list="suggest-areas" />
          <datalist id="suggest-areas">
            {areas?.map((one) => (
              <option key={one} value={one} />
            ))}
          </datalist>
        </>
      )}
      <div className="flex items-center gap-2">
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={kind === "inventory" ? "Dessert forks" : "Dishwasher"} autoFocus className="min-w-0 flex-1" />
        {kind === "inventory" && (
          <span className="flex shrink-0 items-center gap-1">
            <button type="button" onClick={() => setCount(Math.max(0, count - 1))} className="border-ink-200 h-10 w-10 rounded-xl border bg-white text-[18px]" aria-label="One fewer">
              −
            </button>
            <span className="w-8 text-center text-[16px] font-semibold">{count}</span>
            <button type="button" onClick={() => setCount(count + 1)} className="border-ink-200 h-10 w-10 rounded-xl border bg-white text-[18px]" aria-label="One more">
              +
            </button>
          </span>
        )}
      </div>
      <p className="text-ink-500 text-[11px] font-light">Counted on this inspection now. The office approves it onto this property&rsquo;s list for next time.</p>
      <FormError message={suggest.error ? friendlyError(suggest.error) : null} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button type="submit" disabled={!label.trim() || !area.trim() || suggest.isPending}>
          {suggest.isPending ? "Suggesting…" : "Suggest"}
        </Button>
      </div>
    </form>
  );
}

function SeverityPicker({ value, onChange }: { value: DefectSeverity | null; onChange: (severity: DefectSeverity) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {severityOrder.map((severity) => (
        <button
          key={severity}
          type="button"
          onClick={() => onChange(severity)}
          className={`rounded-xl border px-3 py-2 text-left ${value === severity ? "border-brand-500 bg-brand-50" : "border-ink-200 bg-white"}`}
        >
          <span className="text-ink-900 block text-[13px] font-semibold">{severityLabels[severity]}</span>
          <span className="text-ink-500 block text-[11px] font-light">{severityHints[severity]}</span>
        </button>
      ))}
    </div>
  );
}

function DefectForm({
  inspectionId,
  itemId,
  area,
  areas,
  initial = "",
  initialSeverity = null,
  onDone,
  onCancel,
}: {
  inspectionId: string;
  itemId?: string;
  area?: string;
  areas?: string[];
  initial?: string;
  initialSeverity?: DefectSeverity | null;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const [description, setDescription] = useState(initial);
  const [severity, setSeverity] = useState<DefectSeverity | null>(initialSeverity);
  const [where, setWhere] = useState(area ?? "");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [uploading, setUploading] = useState(false);
  const uploadPhoto = useUploader();
  const add = api.inspection.addDefect.useMutation({ onSuccess: onDone });
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="bg-ink-50/70 mt-3 space-y-3 rounded-xl p-3">
      {areas && (
        <div className="flex flex-wrap gap-1.5">
          {areas.map((one) => (
            <button key={one} type="button" onClick={() => setWhere(one)} className={`rounded-full border px-2.5 py-1 text-[12px] ${where === one ? "border-brand-500 bg-white text-brand-800" : "border-ink-200 text-ink-500"}`}>
              {one}
            </button>
          ))}
        </div>
      )}
      <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is wrong — dirty fridge, broken handle…" aria-label="What is wrong" />
      <IssueWords onPick={(word) => setDescription((current) => (current.trim() ? `${current.trim().replace(/[.]$/, "")}, ${word}` : word.charAt(0).toUpperCase() + word.slice(1)))} />
      <SeverityPicker value={severity} onChange={setSeverity} />
      <div className="flex flex-wrap items-center gap-2">
        {photos.map((photo) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={photo.url} src={photo.url} alt="" className="h-14 w-14 rounded-lg object-cover" />
        ))}
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={async (e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            setUploading(true);
            try {
              const done: Photo[] = [];
              for (const file of files) done.push(await uploadPhoto(file));
              setPhotos((current) => [...current, ...done]);
            } finally {
              setUploading(false);
            }
          }}
        />
        <button type="button" onClick={() => input.current?.click()} className="border-ink-200 text-ink-700 rounded-xl border bg-white px-3 py-2 text-[13px]">
          {uploading ? "Uploading…" : "📷 Add photo"}
        </button>
      </div>
      <FormError message={add.error ? friendlyError(add.error) : null} />
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          type="button"
          disabled={!severity || !description.trim() || add.isPending || uploading}
          onClick={() => severity && add.mutate({ inspectionId, itemId: itemId ?? null, area: where || null, description, severity, photos })}
        >
          {add.isPending ? "Saving…" : "Save defect"}
        </Button>
      </div>
      {!severity && <p className="text-ink-500 text-right text-[11px] font-light">Choose how serious — or Not sure.</p>}
    </div>
  );
}

function DefectSummary({ defect, editable, onChange }: { defect: Defect; editable: boolean; onChange: () => void }) {
  const remove = api.inspection.removeDefect.useMutation({ onSuccess: onChange });
  return (
    <div className="bg-ink-50/70 mt-2 flex flex-wrap items-center gap-2 rounded-xl px-3 py-2 text-[13px]">
      <DefectBadge defect={defect} />
      <span className={`min-w-0 flex-1 ${defect.status === "CHECKED" ? "text-ink-500 line-through" : "text-ink-700"}`}>{defect.description}</span>
      <span className="text-ink-500 text-[11px]">{defect.photos.length ? `${defect.photos.length} photo${defect.photos.length === 1 ? "" : "s"}` : ""}</span>
      {editable && !defect.task && defect.status === "OPEN" && (
        <button type="button" onClick={() => remove.mutate({ id: defect.id })} className="text-ink-500 text-[12px] hover:text-[#c03654]">
          Remove
        </button>
      )}
    </div>
  );
}

function DefectCard({ defect, onChange, onReadiness }: { defect: Defect; onChange: () => void; onReadiness?: (readiness: Readiness) => void }) {
  const markFixed = api.inspection.markFixed.useMutation({ onSuccess: onChange });
  const remove = api.inspection.removeDefect.useMutation({ onSuccess: onChange });
  const check = api.inspection.check.useMutation({
    onSuccess: (result) => {
      onReadiness?.(result.readiness);
      onChange();
    },
  });
  const [tasking, setTasking] = useState(false);
  return (
    <li className="border-ink-200/60 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <DefectBadge defect={defect} />
        {defect.status === "OPEN" && <span className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">{defectStatusText(defect)}</span>}
      </div>
      <p className="text-ink-900 mt-1 text-[14px]">
        {defect.area ? <span className="text-ink-500">{defect.area}: </span> : null}
        {defect.headline}
      </p>
      {defect.photos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {defect.photos.map((photo) => (
            <a key={photo.url} href={photo.url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.url} alt="" className="h-14 w-14 rounded-lg object-cover" />
            </a>
          ))}
        </div>
      )}
      {defect.task && (
        <p className="text-ink-500 mt-1 text-[12px] font-light">
          <Link href={`/tasks/${defect.task.id}`} className="text-brand-700 hover:underline">
            {defect.task.title}
          </Link>
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {defect.status === "FIXED" && (
          <>
            <Button type="button" className="px-3 py-1.5 text-[12px]" onClick={() => check.mutate({ id: defect.id, fixed: true })}>
              Checked — fixed
            </Button>
            <Button type="button" variant="danger" className="px-3 py-1.5 text-[12px]" onClick={() => check.mutate({ id: defect.id, fixed: false })}>
              Not fixed
            </Button>
          </>
        )}
        {defect.status === "OPEN" && (
          <>
            {!defect.task && (
              <Button type="button" variant="secondary" className="px-3 py-1.5 text-[12px]" onClick={() => setTasking(true)}>
                Make a task
              </Button>
            )}
            <Button type="button" variant="secondary" className="px-3 py-1.5 text-[12px]" onClick={() => markFixed.mutate({ id: defect.id })}>
              Fixed on the spot
            </Button>
            {!defect.task && (
              <Button type="button" variant="ghost" className="px-2 py-1.5 text-[12px]" onClick={() => remove.mutate({ id: defect.id })}>
                Remove
              </Button>
            )}
          </>
        )}
      </div>
      {tasking && <DefectTaskPopup defect={{ ...defect, description: defect.headline }} onClose={() => setTasking(false)} onDone={() => (setTasking(false), onChange())} />}
    </li>
  );
}

function Photos({ inspectionId, photos, editable, onChange }: { inspectionId: string; photos: { id: string; url: string; name: string | null }[]; editable: boolean; onChange: () => void }) {
  const add = api.inspection.addPhotos.useMutation({ onSuccess: onChange });
  const remove = api.inspection.removePhoto.useMutation({ onSuccess: onChange });
  const uploadPhoto = useUploader();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [failed, setFailed] = useState(0);
  return (
    <div className="rounded-2xl bg-white p-4 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-ink-900 font-semibold">Photos · {photos.length}</p>
          <p className="text-ink-500 text-[12px] font-light">Every room, from every angle — before anyone moves in.</p>
        </div>
        {editable && (
          <button type="button" onClick={() => input.current?.click()} disabled={progress !== null} className="bg-brand-500 rounded-xl px-4 py-2.5 text-[13px] font-medium text-white disabled:opacity-60">
            {progress ? `Uploading ${progress.done}/${progress.of}…` : "📷 Add photos"}
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={async (e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (!files.length) return;
          setFailed(0);
          setProgress({ done: 0, of: files.length });
          const batch: Photo[] = [];
          let bad = 0;
          for (const [index, file] of files.entries()) {
            try {
              batch.push(await uploadPhoto(file));
            } catch {
              bad++;
            }
            setProgress({ done: index + 1, of: files.length });
            // Saved in tens, so a long dump is not lost if the phone drops out.
            if (batch.length === 10) await add.mutateAsync({ inspectionId, photos: batch.splice(0) });
          }
          if (batch.length) await add.mutateAsync({ inspectionId, photos: batch });
          setProgress(null);
          setFailed(bad);
        }}
      />
      {failed > 0 && <p className="mt-2 text-[12px] text-[#c03654]">{failed} photo{failed === 1 ? "" : "s"} could not be uploaded — try them again.</p>}
      {photos.length > 0 && (
        <div className="mt-3 grid grid-cols-4 gap-1.5 sm:grid-cols-6">
          {photos.map((photo) => (
            <div key={photo.id} className="group relative">
              <a href={photo.url} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url} alt={photo.name ?? ""} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
              </a>
              {editable && (
                <button
                  type="button"
                  onClick={() => remove.mutate({ id: photo.id })}
                  className="absolute top-1 right-1 hidden h-6 w-6 rounded-full bg-black/60 text-[13px] text-white group-hover:block"
                  aria-label="Remove photo"
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Ready for check-in: a moment for the ground staff (the owner: "get that dopamine"). */
function ReadyCelebration({ unit, onClose }: { unit: string; onClose: () => void }) {
  const colours = ["#7c5cff", "#d9f99d", "#ff6b8b", "#ffd166", "#4cc9f0", "#0a7a47"];
  const pieces = Array.from({ length: 70 }, (_, i) => ({
    left: (i * 37) % 100,
    delay: (i % 14) * 0.08,
    duration: 2.2 + ((i * 13) % 10) / 10,
    colour: colours[i % colours.length]!,
    size: 6 + (i % 4) * 2,
    turn: (i * 47) % 360,
  }));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/40 p-6" onClick={onClose} role="dialog" aria-label="Ready for check-in">
      <style>{`@keyframes wl-fall { 0% { transform: translateY(-10vh) rotate(0deg); opacity: 1 } 100% { transform: translateY(110vh) rotate(720deg); opacity: 0.9 } }
@keyframes wl-pop { 0% { transform: scale(0.6); opacity: 0 } 60% { transform: scale(1.06); opacity: 1 } 100% { transform: scale(1) } }`}</style>
      {pieces.map((piece, i) => (
        <span
          key={i}
          className="pointer-events-none absolute top-0 rounded-[2px]"
          style={{ left: `${piece.left}%`, width: piece.size, height: piece.size * 1.6, background: piece.colour, transform: `rotate(${piece.turn}deg)`, animation: `wl-fall ${piece.duration}s ${piece.delay}s ease-in forwards` }}
        />
      ))}
      <div className="relative w-full max-w-sm rounded-3xl bg-white p-8 text-center shadow-xl" style={{ animation: "wl-pop 0.5s ease-out" }}>
        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-[#d9f99d] text-[40px] text-[#2f4a00]">✓</div>
        <p className="text-ink-900 mt-5 text-2xl font-semibold">Ready for check-in!</p>
        <p className="text-ink-500 mt-2 text-[14px] font-light">{unit} is all set for its guests. Great work.</p>
        <button type="button" onClick={onClose} className="bg-brand-500 mt-6 w-full rounded-xl py-3 text-[15px] font-medium text-white">
          On to the next one
        </button>
      </div>
    </div>
  );
}
