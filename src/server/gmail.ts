import { put } from "@vercel/blob";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "crypto";

import type { PrismaClient } from "generated/prisma";
import { env } from "~/env";
import { filesConfigured, STORED_FILE_PREFIX } from "~/server/files";

/**
 * Client emails from Gmail (doc §4.10). Each colleague connects their own
 * mailbox, read-only; the system asks Gmail only for messages to, from or
 * copying one of our contacts — a client's, a property's or a provider's
 * (2026-12-01) — nothing else in a mailbox is read —
 * and keeps each such email once, as plain text, however many mailboxes it
 * is in. Google's refresh key is kept encrypted.
 */

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
/**
 * How far back a mailbox, or a newly added contact, is read the first time (the owner, 2026-11-10),
 * unless its owner's own setting says otherwise (User.emailHistoryDays — Louis a year, 2026-12-15).
 */
export const FIRST_SYNC_DAYS = 30;
/** Attachments larger than this stay in Gmail (Gmail's own limit is 25 MB). */
const ATTACHMENT_LIMIT = 25 * 1024 * 1024;
/** Pictures in an email's body under this size are logos and signatures, not attachments. */
const INLINE_PICTURE_LIMIT = 100 * 1024;
/** Opening the emails syncs mailboxes not synced for this long. */
export const RESYNC_MINUTES = 10;
const BATCH = 25; // contact addresses per Gmail search
const BODY_LIMIT = 100_000;

// --- The refresh key, encrypted at rest (AES-256-GCM, key derived from AUTH_SECRET) --------

const key = () => Buffer.from(hkdfSync("sha256", env.AUTH_SECRET ?? "welodge-dev-secret", "welodge-os", "gmail-refresh-token", 32));
export function seal(text: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}
export function unseal(sealed: string) {
  const raw = Buffer.from(sealed, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

// --- Google --------------------------------------------------------------------------

export const gmailConfigured = () => Boolean(env.AUTH_GOOGLE_ID && env.AUTH_GOOGLE_SECRET);

export function consentUrl(origin: string, state: string, loginHint?: string | null) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", env.AUTH_GOOGLE_ID ?? "");
  url.searchParams.set("redirect_uri", `${origin}/api/gmail/callback`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GMAIL_SCOPE);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  if (loginHint) url.searchParams.set("login_hint", loginHint);
  return url.toString();
}

async function tokenRequest(body: Record<string, string>) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.AUTH_GOOGLE_ID ?? "", client_secret: env.AUTH_GOOGLE_SECRET ?? "", ...body }),
  });
  const json = (await response.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string; error_description?: string };
  if (!response.ok || !json.access_token) throw new Error(json.error_description ?? json.error ?? `Google answered ${response.status}`);
  return json;
}

export const exchangeCode = (code: string, origin: string) =>
  tokenRequest({ grant_type: "authorization_code", code, redirect_uri: `${origin}/api/gmail/callback` });

const accessTokenFor = async (refreshTokenEnc: string) => (await tokenRequest({ grant_type: "refresh_token", refresh_token: unseal(refreshTokenEnc) })).access_token!;

async function gmail<T>(accessToken: string, path: string, query: Record<string, string> = {}) {
  const url = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw new Error(`Gmail answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  return (await response.json()) as T;
}

export const mailboxAddress = async (accessToken: string) => (await gmail<{ emailAddress: string }>(accessToken, "profile")).emailAddress;

// --- Reading one message -------------------------------------------------------------------

type Part = { mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { data?: string; size?: number; attachmentId?: string }; parts?: Part[] };
type Message = { id: string; threadId?: string; snippet?: string; internalDate?: string; payload?: Part };

const decode = (data?: string) => (data ? Buffer.from(data, "base64url").toString("utf8") : "");
/** Every address in a header like `Mike Taylor <miket@olympic.org.nz>, lisa@rowingnz.kiwi`. */
export const addressesIn = (header: string | undefined) => [...(header ?? "").matchAll(/[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)].map((m) => m[0].toLowerCase());
const nameIn = (header: string | undefined) => header?.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || null;
/** HTML as readable text: tags out, line breaks kept, entities for the common characters. */
export function htmlToText(html: string) {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function readMessage(message: Message) {
  const header = (name: string) => message.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;
  let plain = "";
  let html = "";
  const attachments: string[] = [];
  const walk = (part?: Part) => {
    if (!part) return;
    if (part.filename) attachments.push(part.filename);
    else if (part.mimeType === "text/plain" && !plain) plain = decode(part.body?.data);
    else if (part.mimeType === "text/html" && !html) html = decode(part.body?.data);
    part.parts?.forEach(walk);
  };
  walk(message.payload);
  const from = header("From");
  const to = addressesIn(header("To"));
  const cc = addressesIn(header("Cc"));
  const fromEmail = addressesIn(from)[0] ?? "unknown";
  return {
    messageId: header("Message-ID") ?? header("Message-Id") ?? `gmail:${message.id}`,
    threadId: message.threadId ?? null,
    subject: header("Subject") ?? null,
    fromName: nameIn(from),
    fromEmail,
    to,
    cc,
    addresses: [...new Set([fromEmail, ...to, ...cc])],
    sentAt: message.internalDate ? new Date(Number(message.internalDate)) : new Date(header("Date") ?? Date.now()),
    snippet: message.snippet ?? null,
    bodyText: (plain || htmlToText(html)).slice(0, BODY_LIMIT) || null,
    attachmentNames: attachments.filter(Boolean),
  };
}

// --- Attachments (2026-12-15: only from a mailbox whose owner keeps them) ---------------------

/**
 * The files attached to a message worth keeping: every part with a file name, except pictures
 * set in the body itself (a Content-ID) that are small — logos and signatures — and files over
 * Gmail's own limit.
 */
export function attachmentParts(message: Message) {
  const parts: { filename: string; mimeType: string; size: number; data?: string; attachmentId?: string }[] = [];
  const walk = (part?: Part) => {
    if (!part) return;
    if (part.filename) {
      const header = (name: string) => part.headers?.find((h) => h.name.toLowerCase() === name)?.value;
      const size = part.body?.size ?? 0;
      const inlinePicture = Boolean(header("content-id")) && (part.mimeType ?? "").startsWith("image/") && size < INLINE_PICTURE_LIMIT;
      if (!inlinePicture && size <= ATTACHMENT_LIMIT && (part.body?.data || part.body?.attachmentId))
        parts.push({ filename: part.filename, mimeType: part.mimeType || "application/octet-stream", size, data: part.body?.data, attachmentId: part.body?.attachmentId });
    }
    part.parts?.forEach(walk);
  };
  walk(message.payload);
  return parts;
}

/**
 * Put a message's attachments in the file store and on its email. A file already kept under the
 * same name (a sync stopped half-way) is not kept twice; the email is then marked as done.
 */
async function keepAttachments(db: PrismaClient, accessToken: string, message: Message, emailId: string, userId: string) {
  const already = new Set(
    (await db.emailAttachment.findMany({ where: { emailId }, select: { file: { select: { name: true } } } })).map((a) => a.file.name),
  );
  for (const part of attachmentParts(message)) {
    if (already.has(part.filename)) continue;
    const data = part.data ?? (await gmail<{ data?: string }>(accessToken, `messages/${message.id}/attachments/${part.attachmentId}`)).data;
    if (!data) continue;
    const bytes = Buffer.from(data, "base64url");
    const safe = part.filename.replace(/[^\w.-]+/g, "_").slice(-120) || "file";
    const blob = await put(`${STORED_FILE_PREFIX}emails/${emailId}/${safe}`, bytes, { access: "private", contentType: part.mimeType, addRandomSuffix: true });
    const file = await db.storedFile.create({ data: { pathname: blob.pathname, name: part.filename, contentType: part.mimeType, size: bytes.length, uploadedById: userId } });
    await db.emailAttachment.create({ data: { emailId, fileId: file.id } });
    already.add(part.filename);
  }
  await db.clientEmail.update({ where: { id: emailId }, data: { attachmentsKeptAt: new Date() } });
}

// --- Syncing a mailbox ---------------------------------------------------------------------

/** The Gmail search for some addresses, from a time on: `{from:a to:a cc:a …} after:…`. */
export const searchFor = (addresses: string[], since: { afterSeconds?: number; newerThanDays?: number }) =>
  `{${addresses.flatMap((a) => [`from:${a}`, `to:${a}`, `cc:${a}`]).join(" ")}} ${
    since.afterSeconds !== undefined ? `after:${since.afterSeconds}` : `newer_than:${since.newerThanDays}d`
  }`;

/**
 * The addresses whose emails are brought in: our clients' contacts, and — since 2026-12-01 (the
 * owner: "we want to see emails shared with properties and providers like on the sales side") —
 * the contacts of properties and providers, a property's general and contracts email and a
 * provider's. Never a colleague's own address: that would bring in their whole mailbox.
 */
export async function knownAddresses(db: PrismaClient) {
  const [clients, properties, providers, ownAddresses, team] = await Promise.all([
    db.clientContact.findMany({ where: { email: { not: null } }, select: { email: true } }),
    db.propertyContact.findMany({ where: { email: { not: null } }, select: { email: true } }),
    db.providerContact.findMany({ where: { email: { not: null } }, select: { email: true } }),
    db.property.findMany({ where: { OR: [{ generalEmail: { not: null } }, { contractEmail: { not: null } }] }, select: { generalEmail: true, contractEmail: true } }),
    db.user.findMany({ where: { email: { not: null } }, select: { email: true } }),
  ]);
  const providerEmails = await db.provider.findMany({ where: { contractEmail: { not: null } }, select: { contractEmail: true } });
  // Contractors' too (the owner, 2026-12-14: "see the recent email exchanges" on a contractor's page).
  const [contractorContacts, contractors] = await Promise.all([
    db.contractorContact.findMany({ where: { email: { not: null } }, select: { email: true } }),
    db.contractor.findMany({ where: { OR: [{ email: { not: null } }, { contractEmail: { not: null } }] }, select: { email: true, contractEmail: true } }),
  ]);
  const ours = new Set(team.map((user) => user.email!.trim().toLowerCase()));
  return [
    ...new Set(
      [
        ...clients.map((c) => c.email),
        ...properties.map((c) => c.email),
        ...providers.map((c) => c.email),
        ...ownAddresses.flatMap((p) => [p.generalEmail, p.contractEmail]),
        ...providerEmails.map((p) => p.contractEmail),
        ...contractorContacts.map((c) => c.email),
        ...contractors.flatMap((c) => [c.email, c.contractEmail]),
      ]
        .filter((a): a is string => Boolean(a))
        .map((a) => a.trim().toLowerCase()),
    ),
  ].filter((a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a) && !ours.has(a));
}

/**
 * Bring one mailbox's emails with our contacts up to date: the addresses it
 * already covered since its last sync (a day's overlap, for safety), and any
 * contact added since then over the last month (or its owner's own span). Stops
 * at the deadline and picks up where it left off next time: what was already
 * kept is skipped. A mailbox whose owner keeps attachments also puts each
 * email's files in the file store — for an email already kept, once.
 */
export async function syncMailbox(db: PrismaClient, connectionId: string, deadline: number) {
  const connection = await db.gmailConnection.findUniqueOrThrow({ where: { id: connectionId } });
  const started = new Date();
  try {
    const accessToken = await accessTokenFor(connection.refreshTokenEnc);
    const owner = await db.user.findUnique({ where: { id: connection.userId }, select: { emailHistoryDays: true, emailAttachments: true } });
    const historyDays = owner?.emailHistoryDays ?? FIRST_SYNC_DAYS;
    const withFiles = Boolean(owner?.emailAttachments) && filesConfigured();
    const known = await knownAddresses(db);
    const covered = new Set(connection.coveredAddresses);
    const old = connection.lastSyncedAt ? known.filter((a) => covered.has(a)) : [];
    const fresh = known.filter((a) => !old.includes(a));
    const searches = [
      ...chunk(old, BATCH).map((batch) => searchFor(batch, { afterSeconds: Math.floor(connection.lastSyncedAt!.getTime() / 1000) - 86_400 })),
      ...chunk(fresh, BATCH).map((batch) => searchFor(batch, { newerThanDays: historyDays })),
    ];
    let kept = 0;
    for (const q of searches) {
      let pageToken: string | undefined;
      do {
        if (Date.now() > deadline) return { done: false, kept };
        const page = await gmail<{ messages?: { id: string }[]; nextPageToken?: string }>(accessToken, "messages", { q, maxResults: "100", ...(pageToken && { pageToken }) });
        for (const { id } of page.messages ?? []) {
          if (Date.now() > deadline) return { done: false, kept };
          const copy = await db.emailCopy.findUnique({
            where: { connectionId_gmailId: { connectionId, gmailId: id } },
            select: { email: { select: { id: true, attachmentNames: true, attachmentsKeptAt: true } } },
          });
          if (copy) {
            // Kept before this mailbox kept attachments: fetch its files once.
            if (withFiles && copy.email.attachmentNames.length > 0 && !copy.email.attachmentsKeptAt)
              await keepAttachments(db, accessToken, await gmail<Message>(accessToken, `messages/${id}`, { format: "full" }), copy.email.id, connection.userId);
            continue;
          }
          const message = await gmail<Message>(accessToken, `messages/${id}`, { format: "full" });
          const read = readMessage(message);
          const email = await db.clientEmail.upsert({ where: { messageId: read.messageId }, create: read, update: {}, select: { id: true, attachmentsKeptAt: true } });
          await db.emailCopy.create({ data: { emailId: email.id, connectionId, gmailId: id } });
          if (withFiles && read.attachmentNames.length > 0 && !email.attachmentsKeptAt) await keepAttachments(db, accessToken, message, email.id, connection.userId);
          kept++;
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
    }
    await db.gmailConnection.update({ where: { id: connectionId }, data: { lastSyncedAt: started, coveredAddresses: known, lastError: null } });
    return { done: true, kept };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The sync failed.";
    await db.gmailConnection.update({ where: { id: connectionId }, data: { lastError: message.slice(0, 500) } });
    return { done: false, kept: 0, error: message };
  }
}

/** Every connected mailbox not synced in the last few minutes (or all, when forced), within a time budget. */
export async function syncAll(db: PrismaClient, { budgetMs, force = false }: { budgetMs: number; force?: boolean }) {
  if (!gmailConfigured()) return { synced: 0 };
  const deadline = Date.now() + budgetMs;
  const due = await db.gmailConnection.findMany({
    where: force ? {} : { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(Date.now() - RESYNC_MINUTES * 60_000) } }] },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } },
    select: { id: true },
  });
  let synced = 0;
  for (const { id } of due) {
    if (Date.now() > deadline) break;
    const result = await syncMailbox(db, id, deadline);
    if (result.done) synced++;
  }
  return { synced, of: due.length };
}

const chunk = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));
