import type { PrismaClient } from "generated/prisma";

import { addDays, dayKey, daysUntil, today } from "~/lib/dates";
import { cancellationKindLabels, contractHref, isSettled, paymentAmount, paymentStatusLabels, percent } from "~/lib/finance";
import { formatDate, formatMoney } from "~/lib/format";
import { dueReminder, HOLD_REMINDER_DAYS, LOOKAHEAD_DAYS } from "~/lib/position";
import { deadlines, type DeadlineGroup } from "~/lib/reporting";
import { layoutEmail, sendEmail } from "~/server/email";
import { flatten, nightInclude } from "~/server/inventory";
import { DEFAULT_TIME_ZONE, localNow, notify, SUMMARY_HOUR } from "~/server/notify";

/**
 * Payment and cancellation deadlines (doc §7.1, the owner 2026-11-20): the
 * contract's account manager is emailed a month before, a week before and on
 * the day — the days changeable on each contract — and every Friday morning
 * gets one email of their payments that are overdue.
 */

const when = (left: number) => (left === 0 ? "today" : left === 1 ? "tomorrow" : `in ${left} days`);

/** Who hears of a contract's deadline: whoever manages the contract, and every account manager on its deal. */
const remindWhom = (contract: { ownerId: string | null; salesRequest: { ownerId: string | null; coOwners: { id: string }[] } | null }) => [
  ...new Set([contract.ownerId, contract.salesRequest?.ownerId ?? null, ...(contract.salesRequest?.coOwners.map((one) => one.id) ?? [])].filter((id): id is string => Boolean(id))),
];

const contractSelect = {
  id: true,
  name: true,
  party: true,
  ownerId: true,
  // A client contract's deal: its account managers are reminded too (the owner, 2026-12-14).
  salesRequest: { select: { ownerId: true, coOwners: { select: { id: true } } } },
  reminderDays: true,
  totalCents: true,
  taxCents: true,
  currency: true,
  paymentInstructions: true,
  eventId: true,
  event: { select: { name: true } },
  property: { select: { name: true } },
  client: { select: { name: true } },
  contractor: { select: { name: true } },
} as const;

const withWhom = (contract: { property: { name: string } | null; client: { name: string } | null; contractor: { name: string } | null }) =>
  contract.property?.name ?? contract.contractor?.name ?? contract.client?.name ?? null;
const dash = (who: string | null) => (who ? ` — ${who}` : "");


async function firstTime(db: PrismaClient, key: string) {
  const done = await db.deadlineReminderSent.findUnique({ where: { key } });
  return !done;
}

/**
 * The daily run: write each reminder that has come into the account
 * manager's bell, to be emailed at once (EMAILED_KINDS). Each goes once per
 * deadline, date and reminder day.
 */
export async function sendDeadlineReminders(db: PrismaClient) {
  const day = today();
  const horizon = addDays(day, 366);
  let sent = 0;

  const payments = await db.contractPayment.findMany({
    where: { dueOn: { gte: day, lte: horizon }, status: { notIn: ["PAID", "REFUND"] }, contract: { OR: [{ ownerId: { not: null } }, { salesRequestId: { not: null } }] } },
    select: { id: true, description: true, dueOn: true, percentBasisPoints: true, amountCents: true, plusTaxes: true, status: true, contract: { select: contractSelect } },
  });
  for (const payment of payments) {
    const { contract } = payment;
    const left = daysUntil(payment.dueOn, day);
    const reminder = dueReminder(contract.reminderDays, left);
    if (reminder === null) continue;
    const key = `pay:${payment.id}:${dayKey(payment.dueOn)}:${reminder}`;
    if (!(await firstTime(db, key))) continue;
    const amount = paymentAmount(payment, contract);
    const who = withWhom(contract);
    await notify(db, {
      to: remindWhom(contract),
      actorId: null,
      kind: "PAYMENT_DUE",
      title: `Payment due ${when(left)}: ${payment.description}${dash(who)}`,
      body: [
        `${contract.name} · ${contract.event.name}`,
        `${contract.party === "SUPPLIER" ? `We pay${who ? ` ${who}` : ""}` : `${who ?? "The client"} pays us`}${amount !== null && contract.currency ? ` ${formatMoney(amount, contract.currency)}` : ""} on ${formatDate(payment.dueOn)} · ${paymentStatusLabels[payment.status]}`,
        ...(contract.paymentInstructions ? [`📌 ${contract.paymentInstructions}`] : []),
      ].join("\n"),
      link: contractHref(contract.eventId, contract.id),
    });
    await db.deadlineReminderSent.create({ data: { key } });
    sent += 1;
  }

  const cutoffs = await db.contractCancellation.findMany({
    where: { cutoffOn: { gte: day, lte: horizon }, handledOn: null, contract: { OR: [{ ownerId: { not: null } }, { salesRequestId: { not: null } }] } },
    select: { id: true, kind: true, cutoffOn: true, percentBasisPoints: true, appliesTo: true, roomType: true, feeBasisPoints: true, remarks: true, contract: { select: contractSelect } },
  });
  for (const cutoff of cutoffs) {
    const { contract } = cutoff;
    const left = daysUntil(cutoff.cutoffOn, day);
    const reminder = dueReminder(contract.reminderDays, left);
    if (reminder === null) continue;
    const key = `cut:${cutoff.id}:${dayKey(cutoff.cutoffOn)}:${reminder}`;
    if (!(await firstTime(db, key))) continue;
    const what = [percent(cutoff.percentBasisPoints), cutoff.appliesTo, cutoff.roomType].filter(Boolean).join(" · ");
    const fee = cutoff.feeBasisPoints !== null ? `with a ${percent(cutoff.feeBasisPoints)} fee` : null;
    await notify(db, {
      to: remindWhom(contract),
      actorId: null,
      kind: "CANCELLATION_DUE",
      title: `Cancellation deadline ${when(left)}: ${cancellationKindLabels[cutoff.kind]}${dash(withWhom(contract))}`,
      body: [
        `${contract.name} · ${contract.event.name}`,
        `Deadline ${formatDate(cutoff.cutoffOn)}${what ? ` · ${what}` : ""}${fee ? ` ${fee}` : ""}`,
        ...(cutoff.remarks ? [cutoff.remarks] : []),
        "Mark it handled on the contract once it is dealt with.",
      ].join("\n"),
      link: contractHref(contract.eventId, contract.id),
    });
    await db.deadlineReminderSent.create({ data: { key } });
    sent += 1;
  }
  return sent;
}

/**
 * Every Friday at 8:00 in each person's own time: one email of the payments
 * overdue on the contracts they manage — not paid, the due date gone.
 * Nothing on a week with none; never twice on the same Friday.
 */
export async function sendOverdueDigests(db: PrismaClient, at = new Date()) {
  const people = await db.user.findMany({
    where: { email: { not: null }, emailNotifications: { not: "NONE" }, contractsManaged: { some: {} } },
    select: { id: true, email: true, name: true, timeZone: true, overdueSentAt: true },
  });
  let sent = 0;
  for (const person of people) {
    let zone = person.timeZone ?? DEFAULT_TIME_ZONE;
    try {
      localNow(zone, at);
    } catch {
      zone = DEFAULT_TIME_ZONE;
    }
    const now = localNow(zone, at);
    if (now.weekday !== "Fri" || now.hour !== SUMMARY_HOUR) continue;
    if (person.overdueSentAt && localNow(zone, person.overdueSentAt).day === now.day) continue;
    await db.user.update({ where: { id: person.id }, data: { overdueSentAt: at } });
    const overdue = await db.contractPayment.findMany({
      where: { dueOn: { lt: today() }, status: { notIn: ["PAID", "REFUND"] }, contract: { ownerId: person.id } },
      select: { id: true, description: true, dueOn: true, percentBasisPoints: true, amountCents: true, plusTaxes: true, status: true, contract: { select: contractSelect } },
      orderBy: { dueOn: "asc" },
      take: 100,
    });
    const items = overdue
      .filter((payment) => !isSettled(payment.status))
      .map((payment) => {
        const { contract } = payment;
        const amount = paymentAmount(payment, contract);
        const late = -daysUntil(payment.dueOn);
        return {
          title: `${payment.description}${dash(withWhom(contract))}`,
          body: [
            `${contract.name} · ${contract.event.name}`,
            `${contract.party === "SUPPLIER" ? "We pay" : "They pay us"}${amount !== null && contract.currency ? ` ${formatMoney(amount, contract.currency)}` : ""} · due ${formatDate(payment.dueOn)}, ${late} ${late === 1 ? "day" : "days"} ago · ${paymentStatusLabels[payment.status]}`,
            ...(contract.paymentInstructions ? [`📌 ${contract.paymentInstructions}`] : []),
          ].join("\n"),
          link: contractHref(contract.eventId, contract.id),
        };
      });
    if (!items.length) continue;
    const subject = `${items.length} overdue ${items.length === 1 ? "payment" : "payments"} on your contracts`;
    const { text, html } = layoutEmail(`Good morning${person.name ? `, ${person.name.split(" ")[0]}` : ""} — these payments are overdue. Mark each paid on its contract once it is:`, items);
    if (await sendEmail({ to: person.email!, subject, text, html })) sent += 1;
  }
  return sent;
}

// ---------------------------------------------------------------------------
// Option deadlines and clients' deadlines on the stock sheet (doc §4.6)
// ---------------------------------------------------------------------------

type OwnerScope = Pick<DeadlineGroup, "key" | "kind" | "propertyId" | "clientId" | "ownerIds" | "salesRequestIds">;

/**
 * Who owns each deadline on the Deadlines page, and so gets its emails (the
 * owner, "Deadlines reworked"). Whoever is named on the nights — the rep with
 * the hotel for an option, the rep with the client for a client's deadline
 * (doc §4.7). With nobody named: for an option, whoever looks after the
 * property on the event; for a client's deadline, the sales request's account
 * managers, else the client's. Failing all that, the event's accommodation
 * managers — so no deadline goes unwatched.
 */
export async function deadlineOwners(db: PrismaClient, eventId: string, groups: OwnerScope[]) {
  const unnamed = groups.filter((group) => !group.ownerIds.length);
  const propertyIds = [...new Set(unnamed.filter((group) => group.kind === "option").map((group) => group.propertyId))];
  const requestIds = [...new Set(unnamed.flatMap((group) => group.salesRequestIds))];
  const clientIds = [...new Set(unnamed.map((group) => group.clientId).filter((id): id is string => Boolean(id)))];
  const [entries, requests, clients, event] = await Promise.all([
    propertyIds.length
      ? db.scoutingEntry.findMany({ where: { eventId, propertyId: { in: propertyIds }, accountManagerId: { not: null } }, select: { propertyId: true, accountManagerId: true } })
      : [],
    requestIds.length ? db.salesRequest.findMany({ where: { id: { in: requestIds } }, select: { id: true, ownerId: true, coOwners: { select: { id: true } } } }) : [],
    clientIds.length ? db.client.findMany({ where: { id: { in: clientIds }, accountManagerId: { not: null } }, select: { id: true, accountManagerId: true } }) : [],
    unnamed.length ? db.event.findUnique({ where: { id: eventId }, select: { accommodationManagers: { select: { id: true } } } }) : null,
  ]);
  const byProperty = new Map(entries.map((entry) => [entry.propertyId, entry.accountManagerId!]));
  const byRequest = new Map(requests.map((request) => [request.id, [request.ownerId, ...request.coOwners.map((one) => one.id)].filter((id): id is string => Boolean(id))]));
  const byClient = new Map(clients.map((client) => [client.id, client.accountManagerId!]));
  const fallback = event?.accommodationManagers.map((person) => person.id) ?? [];

  const owners = new Map<string, string[]>();
  for (const group of groups) {
    let ids = group.ownerIds;
    if (!ids.length && group.kind === "option") ids = [byProperty.get(group.propertyId)].filter((id): id is string => Boolean(id));
    if (!ids.length && group.kind !== "option") ids = group.salesRequestIds.flatMap((id) => byRequest.get(id) ?? []);
    if (!ids.length && group.kind !== "option" && group.clientId) ids = [byClient.get(group.clientId)].filter((id): id is string => Boolean(id));
    if (!ids.length) ids = fallback;
    owners.set(group.key, [...new Set(ids)]);
  }
  return owners;
}

const holdWhat = { option: "Option deadline", block: "Client's deadline", due: "Payment due" } as const;

/**
 * The daily run for the stock sheet's deadlines: each deadline's owner is
 * emailed a month, a week and a day before it (HOLD_REMINDER_DAYS) — one email
 * per property, room type, client and date, as the Deadlines page groups them,
 * never one per night. Each goes once per deadline, date and reminder day; a
 * deadline moved to another date is reminded about afresh. A deadline added
 * inside a window gets the nearest reminder once, not every one it missed.
 */
export async function sendHoldDeadlineReminders(db: PrismaClient) {
  const day = today();
  const horizon = addDays(day, Math.max(LOOKAHEAD_DAYS, ...HOLD_REMINDER_DAYS));
  const within = { gte: day, lte: horizon };
  const nights = await db.roomNight.findMany({
    where: {
      OR: [
        { acquisitionState: "OPTION", optionExpiry: within },
        { salesState: "BLOCKED", blockExpiry: within },
        { salesState: "BLOCKED", dueDate: within },
      ],
    },
    include: { ...nightInclude, event: { select: { name: true } } },
  });
  const byEvent = new Map<string, { name: string; nights: typeof nights }>();
  for (const night of nights) {
    const entry = byEvent.get(night.eventId) ?? { name: night.event.name, nights: [] };
    entry.nights.push(night);
    byEvent.set(night.eventId, entry);
  }

  let sent = 0;
  for (const [eventId, event] of byEvent) {
    const groups = deadlines(event.nights.map(flatten), day).filter((group) => group.daysAway >= 0);
    const owners = await deadlineOwners(db, eventId, groups);
    for (const group of groups) {
      const reminder = dueReminder(HOLD_REMINDER_DAYS, group.daysAway);
      if (reminder === null) continue;
      const to = owners.get(group.key) ?? [];
      if (!to.length) continue;
      const key = `hold:${eventId}:${group.key}:${reminder}`;
      if (!(await firstTime(db, key))) continue;
      const where = `${group.propertyName} · ${group.rooms} × ${group.categoryName}`;
      await notify(db, {
        to,
        actorId: null,
        kind: "HOLD_DEADLINE",
        title: `${holdWhat[group.kind]} ${when(group.daysAway)}: ${group.propertyName}${group.clientName ? ` — ${group.clientName}` : ""}`,
        body: [
          event.name,
          `${where}, ${group.nights} room-${group.nights === 1 ? "night" : "nights"} · deadline ${formatDate(group.date)}`,
          `${group.headline}.`,
        ].join("\n"),
        link: `/events/${eventId}/deadlines`,
      });
      await db.deadlineReminderSent.create({ data: { key } });
      sent += 1;
    }
  }
  return sent;
}
