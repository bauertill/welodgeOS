import { brandedEmail } from "~/server/email";

/**
 * The sign-in email, in the frame every We Lodge email has (the owner, 2026-12-11: "They should all
 * look similar please"). The logo is a picture from the live site; a mail program that blocks
 * pictures shows "We Lodge" in its place, and the button works either way.
 */
export function magicLinkEmail({ url, email }: { url: string; email: string }) {
  const base = new URL(url).origin;
  const html = brandedEmail({
    base,
    heading: "Sign in to We Lodge OS",
    lead: `Click the button to sign in as ${email}. This link works once and expires in 15 minutes.`,
    body: `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px"><tr><td style="border-radius:999px;background:#614fc9"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 32px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px">Sign in</a></td></tr></table>
<p style="margin:0;font-size:12px;line-height:20px;color:#6b6e85">If the button does not work, paste this into your browser:<br><a href="${escapeHtml(url)}" style="color:#614fc9;word-break:break-all">${escapeHtml(url)}</a></p>
<p style="margin:16px 0 0;padding-top:16px;border-top:1px solid #eeecf4;font-size:12px;line-height:19px;color:#6b6e85">If you did not ask for this, you can ignore this email — nobody can sign in without the link above.</p>`,
    footer: "We Lodge AG",
  });

  const text = [
    "Sign in to We Lodge OS",
    "",
    `Use this link to sign in as ${email}.`,
    "It works once and expires in 15 minutes.",
    "",
    url,
    "",
    "If you did not request this, you can ignore this email.",
    "",
    "We Lodge AG",
  ].join("\n");

  return { html, text, subject: "Sign in to We Lodge OS" };
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
