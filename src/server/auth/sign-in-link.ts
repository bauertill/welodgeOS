import { createHash, randomBytes } from "node:crypto";

import { db } from "~/server/db";
import { appUrl } from "~/server/email";

/**
 * A sign-in link a colleague sends by hand — by text or WhatsApp — for someone from outside We Lodge
 * whose sign-in emails do not arrive (the owner 2026-12-03). It is the same one-time key the
 * emailed link carries, kept where Auth.js keeps those, so signing in goes through the same door
 * and the same check (the person must still be on the approved list). It works once, for a day.
 */
export const SIGN_IN_LINK_HOURS = 24;

/** The secret Auth.js hashes the key with: AUTH_SECRET, after any AUTH_SECRET_1…3 (as Auth.js reads them). */
function authSecret() {
  const secrets: string[] = [];
  if (process.env.AUTH_SECRET) secrets.push(process.env.AUTH_SECRET);
  for (const i of [1, 2, 3]) {
    const one = process.env[`AUTH_SECRET_${i}`];
    if (one) secrets.unshift(one);
  }
  return secrets.join(",");
}

export async function makeSignInLink(email: string) {
  const token = randomBytes(32).toString("hex");
  await db.verificationToken.create({
    data: {
      identifier: email,
      token: createHash("sha256").update(`${token}${authSecret()}`).digest("hex"),
      expires: new Date(Date.now() + SIGN_IN_LINK_HOURS * 60 * 60 * 1000),
    },
  });
  // Through our own page first: a chat app's link preview only opens that page, so it cannot use up the key.
  return `${appUrl()}/signin/link?${new URLSearchParams({ email, token })}`;
}
