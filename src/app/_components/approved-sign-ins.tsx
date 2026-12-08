"use client";

import { useState } from "react";

import { Button, Field, FormError, friendlyError, Input } from "~/app/_components/form";
import { Card } from "~/app/_components/ui";
import { api } from "~/trpc/react";

/**
 * Adding people (doc §2.5, the owner 2026-12-03, 2026-12-08). A @welodge.net address always may
 * sign in, and is added here to be sent the welcome email; anyone else — a partner like Eric —
 * may only once their address is added here.
 */
export function ApprovedSignIns() {
  const utils = api.useUtils();
  const list = api.user.approvedSignIns.useQuery();
  // Only admins add and take off (the owner, 2026-12-07); everyone sees who is on the list.
  const me = api.user.me.useQuery();
  const admin = me.data?.admin ?? false;
  const removed = api.user.removedMembers.useQuery();
  const restore = api.user.restoreMember.useMutation({
    onSuccess: () => {
      void removed.refetch();
      void utils.user.directory.invalidate();
      void utils.user.approvedSignIns.invalidate();
    },
  });
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [welcome, setWelcome] = useState(true);
  /** What happened to the last welcome email, said on screen — sent, or why not. */
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string } | null>(null);
  const approve = api.user.approveSignIn.useMutation({
    onSuccess: (added) => {
      setOutcome(
        added.welcomeProblem
          ? { ok: false, text: `${added.email} is added, but the welcome email was not sent. ${added.welcomeProblem}` }
          : added.welcomed
            ? { ok: true, text: `${added.email} can sign in. Welcome email sent — if it has not arrived in a few minutes, ask them to look in spam.` }
            : { ok: true, text: `${added.email} is added. No welcome email was sent.` },
      );
      setEmail("");
      setNote("");
      void utils.user.approvedSignIns.invalidate();
    },
  });
  const remove = api.user.removeSignIn.useMutation({ onSuccess: () => void utils.user.approvedSignIns.invalidate() });
  const resend = api.user.sendWelcome.useMutation({
    onSuccess: (_, { id }) => {
      const who = list.data?.find((one) => one.id === id)?.email ?? "them";
      setOutcome({ ok: true, text: `Welcome email sent to ${who}. If it has not arrived in a few minutes, ask them to look in spam.` });
      void utils.user.approvedSignIns.invalidate();
    },
    onError: () => setOutcome(null),
  });
  const link = api.user.makeSignInLink.useMutation({
    onSuccess: async ({ url, email, hours }) => {
      let copied = false;
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch {
        // Some browsers refuse the clipboard — the link is shown to copy by hand instead.
      }
      setOutcome({
        ok: true,
        text: `${copied ? "Copied: a" : "A"} sign-in link for ${email}. Send it by text or WhatsApp, not by email. It works once, for ${hours} hours.${copied ? "" : ` ${url}`}`,
      });
    },
    onError: () => setOutcome(null),
  });

  return (
    <Card className="mb-6">
      <h2 className="text-ink-900 text-[15px] font-medium">Add people</h2>
      <p className="text-ink-500 mt-0.5 text-[13px] font-light">
        Add a new colleague with their @welodge.net address to send them the welcome email — they can sign in either way. Anyone from outside We Lodge can
        only sign in once their email is added here: they then sign in at os.welodge.net with <em>Email me a sign-in link</em>, and see everything the team
        sees.
      </p>
      {!admin && me.data && <p className="text-ink-500 mt-2 text-[13px] font-light">Only an admin can add someone or take them off.</p>}
      <form
        hidden={!admin}
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          approve.mutate({ email, note: note || undefined, welcome });
        }}
      >
        <Field label="Their email" className="min-w-[220px] flex-1">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@welodge.net or eric@example.com" />
        </Field>
        <Field label="Who they are" className="min-w-[180px] flex-1">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Sales, LA team" />
        </Field>
        <Button type="submit" disabled={!email.trim() || approve.isPending}>
          {approve.isPending ? "Adding…" : "Add them"}
        </Button>
        <label className="text-ink-700 flex w-full cursor-pointer items-center gap-2 text-[13px] font-light">
          <input type="checkbox" checked={welcome} onChange={(e) => setWelcome(e.target.checked)} className="accent-brand-500 h-4 w-4" />
          Email them a welcome: where to sign in, and what to do first
        </label>
      </form>
      <FormError message={friendlyError(approve.error) ?? friendlyError(remove.error) ?? friendlyError(resend.error) ?? friendlyError(link.error) ?? friendlyError(restore.error)} />
      {outcome && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-[13px] font-light ${outcome.ok ? "bg-[#e8f6ee] text-[#1f7a4a]" : "bg-[#db4b68]/10 text-[#c03654]"}`}>{outcome.text}</p>
      )}
      {list.isLoading ? (
        <p className="text-ink-500 mt-4 text-sm font-light">Loading…</p>
      ) : !list.data?.length ? (
        <p className="text-ink-500 mt-4 text-sm font-light">Nobody added yet. Only @welodge.net addresses can sign in.</p>
      ) : (
        <ul className="divide-ink-200/60 mt-4 divide-y">
          {list.data.map((one) => (
            <li key={one.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 text-[13px]">
              <span className="text-ink-900 font-medium">{one.name ?? one.email}</span>
              {one.name && <span className="text-ink-500 font-light">{one.email}</span>}
              {one.team && <span className="text-brand-700 rounded-full bg-[#f3eefc] px-2 py-0.5 text-[11px]">We Lodge</span>}
              {one.note && <span className="text-ink-700 font-light">· {one.note}</span>}
              <span className="text-ink-500 min-w-0 flex-1 text-xs font-light">
                {one.signedIn ? "Has signed in" : "Not signed in yet"}
                {one.addedBy && ` · added by ${one.addedBy.name ?? one.addedBy.email}`}
                {one.welcomeSentAt && ` · welcome email sent ${one.welcomeSentAt.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`}
              </span>
              {admin && (<>
              <button
                type="button"
                disabled={link.isPending}
                onClick={() => link.mutate({ id: one.id })}
                className="text-brand-700 text-xs hover:underline disabled:opacity-50"
              >
                {link.isPending && link.variables?.id === one.id ? "Making…" : "Copy sign-in link"}
              </button>
              <button
                type="button"
                disabled={resend.isPending}
                onClick={() => resend.mutate({ id: one.id })}
                className="text-brand-700 text-xs hover:underline disabled:opacity-50"
              >
                {resend.isPending && resend.variables?.id === one.id ? "Sending…" : one.welcomeSentAt ? "Send welcome again" : "Send welcome email"}
              </button>
              <button
                type="button"
                disabled={remove.isPending}
                onClick={() =>
                  window.confirm(
                    one.team
                      ? `Take ${one.email} off this list? They can still sign in with their @welodge.net address — to stop that, remove them from the team on their card.`
                      : `Stop ${one.email} signing in? They are signed out now, and Claude can no longer work in OS for them. What they did stays.`,
                  ) &&
                  remove.mutate({ id: one.id })
                }
                className="text-xs text-[#c03654] hover:underline"
              >
                Take off
              </button>
              </>)}
            </li>
          ))}
        </ul>
      )}
      {(removed.data?.length ?? 0) > 0 && (
        <div className="border-ink-200/60 mt-5 border-t pt-4">
          <h3 className="text-ink-900 text-[13px] font-medium">Removed from the team</h3>
          <p className="text-ink-500 mt-0.5 text-xs font-light">They cannot sign in, and get no emails. What they did stays, in their name.</p>
          <ul className="divide-ink-200/60 mt-2 divide-y">
            {removed.data!.map((one) => (
              <li key={one.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-[13px]">
                <span className="text-ink-900 font-medium">{one.name ?? one.email}</span>
                {one.name && <span className="text-ink-500 font-light">{one.email}</span>}
                <span className="text-ink-500 min-w-0 flex-1 text-xs font-light">removed {one.removedAt!.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
                {admin && (
                  <button type="button" disabled={restore.isPending} onClick={() => restore.mutate({ userId: one.id })} className="text-brand-700 text-xs hover:underline disabled:opacity-50">
                    Bring back
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
