import type { NotificationKind, Prisma, PrismaClient } from "generated/prisma";

import { addDays, dayKey, today } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { openStages } from "~/lib/sales";
import { MENTION_PATTERN } from "~/lib/updates";
import { type EmailItem, type EmailPill, layoutEmail, layoutSections, sendEmail } from "~/server/email";
import { paymentsDue } from "~/server/payments-due";
import { stockAlertsAcrossEvents } from "~/server/stock-alerts";

/**
 * Notifications (doc §2.9): what one person should know about, written for
 * the bell and sent by email as they chose — at once, in a daily summary, or
 * not at all. Nobody is told about what they did themselves.
 */

type Db = Prisma.TransactionClient | PrismaClient;

/** A sales request's account managers: the main one and the others (2026-11-27) — who hears when the client does something. */
export async function requestManagers(db: Db, salesRequestId: string) {
  const request = await db.salesRequest.findUnique({ where: { id: salesRequestId }, select: { ownerId: true, coOwners: { select: { id: true } } } });
  return request ? [request.ownerId, ...request.coOwners.map((one) => one.id)] : [];
}

export async function notify(
  db: Db,
  input: { to: (string | null | undefined)[]; actorId: string | null; kind: NotificationKind; title: string; body?: string | null; link: string; taskId?: string },
) {
  const people = [...new Set(input.to.filter((id): id is string => Boolean(id)))].filter((id) => id !== input.actorId);
  if (people.length === 0) return;
  await db.notification.createMany({
    data: people.map((userId) => ({
      userId,
      actorId: input.actorId,
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
      link: input.link,
      taskId: input.taskId ?? null,
    })),
  });
}

/**
 * The colleagues @mentioned in a text, found by the name written in it — and
 * every member of a team tag written there (@LA, doc §2.7), each told as if
 * mentioned by name.
 */
export async function mentionedIn(db: Db, body: string) {
  const names = [...body.matchAll(MENTION_PATTERN)].map((match) => match[1]!.trim()).filter(Boolean);
  if (names.length === 0) return [];
  const byName = names.map((name) => ({ name: { equals: name, mode: "insensitive" as const } }));
  const [people, tags] = await Promise.all([
    db.user.findMany({ where: { OR: byName }, select: { id: true } }),
    db.teamTag.findMany({ where: { OR: byName }, select: { members: { select: { id: true } } } }),
  ]);
  return [...new Set([...people.map((person) => person.id), ...tags.flatMap((tag) => tag.members.map((member) => member.id))])];
}

/** A mention as a reader sees it: "@[Ami Rossi]" → "@Ami Rossi". */
export const plainMentions = (body: string) => body.replace(MENTION_PATTERN, "@$1");

/**
 * Only being mentioned (or tagged) is emailed (the owner, 2026-11-17: "I don't
 * want to overwhelm the team with an email every time — when they're tagged or
 * mentioned, yes") — and, since 2026-11-20, payment and cancellation deadline
 * reminders to the contract's account manager (doc §7.1) — and, since
 * 2026-12-04, the stock sheet's option and client deadlines to their owner
 * (doc §4.6) — and, since
 * 2026-11-24, a client's rooming list submitted (doc §6.9) — and, since
 * 2026-11-27, anything a client (or a hotel) does from their link (the owner:
 * "whenever a client does anything we should get notified"): their needs,
 * their contracting details, a rate card answered, a hotel's own form.
 * Everything else stays in the bell.
 */
export const CLIENT_ACTION_KINDS: NotificationKind[] = ["SALES_NEEDS_SENT", "SALES_CONTRACTING_SENT", "RATE_CARD_ANSWERED", "ROOMING_SUBMITTED", "PROPERTY_CONTRACTING_SENT", "GUEST_ISSUE"];
export const EMAILED_KINDS: NotificationKind[] = ["TASK_MENTION", "UPDATE_MENTION", "PAYMENT_DUE", "CANCELLATION_DUE", "HOLD_DEADLINE", ...CLIENT_ACTION_KINDS];

/**
 * Email the mentions waiting, at once, to everyone who has not turned email
 * off. Run after every change that notifies; what fails to send is tried again
 * on the next run within the hour — never an old pile at once.
 */
export async function deliverImmediate(db: PrismaClient) {
  const waiting = await db.notification.findMany({
    where: {
      emailedAt: null,
      kind: { in: EMAILED_KINDS },
      user: { emailNotifications: { not: "NONE" }, removedAt: null },
      createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
    },
    include: { user: { select: { email: true } } },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
  for (const notification of waiting) {
    if (!notification.user.email) continue;
    const { text, html } = layoutEmail(notification.title, [notification]);
    const sent = await sendEmail({ to: notification.user.email, subject: notification.title, text, html });
    if (sent) await db.notification.update({ where: { id: notification.id }, data: { emailedAt: new Date() } });
  }
}

/** Where nobody's browser has told us yet: the office's time. */
export const DEFAULT_TIME_ZONE = "Europe/Zurich";
export const SUMMARY_HOUR = 8; // 7:00 until 2026-12-07; each person's own choice since 2026-12-09, this the default.

/** The hour (0–23), the day ("2026-11-17") and the weekday ("Fri") it is now in a time zone. */
export function localNow(timeZone: string, at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { hour: Number(get("hour")), day: `${get("year")}-${get("month")}-${get("day")}`, weekday: get("weekday").replace(".", "") };
}

/**
 * The morning email (the owner, 2026-11-17; one email for everything since 2026-12-07: "for
 * everyone at 8am their local time… not just the things they missed but also all the tasks that
 * were assigned to them, make it one email. New tasks should be at the top"). At 8:00 in each
 * person's own time, one email: the tasks given to them since the last one first, then what is
 * still unread in their bell, then the rest of their open tasks. Run every hour; once a day, and
 * nothing when there is nothing to say.
 */
export async function sendSummaries(db: PrismaClient, at = new Date()) {
  const people = await db.user.findMany({
    where: { dailySummary: true, email: { not: null }, removedAt: null },
    select: { id: true, email: true, name: true, timeZone: true, summaryHour: true, summarySentAt: true, paymentAlerts: true, stockAlerts: true },
  });
  let sent = 0;
  // The payments needing attention — not paid, due within a week or overdue — for Ami, Brandon,
  // Megan and Volki only (the owner, 2026-12-15), read once when one of their emails is due this hour.
  let allPayments: Awaited<ReturnType<typeof paymentsDue>> | null = null;
  // And, for Ami, Megan, Brandon and Alex (the owner, 2026-12-16), every open event's stock-sheet warnings and critical items (the
  // owner, 2026-12-16: "when we manage multiple events, we should be notified for critical and warning items").
  let allAlerts: Awaited<ReturnType<typeof stockAlertsAcrossEvents>> | null = null;
  for (const person of people) {
    let zone = person.timeZone ?? DEFAULT_TIME_ZONE;
    try {
      localNow(zone, at);
    } catch {
      zone = DEFAULT_TIME_ZONE;
    }
    const now = localNow(zone, at);
    if (now.hour !== person.summaryHour) continue;
    if (person.summarySentAt && localNow(zone, person.summarySentAt).day === now.day) continue;
    const since = person.summarySentAt ?? new Date(at.getTime() - 24 * 60 * 60 * 1000);
    // Their open tasks — not those that start on a later day (doc §2.8), nor private ones of others.
    const tasks = await db.task.findMany({
      where: { status: { not: "DONE" }, assignees: { some: { id: person.id } }, OR: [{ startOn: null }, { startOn: { lte: at } }] },
      select: { id: true, title: true, deadline: true, priority: true, status: true, event: { select: { name: true } }, requestedBy: { select: { name: true } }, addedByClaude: true, addedFrom: true },
      orderBy: [{ deadline: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: 100,
    });
    // New: given to them since the last email (the bell's "gave you a task") — new, or handed over later.
    const given = await db.notification.findMany({
      where: { userId: person.id, kind: "TASK_ASSIGNED", createdAt: { gte: since }, taskId: { not: null } },
      select: { taskId: true },
    });
    const newIds = new Set(given.map((one) => one.taskId!));
    const unread = await db.notification.findMany({
      // A deadline reminder already emailed is not sent again (doc §7.1); a new task is listed above already.
      where: {
        userId: person.id,
        readAt: null,
        createdAt: { gte: since },
        NOT: [{ kind: { in: ["PAYMENT_DUE", "CANCELLATION_DUE", "HOLD_DEADLINE"] }, emailedAt: { not: null } }, { kind: "TASK_ASSIGNED", taskId: { in: [...newIds] } }],
      },
      orderBy: { createdAt: "asc" },
      take: 40,
    });
    // Marked as done for today either way, so a quiet day sends nothing and a busy hour sends once.
    await db.user.update({ where: { id: person.id }, data: { summarySentAt: at } });
    const fresh = tasks.filter((task) => newIds.has(task.id));
    const rest = tasks.filter((task) => !newIds.has(task.id));
    const payments = person.paymentAlerts ? (allPayments ??= await paymentsDue(db)) : [];
    const alerts = person.stockAlerts ? (allAlerts ??= await stockAlertsAcrossEvents(db)) : [];
    if (!fresh.length && !unread.length && !rest.length && !payments.length && !alerts.length) continue;
    // Each task as labels (the owner, 2026-12-11: "more visually appealing"): late in red, due today
    // in amber, under way in violet, the event in navy; who asked for it in small grey type.
    const asItem = (task: (typeof tasks)[number]): EmailItem => {
      const due = task.deadline ? dayKey(task.deadline) : null;
      const pills: EmailPill[] = [];
      if (due) pills.push(due < now.day ? { text: `Overdue · since ${formatDate(task.deadline!)}`, tone: "red" } : due === now.day ? { text: "Due today", tone: "amber" } : { text: `Due ${formatDate(task.deadline!)}`, tone: "grey" });
      if (task.status === "IN_PROGRESS") pills.push({ text: "In progress", tone: "violet" });
      if (task.priority === "HIGH") pills.push({ text: "High priority", tone: "red" });
      else if (task.priority) pills.push({ text: `${task.priority[0]}${task.priority.slice(1).toLowerCase()} priority`, tone: "grey" });
      if (task.event?.name) pills.push({ text: task.event.name, tone: "navy" });
      return { title: task.title, pills, meta: task.requestedBy?.name ? `Requested by ${task.requestedBy.name}` : task.addedByClaude ? (task.addedFrom ? `Added by Claude — from ${task.addedFrom}` : "Added by Claude") : null, link: `/tasks/${task.id}` };
    };
    const overdue = tasks.filter((task) => task.deadline && dayKey(task.deadline) < now.day).length;
    // Each payment: late in red, due today in amber, else its day; who pays whom; the event.
    const paymentItem = (payment: (typeof payments)[number]): EmailItem => ({
      title: payment.title,
      pills: [
        payment.due < now.day ? { text: `Overdue · since ${payment.dueWords}`, tone: "red" } : payment.due === now.day ? { text: "Due today", tone: "amber" } : { text: `Due ${payment.dueWords}`, tone: "grey" },
        { text: payment.party === "SUPPLIER" ? "We pay" : "Client pays us", tone: "violet" },
        { text: payment.event, tone: "navy" },
      ],
      meta: payment.amount,
      link: payment.link,
    });
    const paymentsLate = payments.filter((payment) => payment.due < now.day).length;
    // Each stock-sheet item: its level, the event, the nights; why in the sheet's words; how many rooms.
    const alertItem = (alert: (typeof alerts)[number]): EmailItem => ({
      title: `${alert.propertyName} · ${alert.categoryName}${alert.client ? ` — ${alert.client}` : ""}`,
      body: alert.reason,
      pills: [
        { text: alert.level, tone: alert.severity >= 3 ? "red" : "amber" },
        { text: alert.eventName, tone: "navy" },
        { text: `${alert.from} – ${alert.to}`, tone: "grey" },
      ],
      meta: `${alert.rooms} ${alert.rooms === 1 ? "room" : "rooms"} · ${alert.nights} room-${alert.nights === 1 ? "night" : "nights"}`,
      link: `/events/${alert.eventId}/inventory`,
    });
    const critical = alerts.filter((alert) => alert.severity >= 3).length;
    const subject = [fresh.length ? `${fresh.length} new ${fresh.length === 1 ? "task" : "tasks"}` : null, unread.length ? `${unread.length} unread` : null, rest.length ? `${rest.length} open ${rest.length === 1 ? "task" : "tasks"}` : null, payments.length ? `${payments.length} ${payments.length === 1 ? "payment" : "payments"} due` : null, critical ? `${critical} critical on the stock sheet` : alerts.length ? `${alerts.length} stock ${alerts.length === 1 ? "warning" : "warnings"}` : null].filter(Boolean).join(", ") + " — We Lodge OS";
    // The longest list is cut at a dozen, the soonest due first, the rest a click away on the board.
    const SHOWN = 12;
    const { text, html } = layoutSections(
      `Good morning${person.name ? `, ${person.name.split(" ")[0]}` : ""}`,
      [
        {
          heading: "Stock sheet: critical and warnings",
          items: alerts.slice(0, SHOWN).map(alertItem),
          tone: critical ? "red" : "navy",
          count: alerts.length,
          more: alerts.length > SHOWN ? { text: `${alerts.length - SHOWN} more on the events' stock sheets`, link: "/events" } : null,
        },
        { heading: "New tasks for you", items: fresh.map(asItem), tone: "violet" },
        {
          heading: "Payments due within a week or overdue",
          items: payments.slice(0, SHOWN).map(paymentItem),
          tone: paymentsLate ? "red" : "navy",
          count: payments.length,
          more: payments.length > SHOWN ? { text: `${payments.length - SHOWN} more on Finances › Payments`, link: "/finances/payments" } : null,
        },
        { heading: "Unread in your bell", items: unread.map((one) => ({ title: one.title, body: one.body, link: one.link })), tone: "navy" },
        { heading: "Your open tasks", items: rest.slice(0, SHOWN).map(asItem), tone: overdue ? "red" : "violet", count: rest.length, more: rest.length > SHOWN ? { text: `${rest.length - SHOWN} more on your board`, link: "/tasks" } : null },
      ],
      {
        lead: overdue ? `${overdue} of your tasks ${overdue === 1 ? "is" : "are"} overdue — here is your day.` : "Here is your day at We Lodge.",
        dateLine: new Date(`${now.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }),
        figures: [
          { label: "New", value: fresh.length, tone: "violet" },
          { label: "Unread", value: unread.length, tone: "navy" },
          { label: "Overdue", value: overdue, tone: "red" },
          { label: "Open", value: tasks.length, tone: "navy" },
          ...(person.paymentAlerts ? [{ label: "Payments", value: payments.length, tone: paymentsLate ? ("red" as const) : ("navy" as const) }] : []),
          ...(person.stockAlerts ? [{ label: "Stock alerts", value: alerts.length, tone: critical ? ("red" as const) : ("navy" as const) }] : []),
        ],
        button: { text: "Open my tasks", link: "/tasks" },
      },
    );
    if (await sendEmail({ to: person.email!, subject, text, html })) sent += 1;
  }
  return sent;
}

/**
 * The morning run (doc §2.9): remind about tasks due tomorrow and tasks that
 * have become overdue, then send each person who wants one their summary of
 * everything since the last.
 */
export async function runDaily(db: PrismaClient) {
  const day = today();
  const tomorrow = addDays(day, 1);
  const open = await db.task.findMany({
    where: { status: { not: "DONE" }, deadline: { not: null, lte: tomorrow } },
    select: { id: true, title: true, deadline: true, requestedById: true, assignees: { select: { id: true } } },
  });
  let reminders = 0;
  for (const task of open) {
    const deadline = task.deadline!;
    const kind: NotificationKind = dayKey(deadline) === dayKey(tomorrow) ? "TASK_DUE_SOON" : deadline < day ? "TASK_OVERDUE" : "TASK_DUE_SOON";
    if (kind === "TASK_DUE_SOON" && dayKey(deadline) === dayKey(day)) continue; // Due today: told yesterday.
    // The people completing it — or, with nobody on it yet, whoever asked.
    const people = task.assignees.length ? task.assignees.map((person) => person.id) : [task.requestedById];
    for (const userId of people) {
      if (!userId) continue;
      // Once per task and person: a day's warning, and once when it is late.
      const already = await db.notification.count({ where: { taskId: task.id, userId, kind } });
      if (already) continue;
      await notify(db, {
        to: [userId],
        actorId: null,
        kind,
        title: kind === "TASK_DUE_SOON" ? `Due tomorrow: ${task.title}` : `Overdue since ${formatDate(deadline)}: ${task.title}`,
        link: `/tasks/${task.id}`,
        taskId: task.id,
      });
      reminders += 1;
    }
  }
  // Sales requests whose follow-up date has come (doc §4.11): every account manager
  // on it — the main one and the others (the owner, 2026-12-14) — is reminded once for
  // each date set.
  const due = await db.salesRequest.findMany({
    where: { followUpOn: { lte: day }, OR: [{ ownerId: { not: null } }, { coOwners: { some: {} } }], stage: { in: openStages } },
    select: { id: true, ownerId: true, coOwners: { select: { id: true } }, followUpOn: true, nextStep: true, client: { select: { name: true } } },
  });
  for (const request of due) {
    const when = formatDate(request.followUpOn!);
    const link = `/sales/${request.id}`;
    const managers = [request.ownerId, ...request.coOwners.map((one) => one.id)].filter((id): id is string => Boolean(id));
    const told = await db.notification.findMany({ where: { userId: { in: managers }, kind: "SALES_FOLLOW_UP", link, body: { startsWith: `Follow up on ${when}` } }, select: { userId: true } });
    const to = managers.filter((id) => !told.some((one) => one.userId === id));
    if (!to.length) continue;
    await notify(db, {
      to,
      actorId: null,
      kind: "SALES_FOLLOW_UP",
      title: `Follow up with ${request.client.name}`,
      body: `Follow up on ${when}${request.nextStep ? ` — ${request.nextStep}` : ""}`,
      link,
    });
    reminders += 1;
  }
  await deliverImmediate(db);

  const summaries = await sendSummaries(db);
  return { reminders, summaries };
}
