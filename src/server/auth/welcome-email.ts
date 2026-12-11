import { brandedEmail } from "~/server/email";

/**
 * "Welcome to We Lodge OS" (the owner 2026-12-03): sent to someone when they are added on the
 * Team page — from outside We Lodge, or, since 2026-12-08, a colleague with a @welodge.net
 * address (`team`), who may also sign in with Google and is not asked to keep OS to themselves.
 * Where to sign in, and what to do first. In the frame every We Lodge email has (src/server/email.ts).
 */
export function welcomeEmail({ email, base, from, team = false }: { email: string; base: string; from: string; team?: boolean }) {
  const signIn = `${base}/signin?email=${encodeURIComponent(email)}`;
  const steps = [
    {
      title: "Sign in",
      text: team
        ? `Click <strong>Continue with Google</strong> with your We Lodge account, or <strong>Email me a sign-in link</strong> and we send one to ${esc(email)}. No password.`
        : `Click <strong>Email me a sign-in link</strong> and we send one to ${esc(email)}. No password: each link works once, for 15 minutes. Always use this address.`,
      link: signIn,
      label: "Open the sign-in page",
    },
    {
      title: "Complete your profile",
      text: "Your name, job title and phone number, so the team knows who you are and how to reach you.",
      link: `${base}/team/profile`,
      label: "Go to my profile",
    },
    {
      title: "Read the welcome guide",
      text: "Five minutes on how we work in OS: where everything lives, updates, tasks and tagging people.",
      link: `${base}/guide/welcome`,
      label: "Read the guide",
    },
    {
      title: "Connect Claude (optional)",
      text: `Let Claude look things up and post for you. In Claude, add a connector named WeLodge OS with the address <span style="white-space:nowrap;">${esc(base)}/api/mcp</span>.`,
      link: `${base}/guide/sales#claude`,
      label: "How it works",
    },
  ];

  // In the frame every We Lodge email has (the owner, 2026-12-11: "They should all look similar").
  const stepsHtml = `<p style="margin:4px 0 12px;font-size:12px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#1e2e5d">Your first steps</p>${steps
    .map(
      (step, i) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f7f5fd;border-radius:12px;margin:0 0 10px"><tr>
<td width="44" valign="top" style="padding:16px 0 16px 16px"><div style="width:28px;height:28px;line-height:28px;border-radius:14px;background:#614fc9;color:#ffffff;font-size:13px;font-weight:700;text-align:center">${i + 1}</div></td>
<td valign="top" style="padding:16px 18px 16px 6px"><p style="margin:0 0 4px;font-size:15px;font-weight:700;color:#1e2e5d">${step.title}</p><p style="margin:0 0 8px;font-size:13px;line-height:20px;color:#6b6e85">${step.text}</p><a href="${step.link}" style="font-size:13px;font-weight:700;color:#614fc9;text-decoration:none">${step.label} &rarr;</a></td>
</tr></table>`,
    )
    .join("")}
<p style="margin:18px 0 0;padding-top:16px;border-top:1px solid #eeecf4;font-size:12px;line-height:19px;color:#6b6e85">${team ? "" : "You see what the team sees, so please keep what is in OS to yourself. "}Questions? Reply to this email and it reaches ${esc(from)}.</p>`;
  const html = brandedEmail({
    base,
    heading: "Welcome to We Lodge OS",
    lead: `${from} has given you access. OS is where the We Lodge team keeps every event, property, client and task.`,
    body: `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px"><tr><td style="border-radius:999px;background:#614fc9"><a href="${signIn}" style="display:inline-block;padding:12px 28px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px">Sign in to We Lodge OS</a></td></tr></table>${stepsHtml}`,
    footer: "We Lodge AG",
  });

  const text = [
    "Welcome to We Lodge OS",
    "",
    `${from} has given you access. OS is where the We Lodge team keeps every event, property, client and task.`,
    "",
    "Your first steps",
    "",
    `1. Sign in: ${signIn}`,
    team
      ? `   Click "Continue with Google" with your We Lodge account, or "Email me a sign-in link" and we send one to ${email}.`
      : `   Click "Email me a sign-in link" and we send one to ${email}. No password; each link works once, for 15 minutes.`,
    `2. Complete your profile: ${base}/team/profile`,
    "   Your name, job title and phone number.",
    `3. Read the welcome guide (five minutes): ${base}/guide/welcome`,
    `4. Connect Claude (optional): add a connector named WeLodge OS with the address ${base}/api/mcp`,
    "",
    `${team ? "" : "You see what the team sees, so please keep what is in OS to yourself. "}Questions? Reply to this email and it reaches ${from}.`,
    "",
    "We Lodge AG",
  ].join("\n");

  return { html, text, subject: "Welcome to We Lodge OS" };
}

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
