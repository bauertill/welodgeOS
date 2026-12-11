import { env } from "~/env";

/**
 * Away from the live site — staging, a computer — only these are ever emailed
 * (owner, 2026-10-13): staging runs on a copy of the live data, every real
 * address in it, and testing there must not reach anyone else.
 */
export const TEST_ADDRESSES = ["brandon@welodge.net", "ami@welodge.net", "till@welodge.net", "volki@welodge.net", "britz.brandon@gmail.com"];

/**
 * The live site emails nobody until this is switched on (the owner,
 * 2026-10-23: live, but no emails yet). While off, an email there is written
 * to the server log and counts as sent — so switching on later does not send
 * everything that piled up meanwhile.
 */
export const LIVE_EMAILS_ON = true; // Switched on 2026-11-17 — mentions only (see EMAILED_KINDS).

/**
 * Sends one email through Resend (doc §2.9). On the live site only once
 * LIVE_EMAILS_ON. Without a key, or off the live
 * site to anyone not in TEST_ADDRESSES, the email is written to the server log
 * instead, and counts as sent.
 */
export async function sendEmail(message: EmailMessage) {
  return (await sendEmailReporting(message)).ok;
}

type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Copies — off the live site only those on the test list. */
  cc?: string[];
  /** Where a reply goes: the colleague who sent it, for an email to a hotel. */
  replyTo?: string;
  /** Shown as the sender's name, in place of "We Lodge OS". */
  fromName?: string;
  attachments?: { filename: string; content: Uint8Array }[];
};

/** As sendEmail, but says why an email was not sent — for a screen that must tell the person. */
export async function sendEmailReporting(message: EmailMessage): Promise<{ ok: boolean; reason?: string }> {
  const live = env.VERCEL_ENV === "production";
  if (live && !LIVE_EMAILS_ON) {
    console.log(`\n[email] Not sent — emails are switched off on the live site: ${message.subject}\n`);
    return { ok: true };
  }
  if (!live && !TEST_ADDRESSES.includes(message.to.trim().toLowerCase())) {
    console.log(`\n[email] Not sent — off the live site, ${message.to} is not on the test list: ${message.subject}\n`);
    return { ok: true };
  }
  const cc = (message.cc ?? []).map((one) => one.trim()).filter((one) => one && one.toLowerCase() !== message.to.trim().toLowerCase() && (live || TEST_ADDRESSES.includes(one.toLowerCase())));
  if (!env.RESEND_API_KEY) {
    console.log(`\n[email] To ${message.to}: ${message.subject}\n${message.text}\n`);
    return { ok: true };
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: fromWith(env.NOTIFICATIONS_FROM ?? "We Lodge OS <notifications@os.welodge.net>", message.fromName),
      to: message.to,
      ...(cc.length && { cc }),
      ...(message.replyTo && { reply_to: message.replyTo }),
      subject: live ? message.subject : `[Test] ${message.subject}`,
      text: message.text,
      html: message.html,
      ...(message.attachments?.length && { attachments: message.attachments.map((file) => ({ filename: file.filename, content: Buffer.from(file.content).toString("base64") })) }),
    }),
  }).catch((error: unknown) => {
    console.error("[email] Could not reach Resend:", error);
    return null;
  });
  if (!response) return { ok: false, reason: "The email service could not be reached." };
  if (!response.ok) {
    const detail = await response.text();
    console.error("[email] Resend refused:", detail);
    let reason = detail;
    try {
      reason = (JSON.parse(detail) as { message?: string }).message ?? detail;
    } catch {
      // Not JSON — keep the text as it came.
    }
    return { ok: false, reason: `The email service refused it: ${reason}` };
  }
  return { ok: true };
}

/** "We Lodge OS <notifications@…>" with another name in front. */
const fromWith = (from: string, name?: string) => {
  if (!name) return from;
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from;
  return `${name.replace(/[<>"]/g, "")} <${address}>`;
};

export const appUrl = () => (env.APP_URL ?? "https://os.welodge.net").replace(/\/$/, "");

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A line in an email: what it is, a few words more, where it opens — and, for a task, its labels. */
export type EmailItem = { title: string; body?: string | null; link: string; pills?: EmailPill[]; meta?: string | null };
export type EmailPill = { text: string; tone: "red" | "amber" | "violet" | "navy" | "grey" };
export type EmailSection = { heading: string; items: EmailItem[]; tone?: "violet" | "red" | "navy"; more?: { text: string; link: string } | null; count?: number };

/**
 * We Lodge's look for every email the system sends (the owner, 2026-12-11: "It must be more visually
 * appealing"): the logo on top, a white card on a soft lilac ground, navy headings, the purple of the
 * site for links and the button, small coloured labels for what is late or under way. Built from
 * tables and inline styles, the way email programs (Gmail, Outlook, phones) show it reliably.
 */
const FONT = "Lato,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";
const PILL: Record<EmailPill["tone"], string> = {
  red: "background:#fde4e8;color:#a3123a",
  amber: "background:#fff1d6;color:#8a4b00",
  violet: "background:#efe9ff;color:#5b3fd0",
  navy: "background:#e8ecf6;color:#1e2e5d",
  grey: "background:#f1f1f4;color:#55586a",
};
const ACCENT: Record<NonNullable<EmailSection["tone"]>, string> = { violet: "#ab6ce2", red: "#d0335a", navy: "#1e2e5d" };

const pill = (one: EmailPill) => `<span style="display:inline-block;${PILL[one.tone]};border-radius:999px;padding:2px 9px;margin:0 4px 4px 0;font-size:11px;font-weight:700;line-height:16px;white-space:nowrap">${escape(one.text)}</span>`;

function itemHtml(base: string, item: EmailItem, last: boolean) {
  return `<tr><td style="padding:14px 0;${last ? "" : "border-bottom:1px solid #eeecf4;"}">
<a href="${base}${escape(item.link)}" style="color:#1e2e5d;font-size:15px;font-weight:700;line-height:21px;text-decoration:none">${escape(item.title)}</a>
${item.pills?.length ? `<div style="margin-top:7px;line-height:0">${item.pills.map(pill).join("")}</div>` : ""}
${item.body ? `<div style="margin-top:8px;padding:8px 12px;border-left:3px solid #d9ccf6;background:#faf8ff;border-radius:0 8px 8px 0;color:#454860;font-size:14px;line-height:20px;white-space:pre-line">${escape(item.body)}</div>` : ""}
${item.meta ? `<div style="margin-top:6px;color:#8a8ca0;font-size:12px;line-height:17px">${escape(item.meta)}</div>` : ""}
</td></tr>`;
}

function sectionHtml(base: string, section: EmailSection) {
  const accent = ACCENT[section.tone ?? "violet"];
  return `<tr><td style="padding:26px 32px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#1e2e5d"><span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${accent};margin-right:8px;vertical-align:1px"></span>${escape(section.heading)}</td>
<td align="right" style="font-size:12px;font-weight:700;color:${accent}">${section.count ?? section.items.length}</td>
</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:4px">${section.items.map((item, index) => itemHtml(base, item, index === section.items.length - 1 && !section.more)).join("\n")}${
    section.more ? `<tr><td style="padding:12px 0 2px"><a href="${base}${escape(section.more.link)}" style="color:#614fc9;font-size:13px;font-weight:700;text-decoration:none">${escape(section.more.text)} &rarr;</a></td></tr>` : ""
  }</table>
</td></tr>`;
}

/** The frame every email shares: logo, card, the body given, an optional button, the footer. */
function shell(base: string, inner: string, options: { preheader?: string; dateLine?: string; button?: { text: string; link: string }; footer?: string } = {}) {
  const href = (link: string) => (/^https?:/.test(link) ? link : `${base}${link}`);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#f4f1fb">
${options.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escape(options.preheader)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f1fb;font-family:${FONT}"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td style="padding:0 6px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td><a href="${base}"><img src="${base}/agreement-logo.png" width="132" height="32" alt="We Lodge" style="display:block;border:0;height:32px;width:132px"></a></td>
${options.dateLine ? `<td align="right" style="color:#7b7e94;font-size:12px;font-weight:600">${escape(options.dateLine)}</td>` : ""}
</tr></table></td></tr>
<tr><td style="background:#ffffff;border-radius:18px;box-shadow:0 1px 3px rgba(30,46,93,.06)">
<div style="height:6px;border-radius:18px 18px 0 0;background:#614fc9;background-image:linear-gradient(90deg,#614fc9,#ab6ce2)"></div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${inner}
${
  options.button
    ? `<tr><td align="center" style="padding:28px 32px 4px"><a href="${escape(href(options.button.link))}" style="display:inline-block;background:#614fc9;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 28px;border-radius:999px">${escape(options.button.text)}</a></td></tr>`
    : ""
}
<tr><td style="padding:28px 32px 28px"></td></tr>
</table></td></tr>
<tr><td align="center" style="padding:18px 12px 0;color:#9a9cb0;font-size:12px;line-height:18px">${options.footer ?? `We Lodge OS &middot; <a href="${base}/team/profile" style="color:#7b6fd0;text-decoration:none">Change how you get these emails</a>`}</td></tr>
</table></td></tr></table></body></html>`;
}

const heroHtml = (heading: string, lead?: string | null) =>
  `<tr><td style="padding:28px 32px 0"><div style="color:#1e2e5d;font-size:24px;font-weight:800;line-height:30px">${escape(heading)}</div>${lead ? `<div style="margin-top:6px;color:#6b6e85;font-size:14px;line-height:21px">${escape(lead)}</div>` : ""}</td></tr>`;

const itemText = (base: string, item: EmailItem) => [item.title, ...(item.pills?.length ? [item.pills.map((one) => one.text).join(" · ")] : []), ...(item.body ? [item.body] : []), ...(item.meta ? [item.meta] : []), `${base}${item.link}`, ""];

/** A short email: a heading and the items it is about (a mention, overdue payments). */
export function layoutEmail(heading: string, items: EmailItem[]) {
  const base = appUrl();
  const text = [heading, "", ...items.flatMap((item) => itemText(base, item)), "—", `Change how you get these on your profile: ${base}/team/profile`].join("\n");
  const inner = `${heroHtml(heading)}<tr><td style="padding:10px 32px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${items.map((item, index) => itemHtml(base, item, index === items.length - 1)).join("\n")}</table></td></tr>`;
  return { text, html: shell(base, inner, { preheader: items[0]?.title, button: items.length === 1 ? { text: "Open in We Lodge OS", link: items[0]!.link } : undefined }) };
}

/**
 * As layoutEmail, in sections — each a heading over its items; an empty section is left out. With
 * figures, a row of tiles under the greeting (the morning email: new, unread, overdue, open).
 */
export function layoutSections(
  heading: string,
  sections: EmailSection[],
  options: { lead?: string | null; figures?: { label: string; value: number; tone: "violet" | "red" | "navy" | "grey" }[]; dateLine?: string; button?: { text: string; link: string } } = {},
) {
  const base = appUrl();
  const shown = sections.filter((section) => section.items.length > 0);
  const text = [
    heading,
    ...(options.lead ? [options.lead] : []),
    "",
    ...shown.flatMap((section) => [section.heading.toUpperCase(), "", ...section.items.flatMap((item) => itemText(base, item)), ...(section.more ? [`${section.more.text}: ${base}${section.more.link}`, ""] : [])]),
    "—",
    `Change how you get these on your profile: ${base}/team/profile`,
  ].join("\n");
  const colour = { violet: "#614fc9", red: "#c8204b", navy: "#1e2e5d", grey: "#9a9cb0" };
  const figures = options.figures?.length
    ? `<tr><td style="padding:20px 26px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${options.figures
        .map(
          (one) =>
            `<td width="${Math.floor(100 / options.figures!.length)}%" style="padding:0 6px"><div style="background:#f7f5fd;border-radius:12px;padding:12px 6px;text-align:center"><div style="color:${one.value ? colour[one.tone] : colour.grey};font-size:24px;font-weight:800;line-height:28px">${one.value}</div><div style="margin-top:2px;color:#6b6e85;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase">${escape(one.label)}</div></div></td>`,
        )
        .join("")}</tr></table></td></tr>`
    : "";
  const inner = `${heroHtml(heading, options.lead)}${figures}${shown.map((section) => sectionHtml(base, section)).join("\n")}`;
  return { text, html: shell(base, inner, { preheader: options.lead ?? undefined, dateLine: options.dateLine, button: options.button }) };
}

/** Text as paragraphs: a blank line starts a new one, a single line break stays one. */
export const paragraphsHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => `<p style="margin:0 0 14px;color:#2c2f45;font-size:15px;line-height:23px">${escape(block).replace(/\n/g, "<br>")}</p>`)
    .join("");

/**
 * Any other email in the same frame (the owner, 2026-12-11: "They should all look similar please"):
 * a heading and a line under it, the body, a button, and a footer of its own — for the guests, a
 * hotel, someone signing in. `body` is HTML (paragraphsHtml for plain text).
 */
export function brandedEmail(options: { heading?: string | null; lead?: string | null; body: string; button?: { text: string; link: string }; footer: string; preheader?: string; base?: string }) {
  const base = (options.base ?? appUrl()).replace(/\/$/, "");
  const inner = `${options.heading ? heroHtml(options.heading, options.lead) : ""}<tr><td style="padding:${options.heading ? "20px" : "30px"} 32px 0">${options.body}</td></tr>`;
  return shell(base, inner, { preheader: options.preheader ?? options.lead ?? undefined, button: options.button, footer: options.footer });
}

/**
 * A person's own message — the rooming list to a hotel — in the frame: their words, kept as typed,
 * with who sent it at the foot (doc §6.9).
 */
export function plainEmail(body: string, from?: string | null) {
  return {
    text: body,
    html: brandedEmail({ body: paragraphsHtml(body), footer: `${from ? `${escape(from)} &middot; ` : ""}We Lodge AG`, preheader: body.slice(0, 120) }),
  };
}
