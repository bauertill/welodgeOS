"use client";

import Link from "next/link";
import { Fragment, useState } from "react";

import { Button, FormError, friendlyError, Input, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { PrintButton } from "~/app/_components/print-button";
import { agreementGaps, readAgreement, splitClause, splitCover, type AgreementBlock } from "~/lib/agreement";
import { applyRedlines, readRedlines, wordDiff, type RedlineReading } from "~/lib/agreement-redlines";
import { dayKey, today } from "~/lib/dates";
import { formatDate, formatMomentInWords } from "~/lib/format";
import { api } from "~/trpc/react";

/** **bold**, and [missing: …] highlighted so a gap is seen before the agreement goes. */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|\[missing: [^\]]+\])/g);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith("**") ? (
          <strong key={index} className="font-semibold">
            {part.slice(2, -2)}
          </strong>
        ) : part.startsWith("[missing: ") ? (
          <mark key={index} className="rounded bg-[#fde68a] px-1 text-[#7a5410] print:bg-[#fde68a]">
            {part.slice(1, -1)}
          </mark>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** A table this wide reads badly on a portrait page: its schedule is printed landscape (2026-11-09). */
const WIDE_TABLE = 7;
/** An amount, a date or a count — kept on one line rather than broken ("US$ 220'000.\n00"). */
const unbreakable = /^(\d|US\$|[A-Z]{3}\s?\d|[€$£])/;

/**
 * The document in parts: what comes before the first schedule, then each
 * schedule with what follows it — so a wide schedule can have a page of its own.
 */
function bySchedule(blocks: AgreementBlock[]) {
  const parts: { blocks: AgreementBlock[]; wide: boolean }[] = [{ blocks: [], wide: false }];
  for (const block of blocks) {
    if (block.kind === "schedule") parts.push({ blocks: [], wide: false });
    const part = parts.at(-1)!;
    part.blocks.push(block);
    if (block.kind === "table" && (block.rows[0]?.length ?? 0) >= WIDE_TABLE) part.wide = true;
  }
  return parts.filter((part) => part.blocks.length > 0);
}

/** The agreement drawn as a document — on screen as on paper. */
export function AgreementDocument({ text }: { text: string }) {
  const { cover, rest } = splitCover(readAgreement(text));
  let index = 0;
  return (
    <article className="text-ink-900 mx-auto max-w-3xl rounded-2xl bg-white px-12 py-12 text-[13px] leading-relaxed shadow-[0_1px_3px_rgba(0,0,0,0.06)] print:max-w-none print:rounded-none print:p-0 print:shadow-none">
      {cover.length > 0 && (
        // The cover: logo, title and parties, centred on a page of its own on paper — from the top, airy
        // (the owner, 2026-12-09: "can it have more spacing please", as our own agreements have it).
        <section className="border-ink-200 mb-10 border-b pt-6 pb-14 text-center print:mb-0 print:flex print:h-[92vh] print:break-after-page print:flex-col print:justify-start print:border-0 print:p-0 print:pt-4">
          {cover.map((block) => drawBlock(block, index++, false, true))}
        </section>
      )}
      {bySchedule(rest).map((part, p) => (
        // A wide schedule — Schedule 2.1's rooms, dates and rates — prints on a landscape page of its own.
        <section key={p} className={part.wide ? "landscape-page" : undefined}>
          {part.blocks.map((block) => drawBlock(block, index++, part.wide))}
        </section>
      ))}
    </article>
  );
}

function drawBlock(block: AgreementBlock, index: number, wide: boolean, cover = false) {
        switch (block.kind) {
          case "title":
            // Our logo above the title, on the first page (the owner, 2026-12-01).
            return (
              <div key={index}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/agreement-logo.png" alt="We Lodge" width={193} height={48} className="mx-auto mb-14 block h-12 w-auto" />
                <h1 className="mb-8 text-center text-xl font-semibold tracking-wide">{block.text}</h1>
              </div>
            );
          case "clause":
            return (
              <h2 key={index} className="mt-7 mb-2 text-[14px] font-semibold tracking-wide break-after-avoid">
                {block.text}
              </h2>
            );
          case "schedule":
            return (
              <h2 key={index} className="border-ink-200 mt-12 border-t pt-8 text-center text-lg font-semibold tracking-wide print:mt-0 print:break-before-page print:border-0 print:pt-0">
                {block.text}
              </h2>
            );
          case "subheading":
            return (
              <h3 key={index} className="mt-1 mb-4 text-center text-[13px] font-semibold tracking-wide">
                {block.text}
              </h3>
            );
          case "numbered":
            return (
              <div key={index} className="mb-1.5 grid grid-cols-[3.5rem_1fr] gap-2" style={{ marginLeft: `${Math.max(0, block.depth - 2) * 3.5}rem` }}>
                <span className={block.depth === 1 ? "font-semibold" : "text-ink-700"}>{block.number}</span>
                <span className={block.depth === 1 ? "font-semibold" : ""}>
                  <Inline text={block.text} />
                </span>
              </div>
            );
          case "bullet":
            return (
              <p key={index} className="mb-1 ml-6 list-item list-disc">
                <Inline text={block.text} />
              </p>
            );
          case "table":
            return (
              // A wide table sizes its columns to what is in them, words never split, amounts and dates on one line;
              // on screen it scrolls sideways if it must, on paper its page is landscape.
              <div key={index} className={wide ? "my-3 overflow-x-auto print:overflow-visible" : "my-3"}>
                <table className={`w-full border-collapse text-[11px] ${wide ? "table-auto break-normal" : "table-fixed break-words"}`}>
                  <thead>
                    <tr>
                      {block.rows[0]!.map((cell, i) => (
                        <th key={i} className="border-ink-300 border-b px-1.5 py-1.5 text-left align-bottom font-semibold">
                          {cell}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.slice(1).map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, i) => (
                          <td key={i} className={`border-ink-200 border-b px-1.5 py-1.5 align-top ${wide && unbreakable.test(cell.trim()) ? "whitespace-nowrap" : ""}`}>
                            <Inline text={cell} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "sign":
            return (
              <div key={index} className="agreement-sign mt-12 grid grid-cols-[1fr_12rem] gap-10 break-inside-avoid">
                <div>
                  <div className="border-ink-900 mb-1.5 border-b" style={{ height: "2.5rem" }} />
                  <p>
                    <Inline text={block.who} />
                  </p>
                  <p className="text-ink-700">
                    <Inline text={block.how} />
                  </p>
                </div>
                <div>
                  <div className="border-ink-900 mb-1.5 border-b" style={{ height: "2.5rem" }} />
                  <p>DATE</p>
                </div>
              </div>
            );
          case "contents":
            // One column, as the framework agreement has it (the owner, 2026-12-08): clause number and
            // heading. Page numbers come with the Word file, where Word counts the pages.
            return (
              <div key={index} className="mb-8 print:break-after-page">
                <h2 className="mb-5 text-center text-[14px] font-semibold tracking-wide">CONTENTS</h2>
                <div className="text-ink-700 mb-3 grid grid-cols-[4rem_1fr] gap-x-4 text-[12px]">
                  <span>Clause No.</span>
                  <span>Heading</span>
                </div>
                <ol className="text-[13px]">
                  {block.clauses.map((clause) => {
                    const { number, heading } = splitClause(clause);
                    return (
                      <li key={clause} className="grid grid-cols-[4rem_1fr] gap-x-4 py-1.5">
                        <span>{number}</span>
                        <span className="font-semibold">{heading}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          case "paragraph":
            // On the cover: well apart, a line written straight under another kept close to it, long lines narrower.
            if (cover)
              return (
                <p key={index} className={`mx-auto max-w-xl text-[14px] leading-loose ${block.joined ? "mt-2" : "mt-9"}`}>
                  <Inline text={block.text} />
                </p>
              );
            return (
              // Words straight after a signature — an "Executed by …" clause over the client's lines — keep the signatures' spacing.
              <p key={index} className="mb-2 [.agreement-sign+&]:mt-12">
                <Inline text={block.text} />
              </p>
            );
        }
}

/**
 * The draft as a Word file beside the PDF (the owner, 2026-11-20), so the
 * other side can mark their changes in it with track changes. Made in the
 * browser from exactly the text shown; the Word builder is loaded only when
 * asked for.
 */
function WordButton({ text, title }: { text: string; title: string }) {
  const [making, setMaking] = useState(false);
  const download = async () => {
    setMaking(true);
    try {
      const { agreementDocx } = await import("~/lib/agreement-docx");
      const blob = await agreementDocx(text, title);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${title.replace(/[\\/:*?"<>|]+/g, "-").trim()} — draft.docx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      window.alert("The Word version could not be made. Try again, or save the PDF instead.");
    } finally {
      setMaking(false);
    }
  };
  return (
    <Button type="button" variant="ghost" onClick={() => void download()} disabled={making}>
      {making ? "Making Word…" : "Download Word"}
    </Button>
  );
}

/**
 * Their redlines read back (the owner, 2026-11-20): the Word draft returned
 * with tracked changes is uploaded, each change they made is lined up with the
 * agreement and shown the way Word shows it, and the ones ticked are taken
 * into this agreement's wording. Their comments are listed to answer.
 */
function UploadRedlines({ text, onRead }: { text: string; onRead: (reading: RedlineReading, fileName: string) => void }) {
  const [reading, setReading] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    try {
      const { readWordFile } = await import("~/lib/agreement-word-read");
      onRead(readRedlines(text, await readWordFile(file)), file.name);
    } catch (error) {
      window.alert(error instanceof Error && error.message ? error.message : "That file could not be read. Upload the Word (.docx) file they sent back.");
    } finally {
      setReading(false);
    }
  };
  return (
    <label className={`text-brand-700 cursor-pointer text-[13px] font-medium hover:underline ${reading ? "opacity-50" : ""}`}>
      {reading ? "Reading…" : "Upload their redlines"}
      <input
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="sr-only"
        disabled={reading}
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </label>
  );
}

function Diff({ before, after }: { before: string; after: string }) {
  return (
    <p className="text-[13px] leading-relaxed whitespace-pre-wrap">
      {wordDiff(before, after).map((part, i) =>
        part.kind === "same" ? (
          <Fragment key={i}>{part.text}</Fragment>
        ) : part.kind === "del" ? (
          <del key={i} className="bg-[#fde8ec] text-[#a3243d]">
            {part.text}
          </del>
        ) : (
          <ins key={i} className="bg-[#e3f8ee] text-[#0a7a47] no-underline">
            {part.text}
          </ins>
        ),
      )}
    </p>
  );
}

function RedlineReview({
  text,
  reading,
  fileName,
  them,
  saving,
  error,
  onApply,
}: {
  text: string;
  reading: RedlineReading;
  fileName: string;
  them: string;
  saving: boolean;
  error: string | null;
  onApply: (text: string) => void;
}) {
  const [taken, setTaken] = useState(() => new Set(reading.changes.map((change) => change.id)));
  const lowMatch = reading.matched / reading.total < 0.5;
  const toggle = (id: number, on: boolean) =>
    setTaken((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const label = { change: "Changed", insert: "Added", delete: "Struck out" } as const;
  return (
    <div className="space-y-4 text-[13px]">
      {lowMatch && (
        <p className="rounded-xl border border-[#f0d9a8] bg-[#fdf6e7] px-4 py-3 text-[#7a5410]">
          Only {reading.matched} of {reading.total} paragraphs line up with this agreement — is {fileName} the draft of this one? Check each change before taking it.
        </p>
      )}
      {reading.changes.length === 0 ? (
        <p className="text-ink-500 font-light">No changes found in {fileName}{reading.comments.length ? " — only comments, below" : ""}. If they changed the text without tracking, the differences still show here; nothing did.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-ink-700">
              {reading.changes.length} {reading.changes.length === 1 ? "change" : "changes"} from the {them}, in {fileName}. Untick any you do not accept.
            </span>
            <button type="button" className="text-brand-700 hover:underline" onClick={() => setTaken(new Set(reading.changes.map((c) => c.id)))}>
              Tick all
            </button>
            <button type="button" className="text-ink-500 hover:underline" onClick={() => setTaken(new Set())}>
              Untick all
            </button>
          </div>
          <ul className="space-y-2">
            {reading.changes.map((change) => (
              <li key={change.id} className={`rounded-xl border px-4 py-3 ${taken.has(change.id) ? "border-ink-200 bg-white" : "border-ink-100 bg-ink-50/50 opacity-70"}`}>
                <label className="flex cursor-pointer items-start gap-3">
                  <input type="checkbox" className="accent-brand-400 mt-1 h-4 w-4 shrink-0" checked={taken.has(change.id)} onChange={(e) => toggle(change.id, e.target.checked)} />
                  <span className="min-w-0 flex-1">
                    <span className="text-ink-500 mb-1 block text-xs">
                      {label[change.kind]} · {change.where}
                    </span>
                    <Diff before={change.before} after={change.after} />
                    {change.comments.map((comment, i) => (
                      <span key={i} className="bg-brand-50 text-brand-800 mt-2 block rounded-lg px-3 py-2 text-xs">
                        💬 {comment.author ? `${comment.author}: ` : ""}
                        {comment.text}
                      </span>
                    ))}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {reading.comments.length > 0 && (
        <div>
          <h3 className="text-ink-900 mb-2 font-medium">Their comments on text they did not change — to answer</h3>
          <ul className="space-y-2">
            {reading.comments.map((comment, i) => (
              <li key={i} className="bg-brand-50 rounded-xl px-4 py-3">
                <span className="text-ink-500 block text-xs">
                  {comment.where} · “{comment.on}”
                </span>
                <span className="text-brand-800">
                  💬 {comment.author ? `${comment.author}: ` : ""}
                  {comment.text}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <FormError message={error} />
      {reading.changes.length > 0 && (
        <div className="flex flex-wrap items-center gap-4">
          <Button type="button" disabled={saving || taken.size === 0} onClick={() => onApply(applyRedlines(text, reading.changes.filter((c) => taken.has(c.id))))}>
            {saving ? "Saving…" : `Take ${taken.size} ${taken.size === 1 ? "change" : "changes"} into the agreement`}
          </Button>
          <span className="text-ink-500 text-xs font-light">Saved as this {them}&rsquo;s wording, as with “Edit the wording” — check it reads right after.</span>
        </div>
      )}
    </div>
  );
}

type ReviewData = {
  backHref: string;
  backLabel: string;
  title: string;
  /** What the Word draft is called when downloaded, without ".docx". */
  fileName?: string;
  /** "client" or "hotel" — whose agreement it is, in the page's words. */
  party: "client" | "hotel";
  text: string;
  edited: boolean;
  sentOn: Date | null;
  templateHref: string;
  templateLabel: string;
  /** Where gaps are filled, in words. */
  fillFrom: string;
  /** Said above the document, when there is something to warn of. */
  notice?: string;
  /** What marking it sent also does, said beside the button. */
  sentNote?: string;
  /** Something to do about the wording, shown above it with its button. */
  fix?: { message: string; label: string; onClick: () => void; busy: boolean };
};

/**
 * Reviewing an agreement before it goes (doc §4.11) — the client's, or ours
 * with a hotel: what is still missing, the wording changed for this one if
 * needed, then saved as a PDF and sent by DocuSign — and marked as sent here.
 */
function ReviewShell({
  data,
  onSave,
  saving,
  saveError,
  onMarkSent,
  marking,
}: {
  data: ReviewData;
  onSave: (text: string | null, done: () => void) => void;
  saving: boolean;
  saveError: string | null;
  onMarkSent: (sentOn: string | null, done: () => void) => void;
  marking: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [redlines, setRedlines] = useState<{ reading: RedlineReading; fileName: string } | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const gaps = agreementGaps(data.text);
  const them = data.party === "client" ? "client" : "hotel";

  return (
    <div className="space-y-4">
      <div className="mx-auto max-w-3xl space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href={data.backHref} className="text-ink-500 text-[13px] hover:underline">
              ← {data.backLabel}
            </Link>
            <h1 className="text-ink-900 text-xl font-semibold">{data.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => setEditing(true)} className="text-brand-700 text-[13px] font-medium hover:underline">
              Edit the wording for this {them}
            </button>
            <UploadRedlines text={data.text} onRead={(reading, fileName) => setRedlines({ reading, fileName })} />
            <WordButton text={data.text} title={data.fileName ?? data.title} />
            <PrintButton />
          </div>
        </div>

        {gaps.length > 0 ? (
          <div className="rounded-xl border border-[#f0d9a8] bg-[#fdf6e7] px-5 py-3 text-[13px] text-[#7a5410]">
            <p className="font-semibold">Still missing — highlighted below:</p>
            <ul className="mt-1 list-disc pl-5">
              {gaps.map((gap) => (
                <li key={gap}>{gap}</li>
              ))}
            </ul>
            <p className="mt-1 text-xs">
              Fill them in on {data.fillFrom}
              {data.edited ? ", then go back to the template's wording to refill," : ""} — or type them in with “Edit the wording”.
            </p>
          </div>
        ) : (
          <p className="rounded-xl bg-[#e3f8ee] px-5 py-3 text-[13px] text-[#0a7a47]">✓ Nothing missing. Check it reads right, then send the draft as a PDF and in Word (for their redlines) — or save it as a PDF and send it by DocuSign.</p>
        )}

        {data.notice && <p className="rounded-xl border border-[#f0d9a8] bg-[#fdf6e7] px-5 py-3 text-[13px] text-[#7a5410]">{data.notice}</p>}
        {data.fix && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0d9a8] bg-[#fdf6e7] px-5 py-3 text-[13px] text-[#7a5410]">
            <p className="min-w-0 flex-1">{data.fix.message}</p>
            <Button type="button" onClick={data.fix.onClick} disabled={data.fix.busy}>
              {data.fix.busy ? "Saving…" : data.fix.label}
            </Button>
          </div>
        )}

        {data.edited && (
          <p className="bg-brand-50 text-brand-800 rounded-xl px-5 py-3 text-[13px] font-light">
            The wording was changed for this {them}. Later changes to what it is filled from are not filled in —{" "}
            <button type="button" onClick={() => setEditing(true)} className="font-medium underline">
              go back to the template&rsquo;s wording
            </button>{" "}
            to refill.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white px-5 py-3 text-[13px] shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
          {data.sentOn ? (
            <>
              <span className="text-[#0a7a47]">
                ✓ Sent to the {them} on {formatDate(data.sentOn)}
              </span>
              <button type="button" onClick={() => onMarkSent(null, () => undefined)} className="text-ink-500 hover:underline">
                Not sent after all
              </button>
            </>
          ) : sending !== null ? (
            <>
              Sent by DocuSign on
              <Input type="date" value={sending} onChange={(e) => setSending(e.target.value)} aria-label="Sent on" className="w-40 px-2" />
              <Button type="button" onClick={() => onMarkSent(sending, () => setSending(null))} disabled={!sending || marking}>
                Save
              </Button>
              <button type="button" onClick={() => setSending(null)} className="text-ink-500 hover:underline">
                Cancel
              </button>
            </>
          ) : (
            <>
              <span className="text-ink-500 font-light">Not sent yet. Once it has gone{data.sentNote ? ` — ${data.sentNote}` : ""}:</span>
              <button type="button" onClick={() => setSending(dayKey(today()))} className="text-brand-700 font-medium hover:underline">
                Mark as sent
              </button>
            </>
          )}
          <Link href={data.templateHref} className="text-ink-500 ml-auto text-xs hover:underline">
            {data.templateLabel} →
          </Link>
        </div>
      </div>

      <AgreementDocument text={data.text} />

      {redlines && (
        <Popup title={`The ${them}'s redlines`} subtitle="What they changed, added or struck out, lined up with this agreement." onClose={() => setRedlines(null)}>
          <RedlineReview
            text={data.text}
            reading={redlines.reading}
            fileName={redlines.fileName}
            them={them}
            saving={saving}
            error={saveError}
            onApply={(text) => onSave(text, () => setRedlines(null))}
          />
        </Popup>
      )}

      {editing && (
        <Popup
          title={`The wording, for this ${them}`}
          subtitle="Changes here are for this agreement only. # starts a clause, ## a schedule; numbers at the start of a line number a paragraph."
          onClose={() => setEditing(false)}
        >
          <EditWording text={data.text} edited={data.edited} them={them} saving={saving} error={saveError} onSave={(text) => onSave(text, () => setEditing(false))} />
        </Popup>
      )}
    </div>
  );
}

function EditWording({
  text,
  edited,
  them,
  saving,
  error,
  onSave,
}: {
  text: string;
  edited: boolean;
  them: string;
  saving: boolean;
  error: string | null;
  onSave: (text: string | null) => void;
}) {
  const [draft, setDraft] = useState(text);
  return (
    <div className="space-y-3">
      <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={28} className="font-mono text-[12px]" aria-label="Agreement wording" />
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-4">
        <Button type="button" onClick={() => onSave(draft)} disabled={saving}>
          Save for this {them}
        </Button>
        {edited && (
          <button type="button" onClick={() => onSave(null)} className="text-[13px] text-[#c03654] hover:underline">
            Back to the template&rsquo;s wording, filled afresh
          </button>
        )}
      </div>
    </div>
  );
}

/** The client's agreement for an offer (doc §4.11). */
export function AgreementReview({ offerId }: { offerId: string }) {
  const utils = api.useUtils();
  const agreement = api.offer.agreement.useQuery({ id: offerId });
  const save = api.offer.saveAgreement.useMutation({ onSuccess: () => void utils.offer.invalidate() });
  const markSent = api.offer.markSent.useMutation({
    onSuccess: () => {
      void utils.offer.invalidate();
      void utils.sales.invalidate();
    },
    // Blocking can be refused — a room taken meanwhile — and says which.
    onError: (error) => window.alert(friendlyError(error)),
  });
  if (!agreement.data) return <p className="text-ink-500 text-sm font-light">{agreement.error ? friendlyError(agreement.error) : "Loading…"}</p>;
  const data = agreement.data;
  return (
    <ReviewShell
      data={{
        backHref: `/sales/${data.salesRequestId}`,
        backLabel: `${data.clientName} · ${data.eventName}`,
        title: data.amends ? "Addendum" : "Agreement",
        fileName: `${data.clientName} — ${data.eventName} ${data.amends ? "addendum" : "agreement"}`,
        sentNote: data.status === "OPEN" ? `the offer's rooms stay requested, not blocked — first come, first served (the offer holds until ${formatDate(data.validUntil)})` : undefined,
        party: "client",
        // No addendum wording is in the system yet: say so rather than pass the framework off as one (doc §4.11).
        notice: data.amends
          ? `This is an addendum to ${data.amends}. The system only has the framework agreement's wording, shown below — change it for this client with “Edit the wording”, or write the addendum outside and use Mark as sent.`
          : undefined,
        text: data.text,
        edited: data.edited,
        sentOn: data.sentOn,
        templateHref: "/agreement-template",
        templateLabel: "The framework wording, for every client",
        fillFrom: "the request (contracting details) or the offer",
        fix: data.signaturesToAdd
          ? {
              message: `The contracting details name ${data.signaturesToAdd.names.length === 1 ? "a signatory" : `${data.signaturesToAdd.names.length} signatories`} — ${data.signaturesToAdd.names.join(" and ")} — but this wording, changed by hand, has no signature line for ${data.signaturesToAdd.names.length === 1 ? "them" : "each"}. Put them in, one under the other, worded as ours; words such as an "Executed by …" clause stay above them.`,
              label: data.signaturesToAdd.names.length === 1 ? "Put in their signature line" : "Put in their signature lines",
              onClick: () => save.mutate({ id: offerId, text: data.signaturesToAdd!.text }),
              busy: save.isPending,
            }
          : undefined,
      }}
      onSave={(text, done) => save.mutate({ id: offerId, text }, { onSuccess: done })}
      saving={save.isPending}
      saveError={save.error ? friendlyError(save.error) : null}
      onMarkSent={(sentOn, done) => markSent.mutate({ id: offerId, sentOn }, { onSuccess: done })}
      marking={markSent.isPending}
    />
  );
}

/** Our agreement with a hotel, for a US event (doc §4.11). */
export function HotelAgreementReview({ contractId }: { contractId: string }) {
  const utils = api.useUtils();
  const agreement = api.acquire.hotelAgreement.useQuery({ contractId });
  const save = api.acquire.saveHotelAgreement.useMutation({ onSuccess: () => void utils.acquire.invalidate() });
  const markSent = api.acquire.markHotelAgreementSent.useMutation({ onSuccess: () => void utils.acquire.invalidate() });
  if (!agreement.data) return <p className="text-ink-500 text-sm font-light">{agreement.error ? friendlyError(agreement.error) : "Loading…"}</p>;
  const data = agreement.data;
  if (!data.inUS) {
    return (
      <div className="mx-auto max-w-3xl rounded-xl bg-white px-6 py-5 text-[14px] shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
        <Link href={data.backHref} className="text-ink-500 text-[13px] hover:underline">
          ← {data.backLabel}
        </Link>
        <p className="text-ink-900 mt-2">Our hotel agreement is only for events in the United States so far — {data.eventName} is not.</p>
        <p className="text-ink-500 mt-1 text-[13px] font-light">Use the hotel&rsquo;s agreement, or our Word version, for now.</p>
      </div>
    );
  }
  return (
    <ReviewShell
      data={{
        backHref: data.backHref,
        backLabel: `${data.backLabel} · ${data.eventName}`,
        title: `Our agreement with ${data.title}`,
        party: "hotel",
        text: data.text,
        edited: data.edited,
        sentOn: data.sentOn,
        templateHref: "/agreement-template?kind=hotel-us",
        templateLabel: "Our hotel agreement's wording, for every hotel",
        fillFrom: "the hotel's contracting details, its quote or its contract",
      }}
      onSave={(text, done) => save.mutate({ id: contractId, text }, { onSuccess: done })}
      saving={save.isPending}
      saveError={save.error ? friendlyError(save.error) : null}
      onMarkSent={(sentOn, done) => markSent.mutate({ id: contractId, sentOn }, { onSuccess: done })}
      marking={markSent.isPending}
    />
  );
}

const clientFields: [string, string][] = [
  ["{{welodge.represented}}", "Who signs for We Lodge — always Raphael Dornier, President of the Board"],
  ["{{welodge.signature}}", "Their signature line"],
  ["{{client.name}}", "The client's trade name, from their contracting details"],
  ["{{client.address}}", "Their company address"],
  ["{{client.represented}}", "\"herein represented by …\" — who signs, with their titles"],
  ["{{client.signatures}}", "A signature line for each of their signatories"],
  ["{{currency}}", "The offer's currency, like USD"],
  ["{{currency.definition}}", "What that currency is, for the definitions"],
  ["{{bank}}", "The account to pay into, for the offer's currency"],
  ["{{payments:4.2}}", "The payment schedule, numbered under 4.2"],
  ["{{event.dates}}", "Schedule 1: the event, where, and its dates, day by name"],
  ["{{event.venue}}", "The event's venues, from its map — what a substitute hotel is measured from (10.4, 17.1)"],
  ["{{schedule2}}", "The cost analysis: the hotels, inclusions, payment terms, cancellation, conditions, validity"],
  ["{{schedule2.1}}", "The table of rooms, dates and rates"],
];

const hotelFields: [string, string][] = [
  ["{{date}}", "The day the agreement is drawn up"],
  ["{{hotel.party}}", "The hotel's company, its state and type, and its address"],
  ["{{hotel.name}}", "The hotel's name"],
  ["{{hotel.registration}}", "Its registration number"],
  ["{{hotel.notice}}", "Where notices go — the hotel, and a copy to its group"],
  ["{{hotel.signature}}", "The hotel's signature line — who signs and their title"],
  ["{{welodge.signature}}", "Our signature line — Volkhard Bauer, CEO"],
  ["{{event.name}}", "The event's name"],
  ["{{event.dates}}", "The event and its dates"],
  ["{{total}}", "The contract's total, in dollars"],
  ["{{payments:5.3}}", "The payment schedule, in dollars and per cent, numbered under 5.3"],
  ["{{parking}}", "Clause 11, parking — to fill in for each hotel"],
  ["{{inclusions}}", "What the quote's rate includes"],
  ["{{cancellation}}", "The cancellation fees, date range by date range"],
  ["{{schedule2.1}}", "The table of rooms, dates and rates from the quote"],
];

/** An agreement's wording, for every client — or every hotel at a US event (doc §4.11). */
export function TemplateEditor({ kind }: { kind: "framework" | "hotel-us" }) {
  const utils = api.useUtils();
  const template = api.offer.template.useQuery({ kind });
  const fieldHelp = kind === "framework" ? clientFields : hotelFields;
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = api.offer.saveTemplate.useMutation({
    onSuccess: () => {
      setDraft(null);
      setSaved(true);
      void utils.offer.invalidate();
    },
  });
  if (!template.data) return <p className="text-ink-500 text-sm font-light">{template.error ? friendlyError(template.error) : "Loading…"}</p>;
  const text = draft ?? template.data.text;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-ink-900 text-xl font-semibold">{kind === "framework" ? "The framework agreement" : "Our hotel agreement — US events"}</h1>
        <p className="text-ink-500 mt-1 text-[13px] font-light">
          The wording every {kind === "framework" ? "client" : "hotel"}&rsquo;s agreement is filled from. A change here reaches every agreement drawn up from
          now on — not one already changed for its {kind === "framework" ? "client" : "hotel"}.{" "}
          {template.data.changed
            ? `Last changed ${formatMomentInWords(template.data.changed.at)}${template.data.changed.by ? ` by ${template.data.changed.by}` : ""}.`
            : kind === "framework"
              ? "This is the original wording, from the BBC agreement for SOL28."
              : "This is the original wording, from the Aimbridge agreement for the Fairfield Inn & Suites El Segundo (SOL28)."}
        </p>
      </div>
      {saved && <p className="rounded-xl bg-[#e3f8ee] px-5 py-3 text-[13px] text-[#0a7a47]">Saved.</p>}
      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <Textarea value={text} onChange={(e) => (setDraft(e.target.value), setSaved(false))} rows={36} className="font-mono text-[12px]" aria-label="Framework wording" />
        <aside className="space-y-3 text-[12px]">
          <div className="rounded-xl bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
            <p className="text-ink-900 mb-1.5 font-semibold">Filled in for each {kind === "framework" ? "client" : "hotel"}</p>
            <dl className="space-y-1.5">
              {fieldHelp.map(([field, meaning]) => (
                <div key={field}>
                  <dt className="text-brand-700 font-mono">{field}</dt>
                  <dd className="text-ink-500 font-light">{meaning}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="text-ink-500 rounded-xl bg-white px-4 py-3 font-light shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
            <p className="text-ink-900 mb-1 font-semibold">How lines are drawn</p>
            <p># a clause · ## a schedule · ### a heading in it · 4.2 at the start numbers a paragraph · @sign a signature line · **bold**</p>
          </div>
        </aside>
      </div>
      <FormError message={save.error ? friendlyError(save.error) : null} />
      <div className="flex flex-wrap items-center gap-4">
        <Button type="button" onClick={() => save.mutate({ kind, text })} disabled={save.isPending || draft === null}>
          Save the wording
        </Button>
        {template.data.changed && (
          <button type="button" onClick={() => save.mutate({ kind, text: null })} className="text-[13px] text-[#c03654] hover:underline">
            Back to the original wording
          </button>
        )}
      </div>
    </div>
  );
}
