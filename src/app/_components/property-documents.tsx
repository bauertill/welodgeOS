"use client";

import { upload } from "@vercel/blob/client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Popup } from "~/app/_components/popup";
import { linkKind } from "~/app/_components/task-files";
import { isStoredLink } from "~/lib/file-link";
import { formatMomentInWords } from "~/lib/format";
import { api } from "~/trpc/react";

const MAX_BYTES = 100 * 1024 * 1024;

type Kind = "OUR_PROPOSAL" | "THEIR_PROPOSAL" | "PROPERTY_INFO" | "OTHER";

/** What a document on a property is (doc §3.14), in the order they are listed. */
export const documentKinds: { kind: Kind; label: string; hint: string }[] = [
  { kind: "OUR_PROPOSAL", label: "Our proposals", hint: "A proposal we sent the property" },
  { kind: "THEIR_PROPOSAL", label: "Their proposals & offers", hint: "A proposal or offer the property sent us" },
  { kind: "PROPERTY_INFO", label: "Property information", hint: "A fact sheet, floor plans, a brochure, policies" },
  { kind: "OTHER", label: "Other", hint: "Anything else worth keeping" },
];

type Event = { id: string; name: string };
type Document = {
  id: string;
  kind: Kind;
  url: string;
  name: string;
  note: string | null;
  eventId: string | null;
  createdAt: Date;
  addedBy: { name: string | null; email: string | null } | null;
  event: Event | null;
};

const field = "border-ink-200 focus:border-brand-400 w-full rounded-lg border bg-white px-3 py-2 text-[13px] outline-none";
const label = "text-ink-700 mb-1 block text-[13px] font-medium";

/**
 * Documents kept on a property (doc §3.14, 2026-12-10: "there isn't a means to
 * add old proposals of ours, or documents that a property may share regarding
 * either proposals or property info"): upload files — up to 100 MB each, kept
 * in the site's private store — or paste a link, say what each is and, if it
 * belongs to one, the event. Listed by what they are, newest first.
 */
export function PropertyDocuments({ propertyId, events }: { propertyId: string; events: Event[] }) {
  const documents = api.property.documents.useQuery({ propertyId });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Document | null>(null);
  const rows = (documents.data ?? []) as Document[];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-ink-500 text-[13px] font-light">Our old proposals, and what the property shared with us — offers, fact sheets, floor plans.</p>
        <button type="button" onClick={() => setAdding(true)} className="bg-brand-400 hover:bg-brand-500 rounded-full px-4 py-2 text-[13px] font-medium text-white">
          + Add documents
        </button>
      </div>

      {documents.isLoading ? (
        <p className="text-ink-500 text-[13px] font-light">Loading…</p>
      ) : rows.length === 0 ? (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="border-ink-300 text-ink-500 hover:border-brand-300 hover:text-brand-700 w-full rounded-lg border border-dashed px-4 py-8 text-[13px] font-light"
        >
          No documents yet. Add a proposal, an offer or the property's fact sheet.
        </button>
      ) : (
        <div className="space-y-5">
          {documentKinds.map(({ kind, label: heading }) => {
            const ofKind = rows.filter((row) => row.kind === kind);
            if (!ofKind.length) return null;
            return (
              <section key={kind}>
                <h3 className="text-ink-500 mb-1 text-xs font-medium tracking-wide uppercase">
                  {heading} <span className="font-light">({ofKind.length})</span>
                </h3>
                <ul className="divide-ink-200/60 divide-y">
                  {ofKind.map((row) => (
                    <DocumentRow key={row.id} document={row} propertyId={propertyId} onEdit={() => setEditing(row)} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {adding && <AddDocuments propertyId={propertyId} events={events} onClose={() => setAdding(false)} />}
      {editing && <EditDocument document={editing} propertyId={propertyId} events={events} onClose={() => setEditing(null)} />}
    </div>
  );
}

function DocumentRow({ document, propertyId, onEdit }: { document: Document; propertyId: string; onEdit: () => void }) {
  const utils = api.useUtils();
  const router = useRouter();
  const remove = api.property.removeDocument.useMutation({ onSuccess: () => (void utils.property.documents.invalidate({ propertyId }), void utils.audit.invalidate(), router.refresh()) });
  const stored = isStoredLink(document.url);
  const kind = stored ? { icon: "📄", label: "File" } : linkKind(document.url);
  return (
    <li className="flex items-start gap-3 py-2 text-[13px]">
      <span className="mt-0.5 shrink-0" aria-hidden>
        {kind.icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <a href={document.url} target="_blank" rel="noreferrer" className="text-ink-900 hover:text-brand-700 min-w-0 truncate font-medium hover:underline">
            {document.name}
          </a>
          {document.event && <span className="bg-ink-100 text-ink-700 rounded-full px-2 py-0.5 text-[11px]">{document.event.name}</span>}
        </div>
        {document.note && <p className="text-ink-700 mt-0.5 font-light whitespace-pre-line">{document.note}</p>}
        <p className="text-ink-500 mt-0.5 text-xs font-light">
          {stored ? "" : `${kind.label} · `}
          {document.addedBy?.name ?? document.addedBy?.email ?? "someone"} · {formatMomentInWords(document.createdAt)}
        </p>
      </div>
      <button type="button" onClick={onEdit} className="text-ink-500 hover:text-brand-700 shrink-0 text-xs font-light underline-offset-2 hover:underline">
        Edit
      </button>
      <button
        type="button"
        onClick={() => window.confirm(`Remove ${document.name}?${stored ? " The file is deleted." : ""}`) && remove.mutate({ id: document.id })}
        className="text-ink-400 shrink-0 text-lg leading-none hover:text-[#c03654]"
        aria-label={`Remove ${document.name}`}
      >
        ×
      </button>
    </li>
  );
}

/** What it is and the event — the same in adding and editing. */
function KindAndEvent({ kind, setKind, eventId, setEventId, events }: { kind: Kind; setKind: (kind: Kind) => void; eventId: string; setEventId: (id: string) => void; events: Event[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block">
        <span className={label}>What it is</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={field}>
          {documentKinds.map((option) => (
            <option key={option.kind} value={option.kind}>
              {option.label.replace(/s( &|$)/, "$1")} — {option.hint.toLowerCase()}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className={label}>Event — optional</span>
        <select value={eventId} onChange={(e) => setEventId(e.target.value)} className={field}>
          <option value="">Not for one event</option>
          {events.map((event) => (
            <option key={event.id} value={event.id}>
              {event.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function AddDocuments({ propertyId, events, onClose }: { propertyId: string; events: Event[]; onClose: () => void }) {
  const utils = api.useUtils();
  const router = useRouter();
  const record = api.files.record.useMutation();
  const add = api.property.addDocument.useMutation();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>("OUR_PROPOSAL");
  const [eventId, setEventId] = useState(events.length === 1 ? events[0]!.id : "");
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [progress, setProgress] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const busy = progress !== null;
  const ready = files.length > 0 || url.trim() !== "";

  const save = async () => {
    setProblem(null);
    const failed: string[] = [];
    const common = { propertyId, kind, note: note.trim() || undefined, eventId: eventId || null };
    for (const file of files) {
      if (file.size > MAX_BYTES) {
        failed.push(`${file.name} (over 100 MB)`);
        continue;
      }
      try {
        setProgress(`Uploading ${file.name}… 0%`);
        const blob = await upload(`uploads/${file.name}`, file, {
          access: "private",
          handleUploadUrl: "/api/files/upload",
          clientPayload: "store",
          multipart: file.size > 8 * 1024 * 1024,
          onUploadProgress: ({ percentage }) => setProgress(`Uploading ${file.name}… ${Math.round(percentage)}%`),
        });
        const saved = await record.mutateAsync({ pathname: blob.pathname, name: file.name });
        await add.mutateAsync({ ...common, url: saved.url, name: file.name });
      } catch (error) {
        failed.push(`${file.name}${error instanceof Error && error.message ? ` (${error.message})` : ""}`);
      }
    }
    if (url.trim()) {
      try {
        setProgress("Adding the link…");
        await add.mutateAsync({ ...common, url: url.trim(), name: name.trim() || linkKind(url.trim()).label });
      } catch (error) {
        failed.push(`the link${error instanceof Error && error.message ? ` (${error.message})` : ""}`);
      }
    }
    setProgress(null);
    void utils.property.documents.invalidate({ propertyId });
    // The tab's count comes with the page.
    router.refresh();
    void utils.audit.invalidate();
    if (failed.length) setProblem(`Not added: ${failed.join(", ")}.`);
    else onClose();
  };

  return (
    <Popup size="medium" title="Add documents" subtitle="Upload files, or paste a link to one kept elsewhere (Google Drive, Dropbox)." onClose={onClose}>
      <div className="space-y-4">
        <KindAndEvent kind={kind} setKind={setKind} eventId={eventId} setEventId={setEventId} events={events} />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            if (e.dataTransfer.files.length) setFiles([...files, ...e.dataTransfer.files]);
          }}
          className={`rounded-lg ${over ? "bg-brand-50 outline-brand-300 outline-2 outline-dashed" : ""}`}
        >
          <span className={label}>Files</span>
          {files.length > 0 && (
            <ul className="mb-2 space-y-1">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="flex items-center gap-2 text-[13px]">
                  <span className="text-ink-900 min-w-0 flex-1 truncate">{file.name}</span>
                  <span className="text-ink-500 text-xs font-light">{file.size >= 1024 * 1024 ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`}</span>
                  <button type="button" onClick={() => setFiles(files.filter((_, i) => i !== index))} className="text-ink-400 text-lg leading-none hover:text-[#c03654]" aria-label={`Remove ${file.name}`}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <input
            ref={input}
            type="file"
            multiple
            className="hidden"
            aria-label="Choose files"
            onChange={(e) => {
              const chosen = [...(e.target.files ?? [])];
              e.target.value = "";
              setFiles([...files, ...chosen]);
            }}
          />
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="border-ink-300 text-ink-700 hover:border-brand-300 hover:text-brand-700 w-full rounded-lg border border-dashed px-4 py-3 text-[13px] font-light"
          >
            {files.length ? "+ Add another file" : "Choose files — or drop them here (up to 100 MB each)"}
          </button>
        </div>

        <div>
          <span className={label}>…or a link</span>
          <div className="flex flex-wrap gap-2">
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/…" aria-label="Link" className={`${field} min-w-0 flex-[2]`} />
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Its name — optional" aria-label="Name of the link" className={`${field} min-w-0 flex-1`} />
          </div>
        </div>

        <label className="block">
          <span className={label}>Note — optional</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="E.g. sent for the 2024 edition, declined on price" className={field} />
        </label>

        {progress && <p className="text-ink-500 text-xs font-light">{progress}</p>}
        {problem && <p className="text-xs text-[#c03654]">{problem}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-4 py-2 text-[13px] font-light">
            Cancel
          </button>
          <button type="button" onClick={() => void save()} disabled={busy || !ready} className="bg-brand-400 hover:bg-brand-500 rounded-full px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">
            {busy ? "Adding…" : files.length + (url.trim() ? 1 : 0) > 1 ? `Add ${files.length + (url.trim() ? 1 : 0)} documents` : "Add document"}
          </button>
        </div>
      </div>
    </Popup>
  );
}

function EditDocument({ document, propertyId, events, onClose }: { document: Document; propertyId: string; events: Event[]; onClose: () => void }) {
  const utils = api.useUtils();
  const update = api.property.updateDocument.useMutation({
    onSuccess: () => {
      void utils.property.documents.invalidate({ propertyId });
      void utils.audit.invalidate();
      onClose();
    },
  });
  const [kind, setKind] = useState<Kind>(document.kind);
  const [eventId, setEventId] = useState(document.eventId ?? "");
  const [name, setName] = useState(document.name);
  const [note, setNote] = useState(document.note ?? "");
  // An event it was saved under that the property is no longer on stays choosable.
  const choices = document.event && !events.some((event) => event.id === document.event!.id) ? [...events, document.event] : events;

  return (
    <Popup size="medium" title="Edit document" subtitle={document.name} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          update.mutate({ id: document.id, kind, name: name.trim(), note: note.trim() || undefined, eventId: eventId || null });
        }}
      >
        <label className="block">
          <span className={label}>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={field} />
        </label>
        <KindAndEvent kind={kind} setKind={setKind} eventId={eventId} setEventId={setEventId} events={choices} />
        <label className="block">
          <span className={label}>Note — optional</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className={field} />
        </label>
        {update.error && <p className="text-xs text-[#c03654]">{update.error.message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="border-ink-200 text-ink-700 hover:bg-ink-50 rounded-full border bg-white px-4 py-2 text-[13px] font-light">
            Cancel
          </button>
          <button type="submit" disabled={update.isPending || !name.trim()} className="bg-brand-400 hover:bg-brand-500 rounded-full px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">
            {update.isPending ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Popup>
  );
}
