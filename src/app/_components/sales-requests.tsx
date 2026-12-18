"use client";

import { ClientServices } from "~/app/_components/client-services";
import { keepPreviousData } from "@tanstack/react-query";
import type { LostReason, SalesRequestStage, WaitingOn } from "generated/prisma";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { RequestGuestInfo } from "~/app/_components/guest-info";
import { RequestCostAnalysis } from "~/app/_components/cost-analysis";
import { RequestRoomingList } from "~/app/_components/rooming-list";
import { HistorySection } from "~/app/_components/activity-log";
import { Manager } from "~/app/_components/client-list";
import { contractHref, newContractHref } from "~/lib/finance";
import { periodProblem, RatePeriods, wholeStay, type RatePeriod } from "~/app/_components/rate-periods";
import { Combobox } from "~/app/_components/combobox";
import { Button, Field, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { NewClientPopup } from "~/app/_components/new-client-popup";
import { OfferPopup, RequestOffers } from "~/app/_components/offers";
import { QuotesReceived } from "~/app/_components/quotations";
import { RateCardEditor } from "~/app/_components/rate-card-editor";
import { TaskStatusBadge } from "~/app/_components/tasks";
import { contactOutcomeLabels, contactOutcomeStyle } from "~/lib/tasks";
import { RequestDetailsCard, RequestKind } from "~/app/_components/sales-details";
import { Card, EmptyState } from "~/app/_components/ui";
import { UpdateThread } from "~/app/_components/update-thread";
import { ClientEmails } from "~/app/_components/client-emails";
import { addDays, daysUntil, dayKey, nightsBetween, today } from "~/lib/dates";
import { formatDate, formatMoney, formatMomentInWords, formatRange } from "~/lib/format";
import {
  closedStages,
  contractingFields,
  earlierInterestFields,
  interestFields,
  isClosed,
  lostReasonHints,
  lostReasonLabels,
  openStages,
  salesStageHints,
  salesStageLabels,
  salesStageOrder,
  salesStageStyles,
  waitingOnHints,
  waitingOnLabels,
  waitingOnOrder,
  type ContractingKey,
  type InterestKey,
} from "~/lib/sales";
import { eventColours, type EventColour } from "~/lib/event-colours";
import { useRemembered } from "~/lib/remembered";
import { api, type RouterOutputs } from "~/trpc/react";
import { CURRENCIES } from "~/lib/currency";
import { RememberFilters } from "~/app/_components/remember-filters";

type Request = RouterOutputs["sales"]["list"][number];
type FullRequest = NonNullable<RouterOutputs["sales"]["byId"]>;


/** "2028-07-10" for a date box, or "" when there is none. */
const dayInput = (value: Date | null) => (value ? dayKey(value) : "");

export function StageBadge({ stage }: { stage: SalesRequestStage }) {
  return (
    <span
      title={salesStageHints[stage]}
      className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${salesStageStyles[stage]}`}
    >
      {salesStageLabels[stage]}
    </span>
  );
}

/** What an open request is waiting on (doc §4.11), beside its stage. */
export function WaitingBadge({ waitingOn, since }: { waitingOn: WaitingOn | null; since?: Date | null }) {
  if (!waitingOn) return null;
  return (
    <span title={waitingOnHints[waitingOn]} className="inline-block rounded-full bg-[#fff4e0] px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-[#8a5a00]">
      {waitingOnLabels[waitingOn]}
      {since ? ` · ${formatDate(since)}` : ""}
    </span>
  );
}

/** A request for more rooms or a change under an agreement the client already has (doc §4.11). */
export function AddendumBadge({ contractName }: { contractName?: string }) {
  return (
    <span title={contractName ? `Addendum to ${contractName}` : undefined} className="bg-ink-900 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-white">
      Addendum
    </span>
  );
}

/** "Today", "In 3 days", "4 days overdue" — how pressing a follow-up is. */
function FollowUp({ on, closed }: { on: Date | null; closed: boolean }) {
  if (!on) return <span className="text-ink-500">—</span>;
  const days = daysUntil(on);
  const due = !closed && days <= 0;
  const words = days === 0 ? "Today" : days > 0 ? `In ${days} day${days === 1 ? "" : "s"}` : `${-days} day${days === -1 ? "" : "s"} overdue`;
  return (
    <span className={`whitespace-nowrap ${due ? "font-medium text-[#c03654]" : ""}`}>
      {formatDate(on)}
      {!closed && <span className={`block text-xs font-light ${due ? "" : "text-ink-500"}`}>{words}</span>}
    </span>
  );
}

/** Days from registering the request until it closed, or until today while open. */
const daysOpen = (request: { createdAt: Date; closedOn: Date | null }) =>
  Math.max(0, daysUntil(request.closedOn ?? today(), request.createdAt));

// --- The list -----------------------------------------------------------------

/** Every sales request, open ones grouped by stage, with who to chase first (doc §4.11). */
export function SalesRequestList() {
  const events = api.event.list.useQuery();
  const people = api.user.list.useQuery();
  // Kept as set until reset (the team, 2026-11-12).
  const [show, setShow] = useRemembered<"open" | "closed" | "all">("sales:show", "open");
  const [eventId, setEventId] = useRemembered("sales:event", "");
  const [ownerId, setOwnerId] = useRemembered("sales:owner", "");
  const [dueOnly, setDueOnly] = useRemembered("sales:due", false);
  const [typed, setTyped] = useRemembered("sales:search", "");
  const filtered = show !== "open" || eventId || ownerId || dueOnly || typed;
  const reset = () => {
    setShow("open");
    setEventId("");
    setOwnerId("");
    setDueOnly(false);
    setTyped("");
  };
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed), 250);
    return () => clearTimeout(timer);
  }, [typed]);

  const requests = api.sales.list.useQuery(
    { show, eventId: eventId || undefined, ownerId: ownerId || undefined, dueOnly, q },
    { placeholderData: keepPreviousData },
  );
  const rows = requests.data ?? [];
  const due = rows.filter((request) => !isClosed(request.stage) && request.followUpOn && daysUntil(request.followUpOn) <= 0).length;
  const stages = show === "open" ? openStages : show === "closed" ? closedStages : salesStageOrder;
  // Each event its own colour (2026-11-11), from every event — not only those on screen — so it never shifts.
  const colours = eventColours((events.data ?? []).map((event) => event.id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-56 flex-1">
          <Input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search client, contact or need" aria-label="Search sales requests" />
        </div>
        <div className="w-32">
          <Select value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Which requests">
            <option value="open">Open</option>
            <option value="closed">Closed</option>
            <option value="all">All</option>
          </Select>
        </div>
        <div className="w-48">
          <Select value={eventId} onChange={(e) => setEventId(e.target.value)} aria-label="Event">
            <option value="">Every event</option>
            {(events.data ?? []).map((event) => (
              <option key={event.id} value={event.id}>
                {event.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-56">
          <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} aria-label="Account manager">
            <option value="">Every account manager</option>
            {(people.data ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.name ?? person.email}
              </option>
            ))}
          </Select>
        </div>
        <label className="flex items-center gap-2 text-[13px] font-light">
          <input type="checkbox" className="accent-brand-400 h-4 w-4" checked={dueOnly} onChange={(e) => setDueOnly(e.target.checked)} />
          Follow-up due
        </label>
        {filtered && (
          <button type="button" onClick={reset} className="text-brand-700 text-[13px] font-light hover:underline">
            Reset filters
          </button>
        )}
        <RememberFilters page="sales" />
      </div>

      {show !== "closed" && due > 0 && !dueOnly && (
        <p className="rounded-lg bg-[#fde8ec] px-3 py-2 text-[13px] font-light text-[#a3243d]">
          {due} request{due === 1 ? " is" : "s are"} due a follow-up today or overdue.{" "}
          <button type="button" onClick={() => setDueOnly(true)} className="font-medium hover:underline">
            Show only those
          </button>
        </p>
      )}

      {rows.length === 0 && !requests.isLoading ? (
        <EmptyState
          title={q || eventId || ownerId || dueOnly ? "No request matches" : show === "closed" ? "Nothing closed yet" : "No open sales requests"}
          description="Register a client's interest with + New sales request, as soon as they share it."
        />
      ) : (
        stages.map((stage) => {
          const inStage = rows.filter((request) => request.stage === stage);
          if (inStage.length === 0) return null;
          return <StageGroup key={stage} stage={stage} requests={inStage} colours={colours} />;
        })
      )}
    </div>
  );
}

/**
 * Delete a request that went nowhere (doc §4.11) — asked first, and refused
 * by the server, with the reason, when it has rooms in inventory or a contract.
 */
export function DeleteRequest({ request, subtle = false, onDeleted }: { request: { id: string; client: { name: string } }; subtle?: boolean; onDeleted?: () => void }) {
  const utils = api.useUtils();
  const remove = api.sales.remove.useMutation({
    onSuccess: () => {
      void utils.sales.invalidate();
      onDeleted?.();
    },
    onError: (error) => window.alert(friendlyError(error)),
  });
  return (
    <button
      type="button"
      disabled={remove.isPending}
      onClick={() =>
        window.confirm(`Delete ${request.client.name}'s sales request? Its sourcing task and contact tasks go too, unless done; the hotels stay on the properties board. This cannot be undone. A request that went somewhere is better closed as Lost or No reply.`) &&
        remove.mutate({ id: request.id })
      }
      className={
        subtle
          ? "text-ink-300 text-xs font-light group-hover:text-[#c03654] hover:underline"
          : "text-xs font-light text-[#c03654] hover:underline"
      }
    >
      {remove.isPending ? "Deleting…" : subtle ? "Delete" : "Delete this request"}
    </button>
  );
}

/**
 * Close a request from its row as Lost/Declined — Not interested (the owner,
 * 2026-11-20: most requests should not be deleted). It stays on record under
 * Closed and can be reopened from its page; Delete is kept on the page itself.
 */
function NotInterested({ request }: { request: { id: string; client: { name: string } } }) {
  const utils = api.useUtils();
  const setStage = api.sales.setStage.useMutation({
    onSuccess: () => void utils.sales.invalidate(),
    onError: (error) => window.alert(friendlyError(error)),
  });
  return (
    <button
      type="button"
      disabled={setStage.isPending}
      onClick={() =>
        window.confirm(`Close ${request.client.name}'s sales request as Not interested? It moves to Closed and can be reopened from its page.`) &&
        setStage.mutate({ id: request.id, stage: "LOST", lostReason: "NOT_INTERESTED" })
      }
      className="text-ink-300 text-xs font-light whitespace-nowrap group-hover:text-[#a3243d] hover:underline"
    >
      {setStage.isPending ? "Closing…" : "Not interested"}
    </button>
  );
}

/** The red count of client answers nobody has opened yet (doc §4.11). */
export function NewAnswers({ count }: { count: number }) {
  return (
    <span
      title={`The client answered a rate card — ${count === 1 ? "1 answer" : `${count} answers`} not opened yet`}
      className="ml-1 inline-flex items-center gap-1 rounded-full bg-[#e0234e] px-2 py-0.5 align-middle text-[11px] font-medium whitespace-nowrap text-white"
    >
      {count} new {count === 1 ? "answer" : "answers"}
    </span>
  );
}

/**
 * The account manager, changed right in the list — a request handed over
 * without opening it (2026-11-09). Written to the request's history like any change.
 */
function OwnerPicker({
  request,
  onChanged,
  compact = false,
}: {
  request: { id: string; client: { name: string }; owner: { id: string } | null };
  onChanged?: () => void;
  /** In the list: initials in a circle — "VB" — the dropdown opening on a click (the owner, 2026-11-10). */
  compact?: boolean;
}) {
  const utils = api.useUtils();
  const people = api.user.list.useQuery(undefined, { staleTime: 60_000 });
  const update = api.sales.update.useMutation({
    onSuccess: () => {
      void utils.sales.invalidate();
      onChanged?.();
    },
  });
  if (compact) {
    const owner = (people.data ?? []).find((person) => person.id === request.owner?.id);
    const name = owner?.name ?? owner?.email ?? null;
    return (
      <label
        title={name ? `${name} — click to hand it over` : "Nobody yet — click to give it to someone"}
        className={`relative inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[11px] font-semibold ${
          name ? "bg-brand-100 text-brand-800 hover:bg-brand-200" : "border-ink-300 text-ink-400 hover:border-brand-400 border border-dashed"
        } ${update.isPending ? "opacity-50" : ""}`}
      >
        {name ? initialsOf(name) : "+"}
        <select
          value={request.owner?.id ?? ""}
          disabled={update.isPending}
          onChange={(e) => update.mutate({ id: request.id, ownerId: e.target.value || null })}
          aria-label={`Account manager for ${request.client.name}`}
          className="absolute inset-0 cursor-pointer opacity-0"
        >
          <option value="">— Nobody yet</option>
          {(people.data ?? []).map((person) => (
            <option key={person.id} value={person.id}>
              {person.name ?? person.email}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <div className="min-w-36">
      <select
        value={request.owner?.id ?? ""}
        disabled={update.isPending}
        onChange={(e) => update.mutate({ id: request.id, ownerId: e.target.value || null })}
        aria-label={`Account manager for ${request.client.name}`}
        title="Hand the request to someone else"
        className="text-ink-900 hover:border-ink-200 w-full cursor-pointer rounded-md border border-transparent bg-transparent py-0.5 pr-6 pl-1 text-[13px] font-light focus:border-brand-300 focus:outline-none"
      >
        <option value="">— Nobody yet</option>
        {(people.data ?? []).map((person) => (
          <option key={person.id} value={person.id}>
            {person.name ?? person.email}
          </option>
        ))}
      </select>
      {update.error && <span className="block text-[11px] text-[#c03654]">{friendlyError(update.error)}</span>}
    </div>
  );
}

/**
 * The other account managers beside the main one (the owner, 2026-11-27): each
 * a chip that comes off with ×, and "+ Add another". They hear what the client
 * does, as the main one does, and find the request under their name.
 */
function CoOwners({ request, onChanged }: { request: { id: string; owner: { id: string } | null; coOwners: { id: string; name: string | null; email: string | null }[] }; onChanged?: () => void }) {
  const utils = api.useUtils();
  const people = api.user.list.useQuery(undefined, { staleTime: 60_000 });
  const save = api.sales.setCoOwners.useMutation({
    onSuccess: () => {
      void utils.sales.invalidate();
      onChanged?.();
    },
  });
  const ids = request.coOwners.map((one) => one.id);
  const free = (people.data ?? []).filter((person) => person.id !== request.owner?.id && !ids.includes(person.id));
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-1">
      {request.coOwners.map((one) => (
        <span key={one.id} className="bg-brand-50 text-brand-800 inline-flex items-center gap-1 rounded-full py-0.5 pr-1 pl-2.5 text-[12px]">
          {one.name ?? one.email}
          <button
            type="button"
            onClick={() => save.mutate({ id: request.id, userIds: ids.filter((id) => id !== one.id) })}
            disabled={save.isPending}
            aria-label={`Take ${one.name ?? one.email} off`}
            className="hover:text-brand-900 hover:bg-brand-100 rounded-full px-1 leading-none"
          >
            ×
          </button>
        </span>
      ))}
      {free.length > 0 && (
        <label className="text-brand-700 relative cursor-pointer text-[12px] hover:underline">
          + Add another
          <select
            value=""
            disabled={save.isPending}
            onChange={(e) => e.target.value && save.mutate({ id: request.id, userIds: [...ids, e.target.value] })}
            aria-label="Add another account manager"
            className="absolute inset-0 cursor-pointer opacity-0"
          >
            <option value="">Choose…</option>
            {free.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name ?? person.email}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

/** "VB" for Volki Bauer, "EC" for Elena Condini Mosna (first and last name), "A" for ami@welodge.net. */
function initialsOf(name: string) {
  const words = name.split("@")[0]!.split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]![0], words[words.length - 1]![0]] : [words[0]?.[0]];
  return letters.join("").toUpperCase();
}

function StageGroup({ stage, requests, colours }: { stage: SalesRequestStage; requests: Request[]; colours: Map<string, EventColour> }) {
  const th = "text-ink-500 border-ink-200/60 border-b px-3 py-2 text-[10px] font-medium tracking-wider whitespace-nowrap uppercase";
  const td = "border-ink-200/40 border-b px-3 py-2.5 align-top text-[13px] font-light";
  const router = useRouter();
  /*
   * Anywhere on a row opens the request (the owner, 2026-11-18: "having to
   * click on the name is hard") — except its own buttons and links, the
   * manager picker and Not interested, and anything in a popup they open, which is
   * not inside the row on the page. Text being selected is left alone, and a
   * Cmd/Ctrl-click opens it in a new tab, as on the name.
   */
  const openRow = (event: React.MouseEvent<HTMLTableRowElement>, id: string) => {
    const target = event.target as HTMLElement;
    if (!event.currentTarget.contains(target)) return;
    if (target.closest("a, button, input, select, textarea, label, [role=listbox], [role=option]")) return;
    if (window.getSelection()?.toString()) return;
    if (event.metaKey || event.ctrlKey) window.open(`/sales/${id}`, "_blank");
    else router.push(`/sales/${id}`);
  };
  return (
    <section>
      <h2 className="mb-2 flex items-center gap-2 text-[14px] font-medium">
        <StageBadge stage={stage} />
        <span className="text-ink-500 text-xs font-light">{requests.length}</span>
      </h2>
      <div className="border-ink-200/60 overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left">
          <thead className="bg-ink-50/60">
            <tr>
              <th className={th}>Client</th>
              <th className={th}>Event</th>
              <th className={th}>What they need</th>
              <th className={th}>Period</th>
              <th className={th}>Follow up</th>
              <th className={th} title="Account manager — click to hand it over">Manager</th>
              <th className={th}>
                <span className="sr-only">Not interested</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => {
              const colour = request.event ? colours.get(request.event.id) : undefined;
              return (
              <tr key={request.id} onClick={(event) => openRow(event, request.id)} className="group hover:bg-ink-50/40 cursor-pointer">
                <td className={`${td} min-w-44`} style={{ boxShadow: `inset 4px 0 0 ${colour?.stripe ?? "transparent"}` }}>
                  <Link href={`/sales/${request.id}`} className="text-ink-900 hover:text-brand-700 font-medium">
                    {request.client.name}
                  </Link>{" "}
                  {request.amendsContract && <AddendumBadge contractName={request.amendsContract.name} />}{" "}
                  {!request.detailedAt && !request.amendsContract && <RequestKind request={request} />}
                  <WaitingBadge waitingOn={request.waitingOn} />
                  {request.newAnswers > 0 && <NewAnswers count={request.newAnswers} />}
                  {request.contact && <span className="text-ink-500 block text-xs">{request.contact.name}</span>}
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  {request.event ? (
                    <span
                      className="inline-block rounded-full px-2.5 py-0.5 text-xs font-medium"
                      style={colour ? { backgroundColor: colour.background, color: colour.text } : undefined}
                    >
                      {request.event.name}
                    </span>
                  ) : (
                    "—"
                  )}
                </td>
                <td className={`${td} max-w-80`}>
                  <span className="line-clamp-2">{request.description ?? request.rooms ?? "—"}</span>
                </td>
                <td className={`${td} max-w-44`}>
                  {request.lines[0] ? (
                    <>
                      <span className="line-clamp-2">
                        {request.lines[0].checkIn && request.lines[0].checkOut ? formatRange(request.lines[0].checkIn, request.lines[0].checkOut) : "—"}
                      </span>
                      <span className="text-ink-500 block text-xs">
                        {request.lines[0].rooms} {request.lines[0].roomType ?? "rooms"}
                        {request.lines.length > 1 ? ` · +${request.lines.length - 1} more` : ""}
                      </span>
                    </>
                  ) : (
                    <span className="line-clamp-2">{request.period ?? "—"}</span>
                  )}
                </td>
                <td className={td}>
                  <FollowUp on={request.followUpOn} closed={isClosed(request.stage)} />
                  {request.nextStep && !isClosed(request.stage) && (
                    <span className="text-ink-500 line-clamp-1 block max-w-52 text-xs">{request.nextStep}</span>
                  )}
                </td>
                <td className={td}>
                  <span className="inline-flex items-center gap-1">
                    <OwnerPicker request={request} compact />
                    {request.coOwners.length > 0 && (
                      <span className="text-ink-500 text-[11px]" title={`Also: ${request.coOwners.map((one) => one.name ?? one.email).join(", ")}`}>
                        +{request.coOwners.length}
                      </span>
                    )}
                  </span>
                </td>
                <td className={`${td} text-right`}>
                  {!isClosed(request.stage) && <NotInterested request={request} />}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// --- Registering a new request --------------------------------------------------

/**
 * The initial-interest form (doc §4.11): who asked, for what, and when to
 * follow up — or, for a client who already has a contract with us, an
 * addendum to it: more rooms, or a change.
 */
export function NewSalesRequestForm({ me, clientId: presetClientId, addendumTo }: { me: string; clientId?: string; addendumTo?: string }) {
  const router = useRouter();
  const utils = api.useUtils();
  const clients = api.clients.list.useQuery();
  const events = api.event.list.useQuery();
  const people = api.user.list.useQuery();
  const [clientId, setClientId] = useState(presetClientId ?? "");
  const [addingClient, setAddingClient] = useState(false);
  const [contactId, setContactId] = useState("");
  const [eventId, setEventId] = useState("");
  const [ownerId, setOwnerId] = useState(me);
  const [followUpOn, setFollowUpOn] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [interest, setInterest] = useState<Record<InterestKey, string>>(
    Object.fromEntries(interestFields.map((field) => [field.key, ""])) as Record<InterestKey, string>,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const client = api.clients.byId.useQuery({ id: clientId }, { enabled: Boolean(clientId) });
  // What an addendum can add to: the client's own contracts with us (doc §4.11).
  const contracts = api.finance.contracts.useQuery({ clientId, party: "CLIENT" }, { enabled: Boolean(clientId) });
  const [amendsContractId, setAmendsContractId] = useState(addendumTo ?? "");
  const amends = (contracts.data ?? []).find((contract) => contract.id === amendsContractId);
  // An addendum is for its contract's event.
  useEffect(() => {
    if (amends) setEventId(amends.event.id);
  }, [amends]);

  const create = api.sales.create.useMutation({
    onSuccess: (request) => {
      void utils.sales.invalidate();
      void utils.clients.invalidate();
      router.push(`/sales/${request.id}`);
    },
  });

  const submit = () => {
    setProblem(null);
    if (!clientId) {
      setProblem("Choose the client, or add a new one.");
      return;
    }
    create.mutate({
      clientId,
      contactId: contactId || null,
      eventId: eventId || null,
      amendsContractId: amendsContractId || null,
      ownerId: ownerId || null,
      followUpOn,
      nextStep,
      ...interest,
    });
  };

  return (
    <div className="space-y-5">
      <Card>
        <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Who is asking</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <span className="text-ink-700 mb-1.5 block text-[13px] font-medium">Client</span>
            <Combobox
              value={clientId}
              onChange={(id) => {
                setClientId(id);
                setContactId("");
                setAmendsContractId("");
              }}
              placeholder="Choose a client"
              options={(clients.data ?? []).map((c) => ({ id: c.id, label: c.name, detail: c.shortName }))}
            />
            <button type="button" onClick={() => setAddingClient(true)} className="text-brand-700 mt-1 text-xs font-light hover:underline">
              + A client we have not dealt with yet
            </button>
            {addingClient && (
              <NewClientPopup
                accountManagerId={ownerId}
                onClose={() => setAddingClient(false)}
                onCreated={(created) => {
                  setClientId(created.id);
                  setContactId(created.contactId ?? "");
                  setAddingClient(false);
                }}
                onChooseExisting={(id) => {
                  setClientId(id);
                  setContactId("");
                  setAddingClient(false);
                }}
              />
            )}
          </div>
          <Field label="Contact">
            <Select value={contactId} onChange={(e) => setContactId(e.target.value)} disabled={!clientId}>
              <option value="">{clientId && (client.data?.contacts.length ?? 0) === 0 ? "No contacts recorded" : "Not chosen"}</option>
              {(client.data?.contacts ?? []).map((contact) => (
                <option key={contact.id} value={contact.id}>
                  {contact.name}
                  {contact.title ? ` — ${contact.title}` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Event" hint={amends ? "The event of the contract it adds to." : undefined}>
            <Select value={eventId} onChange={(e) => setEventId(e.target.value)} disabled={Boolean(amends)}>
              <option value="">Not one of our events</option>
              {(events.data ?? []).map((event) => (
                <option key={event.id} value={event.id}>
                  {event.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Account manager">
            <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
              <option value="">Nobody yet</option>
              {(people.data ?? []).map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name ?? person.email}
                </option>
              ))}
            </Select>
          </Field>
          {(contracts.data?.length ?? 0) > 0 && (
            <Field
              label="Is it an addendum?"
              hint="More rooms, or a change, under an agreement the client already has with us."
              className="sm:col-span-2 lg:col-span-4"
            >
              <Select value={amendsContractId} onChange={(e) => setAmendsContractId(e.target.value)}>
                <option value="">No — a new request of its own</option>
                {(contracts.data ?? []).map((contract) => (
                  <option key={contract.id} value={contract.id}>
                    Addendum to {contract.name}
                    {contract.signedOn ? ` (signed ${formatDate(contract.signedOn)})` : ""}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
      </Card>

      <Card>
        <h2 className="text-ink-900 mb-1 text-[15px] font-medium">{amends ? "What they want to add or change" : "What they asked for"}</h2>
        <p className="text-ink-500 mb-3 text-xs font-light">
          {amends
            ? "In their words — more rooms, other dates, a change to what was agreed. The rooms themselves are offered from the request once it is registered."
            : "As the client put it, however vague. It is an enquiry until the details are in — rooms, dates, budget, where to be — after a call, or from the client through a form you send them from the request."}
        </p>
        <Textarea
          rows={5}
          value={interest.description}
          onChange={(e) => setInterest((current) => ({ ...current, description: e.target.value }))}
          placeholder={interestFields[0].placeholder}
          aria-label="What they asked for"
        />
      </Card>

      <Card>
        <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Follow up</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Remind me on" hint="The account manager is reminded that morning.">
            <Input type="date" value={followUpOn} onChange={(e) => setFollowUpOn(e.target.value)} />
          </Field>
          <Field label="Next step" className="sm:col-span-2">
            <Input value={nextStep} onChange={(e) => setNextStep(e.target.value)} placeholder="Look for units near the Expo, then send a proposal" />
          </Field>
        </div>
      </Card>

      <div className="space-y-2">
        <FormError message={problem ?? (create.error ? friendlyError(create.error) : null)} />
        <div className="flex gap-2">
          {/* Stays busy until the request's page has opened, so it is not registered twice (2026-10-30). */}
          <Button type="button" onClick={submit} disabled={create.isPending || create.isSuccess}>
            {create.isPending ? "Registering…" : create.isSuccess ? "Opening the request…" : amends ? "Register the addendum" : "Register the enquiry"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => router.back()}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}

// --- A request's own page -------------------------------------------------------

function useSaved() {
  const router = useRouter();
  const utils = api.useUtils();
  return () => {
    void utils.sales.invalidate();
    void utils.audit.invalidate();
    router.refresh();
  };
}

function EditableCard({
  title,
  children,
  editor,
}: {
  title: string;
  children: React.ReactNode;
  editor: (done: () => void) => React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">{title}</h2>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className="text-brand-700 text-[13px] font-light hover:underline">
            Edit
          </button>
        )}
      </div>
      {editing ? editor(() => setEditing(false)) : children}
    </Card>
  );
}

function Row({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="text-ink-500 w-36 shrink-0">{label}</dt>
      <dd className="text-ink-900 min-w-0 break-words whitespace-pre-line">{value ?? "—"}</dd>
    </div>
  );
}

function SaveButtons({ pending, onCancel, error }: { pending: boolean; onCancel: () => void; error: string | null }) {
  return (
    <div className="mt-4 space-y-2">
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** A text section — the interest, or the contracting details — shown as text and edited as boxes. */
function TextSection<K extends InterestKey | ContractingKey>({
  request,
  title,
  fields,
  empty,
  extra,
}: {
  request: FullRequest;
  title: string;
  fields: readonly { key: K; label: string; placeholder?: string }[];
  empty: string;
  /** Shown under the fields, and while editing too. */
  extra?: React.ReactNode;
}) {
  const saved = useSaved();
  const save = api.sales.update.useMutation();
  const filled = fields.filter((field) => request[field.key]);
  return (
    <EditableCard
      title={title}
      editor={(done) => (
        <TextEditor
          fields={fields}
          initial={Object.fromEntries(fields.map((field) => [field.key, request[field.key] ?? ""])) as Record<K, string>}
          pending={save.isPending}
          error={save.error ? friendlyError(save.error) : null}
          onCancel={done}
          onSave={(values) =>
            save.mutate({ id: request.id, ...values }, { onSuccess: () => { saved(); done(); } })
          }
        />
      )}
    >
      {filled.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">{empty}</p>
      ) : fields.length === 1 ? (
        // One field: the card's title already says what it is.
        <p className="text-ink-900 text-sm font-light whitespace-pre-line">{request[fields[0]!.key]}</p>
      ) : (
        <dl className="space-y-2 text-sm font-light">
          {filled.map((field) => (
            <Row key={field.key} label={field.label} value={request[field.key]} />
          ))}
        </dl>
      )}
      {extra}
    </EditableCard>
  );
}

function TextEditor<K extends string>({
  fields,
  initial,
  pending,
  error,
  onCancel,
  onSave,
}: {
  fields: readonly { key: K; label: string; placeholder?: string }[];
  initial: Record<K, string>;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (values: Record<K, string>) => void;
}) {
  const [values, setValues] = useState(initial);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(values);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map((field) => (
          <Field key={field.key} label={field.label} className={initial[field.key].length > 120 || field.key === "description" ? "sm:col-span-2" : ""}>
            <Textarea
              rows={field.key === "description" ? 6 : 2}
              value={values[field.key]}
              onChange={(e) => setValues((current) => ({ ...current, [field.key]: e.target.value }))}
              placeholder={field.placeholder}
            />
          </Field>
        ))}
      </div>
      <SaveButtons pending={pending} onCancel={onCancel} error={error} />
    </form>
  );
}

/**
 * The private link for the client to fill in their own company details and
 * who signs (doc §4.11): made, copied and switched off here.
 */
function ContractingLink({ request }: { request: FullRequest }) {
  const saved = useSaved();
  const make = api.sales.makeContractingLink.useMutation({ onSuccess: saved });
  const off = api.sales.switchOffContractingLink.useMutation({ onSuccess: saved });
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const url = request.contractingToken ? `${origin}/contracting/${request.contractingToken}` : null;
  const error = make.error ?? off.error;

  return (
    <div className="border-ink-200/60 mt-4 border-t pt-4">
      <p className="text-ink-900 text-[13px] font-medium">Link for the client</p>
      {request.contractingSubmittedAt && (
        <p className="mt-1 text-xs font-light text-[#0a7a47]">
          The client sent their details {formatDate(request.contractingSubmittedAt)} — check them above.
        </p>
      )}
      {url ? (
        <>
          <p className="text-ink-500 mt-1 text-xs font-light">
            Send this to the client instead of the Word form. It asks only for their company details, who signs, and
            their contact persons — never our terms or notes — and what they send lands here.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="bg-ink-50 text-ink-700 max-w-full truncate rounded px-2 py-1 text-xs">{url}</code>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(url).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                });
              }}
              className="text-brand-700 text-xs font-medium hover:underline"
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            <a href={url} target="_blank" rel="noreferrer" className="text-brand-700 text-xs font-light hover:underline">
              Open ↗
            </a>
            <button
              type="button"
              disabled={off.isPending}
              onClick={() => off.mutate({ id: request.id })}
              className="text-xs font-light text-[#c03654] hover:underline"
            >
              Switch off
            </button>
          </div>
        </>
      ) : (
        <div className="mt-1">
          <p className="text-ink-500 text-xs font-light">
            A private web page where the client fills in their company details and who signs, instead of the Word form.
            No sign-in; anyone with the link can open it, so send it only to the client.
          </p>
          <button
            type="button"
            disabled={make.isPending}
            onClick={() => make.mutate({ id: request.id })}
            className="text-brand-700 mt-2 text-[13px] font-medium hover:underline"
          >
            {make.isPending ? "Making the link…" : request.contractingLinkMadeAt ? "Make a new link" : "Make a link"}
          </button>
        </div>
      )}
      {error && <FormError message={friendlyError(error)} />}
    </div>
  );
}

/**
 * Marking a request Signed needs the client's contract registered against it
 * (doc §4.11). With one already there, it is marked at once. Otherwise this
 * asks for it: one of the client's contracts for the event not yet tied to a
 * request, or a new one — registering it marks the request signed.
 */
function useSign(request: FullRequest, onSigned: () => void) {
  const [asking, setAsking] = useState(false);
  const utils = api.useUtils();
  const linked = api.finance.contracts.useQuery({ salesRequestId: request.id });
  const setStage = api.sales.setStage.useMutation({
    onSuccess: () => {
      // A contract may have been tied to the request on the way.
      void utils.finance.invalidate();
      setAsking(false);
      onSigned();
    },
  });
  const start = () => {
    setStage.reset();
    if ((linked.data ?? []).some((contract) => contract.party === "CLIENT")) setStage.mutate({ id: request.id, stage: "CONTRACTED" });
    else setAsking(true);
  };
  const panel = asking ? (
    <SignNeedsContract
      request={request}
      pending={setStage.isPending}
      error={setStage.error ? friendlyError(setStage.error) : null}
      onUse={(contractId) => setStage.mutate({ id: request.id, stage: "CONTRACTED", contractId })}
      onCancel={() => setAsking(false)}
    />
  ) : setStage.error ? (
    <FormError message={friendlyError(setStage.error)} />
  ) : null;
  return { start, panel };
}

function SignNeedsContract({
  request,
  pending,
  error,
  onUse,
  onCancel,
}: {
  request: FullRequest;
  pending: boolean;
  error: string | null;
  onUse: (contractId: string) => void;
  onCancel: () => void;
}) {
  const contracts = api.finance.contracts.useQuery({ eventId: request.event?.id, party: "CLIENT" }, { enabled: Boolean(request.event) });
  const free = (contracts.data ?? []).filter((contract) => contract.clientId === request.client.id && !contract.salesRequestId);
  return (
    <div className="border-brand-200 bg-brand-50/60 mt-3 rounded-lg border p-3 text-[13px] font-light">
      <p className="text-ink-900 font-medium">To mark it contracted, register the client&apos;s contract</p>
      {!request.event ? (
        <p className="text-ink-700 mt-1">Choose the event under Details first — a contract is for an event.</p>
      ) : (
        <>
          <p className="text-ink-700 mt-1">
            A contracted request needs {request.client.name}&apos;s contract for {request.event.name}, so its payments and cancellation
            terms are followed.
          </p>
          {free.length > 0 && (
            <div className="mt-3 space-y-1.5">
              <p className="text-ink-500 text-xs">Already registered for {request.event.name}, not tied to a request:</p>
              {free.map((contract) => (
                <button
                  key={contract.id}
                  type="button"
                  disabled={pending}
                  onClick={() => onUse(contract.id)}
                  className="border-ink-200 hover:border-brand-400 flex w-full items-center justify-between gap-3 rounded-lg border bg-white px-3 py-2 text-left"
                >
                  <span className="text-ink-900">{contract.name}</span>
                  <span className="text-brand-700 text-xs font-medium whitespace-nowrap">Sign under this one</span>
                </button>
              ))}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <Link
              href={newContractHref(request.event.id, `?request=${request.id}&sign=1`)}
              className="bg-brand-400 hover:bg-brand-500 rounded-full px-4 py-2 text-[13px] text-white"
            >
              Register the contract
            </Link>
            <button type="button" onClick={onCancel} className="text-ink-500 text-xs hover:underline">
              Cancel
            </button>
          </div>
        </>
      )}
      {error && <div className="mt-2"><FormError message={error} /></div>}
    </div>
  );
}

/** The way a request goes when it goes well (doc §4.11) — Blocked is a step some skip. */
const pipeline: SalesRequestStage[] = ["INITIAL_INTEREST", "SPECIFY", "PROPOSAL_SENT", "NEGOTIATION", "CONTRACTED"];
/** Why it ended without being contracted — chosen under Mark as…. */
const lostReasons: LostReason[] = ["NOT_INTERESTED", "DECLINED", "NO_REPLY", "RELEASED"];
const moveOnLabels: Partial<Record<SalesRequestStage, string>> = {
  SPECIFY: "Mark specify",
  PROPOSAL_SENT: "Mark proposal sent",
  NEGOTIATION: "Mark negotiation",
  CONTRACTED: "Mark contracted",
};

/**
 * Where a request stands (doc §4.11), as the steps of the pipeline — done,
 * current, still to come — each a click away, with the next one offered as a
 * button. Mark as… says what it is waiting on — the contract sent, approval,
 * pending — or that it was lost or declined (doc §4.11, 2026-10-30); a closed
 * one says so, with Reopen.
 */
function StagePicker({ request, children }: { request: FullRequest; children?: React.ReactNode }) {
  const saved = useSaved();
  const setStage = api.sales.setStage.useMutation({ onSuccess: saved });
  const setWaiting = api.sales.setWaiting.useMutation({ onSuccess: saved });
  const wait = (waitingOn: WaitingOn | null) => {
    setClosing(false);
    setWaiting.mutate({ id: request.id, waitingOn });
  };
  const sign = useSign(request, saved);
  const [closing, setClosing] = useState(false);
  const move = (stage: SalesRequestStage, lostReason?: LostReason) => {
    setClosing(false);
    if (stage === request.stage && stage !== "LOST") return;
    if (stage === "CONTRACTED") sign.start();
    else setStage.mutate({ id: request.id, stage, lostReason });
  };
  const closedOtherwise = request.stage === "LOST";
  const at = pipeline.indexOf(request.stage);
  // Specify → Proposal sent happens when a rate card's link is made; by hand only once one has been sent (doc §4.11).
  const nextSteps = at === 0 ? ["SPECIFY"] : at === 1 ? ["PROPOSAL_SENT"] : at === 2 ? ["NEGOTIATION", "CONTRACTED"] : at === 3 ? ["CONTRACTED"] : [];

  return (
    <Card>
      {closedOtherwise ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <StageBadge stage={request.stage} />
            <span className="text-ink-700 text-sm font-light">
              {request.lostReason ? `${lostReasonLabels[request.lostReason]} — ` : ""}closed{request.closedOn ? ` on ${formatDate(request.closedOn)}` : ""}.{" "}
              {request.lostReason ? lostReasonHints[request.lostReason] : ""}
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={setStage.isPending}
            onClick={() => move(request.proposalSentOn ? "PROPOSAL_SENT" : request.detailedAt ? "SPECIFY" : "INITIAL_INTEREST")}
          >
            Reopen
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <ol className="flex min-w-0 flex-1 items-start">
              {pipeline.map((stage, index) => {
                const done = index < at || request.stage === "CONTRACTED";
                const current = index === at;
                const last = index === pipeline.length - 1;
                return (
                  <li key={stage} className={`flex items-start ${last ? "" : "flex-1"}`}>
                    <button
                      type="button"
                      onClick={() => move(stage)}
                      disabled={setStage.isPending}
                      title={salesStageHints[stage]}
                      aria-current={current ? "step" : undefined}
                      className="group flex w-24 shrink-0 flex-col items-center gap-1.5 text-center"
                    >
                      <span
                        className={`flex h-8 w-8 items-center justify-center rounded-full border-2 text-[13px] font-semibold transition-colors ${
                          request.stage === "CONTRACTED"
                            ? "border-[#0a7a47] bg-[#0a7a47] text-white"
                            : current
                              ? "border-brand-400 bg-brand-400 text-white"
                              : done
                                ? "border-brand-400 bg-white text-brand-700"
                                : "border-ink-200 group-hover:border-brand-300 bg-white text-ink-400"
                        }`}
                      >
                        {done && !current ? "✓" : index + 1}
                      </span>
                      <span className={`text-[12px] leading-tight ${current ? "text-ink-900 font-medium" : done ? "text-ink-700" : "text-ink-400 group-hover:text-ink-700"}`}>
                        {salesStageLabels[stage]}
                      </span>
                    </button>
                    {!last && (
                      <span
                        aria-hidden
                        className={`mt-4 h-0.5 min-w-4 flex-1 rounded ${index < at || request.stage === "CONTRACTED" ? (request.stage === "CONTRACTED" ? "bg-[#0a7a47]" : "bg-brand-400") : "bg-ink-200"}`}
                      />
                    )}
                  </li>
                );
              })}
            </ol>

            <div className="flex flex-wrap items-center gap-2">
              {nextSteps.map((stage, index) => (
                <Button key={stage} type="button" variant={index === 0 ? "primary" : "secondary"} disabled={setStage.isPending} onClick={() => move(stage as SalesRequestStage)}>
                  {moveOnLabels[stage as SalesRequestStage]} {index === 0 ? "→" : ""}
                </Button>
              ))}
              {request.stage !== "CONTRACTED" && (
                <div className="relative">
                  <Button type="button" variant="ghost" onClick={() => setClosing(!closing)} aria-expanded={closing} disabled={setWaiting.isPending}>
                    Mark as… ▾
                  </Button>
                  {closing && (
                    <div className="border-ink-200 absolute right-0 z-20 mt-1 w-72 overflow-hidden rounded-xl border bg-white shadow-lg">
                      <span className="text-ink-500 block px-4 pt-2.5 pb-1 text-[11px] font-medium tracking-wider uppercase">Still open — waiting on</span>
                      {waitingOnOrder.map((waitingOn) => (
                        <button key={waitingOn} type="button" onClick={() => wait(waitingOn)} className="hover:bg-ink-50 block w-full px-4 py-2.5 text-left">
                          <span className="text-ink-900 block text-[13px] font-medium">
                            {waitingOnLabels[waitingOn]}
                            {request.waitingOn === waitingOn ? " ✓" : ""}
                          </span>
                          <span className="text-ink-500 block text-xs font-light">{waitingOnHints[waitingOn]}</span>
                        </button>
                      ))}
                      {request.waitingOn && (
                        <button type="button" onClick={() => wait(null)} className="hover:bg-ink-50 text-ink-700 block w-full px-4 py-2 text-left text-[13px]">
                          Not waiting any more — clear it
                        </button>
                      )}
                      <span className="text-ink-500 border-ink-200/70 block border-t px-4 pt-2.5 pb-1 text-[11px] font-medium tracking-wider uppercase">
                        Closed — Lost/Declined, why?
                      </span>
                      {lostReasons.map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          onClick={() => move("LOST", reason)}
                          className="hover:bg-ink-50 block w-full px-4 py-2.5 text-left"
                        >
                          <span className="text-ink-900 block text-[13px] font-medium">{lostReasonLabels[reason]}</span>
                          <span className="text-ink-500 block text-xs font-light">{lostReasonHints[reason]}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          <p className="text-ink-500 mt-3 flex flex-wrap items-center gap-2 text-xs font-light">
            {request.stage !== "CONTRACTED" && <WaitingBadge waitingOn={request.waitingOn} since={request.waitingSince} />}
            {request.stage === "CONTRACTED"
              ? `Contracted${request.closedOn ? ` on ${formatDate(request.closedOn)}` : ""}. Click a step to move it back.`
              : request.waitingOn
                ? waitingOnHints[request.waitingOn]
                : salesStageHints[request.stage]}
          </p>
        </>
      )}
      {sign.panel}
      {(setStage.error ?? setWaiting.error) && <FormError message={friendlyError(setStage.error ?? setWaiting.error)} />}
      {children}
    </Card>
  );
}

function FollowUpCard({ request }: { request: FullRequest }) {
  const saved = useSaved();
  const save = api.sales.update.useMutation();
  const closed = isClosed(request.stage);
  return (
    <EditableCard
      title="Follow up"
      editor={(done) => (
        <FollowUpEditor
          initial={{ followUpOn: dayInput(request.followUpOn), nextStep: request.nextStep ?? "" }}
          pending={save.isPending}
          error={save.error ? friendlyError(save.error) : null}
          onCancel={done}
          onSave={(values) => save.mutate({ id: request.id, ...values }, { onSuccess: () => { saved(); done(); } })}
        />
      )}
    >
      <dl className="space-y-2 text-sm font-light">
        <Row label="Follow up on" value={request.followUpOn ? <FollowUp on={request.followUpOn} closed={closed} /> : null} />
        <Row label="Next step" value={request.nextStep} />
      </dl>
    </EditableCard>
  );
}

function FollowUpEditor({
  initial,
  pending,
  error,
  onCancel,
  onSave,
}: {
  initial: { followUpOn: string; nextStep: string };
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (values: { followUpOn: string; nextStep: string }) => void;
}) {
  const [values, setValues] = useState(initial);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(values);
      }}
      className="space-y-3"
    >
      <Field label="Follow up on">
        <Input type="date" value={values.followUpOn} onChange={(e) => setValues({ ...values, followUpOn: e.target.value })} />
      </Field>
      <Field label="Next step">
        <Textarea rows={2} value={values.nextStep} onChange={(e) => setValues({ ...values, nextStep: e.target.value })} placeholder="Call to see if they have decided" />
      </Field>
      <SaveButtons pending={pending} onCancel={onCancel} error={error} />
    </form>
  );
}

function DetailsCard({ request }: { request: FullRequest }) {
  const saved = useSaved();
  const save = api.sales.update.useMutation();
  const events = api.event.list.useQuery();
  const people = api.user.list.useQuery();
  return (
    <EditableCard
      title="Details"
      editor={(done) => (
        <DetailsEditor
          request={request}
          events={events.data ?? []}
          people={people.data ?? []}
          pending={save.isPending}
          error={save.error ? friendlyError(save.error) : null}
          onCancel={done}
          onSave={(values) => save.mutate({ id: request.id, ...values }, { onSuccess: () => { saved(); done(); } })}
        />
      )}
    >
      <dl className="space-y-2 text-sm font-light">
        <Row
          label="Client"
          value={
            <Link href={`/clients/${request.client.id}`} className="text-brand-700 hover:underline">
              {request.client.name}
            </Link>
          }
        />
        <Row label="Contact" value={request.contact ? [request.contact.name, request.contact.title].filter(Boolean).join(", ") : null} />
        <Row label="Event" value={request.event?.name} />
        <Row label="Account manager" value={request.owner ? <Manager person={request.owner} /> : null} />
        <Row label="Registered" value={formatDate(request.createdAt)} />
        <Row label="Proposal sent on" value={request.proposalSentOn ? formatDate(request.proposalSentOn) : null} />
        <Row label="Deadline" value={request.blockedUntil ? formatDate(request.blockedUntil) : null} />
        <Row label="Value" value={request.valueCents !== null && request.valueCurrency ? formatMoney(request.valueCents, request.valueCurrency) : null} />
        {request.closedOn && <Row label="Closed on" value={formatDate(request.closedOn)} />}
        <Row label="Days open" value={String(daysOpen(request))} />
      </dl>
    </EditableCard>
  );
}

function DetailsEditor({
  request,
  events,
  people,
  pending,
  error,
  onCancel,
  onSave,
}: {
  request: FullRequest;
  events: { id: string; name: string }[];
  people: { id: string; name: string | null; email: string | null }[];
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (values: {
    contactId: string | null;
    eventId: string | null;
    ownerId: string | null;
    proposalSentOn: string;
    blockedUntil: string;
    valueCents: number | null;
    valueCurrency: string | null;
  }) => void;
}) {
  const [values, setValues] = useState({
    contactId: request.contact?.id ?? "",
    eventId: request.event?.id ?? "",
    ownerId: request.owner?.id ?? "",
    proposalSentOn: dayInput(request.proposalSentOn),
    blockedUntil: dayInput(request.blockedUntil),
    value: request.valueCents !== null ? (request.valueCents / 100).toFixed(2) : "",
    valueCurrency: request.valueCurrency ?? "EUR",
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof typeof values) => (value: string) => setValues((current) => ({ ...current, [key]: value }));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const amount = values.value.trim() ? Number(values.value.replace(/[’',\s]/g, "")) : null;
        if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
          setProblem("The value should be a number, like 250000.");
          return;
        }
        onSave({
          contactId: values.contactId || null,
          eventId: values.eventId || null,
          ownerId: values.ownerId || null,
          proposalSentOn: values.proposalSentOn,
          blockedUntil: values.blockedUntil,
          valueCents: amount === null ? null : Math.round(amount * 100),
          valueCurrency: amount === null ? null : values.valueCurrency,
        });
      }}
      className="space-y-3"
    >
      <Field label="Contact">
        <Select value={values.contactId} onChange={(e) => set("contactId")(e.target.value)}>
          <option value="">Not chosen</option>
          {request.client.contacts.map((contact) => (
            <option key={contact.id} value={contact.id}>
              {contact.name}
              {contact.title ? ` — ${contact.title}` : ""}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Event">
        <Select value={values.eventId} onChange={(e) => set("eventId")(e.target.value)}>
          <option value="">Not one of our events</option>
          {events.map((event) => (
            <option key={event.id} value={event.id}>
              {event.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Account manager">
        <Select value={values.ownerId} onChange={(e) => set("ownerId")(e.target.value)}>
          <option value="">Nobody yet</option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name ?? person.email}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Proposal sent on">
          <Input type="date" value={values.proposalSentOn} onChange={(e) => set("proposalSentOn")(e.target.value)} />
        </Field>
        <Field label="Deadline">
          <Input type="date" value={values.blockedUntil} onChange={(e) => set("blockedUntil")(e.target.value)} />
        </Field>
      </div>
      <Field label="Value" hint="What the request is worth to us if it is signed.">
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <Input value={values.value} onChange={(e) => set("value")(e.target.value)} inputMode="decimal" placeholder="250000" aria-label="Value" />
          </div>
          <div className="w-24 shrink-0">
            <Select value={values.valueCurrency} onChange={(e) => set("valueCurrency")(e.target.value)} aria-label="Currency">
              {CURRENCIES.map((currency) => (
                <option key={currency}>{currency}</option>
              ))}
            </Select>
          </div>
        </div>
      </Field>
      <SaveButtons pending={pending} onCancel={onCancel} error={problem ?? error} />
    </form>
  );
}

export function SalesRequestView({ request }: { request: FullRequest }) {
  const router = useRouter();
  // Once their needs are in, the first enquiry is history: it goes to the foot (doc §4.11, 2026-10-14).
  const detailed = Boolean(request.detailedAt);
  const firstAsk = (
    <TextSection
      request={request}
      title={detailed ? "Their first enquiry" : "What they asked for"}
      fields={interestFields.filter((field) => field.key === "description")}
      empty="Nothing recorded yet — Edit to add what the client asked for, in their words."
    />
  );
  const [tab, goTo] = useTab();
  const updates = api.update.list.useQuery({ salesRequestId: request.id });
  const offers = api.offer.forRequest.useQuery({ salesRequestId: request.id });
  const answers = api.rateCard.answersForRequest.useQuery({ salesRequestId: request.id });
  const newAnswers = (answers.data ?? []).filter((answer) => answer.isNew).length;

  return (
    <div className="space-y-5">
      <AddendumBanner request={request} />
      {/* The header: where it stands, and the facts most looked at (doc §4.11, 2026-11-10). */}
      <StagePicker request={request}>
        <RequestFacts request={request} />
      </StagePicker>

      <nav className="border-ink-200/70 flex gap-1 overflow-x-auto border-b" aria-label="Sales request">
        {requestTabs.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            onClick={() => goTo(key)}
            aria-current={tab === key ? "page" : undefined}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-[13px] whitespace-nowrap transition-colors ${
              tab === key ? "border-brand-400 text-ink-900 font-medium" : "text-ink-500 hover:text-ink-900 border-transparent"
            }`}
          >
            {label}
            {key === "updates" && (updates.data?.length ?? 0) > 0 && <span className="text-ink-500 ml-1 font-light">({updates.data!.length})</span>}
            {key === "offer" && newAnswers > 0 && <span className="ml-1.5 rounded-full bg-[#c03654] px-1.5 text-[10px] font-medium text-white">{newAnswers} new</span>}
          </button>
        ))}
      </nav>

      {tab === "overview" && (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            {!detailed && firstAsk}
            <RequestDetailsCard request={request} />
            {earlierInterestFields.some((field) => request[field.key]) && (
              <TextSection request={request} title="More detail" fields={earlierInterestFields} empty="" />
            )}
            {detailed && firstAsk}
          </div>
          <div className="space-y-5">
            <NextStep request={request} hasOffer={(offers.data?.length ?? 0) > 0} hasAnswer={(answers.data?.length ?? 0) > 0} goTo={goTo} />
            <FollowUpCard request={request} />
            <DetailsCard request={request} />
            <p className="px-1">
              <DeleteRequest request={request} onDeleted={() => router.push("/sales")} />
            </p>
          </div>
        </div>
      )}

      {tab === "emails" && (
        // Every email the team has with the client's contacts, from their connected Gmail (doc §4.10, 2026-11-10).
        <Card>
          <ClientEmails salesRequestId={request.id} />
        </Card>
      )}

      {tab === "updates" && (
        // The team's running notes as the request goes — a meeting, a call, feedback (doc §2.6, 2026-11-10).
        <Card>
          <p className="text-ink-500 mb-3 text-xs font-light">
            Notes as the request goes — a meeting, a call, feedback. They show on {request.client.name}&rsquo;s page too.
          </p>
          <UpdateThread salesRequestId={request.id} />
        </Card>
      )}

      {tab === "offer" && (
        <div className="space-y-5">
          {/* The offer first once there is one — it is what the request is about now (doc §4.11, 2026-10-14). */}
          <RequestOffers salesRequestId={request.id} />
          <NoOfferYet request={request} />
          <ClientAnswer request={request} />
          {/* Side by side, two to a row — a card with nothing to show takes no place. */}
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <ContractCard request={request} />
            <RequestRateCards salesRequestId={request.id} />
            <RoomsCard request={request} />
          </div>
        </div>
      )}

      {/* What the booking comes to, agreement by agreement, and its saved versions (doc §4.14). */}
      {tab === "cost" && <RequestCostAnalysis salesRequestId={request.id} />}
      {tab === "services" && <ClientServices salesRequestId={request.id} />}

      {tab === "contracting" && (
        <TextSection
          request={request}
          title="Contracting details"
          fields={contractingFields}
          empty="None yet. These are what the lawyers need to draw up the contract — the client's legal name, address, VAT and registration numbers, and who signs."
          extra={
            <>
              <ContractingLink request={request} />
              <Link href={`/sales/${request.id}/lawyers`} className="text-brand-700 mt-3 inline-block text-[13px] font-medium hover:underline">
                Summary for the lawyers →
              </Link>
            </>
          }
        />
      )}

      {tab === "tasks" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <RequestTasks request={request} />
          <QuotesReceived salesRequestId={request.id} />
        </div>
      )}

      {/* Operations (doc §6.8): the client's property information page. */}
      {tab === "guest" && <RequestGuestInfo salesRequestId={request.id} />}
      {/* Operations (doc §6.9): who sleeps where. */}
      {tab === "rooming" && <RequestRoomingList salesRequestId={request.id} />}

      {tab === "history" && <HistorySection entity="SalesRequest" entityId={request.id} className="" startOpen />}
    </div>
  );
}

/** The request page's tabs (doc §4.11, 2026-11-10), in the order a request is worked. */
const requestTabs = [
  { key: "overview", label: "Overview" },
  { key: "updates", label: "Updates" },
  { key: "emails", label: "Emails" },
  { key: "offer", label: "Offer & contract" },
  { key: "cost", label: "Cost analysis" },
  // Transfers, a meeting room, catering… besides the rooms (doc §4.15, 2026-12-10).
  { key: "services", label: "Services" },
  { key: "contracting", label: "Contracting details" },
  { key: "tasks", label: "Tasks & quotes" },
  { key: "guest", label: "Guest information" },
  { key: "rooming", label: "Rooming list" },
  { key: "history", label: "History" },
] as const;
type RequestTab = (typeof requestTabs)[number]["key"];

/** The open tab, kept in the address (#updates) so a link or a reload opens the same one. */
function useTab(): [RequestTab, (tab: RequestTab) => void] {
  const [tab, setTab] = useState<RequestTab>("overview");
  useEffect(() => {
    const read = () => {
      const fromHash = window.location.hash.slice(1);
      setTab(requestTabs.some((t) => t.key === fromHash) ? (fromHash as RequestTab) : "overview");
    };
    read();
    // A link to another tab of the same request (#offer) switches to it.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const goTo = (next: RequestTab) => {
    setTab(next);
    window.history.replaceState(null, "", next === "overview" ? window.location.pathname + window.location.search : `#${next}`);
  };
  return [tab, goTo];
}

/** The facts most looked at, under the stage: who manages it (changed right here), follow-up, value, contact. */
function RequestFacts({ request }: { request: FullRequest }) {
  const saved = useSaved();
  const label = "text-ink-500 text-[11px] font-medium tracking-wider uppercase";
  return (
    <dl className="border-ink-200/60 mt-4 grid gap-x-6 gap-y-3 border-t pt-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <dt className={label}>{request.coOwners.length ? "Account managers" : "Account manager"}</dt>
        <dd className="-ml-1">
          <OwnerPicker request={request} onChanged={saved} />
          <CoOwners request={request} onChanged={saved} />
        </dd>
      </div>
      <div>
        <dt className={label}>Follow up</dt>
        <dd className="text-ink-900 font-light">
          {request.followUpOn ? <FollowUp on={request.followUpOn} closed={isClosed(request.stage)} /> : "—"}
          {request.nextStep && <span className="text-ink-500 block truncate text-xs">{request.nextStep}</span>}
        </dd>
      </div>
      <div>
        <dt className={label}>Value</dt>
        <dd className="text-ink-900 font-light">{request.valueCents !== null && request.valueCurrency ? formatMoney(request.valueCents, request.valueCurrency) : "—"}</dd>
      </div>
      <div>
        <dt className={label}>Contact</dt>
        <dd className="text-ink-900 min-w-0 font-light">
          {request.contact ? (
            <>
              <span className="block truncate">{request.contact.name}</span>
              {request.contact.email && (
                <a href={`mailto:${request.contact.email}`} className="text-brand-700 block truncate text-xs hover:underline">
                  {request.contact.email}
                </a>
              )}
            </>
          ) : (
            "—"
          )}
        </dd>
      </div>
    </dl>
  );
}

/** What to do next, from where the request stands — one pointer, with the button to do it. */
function NextStep({ request, hasOffer, hasAnswer, goTo }: { request: FullRequest; hasOffer: boolean; hasAnswer: boolean; goTo: (tab: RequestTab) => void }) {
  if (isClosed(request.stage)) return null;
  const next = !request.detailedAt
    ? { text: "Get the details — fill them in after a call, or email the client the form to tell us their needs.", button: null }
    : hasOffer
      ? { text: "The offer is out — draw up the agreement, send it, and register it signed.", button: { label: "Open the offer →", tab: "offer" as const } }
      : hasAnswer
        ? { text: "The client has answered the rate card — make them an offer.", button: { label: "See their answer →", tab: "offer" as const } }
        : { text: "When the client is ready to go ahead, make them an offer — it requests the rooms for them; sending the agreement blocks them.", button: { label: "Make an offer →", tab: "offer" as const } };
  return (
    <div className="border-brand-200 bg-brand-50/60 rounded-2xl border px-5 py-4">
      <p className="text-brand-800 text-[11px] font-medium tracking-wider uppercase">Next</p>
      <p className="text-ink-900 mt-1 text-sm">{next.text}</p>
      {next.button && (
        <button type="button" onClick={() => goTo(next.button.tab)} className="text-brand-700 mt-2 text-[13px] font-medium hover:underline">
          {next.button.label}
        </button>
      )}
    </div>
  );
}

/**
 * Whether the request is an addendum (doc §4.11, 2026-10-30): if it is, which
 * contract it adds to, said first; if it is not but the client has a
 * contract with us for the event, a quiet offer to make it one — a request
 * registered before addenda were in, say.
 */
function AddendumBanner({ request }: { request: FullRequest }) {
  const saved = useSaved();
  const save = api.sales.update.useMutation({ onSuccess: saved });
  const contracts = api.finance.contracts.useQuery({ clientId: request.client.id, party: "CLIENT" });
  // What it could add to: the client's contracts for the request's event (any, with no event yet), never its own.
  const candidates = (contracts.data ?? []).filter(
    (contract) => contract.salesRequest?.id !== request.id && (!request.event || contract.event.id === request.event.id),
  );
  const [choosing, setChoosing] = useState(false);
  const [chosen, setChosen] = useState("");
  const error = save.error ? <FormError message={friendlyError(save.error)} /> : null;

  if (request.amendsContract) {
    const contract = (contracts.data ?? []).find((c) => c.id === request.amendsContract!.id);
    return (
      <div className="bg-ink-900 flex flex-wrap items-center justify-between gap-3 rounded-2xl px-6 py-4 text-white">
        <div className="text-sm font-light">
          <span className="mr-2 font-semibold">Addendum</span>
          to{" "}
          {contract ? (
            <Link href={contractHref(contract.event.id, contract.id)} className="font-medium underline">
              {request.amendsContract.name}
            </Link>
          ) : (
            <span className="font-medium">{request.amendsContract.name}</span>
          )}
          {request.amendsContract.signedOn ? `, signed ${formatDate(request.amendsContract.signedOn)}` : ", not signed yet"}.
          <span className="block text-xs text-white/70">
            More rooms or a change under that agreement. Make the offer below; once the client signs the addendum it is a contract of its own, named as this
            addendum.
          </span>
        </div>
        <button type="button" onClick={() => save.mutate({ id: request.id, amendsContractId: null })} disabled={save.isPending} className="text-xs text-white/70 hover:underline">
          Not an addendum
        </button>
        {error}
      </div>
    );
  }
  if (!candidates.length || isClosed(request.stage)) return null;
  return (
    <div className="text-ink-700 flex flex-wrap items-center gap-2 px-1 text-[13px] font-light">
      {choosing ? (
        <>
          <span>Addendum to</span>
          <div className="w-80">
            <Select value={chosen} onChange={(e) => setChosen(e.target.value)} aria-label="The contract it adds to">
              <option value="">Choose the contract</option>
              {candidates.map((contract) => (
                <option key={contract.id} value={contract.id}>
                  {contract.name}
                  {contract.signedOn ? ` (signed ${formatDate(contract.signedOn)})` : ""}
                </option>
              ))}
            </Select>
          </div>
          <Button type="button" disabled={!chosen || save.isPending} onClick={() => save.mutate({ id: request.id, amendsContractId: chosen }, { onSuccess: () => setChoosing(false) })}>
            Save
          </Button>
          <button type="button" onClick={() => setChoosing(false)} className="text-ink-500 hover:underline">
            Cancel
          </button>
        </>
      ) : (
        <>
          <span>
            {request.client.name} already has {candidates.length === 1 ? "a contract" : `${candidates.length} contracts`} with us
            {request.event ? ` for ${request.event.name}` : ""}.
          </span>
          <button
            type="button"
            onClick={() => {
              setChosen(candidates.length === 1 ? candidates[0]!.id : "");
              setChoosing(true);
            }}
            className="text-brand-700 font-medium hover:underline"
          >
            Is this an addendum to it?
          </button>
        </>
      )}
      {error}
    </div>
  );
}

/**
 * The way to a sale, shown before there is an offer (doc §4.11, 2026-10-30):
 * the offer requests the rooms; the agreement — or addendum — is drawn up and
 * marked sent, and registered signed, which sells them. Before this it appeared only once
 * the client had answered a rate card, so a request without one had no way on.
 */
function NoOfferYet({ request }: { request: FullRequest }) {
  const offers = api.offer.forRequest.useQuery({ salesRequestId: request.id });
  const answers = api.rateCard.answersForRequest.useQuery({ salesRequestId: request.id });
  const [making, setMaking] = useState(false);
  // An answer on a rate card has its own Make an offer; a closed request is not offered anything.
  if (!offers.data || offers.data.length > 0 || !answers.data || answers.data.length > 0 || isClosed(request.stage)) return null;
  const what = request.amendsContract ? "addendum" : "agreement";
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h2 className="text-ink-900 text-[15px] font-medium">{request.amendsContract ? "The addendum" : "The contract"}</h2>
          <p className="text-ink-500 mt-1 text-[13px] font-light">
            No offer yet. When the client is ready to go ahead, make them an offer — the rooms, the rates and the terms. It requests the rooms for them; share it with them as a link or PDF; once they agree, draw up
            the {what} and mark it sent (and Mark as… <em>Contract sent</em>), and register it signed, which sells the rooms and makes the contract. The rooms are not blocked — first come, first served — unless you block them from the offer.
          </p>
        </div>
        {request.event ? (
          <Button type="button" onClick={() => setMaking(true)}>
            Make an offer →
          </Button>
        ) : (
          <span className="text-ink-500 text-xs font-light">Choose the event under Details first — an offer is for an event.</span>
        )}
      </div>
      {making && <OfferPopup salesRequestId={request.id} responseId={null} onClose={() => setMaking(false)} />}
    </Card>
  );
}

/**
 * What the client answered on our rate cards (doc §4.11) — the most important
 * thing on a request once it comes, so it sits at the top: what they are
 * interested in, room by room and period by period, with what it comes to;
 * a change of dates; their note. Earlier answers fold away underneath.
 * Seeing it here counts as reading it.
 */
function ClientAnswer({ request }: { request: FullRequest }) {
  const utils = api.useUtils();
  const answers = api.rateCard.answersForRequest.useQuery({ salesRequestId: request.id });
  // With an offer out, the answer it came from steps back: the offer has the highlight.
  const offers = api.offer.forRequest.useQuery({ salesRequestId: request.id });
  const offered = (offers.data ?? []).some((offer) => offer.status !== "WITHDRAWN");
  const [open, setOpen] = useState<string | null>(null);
  const [offering, setOffering] = useState<string | null>(null);
  const [earlier, setEarlier] = useState(false);
  const markSeen = api.rateCard.markRequestSeen.useMutation({
    onSuccess: () => {
      void utils.rateCard.newAnswers.invalidate();
      void utils.rateCard.forRequest.invalidate();
      void utils.sales.list.invalidate();
    },
  });
  // New when the page opened — still marked New for this visit once read.
  const [fresh, setFresh] = useState<string[]>([]);
  const newIds = (answers.data ?? []).filter((answer) => answer.isNew).map((answer) => answer.id);
  useEffect(() => {
    if (newIds.length && markSeen.isIdle) {
      setFresh(newIds);
      markSeen.mutate({ salesRequestId: request.id });
    }
  }, [newIds, markSeen, request.id]);

  const list = answers.data ?? [];
  if (list.length === 0) return null;
  const [latest, ...older] = list;

  return (
    <section
      className={`overflow-hidden rounded-2xl bg-white ${offered ? "shadow-[0_1px_3px_rgba(0,0,0,0.06)]" : "border-brand-300 border-2 shadow-[0_2px_10px_rgba(115,72,214,0.10)]"}`}
    >
      <div className={`flex flex-wrap items-center justify-between gap-3 px-6 py-4 ${offered ? "" : "bg-brand-50"}`}>
        <div>
          <h2 className="text-ink-900 flex items-center gap-2 text-lg font-semibold">
            {request.client.name} answered the rate card
            {(latest!.isNew || fresh.includes(latest!.id)) && <span className="rounded-full bg-[#e0234e] px-2 py-0.5 text-[11px] font-medium text-white">New</span>}
          </h2>
          <p className="text-ink-500 text-[13px] font-light">
            {formatMomentInWords(latest!.at)}
            {latest!.name || latest!.email ? ` · ${[latest!.name, latest!.email].filter(Boolean).join(" · ")}` : ""} · on {latest!.card.name.split(" — ")[0]}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setOpen(latest!.card.id)} className="border-brand-300 text-brand-700 rounded-full border px-4 py-2 text-[13px] font-medium hover:bg-white">
            Open the rate card
          </button>
          {latest!.items.length > 0 && !offered && (
            <button type="button" onClick={() => setOffering(latest!.id)} className="bg-brand-400 hover:bg-brand-500 rounded-full px-4 py-2 text-[13px] font-medium text-white">
              Make an offer →
            </button>
          )}
        </div>
      </div>
      <div className="px-6 py-5">
        <AnswerBody answer={latest!} />
        {older.length > 0 && (
          <div className="border-ink-200/60 mt-5 border-t pt-3">
            <button type="button" onClick={() => setEarlier(!earlier)} className="text-brand-700 text-[13px] font-medium hover:underline">
              {earlier ? "Hide earlier answers" : `Earlier answers (${older.length})`}
            </button>
            {earlier && (
              <ul className="mt-3 space-y-4">
                {older.map((answer) => (
                  <li key={answer.id} className="bg-ink-50/60 rounded-xl px-4 py-3">
                    <p className="text-ink-500 mb-2 text-xs font-light">
                      {formatMomentInWords(answer.at)}
                      {answer.name ? ` · ${answer.name}` : ""} · on {answer.card.name.split(" — ")[0]}
                    </p>
                    <AnswerBody answer={answer} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      {offering && <OfferPopup salesRequestId={request.id} responseId={offering} onClose={() => setOffering(null)} />}
      {open && (
        <RateCardEditor
          id={open}
          onClose={() => {
            setOpen(null);
            void answers.refetch();
          }}
        />
      )}
    </section>
  );
}

function AnswerBody({ answer }: { answer: RouterOutputs["rateCard"]["answersForRequest"][number] }) {
  const currency = answer.card.currency;
  const total = answer.items.reduce(
    (sum, item) => sum + (item.sellingCents !== null && item.checkIn && item.checkOut ? item.sellingCents * item.rooms * nightsBetween(item.checkIn, item.checkOut) : 0),
    0,
  );
  return (
    <div className="space-y-3">
      {answer.datesChanged && (
        <p className="rounded-xl border border-[#f5c98a] bg-[#fff4e0] px-4 py-3 text-[14px] text-[#8a5a00]">
          <span className="font-semibold">Their dates have changed</span>
          {answer.newCheckIn && answer.newCheckOut ? (
            <>
              {" "}
              — now <span className="font-semibold">{formatRange(answer.newCheckIn, answer.newCheckOut)}</span> ({nightsBetween(answer.newCheckIn, answer.newCheckOut)} nights)
            </>
          ) : null}
          {answer.datesNote ? <span className="block text-[13px] font-light">“{answer.datesNote}”</span> : null}
        </p>
      )}
      {answer.items.length > 0 && (
        <div className="overflow-x-auto">
          <p className="text-ink-500 mb-1 text-[11px] font-medium tracking-wider uppercase">Interested in</p>
          <table className="w-full text-left text-[14px]">
            <thead>
              <tr className="text-ink-500 border-ink-200/60 border-b text-[10px] tracking-wider uppercase">
                <th className="py-1.5 font-medium">Property</th>
                <th className="py-1.5 font-medium">Room</th>
                <th className="py-1.5 text-right font-medium">Rooms</th>
                <th className="py-1.5 pl-4 font-medium">Dates</th>
                <th className="py-1.5 text-right font-medium">Per night</th>
                <th className="py-1.5 text-right font-medium">Comes to</th>
              </tr>
            </thead>
            <tbody>
              {answer.items.map((item) => {
                const nights = item.checkIn && item.checkOut ? nightsBetween(item.checkIn, item.checkOut) : null;
                return (
                  <tr key={item.id} className="border-ink-200/40 border-b align-top last:border-0">
                    <td className="text-ink-900 py-2 font-medium">{item.propertyName}</td>
                    <td className="text-ink-700 py-2">
                      {item.roomName}
                      {item.note && <span className="text-ink-500 block text-xs font-light italic">“{item.note}”</span>}
                    </td>
                    <td className="text-ink-900 py-2 text-right font-semibold">{item.rooms}</td>
                    <td className="text-ink-700 py-2 pl-4 whitespace-nowrap">
                      {item.checkIn && item.checkOut ? formatRange(item.checkIn, item.checkOut) : "—"}
                      {nights !== null && <span className="text-ink-500 block text-xs font-light">{nights} nights</span>}
                    </td>
                    <td className="text-ink-700 py-2 text-right whitespace-nowrap">{item.sellingCents !== null ? formatMoney(item.sellingCents, currency) : "—"}</td>
                    <td className="text-ink-900 py-2 text-right font-medium whitespace-nowrap">
                      {item.sellingCents !== null && nights !== null ? formatMoney(item.sellingCents * item.rooms * nights, currency) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {answer.items.length > 1 && total > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={5} className="text-ink-500 pt-2 text-right text-xs font-medium tracking-wider uppercase">
                    Total
                  </td>
                  <td className="text-ink-900 pt-2 text-right font-semibold whitespace-nowrap">{formatMoney(total, currency)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {answer.note && (
        <p className="text-ink-900 bg-ink-50/60 rounded-xl px-4 py-3 text-[14px] font-light whitespace-pre-line">
          <span className="text-ink-500 mb-0.5 block text-[11px] font-medium tracking-wider uppercase">Their note</span>
          {answer.note}
        </p>
      )}
    </div>
  );
}

/** The request's rate cards (doc §4.11) — made on its sourcing task, opened and changed here too. */
function RequestRateCards({ salesRequestId }: { salesRequestId: string }) {
  const cards = api.rateCard.forRequest.useQuery({ salesRequestId });
  const [open, setOpen] = useState<string | null>(null);
  if (!cards.data || cards.data.length === 0) return null;
  return (
    <Card>
      <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Rate cards</h2>
      <ul className="space-y-1.5 text-[13px]">
        {cards.data.map((card) => (
          <li key={card.id} className="flex items-baseline justify-between gap-2">
            <button type="button" onClick={() => setOpen(card.id)} className="text-ink-900 hover:text-brand-700 min-w-0 truncate text-left font-light hover:underline">
              {card.name}
            </button>
            <span className="text-ink-500 shrink-0 text-xs font-light">
              {card._count.properties} {card._count.properties === 1 ? "property" : "properties"}
              {card.shareToken ? " · shared" : ""}
              {card._count.responses > 0 && <span className="text-brand-700 font-medium"> · {card._count.responses === 1 ? "1 answer" : `${card._count.responses} answers`}</span>}
              {card.responses.length > 0 && <NewAnswers count={card.responses.length} />}
            </span>
          </li>
        ))}
      </ul>
      {open && (
        <RateCardEditor
          id={open}
          onClose={() => {
            setOpen(null);
            void cards.refetch();
          }}
        />
      )}
    </Card>
  );
}

/**
 * The request's tasks (doc §4.11): its sourcing task first — to whom, how far
 * along, a click away — then the hotel contact tasks that came out of it.
 */
function RequestTasks({ request }: { request: FullRequest }) {
  const sourcing = request.tasks.filter((task) => task.type?.name === "Sourcing");
  const others = request.tasks.filter((task) => task.type?.name !== "Sourcing");
  const who = (task: FullRequest["tasks"][number]) =>
    task.assignees.length ? task.assignees.map((person) => person.name ?? person.email).join(", ") : "Nobody yet";
  return (
    <Card>
      <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Tasks</h2>
      {sourcing.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">
          {request.event
            ? "No sourcing task yet — it is made once the request's details are in."
            : "No sourcing task — the request is not for one of our events."}
        </p>
      ) : (
        sourcing.map((task) => (
          <Link key={task.id} href={`/tasks/${task.id}`} className="border-brand-200 bg-brand-50/50 hover:border-brand-400 block rounded-lg border px-3 py-2.5 transition-colors">
            <span className="flex items-center justify-between gap-2">
              <span className="text-brand-800 text-[11px] font-medium tracking-wider uppercase">Sourcing task</span>
              <TaskStatusBadge status={task.status} />
            </span>
            <span className="text-ink-700 mt-1 block text-[13px] font-light">With {who(task)}</span>
            <span className="text-brand-700 mt-1 block text-[13px] font-medium">Open the sourcing task →</span>
          </Link>
        ))
      )}
      {others.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {others.map((task) => (
            <li key={task.id} className="flex items-baseline justify-between gap-2 text-[13px]">
              <Link href={`/tasks/${task.id}`} className="text-ink-900 hover:text-brand-700 min-w-0 truncate font-light hover:underline">
                {task.property && task.type?.name === "Hotel contact" ? `Contact ${task.property.name}` : task.title}
              </Link>
              {task.outcome ? (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${contactOutcomeStyle}`}>{contactOutcomeLabels[task.outcome]}</span>
              ) : (
                <TaskStatusBadge status={task.status} />
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const roomStateLabels = { SOLD: "Sold", BLOCKED: "Blocked", REQUESTED: "Requested", CANCELLED: "Cancelled" } as const;
const roomStateStyles = {
  SOLD: "bg-[#e3f8ee] text-[#0a7a47]",
  BLOCKED: "bg-brand-50 text-brand-800",
  REQUESTED: "bg-[#fff4e0] text-[#a15c00]",
  CANCELLED: "bg-ink-50 text-ink-500",
} as const;

type RoomRow = NonNullable<RouterOutputs["sales"]["rooms"]>["rows"][number];
type RoomAction = "BLOCK" | "SELL" | "WITHDRAW_REQUEST" | "EXTEND_BLOCK" | "RELEASE_HOLD" | "CANCEL_SALE";

/** What can be done to a row of a request's rooms, in the business's words. */
const rowActions: Record<RoomRow["state"], { action: RoomAction; label: string }[]> = {
  REQUESTED: [
    { action: "BLOCK", label: "Block" },
    { action: "SELL", label: "Sell" },
    { action: "WITHDRAW_REQUEST", label: "Withdraw" },
  ],
  BLOCKED: [
    { action: "SELL", label: "Sell" },
    { action: "EXTEND_BLOCK", label: "Extend" },
    { action: "RELEASE_HOLD", label: "Release" },
  ],
  SOLD: [{ action: "CANCEL_SALE", label: "Cancel sale" }],
  CANCELLED: [],
};

/** The stage a request has reached once its rooms are blocked or sold — offered, never made. */
const stageAfter = { BLOCK: "NEGOTIATION", SELL: "CONTRACTED" } as const;

/** Re-reads the rooms, and resolves once the table shows the change — so "done" is never said before it is. */
function useRoomsSaved() {
  const saved = useSaved();
  const utils = api.useUtils();
  return async () => {
    void utils.sales.availability.invalidate();
    void utils.inventory.invalidate();
    saved();
    await utils.sales.rooms.invalidate();
  };
}

/**
 * The rooms behind the request (doc §4.11): what is requested, blocked and
 * sold for it in the event's inventory — added and moved on from here, through
 * the inventory's own rules.
 */
function RoomsCard({ request }: { request: FullRequest }) {
  const rooms = api.sales.rooms.useQuery({ id: request.id });
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState<{ text: string; offer: SalesRequestStage | null } | null>(null);
  const th = "text-ink-500 border-ink-200/60 border-b px-3 py-2 text-[10px] font-medium tracking-wider whitespace-nowrap uppercase";
  const td = "border-ink-200/40 border-b px-3 py-2 align-top text-[13px] font-light";
  const data = rooms.data;

  const finished = (text: string, action: RoomAction | "REQUEST") => {
    const next = action === "BLOCK" || action === "SELL" ? stageAfter[action] : null;
    const ahead = next && salesStageOrder.indexOf(next) > salesStageOrder.indexOf(request.stage) && !isClosed(request.stage);
    setDone({ text, offer: ahead ? next : null });
  };

  // Shown only once the request has rooms — blocked by an offer, sold on signing, or loose
  // holds to tie — or one is being added: an empty card was noise (the owner, 2026-11-10).
  const empty = !data || (data.rows.length === 0 && data.loose === 0);
  if (empty && !adding && !done) return null;

  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">Rooms</h2>
        <div className="flex items-baseline gap-4">
          {data && !adding && (
            <button type="button" onClick={() => { setAdding(true); setDone(null); }} className="text-brand-700 text-[13px] font-medium hover:underline">
              + Add rooms
            </button>
          )}
          {data && (
            <Link href={`/events/${data.eventId}/inventory`} className="text-brand-700 text-[13px] font-light hover:underline">
              Inventory
            </Link>
          )}
        </div>
      </div>

      {done && <Done done={done} request={request} onClose={() => setDone(null)} />}

      {adding && data && (
        <AddRooms
          request={request}
          onCancel={() => setAdding(false)}
          onDone={(text, action) => {
            setAdding(false);
            finished(text, action);
          }}
        />
      )}

      {rooms.isLoading ? (
        <p className="text-ink-500 text-sm font-light">…</p>
      ) : data === null ? (
        <p className="text-ink-500 text-sm font-light">Choose the event under Details to request, block or sell rooms for this request.</p>
      ) : !data ? null : (
        <>
          {data.rows.length === 0 ? (
            !adding && (
              <p className="text-ink-500 text-sm font-light">
                No rooms on this request yet. <strong className="font-medium">+ Add rooms</strong> requests, blocks or sells them in
                the event&apos;s inventory, straight from here.
              </p>
            )
          ) : (
            <div className="border-ink-200/60 overflow-x-auto rounded-lg border">
              <table className="w-full text-left">
                <thead className="bg-ink-50/60">
                  <tr>
                    <th className={th}>Where</th>
                    <th className={th}>Status</th>
                    <th className={th}>Rooms</th>
                    <th className={th}>Stay</th>
                    <th className={th}>Price</th>
                    <th className={th}>{""}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <RoomRowView key={`${row.categoryId}-${row.state}`} row={row} request={request} td={td} onDone={finished} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.loose > 0 && <LooseRooms request={request} count={data.loose} />}
        </>
      )}
    </Card>
  );
}

function Done({ done, request, onClose }: { done: { text: string; offer: SalesRequestStage | null }; request: FullRequest; onClose: () => void }) {
  const saved = useSaved();
  const setStage = api.sales.setStage.useMutation({ onSuccess: () => { saved(); onClose(); } });
  const sign = useSign(request, () => { saved(); onClose(); });
  return (
    <div className="mb-3">
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-[#e3f8ee] px-3 py-2 text-[13px] text-[#0a7a47]">
      <span>{done.text}</span>
      {done.offer && (
        <button
          type="button"
          disabled={setStage.isPending}
          onClick={() => (done.offer === "CONTRACTED" ? sign.start() : setStage.mutate({ id: request.id, stage: done.offer! }))}
          className="font-medium hover:underline"
        >
          Mark the request {salesStageLabels[done.offer]}
        </button>
      )}
      <button type="button" onClick={onClose} className="ml-auto text-xs font-light hover:underline">
        Close
      </button>
    </div>
    {sign.panel}
    {setStage.error && <FormError message={friendlyError(setStage.error)} />}
    </div>
  );
}

function RoomRowView({
  row,
  request,
  td,
  onDone,
}: {
  row: RoomRow;
  request: FullRequest;
  td: string;
  onDone: (text: string, action: RoomAction) => void;
}) {
  const [acting, setActing] = useState<RoomAction | null>(null);
  const price = row.price ? `${formatMoney(row.price.cents, row.price.currency)} / night` : row.state === "CANCELLED" ? "—" : "Not priced";
  return (
    <>
      <tr>
        <td className={`${td} text-ink-900`}>
          <Link href={`/properties/${row.propertyId}`} className="hover:text-brand-700">
            {row.propertyName}
          </Link>
          <span className="text-ink-500 block text-xs">{row.categoryName}</span>
        </td>
        <td className={td}>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${roomStateStyles[row.state]}`}>{roomStateLabels[row.state]}</span>
          {row.blockExpiry && <span className="text-ink-500 mt-1 block text-xs whitespace-nowrap">deadline {formatDate(row.blockExpiry)}</span>}
        </td>
        <td className={`${td} whitespace-nowrap`}>
          {row.rooms}
          <span className="text-ink-500 block text-xs">{row.nights} room-nights</span>
        </td>
        <td className={`${td} whitespace-nowrap`}>{row.from.getTime() === row.to.getTime() ? formatDate(row.from) : formatRange(row.from, addDays(row.to, 1))}</td>
        <td className={`${td} whitespace-nowrap`}>
          {price}
          {row.value && row.state !== "REQUESTED" && (
            <span className="text-ink-500 block text-xs">{formatMoney(row.value.cents, row.value.currency)} in all</span>
          )}
        </td>
        <td className={`${td} whitespace-nowrap`}>
          {rowActions[row.state].map((option) => (
            <button
              key={option.action}
              type="button"
              onClick={() => setActing(acting === option.action ? null : option.action)}
              className={`mr-3 text-xs hover:underline ${option.action === "RELEASE_HOLD" || option.action === "CANCEL_SALE" || option.action === "WITHDRAW_REQUEST" ? "text-[#c03654]" : "text-brand-700 font-medium"}`}
            >
              {option.label}
            </button>
          ))}
        </td>
      </tr>
      {acting && (
        <tr>
          <td colSpan={6} className="border-ink-200/40 bg-brand-50/40 border-b p-3">
            <ChangeRooms
              row={row}
              request={request}
              action={acting}
              onCancel={() => setActing(null)}
              onDone={(text) => {
                setActing(null);
                onDone(text, acting);
              }}
            />
          </td>
        </tr>
      )}
    </>
  );
}

/** The small form for moving a row of rooms on: a price for a sale, a date for a block. */
function ChangeRooms({
  row,
  request,
  action,
  onCancel,
  onDone,
}: {
  row: RoomRow;
  request: FullRequest;
  action: RoomAction;
  onCancel: () => void;
  onDone: (text: string) => void;
}) {
  const refresh = useRoomsSaved();
  const [blockExpiry, setBlockExpiry] = useState(row.blockExpiry ? dayKey(row.blockExpiry) : "");
  const [price, setPrice] = useState(row.price ? (row.price.cents / 100).toFixed(2) : "");
  const [currency, setCurrency] = useState(row.price?.currency ?? "USD");
  const [problem, setProblem] = useState<string | null>(null);
  const change = api.sales.changeRooms.useMutation({
    onSuccess: async (outcome) => {
      await refresh();
      onDone(`${changeWords[action]} — ${outcome.nights} room-nights of ${row.categoryName}, ${row.propertyName}.`);
    },
  });
  const needsPrice = action === "SELL" || action === "BLOCK";
  const [contractId, setContractId] = useState("");
  const needsDate = action === "BLOCK" || action === "EXTEND_BLOCK";
  const warning = {
    RELEASE_HOLD: `Releases the client's block on these ${row.nights} room-nights. They become free for anyone.`,
    CANCEL_SALE: `Cancels the sale of these ${row.nights} room-nights. They stay on record as cancelled and stop counting as sold.`,
    WITHDRAW_REQUEST: `Withdraws the client's request for these ${row.nights} room-nights.`,
  } as Partial<Record<RoomAction, string>>;

  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        const amount = price.trim() ? Number(price.replace(",", ".")) : null;
        if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
          setProblem("The price should be a number, like 281.50.");
          return;
        }
        if (needsPrice && amount === null) {
          setProblem(`Give the price per night — rooms ${action === "BLOCK" ? "blocked" : "sold"} for a client need their agreed price.`);
          return;
        }
        change.mutate({
          ...(action === "SELL" && contractId && { salesContractId: contractId }),
          id: request.id,
          categoryId: row.categoryId,
          state: row.state as "REQUESTED" | "BLOCKED" | "SOLD",
          action,
          blockExpiry: needsDate ? blockExpiry : undefined,
          ...(needsPrice && { sellPriceCents: amount === null ? null : Math.round(amount * 100), sellCurrency: currency }),
        });
      }}
    >
      {warning[action] && <p className="text-ink-700 w-full text-[13px] font-light">{warning[action]}</p>}
      {action === "SELL" && <RequestContractPicker request={request} value={contractId} onChange={setContractId} />}
      {needsDate && (
        <div className="w-44">
          <Field label={action === "EXTEND_BLOCK" ? "New deadline" : "Deadline"}>
            <Input type="date" value={blockExpiry} onChange={(e) => setBlockExpiry(e.target.value)} required />
          </Field>
        </div>
      )}
      {needsPrice && (
        <div className="w-64">
          <Field label="Price per night — required">
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <Input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="350.00" aria-label="Price per night" />
              </div>
              <div className="w-24 shrink-0">
                <Select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
                  {CURRENCIES.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </Select>
              </div>
            </div>
          </Field>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={change.isPending}>
          {change.isPending ? "Working…" : confirmWords[action]}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {(problem ?? change.error) && (
        <p className="w-full text-xs whitespace-pre-line text-[#c03654]">{problem ?? friendlyError(change.error)}</p>
      )}
    </form>
  );
}

const changeWords: Record<RoomAction, string> = {
  BLOCK: "Blocked",
  SELL: "Sold",
  WITHDRAW_REQUEST: "Request withdrawn",
  EXTEND_BLOCK: "Block extended",
  RELEASE_HOLD: "Block released",
  CANCEL_SALE: "Sale cancelled",
};
const confirmWords: Record<RoomAction, string> = {
  BLOCK: "Block these rooms",
  SELL: "Sell these rooms",
  WITHDRAW_REQUEST: "Withdraw the request",
  EXTEND_BLOCK: "Extend the block",
  RELEASE_HOLD: "Release the block",
  CANCEL_SALE: "Cancel the sale",
};

/**
 * Request, block or sell rooms for this request: a room category, how many,
 * which nights. The rooms themselves are chosen by the system — free for the
 * whole stay, bought ones first.
 */
function AddRooms({
  request,
  onCancel,
  onDone,
}: {
  request: FullRequest;
  onCancel: () => void;
  onDone: (text: string, action: "REQUEST" | "BLOCK" | "SELL") => void;
}) {
  const refresh = useRoomsSaved();
  const options = api.sales.roomOptions.useQuery({ id: request.id });
  const [categoryId, setCategoryId] = useState("");
  const [count, setCount] = useState("1");
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [action, setAction] = useState<"REQUEST" | "BLOCK" | "SELL">("BLOCK");
  const [blockExpiry, setBlockExpiry] = useState(request.blockedUntil ? dayKey(request.blockedUntil) : "");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [clientRef, setClientRef] = useState("");
  const [contractId, setContractId] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // A pre rate, the event rate, a post rate (doc §4.8) — in place of the one price.
  const [periodsMode, setPeriodsMode] = useState(false);
  const [periods, setPeriods] = useState<RatePeriod[]>([]);
  useEffect(() => {
    setPeriods((current) =>
      current.length
        ? current.map((period, i) => ({
            ...period,
            ...(i === 0 && { checkIn }),
            ...(i === current.length - 1 && { checkOut }),
          }))
        : current,
    );
  }, [checkIn, checkOut]);

  const datesOk = /^\d{4}-\d{2}-\d{2}$/.test(checkIn) && /^\d{4}-\d{2}-\d{2}$/.test(checkOut) && checkOut > checkIn;
  const availability = api.sales.availability.useQuery(
    { id: request.id, categoryId, checkIn, checkOut },
    { enabled: Boolean(categoryId) && datesOk },
  );
  const add = api.sales.addRooms.useMutation({
    onSuccess: async (outcome) => {
      await refresh();
      const label = options.data?.find((option) => option.id === categoryId)?.label ?? "";
      onDone(
        `${addWords[action]} ${outcome.rooms} ${outcome.rooms === 1 ? "room" : "rooms"} (#${outcome.slotNumbers.join(", #")}) — ${outcome.nights} room-nights, ${label}.`,
        action,
      );
    },
  });
  const wanted = Number(count);
  const free = availability.data?.free;

  return (
    <form
      className="border-ink-200/60 bg-ink-50/40 mb-4 rounded-lg border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        if (!categoryId) return setProblem("Choose the room category.");
        if (!Number.isInteger(wanted) || wanted < 1) return setProblem("Say how many rooms, like 6.");
        if (!datesOk) return setProblem("Give a check-in and a check-out after it.");
        if (action === "BLOCK" && !blockExpiry) return setProblem("Give the client's deadline — a block needs one.");
        if (periodsMode) {
          const wrong = periodProblem(periods, checkIn, checkOut);
          if (wrong) return setProblem(wrong);
        } else if (action !== "REQUEST" && !price.trim()) {
          return setProblem(`Give the price per night — rooms ${action === "BLOCK" ? "blocked" : "sold"} for a client need their agreed price.`);
        }
        const amount = price.trim() ? Number(price.replace(",", ".")) : null;
        if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return setProblem("The price should be a number, like 281.50.");
        add.mutate({
          ...(action === "SELL" && contractId && { salesContractId: contractId }),
          ...(periodsMode && {
            periods: periods.map((period) => ({
              checkIn: period.checkIn,
              checkOut: period.checkOut,
              priceCents: Math.round(Number(period.price.replace(",", ".")) * 100),
              currency,
            })),
          }),
          id: request.id,
          categoryId,
          rooms: wanted,
          checkIn,
          checkOut,
          action,
          blockExpiry: action === "BLOCK" ? blockExpiry : undefined,
          sellPriceCents: amount === null ? null : Math.round(amount * 100),
          sellCurrency: currency,
          clientRef,
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-6">
        <Field label="Room category" className="sm:col-span-3">
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">{options.data?.length === 0 ? "Nothing in this event's inventory yet" : "Choose…"}</option>
            {(options.data ?? []).map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Rooms" className="sm:col-span-1">
          <Input value={count} onChange={(e) => setCount(e.target.value)} inputMode="numeric" aria-label="Rooms" />
        </Field>
        <Field label="Check-in" className="sm:col-span-1">
          <Input type="date" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
        </Field>
        <Field label="Check-out" className="sm:col-span-1">
          <Input type="date" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
        </Field>
      </div>

      {categoryId && datesOk && availability.data && (
        <p className={`mt-2 text-[13px] font-light ${free !== undefined && free < wanted ? "text-[#c03654]" : "text-ink-700"}`}>
          {availability.data.free} of {availability.data.total} rooms are free for every night of the stay
          {availability.data.free > 0 && ` — ${availability.data.freeBought} of them bought`}.
          {availability.data.alreadyTheirs > 0 && ` ${availability.data.alreadyTheirs} are already this client's on some of those nights.`}

          {free !== undefined && free >= wanted && availability.data.freeBought < wanted && action !== "REQUEST" && (
            <span className="block text-[#a15c00]">
              Fewer than {wanted} are bought: {action === "SELL" ? "selling" : "blocking"} them sells ahead of what we hold, and makes us short.
            </span>
          )}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="text-ink-700 text-[13px] font-medium">Do</span>
        {(["REQUEST", "BLOCK", "SELL"] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setAction(option)}
            aria-pressed={action === option}
            title={addHints[option]}
            className={`rounded-full border px-3 py-1 text-[12px] ${
              action === option ? "border-brand-400 bg-brand-50 text-brand-800 font-medium" : "border-ink-200 text-ink-500 bg-white font-light"
            }`}
          >
            {addLabels[option]}
          </button>
        ))}
        <span className="text-ink-500 text-xs font-light">{addHints[action]}</span>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-6">
        {action === "BLOCK" && (
          <Field label="Deadline" className="sm:col-span-2">
            <Input type="date" value={blockExpiry} onChange={(e) => setBlockExpiry(e.target.value)} />
          </Field>
        )}
        {periodsMode ? (
          <div className="sm:col-span-6">
            <span className="text-ink-700 mb-1.5 block text-[13px] font-medium">Price per night, by period</span>
            <RatePeriods periods={periods} onChange={setPeriods} currency={currency} onCurrencyChange={setCurrency} eventId={request.event?.id} />
          </div>
        ) : (
          <Field label={action === "REQUEST" ? "Price per night, to the client" : "Price per night — required"} className="sm:col-span-2">
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <Input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" placeholder="350.00" aria-label="Price per night" />
              </div>
              <div className="w-24 shrink-0">
                <Select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
                  {CURRENCIES.map((code) => (
                    <option key={code}>{code}</option>
                  ))}
                </Select>
              </div>
            </div>
          </Field>
        )}
        <Field label="Client reference" className="sm:col-span-2">
          <Input value={clientRef} onChange={(e) => setClientRef(e.target.value)} placeholder="Their order number" />
        </Field>
        {action === "SELL" && (
          <div className="sm:col-span-6">
            <RequestContractPicker request={request} value={contractId} onChange={setContractId} />
          </div>
        )}
      </div>
      {datesOk && (
        <button
          type="button"
          onClick={() => {
            if (!periodsMode) setPeriods(wholeStay(checkIn, checkOut, price));
            setPeriodsMode(!periodsMode);
          }}
          className="text-brand-700 mt-2 text-xs font-medium hover:underline"
        >
          {periodsMode ? "One rate for the whole stay" : "Different rates for different dates — pre, event, post"}
        </button>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={add.isPending}>
          {add.isPending ? "Working…" : `${addLabels[action]} ${Number.isInteger(wanted) && wanted > 0 ? wanted : ""} ${wanted === 1 ? "room" : "rooms"}`}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {(problem ?? add.error) && <p className="mt-2 text-xs whitespace-pre-line text-[#c03654]">{problem ?? friendlyError(add.error)}</p>}
    </form>
  );
}

const addLabels = { REQUEST: "Request", BLOCK: "Block", SELL: "Sell" } as const;
const addWords = { REQUEST: "Requested", BLOCK: "Blocked", SELL: "Sold" } as const;
const addHints = {
  REQUEST: "A soft claim — locks nothing; other clients may ask for the same nights.",
  BLOCK: "Holds the rooms for the client until the date you give.",
  SELL: "The client has signed for these rooms.",
} as const;

/** The client's rooms on this event that belong to no request yet — made on the stock sheet, say. */
function LooseRooms({ request, count }: { request: FullRequest; count: number }) {
  const refresh = useRoomsSaved();
  const tie = api.sales.tieLooseRooms.useMutation({ onSuccess: () => refresh() });
  return (
    <p className="bg-ink-50 text-ink-700 mt-3 rounded-lg px-3 py-2 text-[13px] font-light">
      {request.client.name} has {count} more room-night{count === 1 ? "" : "s"} on {request.event?.name} that belong to no request —
      blocked, sold or requested on the stock sheet.{" "}
      <button type="button" disabled={tie.isPending} onClick={() => tie.mutate({ id: request.id })} className="text-brand-700 font-medium hover:underline">
        {tie.isPending ? "Tying…" : "Tie them to this request"}
      </button>
      {tie.error && <span className="block text-xs text-[#c03654]">{friendlyError(tie.error)}</span>}
    </p>
  );
}

/**
 * Which client contract a sale from the request is made under (doc §7.1): this
 * client's, for this event. Optional — a sale does not wait for it. Picked for
 * you when there is just one; when there is none, it says where to add it.
 */
function RequestContractPicker({ request, value, onChange }: { request: FullRequest; value: string; onChange: (id: string) => void }) {
  const contracts = api.finance.contracts.useQuery({ eventId: request.event?.id, party: "CLIENT" }, { enabled: Boolean(request.event) });
  const options = (contracts.data ?? []).filter((contract) => contract.clientId === request.client.id);
  useEffect(() => {
    if (!value && options.length === 1) onChange(options[0]!.id);
  }, [value, options, onChange]);
  if (contracts.isSuccess && options.length === 0) {
    return (
      <p className="text-ink-500 w-full text-[13px] font-light">
        {request.client.name} has no contract for {request.event?.name} yet — the rooms can be sold without one, and tied to it later.{" "}
        <Link href={newContractHref(request.event?.id ?? "", `?request=${request.id}`)} className="text-brand-700 font-medium hover:underline">
          Add the contract
        </Link>
      </p>
    );
  }
  return (
    <div className="w-72">
      <Field label="Client contract">
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">None yet</option>
          {options.map((contract) => (
            <option key={contract.id} value={contract.id}>
              {contract.name}
              {contract.missing.length ? " — terms missing" : ""}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

/** The signed contract with the client for this request, with its terms (doc §7.1). */
function ContractCard({ request }: { request: FullRequest }) {
  const contracts = api.finance.contracts.useQuery({ salesRequestId: request.id });
  const rows = contracts.data ?? [];
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">Contract</h2>
        {request.event && (
          <Link href={newContractHref(request.event?.id ?? "", `?request=${request.id}`)} className="text-brand-700 text-[13px] font-light hover:underline">
            + New contract
          </Link>
        )}
      </div>
      {rows.length === 0 && request.stage === "CONTRACTED" ? (
        // Signed before a contract was required: said, so it gets registered.
        <p className="text-sm font-light text-[#c03654]">
          Marked signed, but no contract is registered.{" "}
          {request.event ? (
            <Link href={newContractHref(request.event.id, `?request=${request.id}`)} className="text-brand-700 font-medium hover:underline">
              Register the client&apos;s contract
            </Link>
          ) : (
            "Choose the event under Details, then register the client's contract."
          )}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">
          {request.event
            ? "None yet. Once the client signs, add the contract with its payment and cancellation terms."
            : "Choose the event under Details first — a contract is for an event."}
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((contract) => (
            <li key={contract.id} className="text-sm">
              <Link href={contractHref(contract.event.id, contract.id)} className="hover:text-brand-700 font-medium">
                {contract.name}
              </Link>
              <span className={`block text-xs font-light ${contract.missing.length ? "text-[#c03654]" : "text-ink-500"}`}>
                {contract.missing.length
                  ? `Missing ${contract.missing.join(", ")}`
                  : `${contract._count.payments} payments · ${contract.totalCents !== null && contract.currency ? formatMoney(contract.totalCents, contract.currency) : ""}`}
              </span>
              {/* More rooms or a change later is an addendum to it (doc §4.11, 2026-10-30). */}
              <Link href={addendumHref(request.client.id, contract.id)} className="text-brand-700 text-xs font-medium hover:underline">
                + Addendum
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const addendumHref = (clientId: string, contractId: string) => `/sales/new?client=${clientId}&addendumTo=${contractId}`;

/**
 * A client's contracts with us, on their page (doc §4.11, 2026-10-30): each
 * with its addenda, and + Addendum to start one — more rooms, or a change,
 * under an agreement they already have.
 */
export function ClientContracts({ clientId }: { clientId: string }) {
  const contracts = api.finance.contracts.useQuery({ clientId, party: "CLIENT" });
  const rows = contracts.data ?? [];
  return (
    <Card>
      <h2 className="text-ink-900 mb-3 text-[15px] font-medium">Contracts</h2>
      {rows.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">{contracts.isLoading ? "…" : "None yet. A contract is made when a request is signed, or registered under Finances."}</p>
      ) : (
        <ul className="divide-ink-200/60 divide-y">
          {rows.map((contract) => (
            <li key={contract.id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={contractHref(contract.event.id, contract.id)} className="hover:text-brand-700 text-sm font-medium">
                    {contract.name}
                  </Link>
                  <span className="text-ink-500 block text-xs font-light">
                    {[
                      contract.event.name,
                      contract.signedOn ? `signed ${formatDate(contract.signedOn)}` : "not signed yet",
                      contract.totalCents !== null && contract.currency ? formatMoney(contract.totalCents, contract.currency) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <Link href={addendumHref(clientId, contract.id)} className="text-brand-700 shrink-0 text-[13px] font-medium hover:underline">
                  + Addendum
                </Link>
              </div>
              {contract.addenda.length > 0 && (
                <ul className="mt-1.5 space-y-1 pl-3">
                  {contract.addenda.map((addendum, index) => (
                    <li key={addendum.id} className="flex flex-wrap items-center gap-2 text-xs">
                      <Link href={`/sales/${addendum.id}`} className="text-ink-700 hover:text-brand-700">
                        Addendum {index + 1} · {formatDate(addendum.createdAt)}
                      </Link>
                      <StageBadge stage={addendum.stage} />
                      <WaitingBadge waitingOn={addendum.waitingOn} />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** A client's sales requests, on the client's own page. */
export function ClientSalesRequests({ clientId }: { clientId: string }) {
  const requests = api.sales.forClient.useQuery({ clientId });
  const rows = requests.data ?? [];
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">Sales requests</h2>
        <Link href={`/sales/new?client=${clientId}`} className="text-brand-700 text-[13px] font-light hover:underline">
          + New sales request
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">{requests.isLoading ? "…" : "None yet."}</p>
      ) : (
        <ul className="divide-ink-200/60 divide-y">
          {rows.map((request) => (
            <li key={request.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <Link href={`/sales/${request.id}`} className="hover:text-brand-700 text-sm font-medium">
                  {request.event?.name ?? "No event"}
                  {request.contact ? ` · ${request.contact.name}` : ""}
                </Link>
                <span className="text-ink-500 line-clamp-1 block text-xs font-light">{request.description ?? request.rooms ?? "—"}</span>
              </div>
              <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                {request.amendsContract && <AddendumBadge contractName={request.amendsContract.name} />}
                <WaitingBadge waitingOn={request.waitingOn} />
                <StageBadge stage={request.stage} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
