"use client";

import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { Button, Field, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { parseDay } from "~/lib/dates";
import { formatDate, formatMoney } from "~/lib/format";
import {
  isOpen,
  kindWords,
  opsChannelLabels,
  opsStatusLabels,
  opsStatusStyles,
  opsUrgencyLabels,
  requestTypes,
  type OpsCaseKind,
  type OpsCaseStatus,
  type OpsCaseUrgency,
  type OpsChannel,
} from "~/lib/ops-cases";
import { api, type RouterOutputs } from "~/trpc/react";

/**
 * The call log and additional requests on Operations (doc §6.14, Ami 2026-12-11). One list per
 * kind — the open ones first — each entry opening in a popup with its details and its history,
 * where a note is added and the status moved on.
 */

type Case = RouterOutputs["opsCase"]["list"]["cases"][number];
type Context = RouterOutputs["opsCase"]["context"];
type Show = "open" | "all" | "closed";

const when = (at: Date) => `${formatDate(at)}, ${new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
const range = (from: string | null, to: string | null) => (from ? `${formatDate(parseDay(from))}${to && to !== from ? ` – ${formatDate(parseDay(to))}` : ""}` : null);
const toCents = (text: string) => (text.trim() === "" ? null : Math.round(Number(text) * 100));

export function OpsCasesView({ eventId, kind }: { eventId: string; kind: OpsCaseKind }) {
  const list = api.opsCase.list.useQuery({ eventId, kind });
  const context = api.opsCase.context.useQuery({ eventId });
  const params = useSearchParams();
  const [show, setShow] = useState<Show>("open");
  const [search, setSearch] = useState("");
  const [property, setProperty] = useState("");
  const [editing, setEditing] = useState<Case | "new" | null>(null);
  const [opened, setOpened] = useState<string | null>(params.get("case"));
  const words = kindWords[kind];
  const cases = list.data?.cases ?? [];

  const shown = useMemo(() => {
    const text = search.trim().toLowerCase();
    return cases
      .filter((one) => (show === "all" ? true : show === "open" ? isOpen(one.status) : !isOpen(one.status)))
      .filter((one) => !property || one.propertyId === property)
      .filter((one) => !text || [one.title, one.details, one.reportedBy, one.requestType, one.property?.name, one.room, one.client, ...one.guests, ...one.notes.map((note) => note.text)].some((value) => value?.toLowerCase().includes(text)))
      .sort((a, b) => Number(isOpen(b.status)) - Number(isOpen(a.status)) || Number(b.urgency === "URGENT") - Number(a.urgency === "URGENT") || new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime());
  }, [cases, show, search, property]);

  const open = cases.filter((one) => isOpen(one.status));
  const current = opened ? cases.find((one) => one.id === opened) : null;
  const properties = context.data?.properties ?? [];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile title={kind === "ISSUE" ? "Open issues" : "Open requests"} n={open.length} tone={open.length ? "warn" : "good"} />
        {kind === "ISSUE" ? (
          <Tile title="Urgent and open" n={open.filter((one) => one.urgency === "URGENT").length} tone={open.some((one) => one.urgency === "URGENT") ? "bad" : "good"} />
        ) : (
          <Tile title="Asked, not yet confirmed" n={open.filter((one) => one.status === "OPEN").length} tone={open.some((one) => one.status === "OPEN") ? "bad" : "good"} />
        )}
        <Tile title={kind === "ISSUE" ? "Solved" : "Done"} n={cases.filter((one) => one.status === "DONE").length} tone="good" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setEditing("new")}>{words.add}</Button>
        <Input className="w-64 py-1.5 text-[13px]" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search guests, rooms, notes…" />
        {properties.length > 1 && (
          <select value={property} onChange={(e) => setProperty(e.target.value)} aria-label="Property" className="border-ink-200 rounded-full border bg-white px-3 py-1.5 text-xs">
            <option value="">Every property</option>
            {properties.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </select>
        )}
        <div className="border-ink-200 flex overflow-hidden rounded-full border bg-white text-[12px]">
          {(
            [
              ["open", "Open"],
              ["closed", kind === "ISSUE" ? "Solved" : "Done"],
              ["all", "All"],
            ] as const
          ).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setShow(key)} className={`px-3 py-1 ${show === key ? "bg-ink-900 text-white" : "text-ink-700 hover:bg-ink-50"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {list.isLoading ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="text-ink-500 rounded-xl bg-white px-4 py-6 text-center text-[13px] font-light">
          {cases.length === 0 ? (kind === "ISSUE" ? "Nothing logged yet. When a guest, a client or a hotel calls or writes about a problem, log it here." : "No requests yet. An extra bed, a late check-out, a transfer — log it here.") : "Nothing matches."}
        </p>
      ) : (
        <div className="border-ink-200/60 overflow-x-auto rounded-xl border bg-white">
          <table data-row-click className="w-full min-w-[900px] text-left text-[13px]">
            <thead>
              <tr className="text-ink-500 border-ink-200/60 border-b text-[10px] tracking-wider uppercase">
                <th className="px-3 py-2 font-medium">{kind === "ISSUE" ? "Reported" : "Asked"}</th>
                <th className="px-3 py-2 font-medium">Where · who</th>
                <th className="px-3 py-2 font-medium">{kind === "ISSUE" ? "Issue" : "Request"}</th>
                {kind === "REQUEST" && <th className="px-3 py-2 font-medium">Cost · price</th>}
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Handled by</th>
              </tr>
            </thead>
            <tbody className="divide-ink-200/40 divide-y">
              {shown.map((one) => (
                <tr key={one.id} onClick={() => setOpened(one.id)} className={`hover:bg-ink-50/60 cursor-pointer align-top ${one.urgency === "URGENT" && isOpen(one.status) ? "bg-[#fff5f7]" : ""}`}>
                  <td className="text-ink-700 px-3 py-2.5 whitespace-nowrap">
                    {when(one.reportedAt)}
                    {(one.channel ?? one.reportedBy) && (
                      <span className="text-ink-500 block text-[11px] font-light">
                        {[one.channel && opsChannelLabels[one.channel], one.reportedBy && `from ${one.reportedBy}`].filter(Boolean).join(" · ")}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="text-ink-900">{one.property?.name ?? "—"}</span>
                    <span className="text-ink-500 block text-[11px] font-light">{[one.room, one.guests.join(", "), one.client].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="max-w-[24rem] px-3 py-2.5">
                    <span className="text-ink-900 font-medium">
                      {one.requestType && <span className="text-brand-700">{one.requestType}: </span>}
                      {one.title}
                    </span>
                    {range(one.fromDate, one.toDate) && <span className="text-ink-500 block text-[11px]">{range(one.fromDate, one.toDate)}</span>}
                    {one.notes.length > 0 && <span className="text-ink-500 block truncate text-[11px] font-light">Last: {one.notes.at(-1)!.text || opsStatusLabels[kind][one.notes.at(-1)!.status ?? one.status]}</span>}
                  </td>
                  {kind === "REQUEST" && (
                    <td className="text-ink-700 px-3 py-2.5 whitespace-nowrap">
                      {one.costCents != null || one.priceCents != null ? (
                        <>
                          {one.costCents != null ? formatMoney(one.costCents, one.currency ?? list.data!.currency) : "—"} · {one.priceCents != null ? formatMoney(one.priceCents, one.currency ?? list.data!.currency) : "—"}
                        </>
                      ) : (
                        <span className="text-ink-400">—</span>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      <Chip style={opsStatusStyles[one.status]}>{opsStatusLabels[kind][one.status]}</Chip>
                      {kind === "REQUEST" && isOpen(one.status) && (
                        <Chip style="bg-ink-100 text-ink-700">
                          Hotel {one.hotelConfirmedAt ? "✓" : "—"} · Client {one.clientConfirmedAt ? "✓" : "—"}
                        </Chip>
                      )}
                      {one.urgency === "URGENT" && isOpen(one.status) && <Chip style="bg-[#c03654] text-white">Urgent</Chip>}
                      {one.defect && <Chip style="bg-ink-100 text-ink-600">Defect</Chip>}
                    </div>
                  </td>
                  <td className="text-ink-700 px-3 py-2.5">{one.assignee?.name ?? <span className="text-ink-400">Nobody yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && context.data && (
        <CaseForm
          eventId={eventId}
          kind={kind}
          context={context.data}
          currency={list.data?.currency ?? "USD"}
          start={editing === "new" ? null : editing}
          onClose={(id) => {
            setEditing(null);
            if (id) setOpened(id);
          }}
        />
      )}
      {current && !editing && <CaseView one={current} kind={kind} currency={list.data?.currency ?? "USD"} eventId={eventId} onEdit={() => setEditing(current)} onClose={() => setOpened(null)} />}
    </div>
  );
}

function Tile({ title, n, tone }: { title: string; n: number; tone: "good" | "warn" | "bad" }) {
  const tones = { good: "text-[#0a7a47]", warn: "text-[#8a4b00]", bad: "text-[#c03654]" };
  return (
    <div className="border-ink-200/60 rounded-xl border bg-white px-4 py-3">
      <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">{title}</p>
      <p className={`mt-1 text-2xl font-semibold ${n ? tones[tone] : "text-ink-400"}`}>{n}</p>
    </div>
  );
}

function Chip({ style, children }: { style: string; children: React.ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${style}`}>{children}</span>;
}

/** Log a new entry or change one: where, who, what, how urgent, and who handles it. */
function CaseForm({ eventId, kind, context, currency, start, onClose }: { eventId: string; kind: OpsCaseKind; context: Context; currency: string; start: Case | null; onClose: (id?: string) => void }) {
  const utils = api.useUtils();
  const [draft, setDraft] = useState({
    propertyId: start?.propertyId ?? (context.properties.length === 1 ? context.properties[0]!.id : ""),
    slotId: start?.slotId ?? "",
    stayId: start?.stayId ?? "",
    reportedBy: start?.reportedBy ?? "",
    channel: (start?.channel ?? (kind === "ISSUE" ? "CALL" : "")) as OpsChannel | "",
    title: start?.title ?? "",
    details: start?.details ?? "",
    urgency: (start?.urgency ?? "NORMAL") as OpsCaseUrgency,
    requestType: start?.requestType ?? "",
    fromDate: start?.fromDate ?? "",
    toDate: start?.toDate ?? "",
    cost: start?.costCents != null ? String(start.costCents / 100) : "",
    price: start?.priceCents != null ? String(start.priceCents / 100) : "",
    currency: start?.currency ?? currency,
    assigneeId: start?.assignee?.id ?? "",
  });
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => setDraft((was) => ({ ...was, [key]: value }));
  const save = api.opsCase.save.useMutation({
    onSuccess: (saved) => {
      void utils.opsCase.invalidate();
      onClose(saved.id);
    },
  });
  const property = context.properties.find((one) => one.id === draft.propertyId);
  const room = property?.rooms.find((one) => one.slotId === draft.slotId);
  return (
    <Popup title={start ? `Change this ${kindWords[kind].one}` : kind === "ISSUE" ? "Log a call or issue" : "New additional request"} size="medium" onClose={() => onClose()}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            id: start?.id,
            eventId,
            kind,
            propertyId: draft.propertyId || null,
            slotId: draft.slotId || null,
            stayId: draft.stayId || null,
            reportedBy: draft.reportedBy,
            channel: draft.channel || null,
            title: draft.title,
            details: draft.details,
            urgency: draft.urgency,
            requestType: draft.requestType,
            fromDate: draft.fromDate || null,
            toDate: draft.toDate || null,
            costCents: toCents(draft.cost),
            priceCents: toCents(draft.price),
            currency: draft.currency || null,
            assigneeId: draft.assigneeId || null,
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Property">
            <Select value={draft.propertyId} onChange={(e) => setDraft({ ...draft, propertyId: e.target.value, slotId: "", stayId: "" })}>
              <option value="">Not about one property</option>
              {context.properties.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Room">
            <Select value={draft.slotId} disabled={!property} onChange={(e) => setDraft({ ...draft, slotId: e.target.value, stayId: "" })}>
              <option value="">{property ? "Not one room" : "Choose the property first"}</option>
              {property?.rooms.map((one) => (
                <option key={one.slotId} value={one.slotId}>
                  {one.label}
                  {one.client ? ` — ${one.client}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Guests">
            <Select value={draft.stayId} disabled={!room?.stays.length} onChange={(e) => set("stayId", e.target.value)}>
              <option value="">{room?.stays.length ? "Not one stay" : "No one on the list"}</option>
              {room?.stays.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={kind === "ISSUE" ? "Who called or wrote" : "Who asked"}>
            <Input value={draft.reportedBy} onChange={(e) => set("reportedBy", e.target.value)} placeholder="The guest, the client's coordinator, the hotel…" />
          </Field>
          <Field label="How">
            <Select value={draft.channel} onChange={(e) => set("channel", e.target.value as OpsChannel | "")}>
              <option value="">—</option>
              {Object.entries(opsChannelLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Urgency">
            <Select value={draft.urgency} onChange={(e) => set("urgency", e.target.value as OpsCaseUrgency)}>
              {Object.entries(opsUrgencyLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {kind === "REQUEST" && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="What is asked">
              <Input value={draft.requestType} onChange={(e) => set("requestType", e.target.value)} list="request-types" placeholder="Extra bed, late check-out…" />
              <datalist id="request-types">
                {requestTypes.map((type) => (
                  <option key={type} value={type} />
                ))}
              </datalist>
            </Field>
            <Field label="From">
              <Input type="date" value={draft.fromDate} onChange={(e) => set("fromDate", e.target.value)} />
            </Field>
            <Field label="To">
              <Input type="date" value={draft.toDate} onChange={(e) => set("toDate", e.target.value)} />
            </Field>
          </div>
        )}
        <Field label={kind === "ISSUE" ? "The issue, in a few words" : "The request, in a few words"}>
          <Input value={draft.title} onChange={(e) => set("title", e.target.value)} placeholder={kind === "ISSUE" ? "No hot water in the bathroom" : "Extra bed for a child, 3 nights"} autoFocus={!start} />
        </Field>
        <Field label="Details">
          <Textarea rows={3} value={draft.details} onChange={(e) => set("details", e.target.value)} placeholder="What they said, what was already tried…" />
        </Field>
        {kind === "REQUEST" && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="The hotel charges us" hint="Leave empty if free or not known yet.">
              <Input inputMode="decimal" value={draft.cost} onChange={(e) => set("cost", e.target.value)} placeholder="0.00" />
            </Field>
            <Field label="We charge the client">
              <Input inputMode="decimal" value={draft.price} onChange={(e) => set("price", e.target.value)} placeholder="0.00" />
            </Field>
            <Field label="Currency">
              <Input value={draft.currency} maxLength={3} onChange={(e) => set("currency", e.target.value.toUpperCase())} />
            </Field>
          </div>
        )}
        <Field label="Handled by" hint="They are told in the bell and by email.">
          <Select value={draft.assigneeId} onChange={(e) => set("assigneeId", e.target.value)}>
            <option value="">Nobody yet</option>
            {context.team.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
          </Select>
        </Field>
        <FormError message={friendlyError(save.error)} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => onClose()}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving…" : start ? "Save" : kind === "ISSUE" ? "Log it" : "Add the request"}
          </Button>
        </div>
      </form>
    </Popup>
  );
}

/** One entry: what it is, and its history — a note or a new status added at the foot. */
function CaseView({ one, kind, currency, eventId, onEdit, onClose }: { one: Case; kind: OpsCaseKind; currency: string; eventId: string; onEdit: () => void; onClose: () => void }) {
  const utils = api.useUtils();
  const [text, setText] = useState("");
  const [status, setStatus] = useState<OpsCaseStatus>(one.status);
  const refresh = () => void utils.opsCase.invalidate();
  const addNote = api.opsCase.addNote.useMutation({
    onSuccess: () => {
      setText("");
      refresh();
    },
  });
  const makeDefect = api.opsCase.makeDefect.useMutation({ onSuccess: refresh });
  const confirm = api.opsCase.confirm.useMutation({
    onSuccess: () => {
      refresh();
      void utils.rooming.invalidate();
    },
  });
  const extraNight = one.requestType === "Extra night" && one.stayId;
  const tick = (side: "HOTEL" | "CLIENT", on: boolean) => {
    const other = side === "HOTEL" ? one.clientConfirmedAt : one.hotelConfirmedAt;
    if (on && other && extraNight && !window.confirm("Confirmed with both: the nights will be bought and sold to the client at the booking's rates — or at this request's cost and price, spread over the nights, if they are written. Go ahead?")) return;
    confirm.mutate({ id: one.id, side, confirmed: on });
  };
  const money = (cents: number | null) => (cents == null ? "—" : formatMoney(cents, one.currency ?? currency));
  const facts: [string, React.ReactNode][] = [
    ["Where", [one.property?.name, one.room].filter(Boolean).join(" · ") || "—"],
    ["Guests", one.guests.join(", ") || "—"],
    ["Client", one.client ?? "—"],
    [kind === "ISSUE" ? "Reported" : "Asked", `${when(one.reportedAt)}${one.channel ? ` · ${opsChannelLabels[one.channel]}` : ""}${one.reportedBy ? ` · from ${one.reportedBy}` : ""}`],
    ...(kind === "REQUEST" ? ([["Dates", range(one.fromDate, one.toDate) ?? "—"], ["Hotel charges us", money(one.costCents)], ["We charge the client", money(one.priceCents)]] as [string, React.ReactNode][]) : []),
    ["Urgency", opsUrgencyLabels[one.urgency]],
    ["Handled by", one.assignee?.name ?? "Nobody yet"],
    ["Logged by", one.createdBy ?? "—"],
  ];
  return (
    <Popup
      title={
        <>
          {one.requestType && <span className="text-brand-700">{one.requestType}: </span>}
          {one.title}
        </>
      }
      subtitle={<Chip style={opsStatusStyles[one.status]}>{opsStatusLabels[kind][one.status]}</Chip>}
      size="medium"
      onClose={onClose}
    >
      <div className="space-y-4 text-[13px]">
        {one.details && <p className="text-ink-800 whitespace-pre-wrap">{one.details}</p>}
        <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-ink-500 font-light">{label}</dt>
              <dd className="text-ink-900">{value}</dd>
            </div>
          ))}
        </dl>
        {kind === "REQUEST" && (
          // Confirmed with each side on its own (the team, 2026-12-16) — both ticked, it is done.
          <div className={`space-y-1 rounded-xl border px-3 py-2 ${isOpen(one.status) ? "border-[#e8952a] bg-[#fff6e8]" : "border-ink-200"}`}>
            {(
              [
                ["HOTEL", "Confirmed with the hotel", one.hotelConfirmedAt],
                ["CLIENT", "Confirmed with the client", one.clientConfirmedAt],
              ] as const
            ).map(([side, label, at]) => (
              <label key={side} className="flex items-center gap-2">
                <input type="checkbox" className="accent-brand-400 h-4 w-4" checked={Boolean(at)} disabled={confirm.isPending || !isOpen(one.status)} onChange={(e) => tick(side, e.target.checked)} />
                {label}
                {at && <span className="text-ink-500 text-[11px]">· {when(at)}</span>}
              </label>
            ))}
            <p className="text-ink-500 text-[11px] font-light">
              {extraNight ? "Both ticked: the nights are bought and sold to the client on their own, and the booking takes them." : "Both ticked: the request is done."}
            </p>
            <FormError message={friendlyError(confirm.error)} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onEdit}>
            Change
          </Button>
          {kind === "ISSUE" &&
            (one.defect ? (
              <a href={`/events/${eventId}/operations/defects`} className="text-brand-700 self-center text-[13px] hover:underline">
                It is a defect — see Defects →
              </a>
            ) : one.slotId ? (
              <Button variant="secondary" disabled={makeDefect.isPending} onClick={() => makeDefect.mutate({ id: one.id })}>
                Make it a defect
              </Button>
            ) : null)}
        </div>
        <FormError message={friendlyError(makeDefect.error)} />

        <div>
          <p className="text-ink-500 mb-1 text-[11px] font-medium tracking-wider uppercase">History</p>
          <ol className="border-ink-200 space-y-2 border-l pl-3">
            <li>
              <p className="text-ink-500 text-[11px]">
                {when(one.createdAt)} · {one.createdBy ?? "Someone"}
              </p>
              <p className="text-ink-800">Logged</p>
            </li>
            {one.notes.map((note) => (
              <li key={note.id}>
                <p className="text-ink-500 text-[11px]">
                  {when(note.at)} · {note.by ?? "Someone"}
                  {note.status && (
                    <>
                      {" "}
                      · <Chip style={opsStatusStyles[note.status]}>{opsStatusLabels[kind][note.status]}</Chip>
                    </>
                  )}
                </p>
                {note.text && <p className="text-ink-800 whitespace-pre-wrap">{note.text}</p>}
              </li>
            ))}
          </ol>
        </div>

        <form
          className="bg-ink-50/60 space-y-2 rounded-xl p-3"
          onSubmit={(e) => {
            e.preventDefault();
            addNote.mutate({ id: one.id, text, status });
          }}
        >
          <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === "ISSUE" ? "What was done or said — called the hotel, technician on the way…" : "Asked the hotel, confirmed for tonight…"} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-ink-600 flex items-center gap-2 text-[12px]">
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value as OpsCaseStatus)} className="border-ink-200 rounded-full border bg-white px-2 py-1 text-xs">
                {(Object.keys(opsStatusLabels[kind]) as OpsCaseStatus[]).map((value) => (
                  <option key={value} value={value}>
                    {opsStatusLabels[kind][value]}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" disabled={addNote.isPending || (!text.trim() && status === one.status)}>
              {addNote.isPending ? "Saving…" : "Add to the history"}
            </Button>
          </div>
          <FormError message={friendlyError(addNote.error)} />
        </form>
      </div>
    </Popup>
  );
}
