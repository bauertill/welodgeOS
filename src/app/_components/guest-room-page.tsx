"use client";

import { upload } from "@vercel/blob/client";
import { useRef, useState } from "react";

import { StayPropertySection } from "~/app/_components/stay-page";
import { parseDay } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Page = RouterOutputs["guestRoom"]["page"];
type Report = NonNullable<Page["report"]>;

const card = "rounded-2xl bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.06)]";
const label = "text-ink-500 text-[11px] font-medium tracking-wider uppercase";
const areas = ["Kitchen", "Bathroom", "Bedroom", "Living room", "Entrance", "Balcony / patio", "Building", "Other"];

/**
 * The guests' room page (doc §6.11): made for a phone. Their room, its codes and Wi-Fi, a way to
 * report a problem, the check-in inspection report with its 24 hours, the property's information
 * and who to call.
 */
export function GuestRoomPage({ initial }: { initial: Page }) {
  const page = api.guestRoom.page.useQuery({ token: initial.token }, { initialData: initial });
  const data = page.data;
  const refresh = () => void page.refetch();
  const [reporting, setReporting] = useState<"GUEST" | "GUEST_CHECK_IN" | null>(null);
  const opensOn = formatDate(parseDay(data.window.opensOn));

  return (
    <div className="bg-ink-50 min-h-screen">
      <div className="mx-auto max-w-xl space-y-4 px-4 pt-5 pb-16">
        {/* Welcome */}
        <header className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#6d4bea] to-[#9b6cf0] p-5 text-white shadow-[0_6px_24px_rgba(109,75,234,0.25)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/welodge-logo.svg" alt="We Lodge" className="h-6 brightness-0 invert" />
          <p className="mt-5 text-[12px] font-semibold tracking-widest text-white/80 uppercase">Welcome to your home away from home</p>
          <h1 className="mt-1 text-[28px] leading-tight font-bold">{data.room.unit}</h1>
          <p className="text-[15px] text-white/90">{data.property.name}</p>
          <p className="mt-3 text-[13px] text-white/80">
            {data.stay.dates}
            {data.stay.guests.length ? ` · ${data.stay.guests.join(", ")}` : ""}
          </p>
        </header>

        {data.window.state === "early" && (
          <div className={card}>
            <p className="text-ink-900 font-semibold">Your check-in arrives here on the morning of {opensOn}</p>
            <p className="text-ink-500 mt-1 text-[14px] font-light">Your codes, Wi-Fi and check-in report show from the morning you arrive. Until then, everything about the property is below.</p>
          </div>
        )}
        {data.window.state === "over" && (
          <div className={card}>
            <p className="text-ink-900 font-semibold">Your stay has ended — thank you for staying with us.</p>
            <p className="text-ink-500 mt-1 text-[14px] font-light">For anything about your stay, please contact We Lodge.</p>
          </div>
        )}

        {data.window.state === "open" && (
          <>
            <Passports data={data} onChange={refresh} />
            <GettingIn data={data} />
            <button
              type="button"
              onClick={() => setReporting("GUEST")}
              className="flex w-full items-center justify-between rounded-2xl border-2 border-[#c03654]/20 bg-white px-5 py-4 text-left shadow-[0_1px_3px_rgba(0,0,0,0.06)]"
            >
              <span>
                <span className="text-ink-900 block text-[16px] font-semibold">Something not right?</span>
                <span className="text-ink-500 text-[13px] font-light">Report a problem in your room — we&rsquo;ll take care of it.</span>
              </span>
              <span className="rounded-full bg-[#c03654] px-4 py-2 text-[13px] font-semibold text-white">Report</span>
            </button>
            {data.issues.length > 0 && <Issues issues={data.issues} />}
            <CheckInReport data={data} onChange={refresh} onDiffers={() => setReporting("GUEST_CHECK_IN")} />
          </>
        )}

        <Emergency data={data} />
        <StayPropertySection property={data.property} />

        <p className="text-ink-400 pt-2 text-center text-xs font-light">This page is yours alone — please don&rsquo;t share it. It is kept up to date by We Lodge.</p>
      </div>
      {reporting && (
        <ReportForm
          data={data}
          kind={reporting}
          onClose={() => setReporting(null)}
          onDone={() => {
            setReporting(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/**
 * First thing on the page (the owner 2026-11-29: "they just need to send a picture of their passport.
 * So that needs to be at the top"): a photo of each guest's passport. Only that it arrived shows here.
 */
function Passports({ data, onChange }: { data: Page; onChange: () => void }) {
  const record = api.guestRoom.uploadPassport.useMutation({ onSuccess: onChange });
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [forGuest, setForGuest] = useState<string | null>(null);
  const missing = data.passports.filter((one) => !one.received).length;
  return (
    <div className={`${card} ${missing ? "ring-2 ring-[#6d4bea]/40" : ""}`}>
      <p className="text-ink-900 text-[17px] font-semibold">{missing ? "First: a photo of your passport" : "Passports received — thank you"}</p>
      {missing > 0 && <p className="text-ink-500 mt-1 text-[14px] font-light">One for each guest in the room — the page with the photo. It is kept privately by We Lodge.</p>}
      <ul className="mt-3 space-y-2">
        {data.passports.map((one) => (
          <li key={one.guest} className="bg-ink-50 flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
            <span className="text-ink-900 text-[15px]">{one.guest}</span>
            {one.received ? (
              <span className="flex items-center gap-3">
                <span className="text-[14px] font-semibold text-[#0a7a47]">✓ Received</span>
                <button type="button" className="text-ink-500 text-[12px] underline" onClick={() => (setForGuest(one.guest), input.current?.click())}>
                  Replace
                </button>
              </span>
            ) : (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => (setForGuest(one.guest), input.current?.click())}
                className="bg-brand-500 rounded-xl px-4 py-2 text-[14px] font-semibold text-white disabled:opacity-60"
              >
                {busy === one.guest ? "Sending…" : "📷 Add photo"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {failed && <p className="mt-2 text-[13px] text-[#c03654]">The photo for {failed} could not be sent — please try again.</p>}
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file || !forGuest) return;
          setBusy(forGuest);
          setFailed(null);
          try {
            const blob = await upload(`${data.uploadPrefix}passport-${file.name}`, file, { access: "private", handleUploadUrl: `/api/room/${data.token}/upload` });
            await record.mutateAsync({ token: data.token, guest: forGuest, pathname: blob.pathname, name: file.name });
          } catch {
            setFailed(forGuest);
          }
          setBusy(null);
        }}
      />
    </div>
  );
}

function Copyable({ value, big }: { value: string; big?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className={`text-ink-900 bg-ink-50 flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left font-mono ${big ? "text-[22px] font-semibold tracking-wider" : "text-[15px]"}`}
    >
      <span className="break-all">{value}</span>
      <span className="text-brand-700 shrink-0 font-sans text-[11px] font-medium">{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

function GettingIn({ data }: { data: Page }) {
  const info = data.roomInfo;
  const where = [data.property.address, data.property.city].filter(Boolean).join(", ");
  const map = where ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([data.property.name, where].join(", "))}` : null;
  const has = info && (info.entranceCode || info.roomCode || info.wifiName || info.wifiPassword || info.notes);
  return (
    <div className={card}>
      <p className="text-ink-900 text-[17px] font-semibold">Getting in</p>
      {where && (
        <p className="text-ink-700 mt-1 text-[14px] font-light">
          {where}
          {map && (
            <>
              {" · "}
              <a href={map} target="_blank" rel="noreferrer" className="text-brand-700 font-medium">
                Map ↗
              </a>
            </>
          )}
        </p>
      )}
      {has ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {info.entranceCode && (
            <div>
              <p className={label}>Main entrance</p>
              <div className="mt-1">
                <Copyable value={info.entranceCode} big />
              </div>
            </div>
          )}
          {info.roomCode && (
            <div>
              <p className={label}>Your door</p>
              <div className="mt-1">
                <Copyable value={info.roomCode} big />
              </div>
            </div>
          )}
          {(info.wifiName || info.wifiPassword) && (
            <div className="sm:col-span-2">
              <p className={label}>Wi-Fi</p>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                {info.wifiName && <Copyable value={info.wifiName} />}
                {info.wifiPassword && <Copyable value={info.wifiPassword} />}
              </div>
            </div>
          )}
          {info.notes && <p className="text-ink-700 text-[14px] font-light whitespace-pre-line sm:col-span-2">{info.notes}</p>}
        </div>
      ) : (
        <p className="text-ink-500 mt-3 text-[14px] font-light">Your codes will show here — if you need them now, contact We Lodge below.</p>
      )}
      {data.property.guestCheckIn && <p className="text-ink-700 border-ink-100 mt-4 border-t pt-3 text-[14px] font-light whitespace-pre-line">{data.property.guestCheckIn}</p>}
    </div>
  );
}

const issueStatus: Record<string, [string, string]> = {
  OPEN: ["Received — we're on it", "bg-[#e6f0fb] text-[#1d5fa8]"],
  FIXED: ["Fixed", "bg-[#d9f99d] text-[#2f4a00]"],
  CHECKED: ["Fixed", "bg-[#d9f99d] text-[#2f4a00]"],
};

function Issues({ issues }: { issues: Page["issues"] }) {
  return (
    <div className={card}>
      <p className="text-ink-900 font-semibold">What you told us</p>
      <ul className="divide-ink-100 mt-2 divide-y">
        {issues.map((issue) => {
          const [text, style] = issueStatus[issue.status] ?? issueStatus.OPEN!;
          return (
            <li key={issue.id} className="py-2.5">
              <p className="text-ink-900 text-[14px]">{issue.description}</p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px]">
                <span className={`rounded-full px-2 py-0.5 font-semibold ${style}`}>{text}</span>
                <span className="text-ink-500 font-light">
                  {issue.area ? `${issue.area} · ` : ""}
                  {issue.kind === "GUEST_CHECK_IN" ? "check-in report · " : ""}
                  {formatDate(issue.createdAt)}
                </span>
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CheckInReport({ data, onChange, onDiffers }: { data: Page; onChange: () => void; onDiffers: () => void }) {
  const report = data.report;
  const confirm = api.guestRoom.confirmReport.useMutation({ onSuccess: onChange });
  if (!report) {
    return (
      <div className={card}>
        <p className="text-ink-900 font-semibold">Your check-in report</p>
        <p className="text-ink-500 mt-1 text-[14px] font-light">The report on your room&rsquo;s condition will be here once our team has inspected it.</p>
      </div>
    );
  }
  const deadline = report.deadline ? new Date(report.deadline) : null;
  return (
    <div className={card}>
      <p className="text-ink-900 text-[17px] font-semibold">Your check-in report</p>
      <p className="text-ink-500 mt-1 text-[14px] font-light">
        Our team inspected your room{report.inspectedOn ? ` on ${formatDate(report.inspectedOn)}` : ""} — everything in it, what works, and anything already noted — so you are never held responsible for what was there before you.
      </p>

      {report.state === "before-arrival" && <p className="bg-ink-50 text-ink-700 mt-3 rounded-xl px-4 py-3 text-[14px]">Your report opens here on the day you arrive.</p>}

      {report.state === "waiting" && <p className="bg-ink-50 text-ink-700 mt-3 rounded-xl px-4 py-3 text-[14px]">Your report opens in a moment — refresh the page.</p>}

      {report.state === "open" && deadline && (
        <div className="mt-4 rounded-xl bg-[#fde3c4]/70 px-4 py-3 text-[14px] text-[#8a4b00]">
          Please check it against your room by <strong className="font-semibold">{deadline.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</strong>. After that, the report is final.
        </div>
      )}
      {report.state === "confirmed" && <div className="mt-4 rounded-xl bg-[#d9f99d]/70 px-4 py-3 text-[14px] text-[#2f4a00]">You confirmed this report — thank you.</div>}
      {report.state === "final" && <div className="bg-ink-50 text-ink-700 mt-4 rounded-xl px-4 py-3 text-[14px]">The 24 hours are over: this report is the room&rsquo;s condition on your arrival. Anything new, report it as a problem above.</div>}

      {report.body && <ReportBody body={report.body} />}

      {report.state === "open" && (
        <div className="mt-5 grid gap-2 sm:grid-cols-2">
          <button type="button" disabled={confirm.isPending} onClick={() => confirm.mutate({ token: data.token })} className="rounded-xl bg-[#0a7a47] px-4 py-3 text-[15px] font-semibold text-white disabled:opacity-60">
            ✓ Everything matches
          </button>
          <button type="button" onClick={onDiffers} className="rounded-xl border-2 border-[#c03654] px-4 py-3 text-[15px] font-semibold text-[#c03654]">
            Something doesn&rsquo;t match
          </button>
        </div>
      )}
    </div>
  );
}

type ReportSection = NonNullable<Report["body"]>["sections"][number];

/** The report room by room: each area once, what works and what's there together under it. */
function areasOf(sections: ReportSection[]) {
  const areas: { area: string; facility: ReportSection | null; inventory: ReportSection | null }[] = [];
  for (const section of sections) {
    let entry = areas.find((one) => one.area.trim().toLowerCase() === section.area.trim().toLowerCase());
    if (!entry) areas.push((entry = { area: section.area, facility: null, inventory: null }));
    const kind = section.kind === "facility" ? "facility" : "inventory";
    const current = entry[kind];
    entry[kind] = current ? { ...current, items: [...current.items, ...section.items] } : section;
  }
  return areas;
}

function ReportBody({ body }: { body: NonNullable<Report["body"]> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [tab, setTab] = useState<string>("facility");
  return (
    <div className="mt-4 space-y-4">
      {body.known.length > 0 && (
        <div>
          <p className={label}>Already noted before you arrived</p>
          <ul className="mt-1.5 space-y-2">
            {body.known.map((defect) => (
              <li key={defect.id} className="bg-ink-50 rounded-xl px-3 py-2.5">
                <p className="text-ink-900 text-[14px]">
                  {defect.headline}
                  {defect.area ? <span className="text-ink-500"> · {defect.area}</span> : null}
                </p>
                {defect.photos.length > 0 && <Thumbs photos={defect.photos} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className={label}>Room by room</p>
        <ul className="divide-ink-100 border-ink-100 mt-1.5 divide-y rounded-xl border">
          {areasOf(body.sections).map((room) => {
            const key = room.area;
            const sections = [room.facility, room.inventory].filter((one): one is ReportSection => one !== null);
            const issuesOf = (section: ReportSection) =>
              section.items.filter((item) => !item.notApplicable && (item.ok === false || (item.expected !== null && item.count !== null && item.count < item.expected))).length;
            const issues = sections.reduce((n, section) => n + issuesOf(section), 0);
            const shown = sections.find((section) => section.kind === tab) ?? sections[0]!;
            return (
              <li key={key}>
                <button type="button" onClick={() => setOpen(open === key ? null : key)} className="flex w-full items-center justify-between px-3 py-2.5 text-left">
                  <span className="text-ink-900 text-[14px] font-medium">{room.area}</span>
                  <span className="text-ink-500 text-[12px]">
                    {issues ? <span className="font-medium text-[#c03654]">{issues} noted</span> : "all good"} {open === key ? "▴" : "▾"}
                  </span>
                </button>
                {open === key && (
                  <div className="px-3 pb-3">
                    {sections.length > 1 && (
                      <div className="bg-ink-50 mb-2 flex rounded-lg p-0.5">
                        {sections.map((section) => (
                          <button
                            key={section.kind}
                            type="button"
                            onClick={() => setTab(section.kind)}
                            className={`flex-1 rounded-md px-2 py-1.5 text-[12px] font-medium ${section.kind === shown.kind ? "text-ink-900 bg-white shadow-sm" : "text-ink-500"}`}
                          >
                            {section.kind === "facility" ? "What works" : "What's there"}
                            {issuesOf(section) ? <span className="ml-1 text-[#c03654]">· {issuesOf(section)}</span> : null}
                          </button>
                        ))}
                      </div>
                    )}
                    <ul className="space-y-1">
                      {shown.items
                        .filter((item) => !item.notApplicable)
                        .map((item, itemIndex) => (
                          <li key={itemIndex} className="flex items-start justify-between gap-3 text-[13px]">
                            <span className="text-ink-700 font-light">
                              {item.label}
                              {item.note ? <span className="text-ink-500 block text-[12px] italic">{item.note}</span> : null}
                            </span>
                            <span className="shrink-0 font-medium">
                              {shown.kind === "facility" ? (
                                item.ok === true ? <span className="text-[#0a7a47]">✓ works</span> : item.ok === false ? <span className="text-[#c03654]">✗ not working</span> : <span className="text-ink-400">—</span>
                              ) : item.count !== null ? (
                                <span className={item.expected !== null && item.count < item.expected ? "text-[#c03654]" : "text-ink-900"}>{item.count}</span>
                              ) : (
                                <span className="text-ink-400">—</span>
                              )}
                            </span>
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {body.photos.length > 0 && (
        <div>
          <p className={label}>Photos of your room · {body.photos.length}</p>
          <Thumbs photos={body.photos} />
        </div>
      )}
    </div>
  );
}

function Thumbs({ photos }: { photos: { url: string }[] }) {
  return (
    <div className="mt-2 grid grid-cols-4 gap-1.5">
      {photos.map((photo, index) => (
        <a key={`${photo.url}-${index}`} href={photo.url} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="" loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
        </a>
      ))}
    </div>
  );
}

function Emergency({ data }: { data: Page }) {
  if (!data.event.emergencyNumbers && !data.property.guestEmergency && !data.event.guestContact) return null;
  return (
    <div className="overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
      <div className="bg-[#c03654] px-5 py-2.5 text-[13px] font-bold tracking-wider text-white uppercase">Emergency</div>
      <div className="space-y-3 p-5">
        {data.event.emergencyNumbers && <p className="text-ink-900 text-[16px] font-semibold whitespace-pre-line">{data.event.emergencyNumbers}</p>}
        {data.property.guestEmergency && (
          <div>
            <p className={label}>At the property</p>
            <p className="text-ink-700 mt-0.5 text-[14px] whitespace-pre-line">{data.property.guestEmergency}</p>
          </div>
        )}
        {data.event.guestContact && (
          <div>
            <p className={label}>We Lodge on the ground</p>
            <p className="text-ink-700 mt-0.5 text-[14px] whitespace-pre-line">{data.event.guestContact}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function ReportForm({ data, kind, onClose, onDone }: { data: Page; kind: "GUEST" | "GUEST_CHECK_IN"; onClose: () => void; onDone: () => void }) {
  const [area, setArea] = useState("");
  const [description, setDescription] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [name, setName] = useState(data.stay.guests[0] ?? "");
  const [photos, setPhotos] = useState<{ url: string; name: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sent, setSent] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const record = api.guestRoom.recordPhoto.useMutation();
  const send = api.guestRoom.report.useMutation({ onSuccess: () => setSent(true) });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        {sent ? (
          <div className="py-6 text-center">
            <p className="text-[40px]">✓</p>
            <p className="text-ink-900 text-[18px] font-semibold">Thank you — we have it</p>
            <p className="text-ink-500 mt-1 text-[14px] font-light">{urgent ? "It is marked urgent and our team has been told straight away." : "Our team has been told and will take care of it."} You can follow it on this page.</p>
            {urgent && data.event.guestContact && <p className="text-ink-700 mt-3 text-[14px] whitespace-pre-line">If it can&rsquo;t wait, call: {data.event.guestContact}</p>}
            <button type="button" onClick={onDone} className="bg-brand-500 mt-5 rounded-xl px-6 py-3 text-[15px] font-semibold text-white">
              Done
            </button>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              send.mutate({ token: data.token, kind, area: area || undefined, description, urgent, name: name || undefined, photos });
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-ink-900 text-[18px] font-semibold">{kind === "GUEST_CHECK_IN" ? "What doesn't match the report?" : "Report a problem"}</p>
                <p className="text-ink-500 text-[13px] font-light">{kind === "GUEST_CHECK_IN" ? "Something missing, damaged or not working that the report doesn't show — with a photo if you can." : "Tell us what's wrong and where — a photo helps."}</p>
              </div>
              <button type="button" onClick={onClose} className="text-ink-400 text-[22px] leading-none" aria-label="Close">
                ×
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {areas.map((one) => (
                <button key={one} type="button" onClick={() => setArea(area === one ? "" : one)} className={`rounded-full border px-3 py-1.5 text-[13px] ${area === one ? "border-brand-500 bg-brand-50 text-brand-800 font-medium" : "border-ink-200 text-ink-700"}`}>
                  {one}
                </button>
              ))}
            </div>
            <textarea
              rows={4}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={kind === "GUEST_CHECK_IN" ? "e.g. Only 2 of the 4 chairs are here; a crack in the bathroom mirror." : "e.g. No hot water in the shower since this morning."}
              className="border-ink-200 focus:border-brand-400 w-full rounded-xl border px-3 py-2.5 text-[15px] outline-none"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => input.current?.click()} disabled={uploading} className="border-ink-200 text-ink-700 rounded-xl border px-4 py-2.5 text-[14px] disabled:opacity-60">
                  {uploading ? "Uploading…" : "📷 Add a photo"}
                </button>
                {photos.map((one) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={one.url} src={one.url} alt="" className="h-12 w-12 rounded-lg object-cover" />
                ))}
              </div>
              {failed && <p className="mt-1 text-[13px] text-[#c03654]">The photo could not be uploaded — try again, or send without it.</p>}
              <input
                ref={input}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={async (e) => {
                  const files = [...(e.target.files ?? [])].slice(0, 10 - photos.length);
                  e.target.value = "";
                  if (!files.length) return;
                  setUploading(true);
                  setFailed(false);
                  for (const file of files) {
                    try {
                      const blob = await upload(`${data.uploadPrefix}${file.name}`, file, { access: "private", handleUploadUrl: `/api/room/${data.token}/upload` });
                      const saved = await record.mutateAsync({ token: data.token, pathname: blob.pathname, name: file.name });
                      setPhotos((current) => [...current, saved]);
                    } catch {
                      setFailed(true);
                    }
                  }
                  setUploading(false);
                }}
              />
            </div>
            {kind === "GUEST" && (
              <label className="flex items-start gap-3 rounded-xl bg-[#fbd5dc]/50 px-3 py-3">
                <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="mt-1 h-4 w-4 accent-[#c03654]" />
                <span className="text-[14px]">
                  <span className="text-ink-900 font-semibold">It&rsquo;s urgent</span>
                  <span className="text-ink-600 block text-[13px] font-light">No water or power, locked out, a leak, something unsafe. For a danger to anyone, call the emergency number first.</span>
                </span>
              </label>
            )}
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="border-ink-200 focus:border-brand-400 w-full rounded-xl border px-3 py-2.5 text-[15px] outline-none" />
            {send.error && <p className="text-[13px] text-[#c03654]">{send.error.message}</p>}
            <button type="submit" disabled={send.isPending || uploading || description.trim().length < 3} className="w-full rounded-xl bg-[#c03654] px-4 py-3.5 text-[15px] font-semibold text-white disabled:opacity-50">
              {send.isPending ? "Sending…" : "Send to We Lodge"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
