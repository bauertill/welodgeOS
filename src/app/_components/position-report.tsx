"use client";

import { useState } from "react";

import { Select } from "~/app/_components/form";
import {
  Card,
  Collapsible,
  EmptyState,
  MoneyTotal,
  SeverityBadge,
  StatCard,
  Table,
  Td,
  Th,
} from "~/app/_components/ui";
import { useUsd } from "~/app/_components/in-usd";
import { formatDate, formatMoney, formatRange } from "~/lib/format";
import type { Severity } from "~/lib/position";
import { api } from "~/trpc/react";

/**
 * §5.1–5.3 and §7 — what we hold, what we promised, where we are exposed, and
 * what it is worth.
 *
 * Everything here is derived on read from the room-nights. Nothing is stored,
 * so a figure on this page can never disagree with the stock sheet it came
 * from. No currency is ever converted: a total that spans two currencies says
 * both (invariant §4.5.9).
 */
export function PositionReport({ eventId }: { eventId: string }) {
  const [propertyId, setPropertyId] = useState("");
  const scope = { eventId, propertyId: propertyId || undefined };

  const structure = api.inventory.structure.useQuery({ eventId });
  const summary = api.reporting.summary.useQuery(scope);
  const exposure = api.reporting.exposure.useQuery(scope);
  const availability = api.reporting.availability.useQuery(scope);
  const money = api.reporting.financials.useQuery(scope);
  const position = api.reporting.position.useQuery(scope);
  const clients = api.reporting.byClient.useQuery(scope);

  const properties = structure.data ?? [];
  const stats = summary.data;

  if (summary.isLoading) {
    return (
      <Card>
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      </Card>
    );
  }

  if (!stats || stats.roomNights === 0) {
    return (
      <EmptyState
        title="No inventory yet"
        description="Nothing has been recorded on the Inventory tab's stock sheet yet. Once rooms are bought, blocked or sold there, this page shows where they leave us."
      />
    );
  }

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Room-nights"
          value={stats.roomNights}
          hint={`${stats.rooms} rooms in this event`}
        />
        <StatCard
          label="Bought"
          value={stats.bought}
          hint={`${stats.onOption} more on option`}
        />
        <StatCard
          label="Sold"
          value={stats.sold}
          hint={`${stats.blocked} blocked · ${stats.contested} room-nights another client is also asking for`}
        />
        <StatCard
          label="Short"
          value={stats.short}
          hint={`Sold or blocked but not bought · ${stats.long} bought and unsold`}
        />
      </div>

      {properties.length > 1 && (
        <Select
          value={propertyId}
          onChange={(e) => setPropertyId(e.target.value)}
          className="w-auto"
        >
          <option value="">Every property</option>
          {properties.map((property) => (
            <option key={property.id} value={property.id}>
              {property.name}
            </option>
          ))}
        </Select>
      )}

      {/* --- §5.3 availability ---------------------------------------------- */}
      <Collapsible
        title="What we can still offer"
        hint="Whole rooms free on every night of the window — a room free for 19 nights of 21 counts for nothing, because we sell whole stays."
      >
        <Table>
          <thead>
            <tr>
              <Th>Property</Th>
              <Th>Room type</Th>
              <Th>Window</Th>
              <Th>In inventory</Th>
              <Th>Available</Th>
            </tr>
          </thead>
          <tbody>
            {(availability.data ?? []).map((row) => (
              <tr key={row.categoryId}>
                <Td>{row.propertyName}</Td>
                <Td>{row.categoryName}</Td>
                <Td>
                  <span className="whitespace-nowrap">
                    {formatRange(row.from, row.to)}
                  </span>
                  <span className="text-ink-500 block text-xs font-light">
                    {row.nights} nights
                  </span>
                </Td>
                <Td>{row.slots}</Td>
                <Td>
                  <span className="font-medium">{row.genuinelyFree}</span>
                  {row.offerable > row.genuinelyFree && (
                    <span className="text-ink-500 block text-xs font-light">
                      Up to {row.offerable} if blocks lapse
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="text-ink-500 mt-2 text-xs font-light">
          Only rooms we have secured count — a night still in negotiation is not
          something we can offer. A block still counts as taken until it lapses
          or is released.
        </p>
      </Collapsible>

      {/* --- §5.2 exposure -------------------------------------------------- */}
      <Collapsible
        title="Exposure"
        hint="Every night where what we promised the client is stronger than what we secured from the supplier — and the other way round."
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <Card>
            <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">
              Short — promised, not bought
            </p>
            <p className="text-ink-900 mt-2 text-3xl font-semibold">
              {(exposure.data?.short.soldNights ?? 0) +
                (exposure.data?.short.blockedNights ?? 0)}
            </p>
            <p className="text-ink-500 mt-1 text-xs font-light">
              {exposure.data?.short.soldNights ?? 0} sold and{" "}
              {exposure.data?.short.blockedNights ?? 0} blocked room-nights we do
              not own. Selling before buying is allowed — it is the business —
              but it is never invisible.
            </p>
            <dl className="mt-4 space-y-1.5 text-[13px]">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-500 font-light">Cost we have not secured</dt>
                <dd>
                  <MoneyTotal amounts={exposure.data?.short.unsecuredCost ?? []} />
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-ink-500 font-light">Revenue we could fail to deliver</dt>
                <dd>
                  <MoneyTotal amounts={exposure.data?.short.revenueAtRisk ?? []} />
                </dd>
              </div>
            </dl>
            {(exposure.data?.short.unpriced ?? 0) > 0 && (
              <p className="text-ink-500 mt-3 text-xs font-light">
                {exposure.data!.short.unpriced} of these nights cannot be valued
                — no rate has been negotiated and the category carries no
                indicative price.
              </p>
            )}
          </Card>

          <Card>
            <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">
              Long — bought, nobody on it
            </p>
            <p className="text-ink-900 mt-2 text-3xl font-semibold">
              {exposure.data?.long.nights ?? 0}
            </p>
            <p className="text-ink-500 mt-1 text-xs font-light">
              Room-nights we own with no client holding them. Money sitting on
              the book.
            </p>
            <dl className="mt-4 space-y-1.5 text-[13px]">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-500 font-light">Committed cost</dt>
                <dd>
                  <MoneyTotal amounts={exposure.data?.long.committedCost ?? []} />
                </dd>
              </div>
            </dl>
          </Card>

          <Card>
            <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">
              Deadline — runs out this week
            </p>
            <p className="text-ink-900 mt-2 text-3xl font-semibold">
              {exposure.data?.deadline.nights ?? 0}
            </p>
            <p className="text-ink-500 mt-1 text-xs font-light">
              Room-nights whose option or block expires inside the reminder
              window.
            </p>
            <dl className="mt-4 space-y-1.5 text-[13px]">
              <div className="flex justify-between gap-4">
                <dt className="text-ink-500 font-light">Value at stake</dt>
                <dd>
                  <MoneyTotal amounts={exposure.data?.deadline.value ?? []} />
                </dd>
              </div>
            </dl>
          </Card>
        </div>
      </Collapsible>

      {/* --- §7 money ------------------------------------------------------- */}
      <Collapsible
        title="Money"
        hint="Summed over room-nights, per currency, with the total in US dollars at today's rate beneath. A margin bought in one currency and sold in another uses the rate locked when its contract was signed (today's until then)."
      >
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <MoneyCard
            label="Committed cost"
            hint="What we owe suppliers for nights we have bought"
            amounts={money.data?.committedCost ?? []}
          />
          <MoneyCard
            label="Contracted revenue"
            hint="What clients owe us for nights they have bought"
            amounts={money.data?.contractedRevenue ?? []}
          />
          <MoneyCard
            label="Realised margin"
            hint="Only on nights that are both bought and sold"
            amounts={money.data?.realisedMargin ?? []}
          />
          <MoneyCard
            label="Pipeline margin"
            hint="Not yet both bought and sold. Never added to realised margin."
            amounts={money.data?.pipelineMargin ?? []}
          />
          <MoneyCard
            label="Cost at risk"
            hint="What it will cost to buy what we have already sold"
            amounts={money.data?.costAtRisk ?? []}
          />
          <MoneyCard
            label="Idle cost"
            hint="What we are paying for nights nobody has taken"
            amounts={money.data?.idleCost ?? []}
          />
        </div>
        {(money.data?.marginLocked ?? 0) > 0 && (
          <p className="text-ink-500 mt-3 text-xs font-light">
            {money.data!.marginLocked} room-nights are bought in one currency
            and sold in another: their margin is in the selling currency, with
            the buying price converted at the rate locked when the contracts
            were signed.
          </p>
        )}
        {(money.data?.marginConverted ?? 0) > 0 && (
          <p className="text-ink-500 mt-3 text-xs font-light">
            {money.data!.marginConverted} room-nights are bought in one currency
            and sold in another under a contract not signed yet: their margin
            uses today&apos;s European Central Bank rate
            {money.data!.rateDate ? ` (${formatDate(new Date(`${money.data!.rateDate}T00:00:00Z`))})` : ""} until the
            contract is signed, when the rate locks.
          </p>
        )}
        {(money.data?.marginNotComparable ?? 0) > 0 && (
          <p className="text-ink-500 mt-3 text-xs font-light">
            {money.data!.marginNotComparable} room-nights are bought and sold in
            different currencies and today&apos;s rate could not be fetched, so
            their margin is left out for now rather than guessed.
          </p>
        )}
      </Collapsible>

      {/* --- per client (the owner, 2026-12-14) ------------------------------ */}
      <Collapsible
        title="By client"
        hint="Each client's room-nights and what they earn us. Realised margin is on nights both bought and sold; pipeline margin on nights sold but not bought yet — never added together."
      >
        {(clients.data ?? []).length === 0 ? (
          <p className="text-ink-500 text-sm font-light">No room-nights sold or blocked for a client yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Client</Th>
                <Th>Sold</Th>
                <Th>Blocked</Th>
                <Th>Revenue</Th>
                <Th>Realised margin</Th>
                <Th>Pipeline margin</Th>
              </tr>
            </thead>
            <tbody>
              {(clients.data ?? []).map((row) => (
                <tr key={row.clientId}>
                  <Td>
                    <a href={`/clients/${row.clientId}`} className="text-brand-700 hover:underline">
                      {row.clientName}
                    </a>
                  </Td>
                  <Td>
                    {row.soldNights || "—"}
                    {row.soldNights > 0 && (
                      <span className="text-ink-500 block text-xs font-light">
                        {row.soldAndBought === row.soldNights ? "all bought" : `${row.soldAndBought} bought · ${row.soldNights - row.soldAndBought} short`}
                      </span>
                    )}
                  </Td>
                  <Td>{row.blockedNights || "—"}</Td>
                  <Td>
                    <MoneyTotal amounts={row.revenue} empty="—" />
                  </Td>
                  <Td>
                    <MoneyTotal amounts={row.realisedMargin} empty="—" />
                    {row.realisedPercent !== null && (
                      <span className="text-ink-500 block text-xs font-light">{(row.realisedPercent * 100).toFixed(1)}% of what those nights bring in</span>
                    )}
                  </Td>
                  <Td>
                    <MoneyTotal amounts={row.pipelineMargin} empty="—" />
                    {row.unpriced > 0 && (
                      <span className="text-ink-500 block text-xs font-light">
                        {row.unpriced} sold {row.unpriced === 1 ? "night" : "nights"} without both prices — no margin yet
                      </span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Collapsible>

      {/* --- §5.1 position per night ---------------------------------------- */}
      <Collapsible
        title="Night by night"
        hint="What we hold, what we promised and who else is asking, for every night of the event."
      >
        <Table>
          <thead>
            <tr>
              <Th>Night</Th>
              <Th>Property</Th>
              <Th>Room type</Th>
              <Th>Bought</Th>
              <Th>Option</Th>
              <Th>Sold</Th>
              <Th>Blocked</Th>
              <Th>Asking</Th>
              <Th>Short</Th>
              <Th>Long</Th>
              <Th>{""}</Th>
            </tr>
          </thead>
          <tbody>
            {(position.data ?? []).map((cell) => (
              <tr key={`${cell.categoryId}-${cell.date.toISOString()}`}>
                <Td>
                  <span className="whitespace-nowrap">
                    {formatDate(cell.date)}
                  </span>
                </Td>
                <Td>{cell.propertyName}</Td>
                <Td>{cell.categoryName}</Td>
                <Td>{cell.bought}</Td>
                <Td>{cell.option}</Td>
                <Td>{cell.soldCount}</Td>
                <Td>{cell.blocked}</Td>
                <Td>
                  {cell.requestingClients === 0 ? (
                    "—"
                  ) : (
                    <>
                      {cell.roomsRequested}
                      <span className="text-ink-500 block text-xs font-light">
                        {cell.requestingClients}{" "}
                        {cell.requestingClients === 1 ? "client" : "clients"}
                      </span>
                    </>
                  )}
                </Td>
                <Td>{cell.short || "—"}</Td>
                <Td>{cell.long || "—"}</Td>
                <Td>
                  <SeverityBadge severity={cell.severity as Severity} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="text-ink-500 mt-2 text-xs font-light">
          <strong className="font-medium">Short</strong> is sold but not owned.{" "}
          <strong className="font-medium">Long</strong> is owned with no client
          holding it. <strong className="font-medium">Asking</strong> counts soft
          requests, which lock nothing — several clients may want the same night,
          and that pressure is what drives the push to acquire.
        </p>
      </Collapsible>
    </div>
  );
}

function MoneyCard({
  label,
  hint,
  amounts,
}: {
  label: string;
  hint: string;
  amounts: { currency: string; cents: number }[];
}) {
  return (
    <Card>
      <p className="text-ink-500 text-[11px] font-medium tracking-wider uppercase">
        {label}
      </p>
      <p className="text-ink-900 mt-2 text-2xl font-semibold">
        <MoneyTotal amounts={amounts} empty="—" />
      </p>
      <UsdTotal amounts={amounts} />
      <p className="text-ink-500 mt-1 text-xs font-light">{hint}</p>
    </Card>
  );
}

/**
 * Beneath a total with anything but dollars in it: the whole of it in US
 * dollars at today's rate — a guide, the amounts stay in their currencies.
 */
function UsdTotal({ amounts }: { amounts: { currency: string; cents: number }[] }) {
  const toUsd = useUsd();
  if (!amounts.some((amount) => amount.currency !== "USD")) return null;
  let usd = 0;
  for (const amount of amounts) {
    const converted = amount.currency === "USD" ? amount.cents : toUsd(amount.cents, amount.currency);
    if (converted === null) return null;
    usd += converted;
  }
  return (
    <p className="text-ink-500 mt-0.5 text-xs font-light" title="At today's European Central Bank rate. A guide only — the amounts stay in their currencies.">
      ≈ {formatMoney(usd, "USD")} in all, at today&apos;s rate
    </p>
  );
}
