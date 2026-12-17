"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { RisksTab } from "~/app/_components/briefing-risks";
import { Card, MoneyTotal, SectionHeading, StatCard, Table, Td, Th } from "~/app/_components/ui";
import { cancellationKindLabels, contractHref } from "~/lib/finance";
import { formatDate, formatMoney } from "~/lib/format";
import { salesStageStyles } from "~/lib/sales";
import type { AgreementStatus, PresidentsBriefing } from "~/server/briefing";
import { api } from "~/trpc/react";

/**
 * The President's Briefing (doc §2.16): agreements, clients and their bookings, what we sold against
 * what we bought, the money, and what needs attention — for Volki, Raphael and Brandon only.
 */

const tabs = [
  { key: "overview", label: "Overview" },
  { key: "agreements", label: "Agreements" },
  { key: "clients", label: "Clients & bookings" },
  { key: "position", label: "Sales vs acquisitions" },
  { key: "attention", label: "Needs attention" },
  { key: "risks", label: "Risks" },
] as const;
type Tab = (typeof tabs)[number]["key"];

const statusLabels: Record<AgreementStatus, string> = {
  draft: "Draft — not sent",
  sent: "Sent — awaiting signature",
  expired: "Offer expired, not signed",
  signed: "Signed",
  trusted: "Trusted — signed copy to come",
  withdrawn: "Withdrawn",
  registered: "Signed contract on file",
};
const statusStyles: Record<AgreementStatus, string> = {
  draft: "bg-ink-50 text-ink-600",
  sent: "bg-[#fff4e0] text-[#a15c00]",
  expired: "bg-[#fde8ec] text-[#a3243d]",
  signed: "bg-[#e3f8ee] text-[#0a7a47]",
  trusted: "bg-[#e6f0fb] text-[#1d5fa8]",
  withdrawn: "bg-ink-50 text-ink-400",
  registered: "bg-[#e3f8ee] text-[#0a7a47]",
};

const Badge = ({ className, children }: { className: string; children: React.ReactNode }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap ${className}`}>{children}</span>
);
const date = (value: Date | null | undefined) => (value ? formatDate(value) : "—");
const money = (value: { currency: string; cents: number } | null | undefined) => (value && value.currency ? formatMoney(value.cents, value.currency) : "—");
const DocLink = ({ href }: { href: string | null }) =>
  href ? (
    <a href={href} target="_blank" rel="noreferrer" className="text-brand-700 font-medium hover:underline">
      Open ↗
    </a>
  ) : (
    <span className="text-[#c03654]">Missing</span>
  );

export function PresidentsBriefingView() {
  const briefing = api.briefing.get.useQuery(undefined, { refetchOnWindowFocus: false });
  const [tab, setTab] = useState<Tab>("overview");
  if (briefing.isLoading) return <p className="text-ink-500 text-sm">Putting the briefing together…</p>;
  if (briefing.error) return <p className="text-sm text-[#c03654]">{briefing.error.message}</p>;
  const data = briefing.data!;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div role="tablist" className="border-ink-200/60 flex flex-wrap gap-1 rounded-xl border bg-white p-1">
          {tabs.map((one) => (
            <button
              key={one.key}
              role="tab"
              aria-selected={tab === one.key}
              onClick={() => setTab(one.key)}
              className={`rounded-lg px-3.5 py-1.5 text-sm ${tab === one.key ? "bg-brand-600 font-medium text-white" : "text-ink-600 hover:bg-ink-50"}`}
            >
              {one.label}
              {one.key === "attention" && data.totals.attention > 0 && (
                <span className={`ml-1.5 rounded-full px-1.5 text-[11px] ${tab === one.key ? "bg-white/25" : "bg-[#fde8ec] text-[#a3243d]"}`}>{data.totals.attention}</span>
              )}
            </button>
          ))}
        </div>
        <div className="text-ink-500 flex items-center gap-3 text-xs">
          <span>As of {data.asOf.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
          <button onClick={() => void briefing.refetch()} className="text-brand-700 font-medium hover:underline">
            Refresh
          </button>
          <button onClick={() => window.print()} className="text-brand-700 font-medium hover:underline">
            Print
          </button>
        </div>
      </div>
      {tab === "overview" && <Overview data={data} go={setTab} />}
      {tab === "agreements" && <Agreements data={data} />}
      {tab === "clients" && <Clients data={data} />}
      {tab === "position" && <Position data={data} />}
      {tab === "attention" && <Attention data={data} />}
      {tab === "risks" && <RisksTab />}
    </div>
  );
}

function Overview({ data, go }: { data: PresidentsBriefing; go: (tab: Tab) => void }) {
  const t = data.totals;
  const contracted = data.clients.filter((client) => client.bookings.some((booking) => booking.stageKey === "CONTRACTED")).length;
  const open = data.pipeline.filter((stage) => !["CONTRACTED", "LOST"].includes(stage.stage));
  return (
    <>
      <section>
        <SectionHeading
          title="The business"
          hint={`Every event together, from the room-nights on the stock sheet and the contracts' payment terms — in US dollars at the exchange rate of ${data.rateDate ? formatDate(new Date(data.rateDate)) : "the day"}.`}
        />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MoneyCard label="Contracted revenue" amounts={t.revenue} hint="What clients have signed for" />
          <MoneyCard label="Committed cost" amounts={t.cost} hint="What we have bought from hotels" />
          <MoneyCard label="Margin on sold rooms" amounts={t.margin} hint="Sold price less bought price" />
          <MoneyCard label="Bought, not yet sold" amounts={t.unsoldCost} hint="What rooms nobody has taken cost us — neither sold nor blocked" />
          <MoneyCard label="Received from clients" amounts={t.received} hint={t.receivableOverdue.length ? "Some client payments are overdue" : undefined} />
          <MoneyCard label="Still due from clients" amounts={t.receivable} />
          <MoneyCard label="Paid to suppliers" amounts={t.paid} />
          <MoneyCard label="Still to pay suppliers" amounts={t.payable} />
        </div>
      </section>
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <button onClick={() => go("agreements")} className="text-left">
          <StatCard label="Agreements signed" value={t.signed} hint="Client agreements in force" />
        </button>
        <button onClick={() => go("agreements")} className="text-left">
          <StatCard label="Awaiting signature" value={t.awaitingSignature} hint="Sent to the client, not back yet" />
        </button>
        <button onClick={() => go("clients")} className="text-left">
          <StatCard label="Clients contracted" value={contracted} hint={`${data.clients.length} clients with a request`} />
        </button>
        <button onClick={() => go("attention")} className="text-left">
          <StatCard label="Needs attention" value={t.attention} hint="Overdue, expiring or incomplete" />
        </button>
      </section>
      <section>
        <SectionHeading title="Sales pipeline" hint="Open requests by stage, with the value the team has put on them." />
        <Table>
          <thead>
            <tr>
              <Th>Stage</Th>
              <Th>Requests</Th>
              <Th>Value</Th>
            </tr>
          </thead>
          <tbody>
            {[...open, ...data.pipeline.filter((stage) => ["CONTRACTED", "LOST"].includes(stage.stage))].map((stage) => (
              <PipelineRows key={stage.stage} stage={stage} />
            ))}
          </tbody>
        </Table>
      </section>
      <PositionTable data={data} />
      <MoneyByEvent data={data} />
    </>
  );
}

/** A stage of the pipeline, opened to show which clients and which events (the owner, 2026-12-09). */
function PipelineRows({ stage }: { stage: PresidentsBriefing["pipeline"][number] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr onClick={() => stage.count > 0 && setOpen(!open)} className={stage.count > 0 ? "hover:bg-ink-50/60 cursor-pointer" : ""}>
        <Td>
          <span className="text-ink-400 mr-1.5 inline-block w-3">{stage.count > 0 ? (open ? "▾" : "▸") : ""}</span>
          <Badge className={salesStageStyles[stage.stage]}>{stage.label}</Badge>
        </Td>
        <Td>{stage.count}</Td>
        <Td>
          <MoneyTotal amounts={stage.value} />
        </Td>
      </tr>
      {open && (
        <tr>
          <td colSpan={3} className="bg-ink-50/50 border-ink-200/40 border-b px-5 py-3">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-ink-500 text-left text-[11px] tracking-wider uppercase">
                  <th className="py-1 pr-4 font-medium">Client</th>
                  <th className="py-1 pr-4 font-medium">Event</th>
                  <th className="py-1 pr-4 font-medium">Value</th>
                  <th className="py-1 pr-4 font-medium">Owner</th>
                  <th className="py-1 pr-4 font-medium">Last change</th>
                </tr>
              </thead>
              <tbody>
                {stage.requests.map((request) => (
                  <tr key={request.id} className="border-ink-200/40 border-t">
                    <td className="py-1.5 pr-4">
                      <Link href={`/sales/${request.id}`} className="text-brand-700 hover:underline">
                        {request.client}
                      </Link>
                    </td>
                    <td className="py-1.5 pr-4">{request.event ?? "No event yet"}</td>
                    <td className="py-1.5 pr-4">{money(request.value)}</td>
                    <td className="py-1.5 pr-4">{request.owner ?? "—"}</td>
                    <td className="py-1.5 pr-4">{date(request.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

function MoneyCard({ label, amounts, hint }: { label: string; amounts: { currency: string; cents: number }[]; hint?: string }) {
  return (
    <Card>
      <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">{label}</p>
      <p className="text-ink-900 mt-2 text-xl font-semibold">
        <MoneyTotal amounts={amounts} empty="—" />
      </p>
      {hint && <p className="text-ink-500 mt-1 text-xs font-light">{hint}</p>}
    </Card>
  );
}

function Agreements({ data }: { data: PresidentsBriefing }) {
  const [show, setShow] = useState<"all" | AgreementStatus>("all");
  const counts = useMemo(() => {
    const out = new Map<AgreementStatus, number>();
    for (const one of data.clientAgreements) out.set(one.status, (out.get(one.status) ?? 0) + 1);
    return out;
  }, [data.clientAgreements]);
  const rows = data.clientAgreements.filter((one) => show === "all" || one.status === show);
  return (
    <>
      <section>
        <SectionHeading
          title="Client agreements"
          hint="Every offer and agreement made to a client, and every signed client contract — newest first. Signed copy = the signed PDF on file."
          action={
            <select value={show} onChange={(e) => setShow(e.target.value as typeof show)} className="border-ink-200 rounded-lg border bg-white px-2.5 py-1.5 text-sm print:hidden">
              <option value="all">All ({data.clientAgreements.length})</option>
              {(Object.keys(statusLabels) as AgreementStatus[])
                .filter((key) => counts.get(key))
                .map((key) => (
                  <option key={key} value={key}>
                    {statusLabels[key]} ({counts.get(key)})
                  </option>
                ))}
            </select>
          }
        />
        <Table>
          <thead>
            <tr>
              <Th>Client</Th>
              <Th>Event</Th>
              <Th>Status</Th>
              <Th>Sent</Th>
              <Th>Valid until</Th>
              <Th>Signed</Th>
              <Th>Value</Th>
              <Th>Signed copy</Th>
              <Th>Owner</Th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <Td colSpan={9}>
                  <span className="text-ink-500">No agreements here.</span>
                </Td>
              </tr>
            )}
            {rows.map((one) => (
              <tr key={one.id}>
                <Td>
                  {one.salesRequestId ? (
                    <Link href={`/sales/${one.salesRequestId}`} className="text-ink-900 font-medium hover:underline">
                      {one.client.name}
                    </Link>
                  ) : (
                    <span className="text-ink-900 font-medium">{one.client.name}</span>
                  )}
                </Td>
                <Td>{one.event?.name ?? "—"}</Td>
                <Td>
                  <Badge className={statusStyles[one.status]}>{statusLabels[one.status]}</Badge>
                </Td>
                <Td>{date(one.sentOn)}</Td>
                <Td>{one.status === "registered" ? "—" : date(one.validUntil)}</Td>
                <Td>{date(one.signedOn)}</Td>
                <Td>{money(one.value)}</Td>
                <Td>{["signed", "registered", "trusted"].includes(one.status) ? <DocLink href={one.document} /> : <span className="text-ink-400">—</span>}</Td>
                <Td>{one.owner ?? "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
      <section>
        <SectionHeading title="Hotel, landlord and contractor agreements" hint="What we signed to buy — with whether the signed PDF, the payment terms and the cancellation terms are on file." />
        <Table>
          <thead>
            <tr>
              <Th>With</Th>
              <Th>Event</Th>
              <Th>Signed</Th>
              <Th>Value</Th>
              <Th>Signed copy</Th>
              <Th>Still missing</Th>
              <Th>Owner</Th>
            </tr>
          </thead>
          <tbody>
            {data.supplierAgreements.length === 0 && (
              <tr>
                <Td colSpan={7}>
                  <span className="text-ink-500">No supplier contracts yet.</span>
                </Td>
              </tr>
            )}
            {data.supplierAgreements.map((one) => (
              <tr key={one.id}>
                <Td>
                  <Link href={contractHref(one.event.id, one.id)} className="text-ink-900 font-medium hover:underline">
                    {one.counterparty}
                  </Link>
                  <span className="text-ink-500 block text-xs font-light">{one.kind}</span>
                </Td>
                <Td>{one.event.name}</Td>
                <Td>{date(one.signedOn)}</Td>
                <Td>{money(one.value)}</Td>
                <Td>
                  <DocLink href={one.document} />
                </Td>
                <Td>{one.missing.length ? <span className="text-[#a15c00]">{one.missing.join(", ")}</span> : <span className="text-[#0a7a47]">Complete</span>}</Td>
                <Td>{one.owner ?? "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
    </>
  );
}

function Clients({ data }: { data: PresidentsBriefing }) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [onlyBooked, setOnlyBooked] = useState(true);
  const rows = data.clients.filter(
    (client) =>
      (!onlyBooked || client.bookings.some((booking) => !["INITIAL_INTEREST", "LOST"].includes(booking.stageKey))) &&
      `${client.name} ${client.accountManager ?? ""} ${client.bookings.map((booking) => booking.event?.name ?? "").join(" ")}`.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const toggle = (id: string) => setOpen((now) => (now.has(id) ? new Set([...now].filter((one) => one !== id)) : new Set([...now, id])));
  return (
    <section>
      <SectionHeading
        title="Clients and their bookings"
        hint="Each client with a sales request: what they have signed, what is still in the pipeline, what they have paid and still owe, the margin on the rooms sold under their contracts (in US dollars at the day's rate), and whether their company details for the agreement are complete. Click a client for their bookings."
        action={
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <label className="text-ink-600 flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={onlyBooked} onChange={(e) => setOnlyBooked(e.target.checked)} />
              Past first interest only
            </label>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Client, event, account manager…" className="border-ink-200 w-60 rounded-lg border bg-white px-3 py-1.5 text-sm" />
          </div>
        }
      />
      <Table>
        <thead>
          <tr>
            <Th>Client</Th>
            <Th>Account manager</Th>
            <Th>Requests</Th>
            <Th>Contracted</Th>
            <Th>In the pipeline</Th>
            <Th>Received</Th>
            <Th>Outstanding</Th>
            <Th>Margin (US$)</Th>
            <Th>Company details</Th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <Td colSpan={9}>
                <span className="text-ink-500">No clients match.</span>
              </Td>
            </tr>
          )}
          {rows.map((client) => (
            <ClientRows key={client.id} client={client} open={open.has(client.id)} toggle={() => toggle(client.id)} />
          ))}
        </tbody>
      </Table>
    </section>
  );
}

function ClientRows({ client, open, toggle }: { client: PresidentsBriefing["clients"][number]; open: boolean; toggle: () => void }) {
  return (
    <>
      <tr onClick={toggle} className="hover:bg-ink-50/60 cursor-pointer">
        <Td>
          <span className="text-ink-400 mr-1.5 inline-block w-3">{open ? "▾" : "▸"}</span>
          <span className="text-ink-900 font-medium">{client.name}</span>
        </Td>
        <Td>{client.accountManager ?? "—"}</Td>
        <Td>{client.bookings.length}</Td>
        <Td>
          <MoneyTotal amounts={client.contracted} />
        </Td>
        <Td>
          <MoneyTotal amounts={client.pipeline} />
        </Td>
        <Td>
          <MoneyTotal amounts={client.received} />
        </Td>
        <Td>
          <MoneyTotal amounts={client.outstanding} />
        </Td>
        <Td>
          <Margin amounts={client.margin} />
        </Td>
        <Td>{client.detailsMissing.length ? <span className="text-[#a15c00]">Missing {client.detailsMissing.join(", ")}</span> : <span className="text-[#0a7a47]">Complete</span>}</Td>
      </tr>
      {open && (
        <tr>
          <td colSpan={9} className="bg-ink-50/50 border-ink-200/40 border-b px-5 py-3">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-ink-500 text-left text-[11px] tracking-wider uppercase">
                  <th className="py-1 pr-4 font-medium">Event</th>
                  <th className="py-1 pr-4 font-medium">Stage</th>
                  <th className="py-1 pr-4 font-medium">Value</th>
                  <th className="py-1 pr-4 font-medium">Contract</th>
                  <th className="py-1 pr-4 font-medium">Margin (US$)</th>
                  <th className="py-1 pr-4 font-medium">Room-nights sold</th>
                  <th className="py-1 pr-4 font-medium">Blocked</th>
                  <th className="py-1 pr-4 font-medium">Owner</th>
                </tr>
              </thead>
              <tbody>
                {client.bookings.map((booking) => (
                  <tr key={booking.id} className="border-ink-200/40 border-t">
                    <td className="py-1.5 pr-4">
                      <Link href={`/sales/${booking.id}`} className="text-brand-700 hover:underline">
                        {booking.event?.name ?? "No event yet"}
                      </Link>
                    </td>
                    <td className="py-1.5 pr-4">
                      <Badge className={salesStageStyles[booking.stageKey as keyof typeof salesStageStyles]}>{booking.stage}</Badge>
                    </td>
                    <td className="py-1.5 pr-4">{money(booking.value)}</td>
                    <td className="py-1.5 pr-4">
                      {booking.contracted ? (
                        <>
                          {money(booking.contracted)} {!booking.signedCopy && <span className="text-[12px] text-[#c03654]">· no signed copy</span>}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-1.5 pr-4">
                      <Margin amounts={booking.margin} />
                    </td>
                    <td className="py-1.5 pr-4">{booking.roomNightsSold || "—"}</td>
                    <td className="py-1.5 pr-4">{booking.roomNightsBlocked || "—"}</td>
                    <td className="py-1.5 pr-4">{booking.owner ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Link href={`/clients/${client.id}`} className="text-brand-700 mt-2 inline-block text-xs font-medium hover:underline">
              Open the client →
            </Link>
          </td>
        </tr>
      )}
    </>
  );
}

/** A margin, in red when we lose money on it. */
const Margin = ({ amounts }: { amounts: { currency: string; cents: number }[] }) => (
  <span className={amounts.some((one) => one.cents < 0) ? "text-[#c03654]" : ""}>
    <MoneyTotal amounts={amounts} />
  </span>
);

function Position({ data }: { data: PresidentsBriefing }) {
  return (
    <>
      <PositionTable data={data} />
      <MoneyByEvent data={data} />
    </>
  );
}

/** The money per event, in US dollars at the day's rate (the owner, 2026-12-09). */
function MoneyByEvent({ data }: { data: PresidentsBriefing }) {
  return (
    <section>
      <SectionHeading
        title="Money by event"
        hint={`In US dollars at the exchange rate of ${data.rateDate ? formatDate(new Date(data.rateDate)) : "the day"}. Revenue from rooms sold, the cost of rooms bought, and what that leaves. Bought, not yet sold: what rooms nobody has taken — neither sold nor blocked — cost us. Still to buy: what rooms we sold but have not bought yet will cost, at the rate agreed or the room type's indicative price.`}
      />
      <Table>
        <thead>
          <tr>
            <Th>Event</Th>
            <Th>Contracted revenue</Th>
            <Th>Committed cost</Th>
            <Th>Margin on sold rooms</Th>
            <Th>Margin still in the pipeline</Th>
            <Th>Bought, not yet sold</Th>
            <Th>Still to buy for rooms sold</Th>
          </tr>
        </thead>
        <tbody>
          {data.position.map(({ event, usd }) => (
            <tr key={event.id}>
              <Td>
                <Link href={`/events/${event.id}`} className="text-ink-900 font-medium hover:underline">
                  {event.name}
                </Link>
              </Td>
              <Td>{usd ? <MoneyTotal amounts={usd.revenue} /> : "—"}</Td>
              <Td>{usd ? <MoneyTotal amounts={usd.cost} /> : "—"}</Td>
              <Td>{usd ? <MoneyTotal amounts={usd.margin} /> : "—"}</Td>
              <Td>{usd ? <MoneyTotal amounts={usd.pipelineMargin} /> : "—"}</Td>
              <Td>{usd ? <MoneyTotal amounts={usd.unsoldCost} /> : "—"}</Td>
              <Td>{usd ? <MoneyTotal amounts={usd.costAtRisk} /> : "—"}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}

function PositionTable({ data }: { data: PresidentsBriefing }) {
  return (
    <section>
      <SectionHeading
        title="Sales vs acquisitions"
        hint="Room-nights per event. Short = sold or blocked for a client but not bought yet (we owe rooms). Long = bought but not sold (rooms we carry)."
      />
      <Table>
        <thead>
          <tr>
            <Th>Event</Th>
            <Th>Dates</Th>
            <Th>Bought</Th>
            <Th>On option</Th>
            <Th>Sold</Th>
            <Th>Blocked</Th>
            <Th>Short</Th>
            <Th>Long</Th>
            <Th>Sold of bought</Th>
          </tr>
        </thead>
        <tbody>
          {data.position.map(({ event, summary }) => (
            <tr key={event.id}>
              <Td>
                <Link href={`/events/${event.id}`} className="text-ink-900 font-medium hover:underline">
                  {event.name}
                </Link>
              </Td>
              <Td>
                <span className="whitespace-nowrap">
                  {formatDate(event.startDate)} – {formatDate(event.endDate)}
                </span>
              </Td>
              {summary ? (
                <>
                  <Td>{summary.bought.toLocaleString()}</Td>
                  <Td>{summary.onOption.toLocaleString()}</Td>
                  <Td>{summary.sold.toLocaleString()}</Td>
                  <Td>{summary.blocked.toLocaleString()}</Td>
                  <Td>{summary.short ? <span className="font-medium text-[#c03654]">{summary.short.toLocaleString()}</span> : "0"}</Td>
                  <Td>{summary.long ? <span className="font-medium text-[#a15c00]">{summary.long.toLocaleString()}</span> : "0"}</Td>
                  <Td>{summary.bought ? `${Math.round((summary.sold / summary.bought) * 100)}%` : "—"}</Td>
                </>
              ) : (
                <>
                  {Array.from({ length: 7 }, (_, i) => (
                    <Td key={i}>
                      <span className="text-ink-400">—</span>
                    </Td>
                  ))}
                </>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}

function Attention({ data }: { data: PresidentsBriefing }) {
  const a = data.attention;
  const List = ({ title, hint, count, children }: { title: string; hint: string; count: number; children: React.ReactNode }) => (
    <section>
      <SectionHeading title={`${title} (${count})`} hint={hint} />
      {count === 0 ? <p className="text-sm text-[#0a7a47]">Nothing here.</p> : <Card className="p-0">{children}</Card>}
    </section>
  );
  const Row = ({ href, left, right, tone }: { href?: string; left: React.ReactNode; right: React.ReactNode; tone?: "red" | "amber" }) => (
    <div className="border-ink-200/40 flex flex-wrap items-baseline justify-between gap-3 border-b px-5 py-3 text-sm last:border-b-0">
      <div>{href ? <Link href={href} className="text-ink-900 font-medium hover:underline">{left}</Link> : left}</div>
      <div className={tone === "red" ? "text-[#c03654]" : tone === "amber" ? "text-[#a15c00]" : "text-ink-600"}>{right}</div>
    </div>
  );
  return (
    <div className="space-y-6">
      <List title="Overdue payments" hint="Due before today and not marked paid — money a client owes us, or we owe a supplier." count={a.overdue.length}>
        {a.overdue.map((one) => (
          <Row
            key={one.id}
            href={contractHref(one.event.id, one.contractId)}
            left={`${one.party === "CLIENT" ? "From" : "To"} ${one.counterparty} · ${one.event.name}`}
            right={`${money(one.amount)} · due ${date(one.dueOn)}`}
            tone="red"
          />
        ))}
      </List>
      <List title="Cancellation deadlines passed or in the next 60 days" hint="After each date, cancelling costs us (hotels) or the client owes us (clients). Mark them handled on the contract." count={a.cutoffs.length}>
        {a.cutoffs.map((one) => (
          <Row
            key={one.id}
            href={contractHref(one.event.id, one.contractId)}
            left={`${one.party === "CLIENT" ? "Client" : "Supplier"}: ${one.counterparty} · ${one.event.name}`}
            right={`${cancellationKindLabels[one.kind]} — ${one.passed ? "passed " : ""}${date(one.cutoffOn)}`}
            tone={one.passed ? "red" : "amber"}
          />
        ))}
      </List>
      <List title="Options and blocks lapsed or lapsing within 30 days" hint="Hotel options we hold and client blocks whose date has passed or falls in the next 30 days — nothing is released on its own." count={a.deadlines.length}>
        {a.deadlines.map((one) => (
          <Row
            key={one.key + one.event.id}
            href={`/events/${one.event.id}`}
            left={`${one.propertyName} · ${one.categoryName}${one.clientName ? ` · ${one.clientName}` : ""} · ${one.event.name}`}
            right={`${one.headline} — ${one.daysAway < 0 ? "passed " : ""}${date(one.date)} · ${one.rooms} rooms, ${one.nights} nights`}
            tone={one.daysAway < 0 ? "red" : "amber"}
          />
        ))}
      </List>
      <List title="Rooms sold but not bought" hint="Room-nights a client holds that we have not bought from a hotel yet." count={a.short.length}>
        {a.short.map((one) => (
          <Row key={one.event.id} href={`/events/${one.event.id}`} left={one.event.name} right={`${one.nights.toLocaleString()} room-nights short`} tone="red" />
        ))}
      </List>
      <List title="Offers expired without a signature" hint="The offer's holding date has passed and the client has not signed." count={a.expiredOffers.length}>
        {a.expiredOffers.map((one) => (
          <Row key={one.id} href={`/sales/${one.salesRequestId}`} left={`${one.client.name} · ${one.event?.name ?? ""}`} right={`expired ${date(one.validUntil)} · ${money(one.value)}`} tone="amber" />
        ))}
      </List>
      <List title="Trusted, signed copy still to come" hint="Rooms sold on the strength of a trust guarantee — the signed agreement is not on file yet." count={a.trustedWithoutCopy.length}>
        {a.trustedWithoutCopy.map((one) => (
          <Row key={one.id} href={`/sales/${one.salesRequestId}`} left={`${one.client.name} · ${one.event?.name ?? ""}`} right={money(one.value)} tone="amber" />
        ))}
      </List>
      <List title="Contracts with something missing" hint="A contract without its total, payment terms, cancellation terms or the signed PDF." count={a.incompleteContracts.length}>
        {a.incompleteContracts.map((one) => (
          <Row key={one.id} href={contractHref(one.event.id, one.id)} left={`${one.party === "CLIENT" ? "Client" : "Supplier"}: ${one.counterparty} · ${one.event.name}`} right={`missing ${one.missing.join(", ")}`} tone="amber" />
        ))}
      </List>
      <List title="Clients in negotiation or contracted with company details missing" hint="What the agreement needs from them: company name, registered address, registration number, a signatory." count={a.clientsMissingDetails.length}>
        {a.clientsMissingDetails.map((one) => (
          <Row key={one.id} href={`/clients/${one.id}`} left={one.name} right={`missing ${one.detailsMissing.join(", ")}`} tone="amber" />
        ))}
      </List>
    </div>
  );
}
