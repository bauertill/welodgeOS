import { AsyncLocalStorage } from "node:async_hooks";

import type { Prisma } from "generated/prisma";

/**
 * Set while Claude acts for someone through the WeLodge OS connector (doc §2.10):
 * every history line written meanwhile says "via Claude", so a change made by
 * Claude in someone's name can be told from one they made themselves.
 */
export const actingVia = new AsyncLocalStorage<{ via: string; from?: string }>();
const via = (summary: string) => {
  const acting = actingVia.getStore();
  if (!acting) return summary;
  // Where Claude got it from — a meeting, a call, an email (the owner, 2026-12-17) — so the
  // activity says which meeting a task came from rather than only whose Claude added it.
  return acting.from ? `${summary} — via ${acting.via}, from “${acting.from}”` : `${summary} — via ${acting.via}`;
};

/** "… — via Claude, from “LA28 sales call”" back into its parts, for the activity page. */
export function splitVia(summary: string): { summary: string; viaClaude: boolean; from: string | null } {
  const match = / — via Claude(?:, from “([^”]*)”)?$/.exec(summary);
  if (!match) return { summary, viaClaude: summary.includes("via Claude"), from: null };
  return { summary: summary.slice(0, match.index), viaClaude: true, from: match[1] ?? null };
}

/**
 * The general audit trail (doc §4.9): one place that builds a human-readable
 * diff so every write site describes its own fields once — as a list of
 * `{ key, label }` — rather than hand-writing "what changed" prose per
 * mutation.
 */

type FieldDescriptor<T> = { key: keyof T; label: string };

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}

const sameValue = (a: unknown, b: unknown) =>
  a === b || (a instanceof Date && b instanceof Date && a.getTime() === b.getTime());

/** One line per field that actually differs; `null` if nothing did. */
export function diffFields<T extends Record<string, unknown>>(
  before: T,
  after: T,
  fields: FieldDescriptor<T>[],
): string | null {
  const lines = fields
    .filter(({ key }) => !sameValue(before[key], after[key]))
    .map(({ key, label }) => `${label}: ${formatValue(before[key])} → ${formatValue(after[key])}`);
  return lines.length > 0 ? lines.join("\n") : null;
}

/**
 * What changed in a long wording — an agreement (doc §2.15, the owner 2026-12-14: "I want this to be
 * super accurate"): the paragraphs taken out and put in, each cut short, so the history says what
 * was amended and not only that it was. Null when nothing differs.
 */
export function wordingChanges(before: string | null, after: string | null, most = 8): string | null {
  const paragraphs = (text: string | null) =>
    (text ?? "")
      .split(/\n\s*\n|\n/)
      .map((one) => one.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  const was = paragraphs(before);
  const now = paragraphs(after);
  const wasSet = new Set(was);
  const nowSet = new Set(now);
  const cut = (one: string) => (one.length > 220 ? `${one.slice(0, 217)}…` : one);
  const lines = [...was.filter((one) => !nowSet.has(one)).map((one) => `Taken out: ${cut(one)}`), ...now.filter((one) => !wasSet.has(one)).map((one) => `Put in: ${cut(one)}`)];
  if (!lines.length) return null;
  return lines.length > most ? [...lines.slice(0, most), `…and ${lines.length - most} more`].join("\n") : lines.join("\n");
}

/** Writes one `AuditEntry` row unconditionally — for a create/delete, where
 * there's no before/after to diff, just an event to record. */
export function logAudit(
  tx: Prisma.TransactionClient,
  data: {
    actorId: string | null;
    entity: string;
    entityId: string;
    summary: string;
    changes?: string | null;
  },
) {
  return tx.auditEntry.create({ data: { ...data, summary: via(data.summary) } });
}

/** Diffs `before`/`after` and writes an `AuditEntry` only if something
 * actually changed — the common case for an "update" mutation. */
export async function logFieldChanges<T extends Record<string, unknown>>(
  tx: Prisma.TransactionClient,
  data: { actorId: string; entity: string; entityId: string; summary: string },
  before: T,
  after: T,
  fields: FieldDescriptor<T>[],
) {
  const changes = diffFields(before, after, fields);
  if (!changes) return;
  await tx.auditEntry.create({ data: { ...data, summary: via(data.summary), changes } });
}
