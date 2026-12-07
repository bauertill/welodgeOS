"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { FileField } from "~/app/_components/file-field";
import { Button, Field, FormError, friendlyError, Input, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { withLinks } from "~/app/_components/site-visits";
import { linkKind } from "~/app/_components/task-files";
import { EmptyState } from "~/app/_components/ui";
import { dayKey } from "~/lib/dates";
import { storedName } from "~/lib/file-link";
import { formatDate } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

/**
 * An event's Reports tab (doc §3.13, the owner 2026-12-07: "Sometimes we go
 * explore areas and have feedback reports. This is on the Event, can we make a
 * space for this"): each report a card — what was explored, when, by whom —
 * opened in a popup to read in full, with its files and links.
 */

type Report = RouterOutputs["eventReport"]["list"][number];

/** A file or link as it is shown: an upload by its name, a link by what it is. */
function fileLabel(value: string) {
  const name = storedName(value);
  if (name) return { icon: "📎", label: name };
  const kind = linkKind(value);
  try {
    if (new URL(value).hostname.replace(/^www\./, "").endsWith("dropbox.com")) return { icon: "📁", label: "Dropbox" };
  } catch {
    // Not a web address — shown as a link.
  }
  return kind;
}

function Files({ files }: { files: string[] }) {
  if (!files.length) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map((file, index) => {
        const { icon, label } = fileLabel(file);
        return (
          <li key={`${file}-${index}`}>
            <a
              href={file}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="border-ink-200 text-brand-700 hover:border-brand-300 inline-flex max-w-72 items-center gap-1.5 rounded-full border bg-white px-3 py-1 text-xs font-medium"
            >
              <span>{icon}</span>
              <span className="truncate">{label}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

const byline = (report: Report) =>
  [formatDate(report.reportedOn), report.area, report.people ? `by ${report.people}` : report.author?.name ? `by ${report.author.name}` : null].filter(Boolean).join(" · ");

export function EventReports({ eventId }: { eventId: string }) {
  const reports = api.eventReport.list.useQuery({ eventId });
  const [search, setSearch] = useState("");
  // A link to one report (?report=…, as Claude gives it after posting) opens it.
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpenState] = useState<string | null>(params.get("report"));
  const setOpen = (id: string | null) => {
    setOpenState(id);
    if (!id && params.get("report")) router.replace(pathname, { scroll: false });
  };
  const [editing, setEditing] = useState<Report | "new" | null>(null);

  const rows = reports.data ?? [];
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return rows;
    return rows.filter((report) => {
      const text = [report.title, report.area, report.people, report.author?.name, report.body].join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [rows, search]);
  const opened = rows.find((report) => report.id === open) ?? null;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {rows.length > 0 && <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the reports…" className="w-72" aria-label="Search the reports" />}
        <Button type="button" onClick={() => setEditing("new")} className="ml-auto">
          + New report
        </Button>
      </div>

      {reports.isLoading ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : !rows.length ? (
        <EmptyState
          title="No reports yet"
          description="When the team explores an area — the neighbourhoods, the transport, what is around the properties — write up the feedback here, with any photos, files or links."
          action={<Button onClick={() => setEditing("new")}>+ New report</Button>}
        />
      ) : !shown.length ? (
        <p className="text-ink-500 text-sm font-light">No report mentions “{search}”.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((report) => (
            <li key={report.id}>
              <button
                type="button"
                onClick={() => setOpen(report.id)}
                className="border-ink-200/60 hover:border-brand-300 block w-full rounded-xl border bg-white p-5 text-left transition-colors"
              >
                <p className="text-ink-900 font-semibold">{report.title}</p>
                <p className="text-ink-500 mt-0.5 text-xs font-light">{byline(report)}</p>
                {report.body && <p className="text-ink-700 mt-2 line-clamp-3 text-[13px] leading-relaxed font-light whitespace-pre-line">{report.body}</p>}
                {report.files.length > 0 && (
                  <div className="mt-3">
                    <Files files={report.files} />
                  </div>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {opened && (
        <Popup
          title={opened.title}
          subtitle={byline(opened)}
          aside={
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(opened);
                setOpen(null);
              }}
            >
              Edit
            </Button>
          }
          onClose={() => setOpen(null)}
        >
          <div className="space-y-5 rounded-xl bg-white p-6">
            {opened.body ? (
              <p className="text-ink-900 text-[14px] leading-relaxed font-light whitespace-pre-line">{withLinks(opened.body)}</p>
            ) : (
              <p className="text-ink-500 text-sm font-light">Nothing written yet.</p>
            )}
            {opened.files.length > 0 && (
              <div>
                <p className="text-ink-700 mb-2 text-[13px] font-medium">Files and links</p>
                <Files files={opened.files} />
              </div>
            )}
            <p className="text-ink-400 text-xs font-light">
              Added by {opened.author?.name ?? "someone"}
              {opened.updatedAt.getTime() - opened.createdAt.getTime() > 60_000 ? ` · changed ${formatDate(opened.updatedAt)}` : ""}
            </p>
          </div>
        </Popup>
      )}

      {editing && (
        <ReportForm
          eventId={eventId}
          report={editing === "new" ? null : editing}
          onClose={(savedId) => {
            setEditing(null);
            if (savedId) setOpen(savedId);
          }}
        />
      )}
    </>
  );
}

function ReportForm({ eventId, report, onClose }: { eventId: string; report: Report | null; onClose: (savedId?: string) => void }) {
  const utils = api.useUtils();
  const [title, setTitle] = useState(report?.title ?? "");
  const [reportedOn, setReportedOn] = useState(report ? dayKey(report.reportedOn) : dayKey(new Date()));
  const [area, setArea] = useState(report?.area ?? "");
  const [people, setPeople] = useState(report?.people ?? "");
  const [body, setBody] = useState(report?.body ?? "");
  // The files and links, with one empty field at the end to add another.
  const [files, setFiles] = useState<string[]>([...(report?.files ?? []), ""]);

  const done = (saved: { id: string }) => {
    void utils.eventReport.list.invalidate({ eventId });
    void utils.audit.invalidate();
    onClose(saved.id);
  };
  const create = api.eventReport.create.useMutation({ onSuccess: done });
  const update = api.eventReport.update.useMutation({ onSuccess: done });
  const remove = api.eventReport.remove.useMutation({
    onSuccess: () => {
      void utils.eventReport.list.invalidate({ eventId });
      void utils.audit.invalidate();
      onClose();
    },
  });
  const pending = create.isPending || update.isPending || remove.isPending;
  const error = create.error ?? update.error ?? remove.error;

  const setFile = (index: number, value: string) => {
    const next = files.map((file, i) => (i === index ? value : file)).filter((file, i, all) => file || i === all.length - 1);
    setFiles(next.at(-1) ? [...next, ""] : next);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const input = { title, reportedOn, area, people, body, files: files.map((file) => file.trim()).filter(Boolean) };
    if (report) update.mutate({ id: report.id, ...input });
    else create.mutate({ eventId, ...input });
  };

  return (
    <Popup title={report ? "Edit report" : "New report"} size="medium" onClose={() => onClose()}>
      <form onSubmit={save} className="space-y-4">
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Exploring Santa Monica and Venice" autoFocus required />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Day">
            <Input type="date" value={reportedOn} onChange={(e) => setReportedOn(e.target.value)} required />
          </Field>
          <Field label="Area">
            <Input value={area} onChange={(e) => setArea(e.target.value)} placeholder="Santa Monica, Venice Beach" />
          </Field>
        </div>
        <Field label="Who went">
          <Input value={people} onChange={(e) => setPeople(e.target.value)} placeholder="Leave empty if it was just you" />
        </Field>
        <Field label="Report">
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={12} placeholder="What we saw: the streets, transport, food, safety, how far things are…" />
        </Field>
        <div>
          <span className="text-ink-700 mb-1.5 block text-[13px] font-medium">Files and links</span>
          <div className="space-y-2">
            {files.map((file, index) => (
              <FileField key={index} value={file} onChange={(value) => setFile(index, value)} label="File" placeholder="…or paste a link (Dropbox, Google Drive…)" className="w-full" />
            ))}
          </div>
        </div>
        <FormError message={error ? friendlyError(error) : null} />
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={pending}>
            {report ? "Save" : "Add report"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onClose()}>
            Cancel
          </Button>
          {report && (
            <Button
              type="button"
              variant="danger"
              className="ml-auto"
              disabled={pending}
              onClick={() => window.confirm(`Delete “${report.title}”? It cannot be brought back.`) && remove.mutate({ id: report.id })}
            >
              Delete
            </Button>
          )}
        </div>
      </form>
    </Popup>
  );
}
