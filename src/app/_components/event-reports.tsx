"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { FileField } from "~/app/_components/file-field";
import { Button, Field, FormError, friendlyError, Input, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { SiteVisitReportView, withLinks } from "~/app/_components/site-visits";
import { linkKind } from "~/app/_components/task-files";
import { EmptyState } from "~/app/_components/ui";
import { dayKey } from "~/lib/dates";
import { storedName } from "~/lib/file-link";
import { formatDate } from "~/lib/format";
import { updateKinds } from "~/lib/update-kinds";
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

type Visit = RouterOutputs["siteVisit"]["list"][number];
type Meeting = RouterOutputs["eventReport"]["meetings"][number];

/** Everything on the tab, in one list: our own reports, site visits and meeting reports. */
type Item =
  | { type: "area"; id: string; day: Date; added: Date; report: Report }
  | { type: "visit"; id: string; day: Date; added: Date; visit: Visit }
  | { type: "meeting"; id: string; day: Date; added: Date; meeting: Meeting };

const filters = [
  { key: "all", label: "All" },
  { key: "area", label: "Area reports" },
  { key: "visit", label: "Site visits" },
  { key: "meeting", label: "Meetings & calls" },
  { key: "inspection", label: "Site inspection feedback" },
] as const;
type Filter = (typeof filters)[number]["key"];

const fits = (item: Item, filter: Filter) =>
  filter === "all" ||
  (filter === "area" && item.type === "area") ||
  (filter === "visit" && item.type === "visit") ||
  (item.type === "meeting" && (filter === "inspection" ? item.meeting.kind === "SITE_INSPECTION" : filter === "meeting" && item.meeting.kind !== "SITE_INSPECTION"));

/** What a meeting report is about: its property, provider, contractor or client — with its page. */
const aboutOf = (meeting: Meeting) =>
  meeting.property
    ? { name: meeting.property.name, href: `/properties/${meeting.property.id}?tab=updates` }
    : meeting.provider
      ? { name: meeting.provider.name, href: `/providers/${meeting.provider.id}` }
      : meeting.contractor
        ? { name: meeting.contractor.name, href: `/contractors/${meeting.contractor.id}` }
        : meeting.salesRequest
          ? { name: meeting.salesRequest.client.name, href: `/sales/${meeting.salesRequest.id}` }
          : null;

const badges = {
  area: { label: "Area report", style: "bg-brand-50 text-brand-700" },
  visit: { label: "Site visit", style: "bg-[#eef9c7] text-[#4d6100]" },
} as const;

function Badge({ item }: { item: Item }) {
  const { label, style } = item.type === "meeting" ? { label: updateKinds[item.meeting.kind].label, style: updateKinds[item.meeting.kind].badge } : badges[item.type];
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold tracking-wide whitespace-nowrap uppercase ${style}`}>{label}</span>;
}

const visitByline = (visit: Visit) =>
  [formatDate(visit.visitedOn), [...new Set(visit.units.map((unit) => unit.property?.name ?? unit.label))].join(", "), visit.visitors ? `by ${visit.visitors}` : null].filter(Boolean).join(" · ");
const meetingByline = (meeting: Meeting) => [formatDate(meeting.happenedOn ?? meeting.createdAt), meeting.author?.name ? `by ${meeting.author.name}` : null].filter(Boolean).join(" · ");

export function EventReports({ eventId }: { eventId: string }) {
  const reports = api.eventReport.list.useQuery({ eventId });
  const visits = api.siteVisit.list.useQuery({ eventId });
  const meetings = api.eventReport.meetings.useQuery({ eventId });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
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

  const items = useMemo<Item[]>(
    () =>
      [
        ...(reports.data ?? []).map((report): Item => ({ type: "area", id: report.id, day: report.reportedOn, added: report.createdAt, report })),
        ...(visits.data ?? []).map((visit): Item => ({ type: "visit", id: visit.id, day: visit.visitedOn, added: visit.createdAt, visit })),
        ...(meetings.data ?? []).map((meeting): Item => ({ type: "meeting", id: meeting.id, day: meeting.happenedOn ?? meeting.createdAt, added: meeting.createdAt, meeting })),
        // In the order they were put on OS, the last one first — not by the day they are about (the owner 2026-12-08).
      ].sort((a, b) => b.added.getTime() - a.added.getTime()),
    [reports.data, visits.data, meetings.data],
  );
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      if (!fits(item, filter)) return false;
      if (!words.length) return true;
      const text = (
        item.type === "area"
          ? [item.report.title, item.report.area, item.report.people, item.report.author?.name, item.report.body]
          : item.type === "visit"
            ? [item.visit.title, item.visit.visitors, item.visit.summary, ...item.visit.units.map((unit) => `${unit.property?.name ?? ""} ${unit.label} ${unit.conclusion ?? ""}`)]
            : [aboutOf(item.meeting)?.name, item.meeting.author?.name, item.meeting.body, updateKinds[item.meeting.kind].label]
      )
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [items, filter, search]);
  const opened = items.find((item) => item.id === open) ?? null;
  const loading = reports.isLoading || visits.isLoading || meetings.isLoading;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {items.length > 0 && <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search the reports…" className="w-72" aria-label="Search the reports" />}
        {items.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {filters.map((one) => {
              const count = items.filter((item) => fits(item, one.key)).length;
              if (one.key !== "all" && !count) return null;
              return (
                <button
                  key={one.key}
                  type="button"
                  onClick={() => setFilter(one.key)}
                  className={`rounded-full border px-3 py-1 text-xs ${filter === one.key ? "border-brand-400 bg-brand-50 text-brand-700 font-medium" : "border-ink-200 text-ink-600 hover:border-brand-300 bg-white font-light"}`}
                >
                  {one.label} <span className="text-ink-400">{count}</span>
                </button>
              );
            })}
          </div>
        )}
        <Button type="button" onClick={() => setEditing("new")} className="ml-auto">
          + New report
        </Button>
      </div>

      {loading ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : !items.length ? (
        <EmptyState
          title="No reports yet"
          description="When the team explores an area — the neighbourhoods, the transport, what is around the properties — write up the feedback here, with any photos, files or links. Site visit reports, meeting feedback and call summaries on the event's properties show here too."
          action={<Button onClick={() => setEditing("new")}>+ New report</Button>}
        />
      ) : !shown.length ? (
        <p className="text-ink-500 text-sm font-light">{search ? `No report mentions “${search}”.` : "None of these yet."}</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((item) => (
            <li key={`${item.type}-${item.id}`}>
              <button
                type="button"
                onClick={() => setOpen(item.id)}
                className="border-ink-200/60 hover:border-brand-300 block w-full rounded-xl border bg-white p-5 text-left transition-colors"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge item={item} />
                  <p className="text-ink-900 font-semibold">
                    {item.type === "area" ? item.report.title : item.type === "visit" ? item.visit.title : (aboutOf(item.meeting)?.name ?? "The team")}
                  </p>
                </div>
                <p className="text-ink-500 mt-0.5 text-xs font-light">
                  {item.type === "area" ? byline(item.report) : item.type === "visit" ? visitByline(item.visit) : meetingByline(item.meeting)}
                </p>
                {(() => {
                  const text = item.type === "area" ? item.report.body : item.type === "visit" ? item.visit.summary : item.meeting.body;
                  return text ? <p className="text-ink-700 mt-2 line-clamp-3 text-[13px] leading-relaxed font-light whitespace-pre-line">{text}</p> : null;
                })()}
                {item.type === "area" && item.report.files.length > 0 && (
                  <div className="mt-3">
                    <Files files={item.report.files} />
                  </div>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {opened?.type === "area" && (
        <Popup
          title={opened.report.title}
          subtitle={byline(opened.report)}
          aside={
            <Button
              variant="secondary"
              onClick={() => {
                setEditing(opened.report);
                setOpen(null);
              }}
            >
              Edit
            </Button>
          }
          onClose={() => setOpen(null)}
        >
          <div className="space-y-5 rounded-xl bg-white p-6">
            {opened.report.body ? (
              <p className="text-ink-900 text-[14px] leading-relaxed font-light whitespace-pre-line">{withLinks(opened.report.body)}</p>
            ) : (
              <p className="text-ink-500 text-sm font-light">Nothing written yet.</p>
            )}
            {opened.report.files.length > 0 && (
              <div>
                <p className="text-ink-700 mb-2 text-[13px] font-medium">Files and links</p>
                <Files files={opened.report.files} />
              </div>
            )}
            <p className="text-ink-400 text-xs font-light">
              Added by {opened.report.author?.name ?? "someone"}
              {opened.report.updatedAt.getTime() - opened.report.createdAt.getTime() > 60_000 ? ` · changed ${formatDate(opened.report.updatedAt)}` : ""}
            </p>
          </div>
        </Popup>
      )}

      {opened?.type === "visit" && (
        <Popup
          title={opened.visit.title}
          subtitle={visitByline(opened.visit)}
          aside={
            <Link href={`/site-visits/${opened.visit.id}`} className="text-brand-700 text-[13px] font-medium hover:underline">
              Full page, to change or print →
            </Link>
          }
          onClose={() => setOpen(null)}
        >
          <div className="rounded-xl bg-white p-6 md:p-10">
            <SiteVisitReportView report={opened.visit} />
          </div>
        </Popup>
      )}

      {opened?.type === "meeting" && (
        <Popup
          title={`${updateKinds[opened.meeting.kind].label}${aboutOf(opened.meeting) ? ` — ${aboutOf(opened.meeting)!.name}` : ""}`}
          subtitle={meetingByline(opened.meeting)}
          aside={
            aboutOf(opened.meeting) && (
              <Link href={aboutOf(opened.meeting)!.href} className="text-brand-700 text-[13px] font-medium hover:underline">
                Open {aboutOf(opened.meeting)!.name} →
              </Link>
            )
          }
          size="medium"
          onClose={() => setOpen(null)}
        >
          <div className="space-y-4 rounded-xl bg-white p-6">
            <p className="text-ink-900 text-[14px] leading-relaxed font-light whitespace-pre-line">{withLinks(opened.meeting.body)}</p>
            {opened.meeting.fileUrl && <Files files={[opened.meeting.fileUrl]} />}
            <p className="text-ink-400 text-xs font-light">Written on its page; change it there.</p>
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
