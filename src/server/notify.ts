import type { NotificationKind, Prisma, PrismaClient } from "generated/prisma";

import { addDays, dayKey, today } from "~/lib/dates";
import { formatDate } from "~/lib/format";
import { openStages } from "~/lib/sales";
import { MENTION_PATTERN } from "~/lib/updates";
import { layoutEmail, sendEmail } from "~/server/email";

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
      user: { emailNotifications: { not: "NONE" } },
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
export const SUMMARY_HOUR = 7;

/** The hour (0–23), the day ("2026-11-17") and the weekday ("Fri") it is now in a time zone. */
export function localNow(timeZone: string, at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { hour: Number(get("hour")), day: `${get("year")}-${get("month")}-${get("day")}`, weekday: get("weekday").replace(".", "") };
}

/**
 * The morning summary (the owner, 2026-11-17): at 7:00 in each person's own
 * time, one email with what is still unread in their bell since the last one.
 * Run every hour; each person gets it once a day, and nothing when nothing is
 * waiting.
 */
export async function sendSummaries(db: PrismaClient, at = new Date()) {
  const people = await db.user.findMany({
    where: { dailySummary: true, email: { not: null } },
    select: { id: true, email: true, name: true, timeZone: true, summarySentAt: true },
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
    if (now.hour !== SUMMARY_HOUR) continue;
    if (person.summarySentAt && localNow(zone, person.summarySentAt).day === now.day) continue;
    const since = person.summarySentAt ?? new Date(at.getTime() - 24 * 60 * 60 * 1000);
    const items = await db.notification.findMany({
      // A deadline reminder already emailed is not sent again in the summary (doc §7.1).
      where: { userId: person.id, readAt: null, createdAt: { gte: since }, NOT: { kind: { in: ["PAYMENT_DUE", "CANCELLATION_DUE", "HOLD_DEADLINE"] }, emailedAt: { not: null } } },
      orderBy: { createdAt: "asc" },
      take: 40,
    });
    // Marked as done for today either way, so a quiet day sends nothing and a busy hour sends once.
    await db.user.update({ where: { id: person.id }, data: { summarySentAt: at } });
    if (!items.length) continue;
    const subject = `${items.length} ${items.length === 1 ? "thing" : "things"} for you on We Lodge OS`;
    const { text, html } = layoutEmail(`Good morning${person.name ? `, ${person.name.split(" ")[0]}` : ""} — waiting for you since yesterday:`, items);
    if (await sendEmail({ to: person.email!, subject, text, html })) sent += 1;
  }
  return sent;
}

export const TASK_DIGEST_HOUR = 14;

/**
 * The afternoon tasks email (the owner, 2026-12-07: "Ami to get an email at 2pm
 * daily with all the tasks for her that have been added over the previous day"):
 * at 14:00 in each chosen person's own time, one email listing the tasks given
 * to them since the last one — new, or handed to them later — that are not done
 * yet, nor gone. Run every hour; once a day, and nothing on a quiet day.
 */
export async function sendTaskDigests(db: PrismaClient, at = new Date()) {
  const people = await db.user.findMany({
    where: { taskDigest: true, email: { not: null } },
    select: { id: true, email: true, name: true, timeZone: true, taskDigestSentAt: true },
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
    if (now.hour !== TASK_DIGEST_HOUR) continue;
    if (person.taskDigestSentAt && localNow(zone, person.taskDigestSentAt).day === now.day) continue;
    const since = person.taskDigestSentAt ?? new Date(at.getTime() - 24 * 60 * 60 * 1000);
    // Given to them: the bell's "gave you a task" since the last email — so a task handed over
    // later counts too, and one they added for themselves does not.
    const given = await db.notification.findMany({
      where: { userId: person.id, kind: "TASK_ASSIGNED", createdAt: { gte: since }, taskId: { not: null } },
      select: { taskId: true },
    });
    const ids = [...new Set(given.map((one) => one.taskId!))];
    const tasks = ids.length
      ? await db.task.findMany({
          where: { id: { in: ids }, status: { not: "DONE" }, assignees: { some: { id: person.id } } },
          select: { id: true, title: true, deadline: true, startOn: true, priority: true, event: { select: { name: true } }, requestedBy: { select: { name: true } }, addedByClaude: true },
          orderBy: [{ deadline: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
        })
      : [];
    await db.user.update({ where: { id: person.id }, data: { taskDigestSentAt: at } });
    if (!tasks.length) continue;
    const subject = `${tasks.length} new ${tasks.length === 1 ? "task" : "tasks"} for you on We Lodge OS`;
    const items = tasks.map((task) => ({
      title: task.title,
      body:
        [
          task.deadline ? `Due ${formatDate(task.deadline)}` : null,
          task.startOn && task.startOn > at ? `Starts ${formatDate(task.startOn)}` : null,
          task.priority ? `${task.priority[0]}${task.priority.slice(1).toLowerCase()} priority` : null,
          task.event?.name ?? null,
          task.requestedBy?.name ? `Requested by ${task.requestedBy.name}` : task.addedByClaude ? "Added by Claude" : null,
        ]
          .filter(Boolean)
          .join(" · ") || null,
      link: `/tasks/${task.id}`,
    }));
    const { text, html } = layoutEmail(`Hi${person.name ? ` ${person.name.split(" ")[0]}` : ""} — the tasks given to you since yesterday:`, items);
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
  // Sales requests whose follow-up date has come (doc §4.11): their owner is
  // reminded once for each date set.
  const due = await db.salesRequest.findMany({
    where: { followUpOn: { lte: day }, ownerId: { not: null }, stage: { in: openStages } },
    select: { id: true, ownerId: true, followUpOn: true, nextStep: true, client: { select: { name: true } } },
  });
  for (const request of due) {
    const when = formatDate(request.followUpOn!);
    const link = `/sales/${request.id}`;
    const already = await db.notification.count({ where: { userId: request.ownerId!, kind: "SALES_FOLLOW_UP", link, body: { startsWith: `Follow up on ${when}` } } });
    if (already) continue;
    await notify(db, {
      to: [request.ownerId],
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
