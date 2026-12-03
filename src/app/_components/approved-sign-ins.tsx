"use client";

import { useState } from "react";

import { Button, Field, FormError, friendlyError, Input } from "~/app/_components/form";
import { Card } from "~/app/_components/ui";
import { api } from "~/trpc/react";

/**
 * Who from outside We Lodge may sign in (doc §2.5, the owner 2026-12-03). A @welodge.net
 * address always may; anyone else — a partner like Eric — only once their address is added here.
 */
export function ApprovedSignIns() {
  const utils = api.useUtils();
  const list = api.user.approvedSignIns.useQuery();
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [welcome, setWelcome] = useState(true);
  const approve = api.user.approveSignIn.useMutation({
    onSuccess: () => {
      setEmail("");
      setNote("");
      void utils.user.approvedSignIns.invalidate();
    },
  });
  const remove = api.user.removeSignIn.useMutation({ onSuccess: () => void utils.user.approvedSignIns.invalidate() });
  const resend = api.user.sendWelcome.useMutation({ onSuccess: () => void utils.user.approvedSignIns.invalidate() });

  return (
    <Card className="mb-6">
      <h2 className="text-ink-900 text-[15px] font-medium">People from outside We Lodge</h2>
      <p className="text-ink-500 mt-0.5 text-[13px] font-light">
        Anyone with a @welodge.net address can sign in. Anyone else can only once their email is added here. They then sign in at os.welodge.net with{" "}
        <em>Email me a sign-in link</em>, and see everything the team sees.
      </p>
      <form
        className="mt-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          approve.mutate({ email, note: note || undefined, welcome });
        }}
      >
        <Field label="Their email" className="min-w-[220px] flex-1">
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="eric@example.com" />
        </Field>
        <Field label="Who they are" className="min-w-[180px] flex-1">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Eric — LA scouting" />
        </Field>
        <Button type="submit" disabled={!email.trim() || approve.isPending}>
          {approve.isPending ? "Adding…" : "Let them sign in"}
        </Button>
        <label className="text-ink-700 flex w-full cursor-pointer items-center gap-2 text-[13px] font-light">
          <input type="checkbox" checked={welcome} onChange={(e) => setWelcome(e.target.checked)} className="accent-brand-500 h-4 w-4" />
          Email them a welcome: where to sign in, and what to do first
        </label>
      </form>
      <FormError message={friendlyError(approve.error) ?? friendlyError(remove.error) ?? friendlyError(resend.error)} />
      {list.isLoading ? (
        <p className="text-ink-500 mt-4 text-sm font-light">Loading…</p>
      ) : !list.data?.length ? (
        <p className="text-ink-500 mt-4 text-sm font-light">Nobody yet. Only @welodge.net addresses can sign in.</p>
      ) : (
        <ul className="divide-ink-200/60 mt-4 divide-y">
          {list.data.map((one) => (
            <li key={one.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 text-[13px]">
              <span className="text-ink-900 font-medium">{one.name ?? one.email}</span>
              {one.name && <span className="text-ink-500 font-light">{one.email}</span>}
              {one.note && <span className="text-ink-700 font-light">· {one.note}</span>}
              <span className="text-ink-500 min-w-0 flex-1 text-xs font-light">
                {one.signedIn ? "Has signed in" : "Not signed in yet"}
                {one.addedBy && ` · added by ${one.addedBy.name ?? one.addedBy.email}`}
                {one.welcomeSentAt && ` · welcome email sent ${one.welcomeSentAt.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`}
              </span>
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
                  window.confirm(`Stop ${one.email} signing in? They are signed out now, and Claude can no longer work in OS for them. What they did stays.`) &&
                  remove.mutate({ id: one.id })
                }
                className="text-xs text-[#c03654] hover:underline"
              >
                Take off
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
