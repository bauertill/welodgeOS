/**
 * "Welcome to We Lodge OS" (the owner 2026-12-03): sent to someone when they are added on the
 * Team page — from outside We Lodge, or, since 2026-12-08, a colleague with a @welodge.net
 * address (`team`), who may also sign in with Google and is not asked to keep OS to themselves.
 * Where to sign in, and what to do first. In the sign-in email's colours and, like it, image-free: the wordmark is set in type.
 */
export function welcomeEmail({ email, base, from, team = false }: { email: string; base: string; from: string; team?: boolean }) {
  const purple = "#AB6CE2";
  const indigo = "#614FC9";
  const ink = "#292929";
  const muted = "#6b6b6b";
  const soft = "#f6f2fd";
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

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#f2f2f2;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f2f2;padding:40px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
            <tr>
              <td style="background:${indigo};background-image:linear-gradient(135deg,${indigo},${purple});padding:36px 40px 32px;">
                <p style="margin:0 0 22px;font-size:20px;font-weight:700;letter-spacing:-0.2px;color:#ffffff;">we lodge</p>
                <h1 style="margin:0;font-size:26px;line-height:32px;font-weight:600;color:#ffffff;">Welcome to We Lodge OS</h1>
                <p style="margin:10px 0 0;font-size:14px;line-height:22px;color:#ece6fb;">
                  ${esc(from)} has given you access. OS is where the We Lodge team keeps every event, property, client and task.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:32px 40px 8px;">
                <table role="presentation" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="border-radius:999px;background:${purple};">
                      <a href="${signIn}" style="display:inline-block;padding:14px 34px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">Sign in to We Lodge OS</a>
                    </td>
                  </tr>
                </table>
                <p style="margin:26px 0 14px;font-size:12px;font-weight:600;letter-spacing:1.4px;text-transform:uppercase;color:${muted};">Your first steps</p>
              </td>
            </tr>
            ${steps
              .map(
                (step, i) => `<tr>
              <td style="padding:0 40px 12px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${soft};border-radius:12px;">
                  <tr>
                    <td width="44" valign="top" style="padding:16px 0 16px 16px;">
                      <div style="width:28px;height:28px;line-height:28px;border-radius:999px;background:${purple};color:#ffffff;font-size:13px;font-weight:600;text-align:center;">${i + 1}</div>
                    </td>
                    <td valign="top" style="padding:16px 18px 16px 6px;">
                      <p style="margin:0 0 4px;font-size:15px;font-weight:600;color:${ink};">${step.title}</p>
                      <p style="margin:0 0 8px;font-size:13px;line-height:20px;color:${muted};">${step.text}</p>
                      <a href="${step.link}" style="font-size:13px;font-weight:600;color:${indigo};text-decoration:none;">${step.label} &rarr;</a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>`,
              )
              .join("\n            ")}
            <tr>
              <td style="padding:16px 40px 36px;">
                <p style="margin:0;padding-top:20px;border-top:1px solid #e6e6e6;font-size:12px;line-height:20px;color:${muted};">
                  ${team ? "" : "You see what the team sees, so please keep what is in OS to yourself. "}Questions? Reply to this email and it reaches ${esc(from)}.
                </p>
              </td>
            </tr>
          </table>
          <p style="margin:20px 0 0;font-size:11px;color:#9a9a9a;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">We Lodge AG</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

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
