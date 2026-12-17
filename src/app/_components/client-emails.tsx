"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Select } from "~/app/_components/form";
import { formatMomentInWords } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

/**
 * Emails with a client (doc §4.10), read-only, newest first — on a sales
 * request, and on the client's page with a choice of one contact; and with a
 * property's or a provider's contacts on their pages (§3.9, 2026-12-01). Opening it
 * brings the team's connected mailboxes up to date (each at most every ten
 * minutes); *Sync now* does it at once.
 */

type Email = RouterOutputs["email"]["forClient"][number];

export function ClientEmails({
  salesRequestId,
  clientId,
  propertyId,
  providerId,
  contractorId,
  partnerId,
  contacts,
}: {
  salesRequestId?: string;
  clientId?: string;
  /** A property's emails — its contacts' and its provider's (§3.9, 2026-12-01). */
  propertyId?: string;
  /** A provider's emails — its contacts' and its properties'. */
  providerId?: string;
  /** A contractor's emails — its contacts', general and contracts email (§3.11, 2026-12-14). */
  contractorId?: string;
  /** A partner's emails — its people's and its general email (§3.15, 2026-12-17). */
  partnerId?: string;
  contacts?: { id: string; name: string; email: string | null }[];
}) {
  const utils = api.useUtils();
  const [contactId, setContactId] = useState("");
  const byRequest = api.email.forRequest.useQuery({ id: salesRequestId ?? "" }, { enabled: Boolean(salesRequestId) });
  const byClient = api.email.forClient.useQuery({ clientId: clientId ?? "", contactId: contactId || undefined }, { enabled: Boolean(clientId) });
  const byProperty = api.email.forProperty.useQuery({ propertyId: propertyId ?? "", contactId: contactId || undefined }, { enabled: Boolean(propertyId) });
  const byProvider = api.email.forProvider.useQuery({ providerId: providerId ?? "" }, { enabled: Boolean(providerId) });
  const byContractor = api.email.forContractor.useQuery({ contractorId: contractorId ?? "", contactId: contactId || undefined }, { enabled: Boolean(contractorId) });
  const byPartner = api.email.forPartner.useQuery({ partnerId: partnerId ?? "", contactId: contactId || undefined }, { enabled: Boolean(partnerId) });
  const emails = salesRequestId ? byRequest : propertyId ? byProperty : providerId ? byProvider : contractorId ? byContractor : partnerId ? byPartner : byClient;
  const whose = propertyId
    ? "the property's contacts"
    : providerId
      ? "the provider's and its properties' contacts"
      : contractorId
        ? "the contractor's contacts"
        : partnerId
          ? "the partner's people"
          : "the client's contacts";
  const choosing = Boolean(clientId ?? propertyId ?? contractorId ?? partnerId);
  const connected = api.email.connectedCount.useQuery();
  const refresh = api.email.refresh.useMutation({ onSettled: () => void utils.email.invalidate() });
  // Once per opening: fetch what is new since the last sync.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    refresh.mutate({ force: false });
  }, [refresh]);
  const rows = emails.data ?? [];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-ink-500 text-xs font-light">
          {rows.length} {rows.length === 1 ? "email" : "emails"} with {choosing && contactId ? "this contact" : whose}, from{" "}
          {connected.data ?? "…"} connected {connected.data === 1 ? "mailbox" : "mailboxes"} · read-only
          {refresh.isPending && " · checking for new ones…"}
        </p>
        <div className="flex items-center gap-3">
          {choosing && contacts && contacts.filter((contact) => contact.email).length > 1 && (
            <div className="w-56">
              <Select value={contactId} onChange={(e) => setContactId(e.target.value)} aria-label="Whose emails" className="py-1 text-xs">
                <option value="">Every contact</option>
                {contacts
                  .filter((contact) => contact.email)
                  .map((contact) => (
                    <option key={contact.id} value={contact.id}>
                      {contact.name}
                    </option>
                  ))}
              </Select>
            </div>
          )}
          <button type="button" disabled={refresh.isPending} onClick={() => refresh.mutate({ force: true })} className="text-brand-700 text-[13px] font-medium hover:underline">
            {refresh.isPending ? "Syncing…" : "Sync now"}
          </button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">
          {emails.isLoading
            ? "…"
            : connected.data === 0
              ? "No emails yet — nobody has connected their Gmail. Connect yours on My profile → Gmail."
              : `No emails with ${whose} in the connected mailboxes yet. An email shows here once its sender or a recipient is one of them, with their email address recorded.`}{" "}
          {connected.data === 0 && (
            <Link href="/team/profile#gmail" className="text-brand-700 hover:underline">
              My profile →
            </Link>
          )}
        </p>
      ) : (
        <ul className="divide-ink-200/60 border-ink-200/60 divide-y rounded-xl border">
          {rows.map((email) => (
            <EmailRow key={email.id} email={email} />
          ))}
        </ul>
      )}
    </div>
  );
}

function EmailRow({ email }: { email: Email }) {
  const [open, setOpen] = useState(false);
  const to = [...email.to, ...email.cc];
  return (
    <li className="px-4 py-3">
      <button type="button" onClick={() => setOpen(!open)} className="block w-full text-left" aria-expanded={open}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-ink-900 min-w-0 truncate text-[13px] font-medium">
            {email.fromName ?? email.fromEmail}
            <span className="text-ink-500 font-light"> → {to.slice(0, 2).join(", ")}{to.length > 2 ? ` +${to.length - 2}` : ""}</span>
          </span>
          <span className="text-ink-500 shrink-0 text-xs font-light" title={email.sentAt.toLocaleString()}>
            {formatMomentInWords(email.sentAt)}
          </span>
        </div>
        <p className="text-ink-900 truncate text-sm">{email.subject ?? "(no subject)"}</p>
        {!open && email.snippet && <p className="text-ink-500 truncate text-xs font-light">{email.snippet}</p>}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <p className="text-ink-500 text-xs font-light">
            From {email.fromName ? `${email.fromName} <${email.fromEmail}>` : email.fromEmail} · to {email.to.join(", ") || "—"}
            {email.cc.length > 0 && ` · cc ${email.cc.join(", ")}`} · {email.sentAt.toLocaleString()}
          </p>
          <div className="bg-ink-50/60 text-ink-900 max-h-[32rem] overflow-y-auto rounded-lg px-3 py-2 text-[13px] font-light whitespace-pre-wrap">
            {email.bodyText ?? email.snippet ?? "(no text)"}
          </div>
          {email.files.length > 0 && (
            <p className="text-xs font-light">
              📎{" "}
              {email.files.map((file, i) => (
                <span key={file.id}>
                  {i > 0 && ", "}
                  <a href={file.link} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                    {file.name}
                  </a>
                </span>
              ))}
            </p>
          )}
          {(() => {
            const kept = new Set(email.files.map((file) => file.name));
            const inGmail = email.attachmentNames.filter((name) => !kept.has(name));
            return inGmail.length > 0 && <p className="text-ink-500 text-xs font-light">📎 {inGmail.join(", ")} — open {inGmail.length === 1 ? "it" : "them"} in Gmail</p>;
          })()}
          <p className="text-ink-500 text-xs font-light">
            From {email.foundIn.map((copy) => `${copy.name}'s mailbox`).join(" and ")}
            {email.foundIn.some((copy) => copy.openInGmail) && (
              <>
                {" · "}
                <a href={email.foundIn.find((copy) => copy.openInGmail)!.openInGmail!} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                  Open in Gmail ↗
                </a>
              </>
            )}
          </p>
        </div>
      )}
    </li>
  );
}

/** On My profile: connecting my Gmail, read-only (doc §4.10). */
export function GmailCard({ outcome }: { outcome?: string }) {
  const utils = api.useUtils();
  const mine = api.email.mine.useQuery();
  const disconnect = api.email.disconnect.useMutation({ onSuccess: () => void utils.email.invalidate() });
  const sync = api.email.syncMine.useMutation({ onSettled: () => void utils.email.invalidate() });
  const connection = mine.data?.connection;
  const said: Record<string, string> = {
    connected: "✓ Gmail connected — your last month of emails with clients, properties and providers is coming in.",
    cancelled: "Connecting was cancelled at Google.",
    expired: "That took too long — try Connect Gmail again.",
    "no-key": "Google did not give a key to keep — try again; if it repeats, disconnect WeLodge OS in your Google account and connect again.",
    failed: "Google refused — try again, or tell Till.",
    "not-set-up": "Gmail is not switched on for WeLodge OS yet — Till has to switch it on in Google Cloud.",
  };
  return (
    <div id="gmail" className="border-ink-200/60 mb-8 rounded-xl border bg-white p-5">
      <h2 className="text-ink-900 text-[15px] font-medium">Gmail</h2>
      <p className="text-ink-500 mt-1 mb-3 text-sm font-light">
        Connect your Gmail and your emails with clients, properties and providers show on their sales requests and pages, for the whole team — read-only, like
        monday&rsquo;s emails. Only emails to or from one of their contacts are brought in; nothing else in your mailbox is read, and nothing is ever sent, changed or
        deleted.
      </p>
      {mine.data?.settings && (mine.data.settings.emailHistoryDays !== 30 || mine.data.settings.emailAttachments) && (
        <p className="text-ink-500 mb-3 text-[13px] font-light">
          Your mailbox is read{" "}
          {mine.data.settings.emailHistoryDays >= 365 ? `${Math.round(mine.data.settings.emailHistoryDays / 365)} year${mine.data.settings.emailHistoryDays >= 730 ? "s" : ""}` : `${mine.data.settings.emailHistoryDays} days`}{" "}
          back{mine.data.settings.emailAttachments ? ", and its attachments are kept in WeLodge OS so the team can open them" : ""}.
        </p>
      )}
      {outcome && said[outcome] && <p className="mb-3 text-[13px] text-[#0a7a47]">{said[outcome]}</p>}
      {mine.data && !mine.data.configured ? (
        <p className="text-ink-500 text-sm font-light">{said["not-set-up"]}</p>
      ) : connection ? (
        <div className="space-y-2 text-sm font-light">
          <p>
            <span className="font-medium">✓ {connection.email}</span> · connected {formatMomentInWords(connection.connectedAt)} · {connection._count.copies} emails brought in
            {connection.lastSyncedAt ? ` · last synced ${formatMomentInWords(connection.lastSyncedAt)}` : " · first sync under way"}
          </p>
          {connection.lastError && <p className="text-xs text-[#c03654]">The last sync failed: {connection.lastError}</p>}
          <div className="flex gap-4 text-[13px]">
            <button type="button" disabled={sync.isPending} onClick={() => sync.mutate()} className="text-brand-700 font-medium hover:underline">
              {sync.isPending ? "Syncing…" : "Sync now"}
            </button>
            <button
              type="button"
              disabled={disconnect.isPending}
              onClick={() => window.confirm("Disconnect your Gmail? Nothing more is read; the emails already brought in stay for the team.") && disconnect.mutate()}
              className="text-[#c03654] hover:underline"
            >
              Disconnect
            </button>
          </div>
        </div>
      ) : (
        <a href="/api/gmail/connect" className="bg-brand-400 hover:bg-brand-500 inline-block rounded-full px-5 py-2 text-[13px] font-medium text-white">
          Connect Gmail
        </a>
      )}
    </div>
  );
}
