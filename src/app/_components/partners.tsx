"use client";

import type { PartnerKind, PartnerTopicStatus } from "generated/prisma";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, Field, Fieldset, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { formatDate } from "~/lib/format";
import { partnerHref, partnerKindLabels, partnerKinds, partnerTopicStatuses, partnerTopicStatusLabels, partnerTopicStatusStyle } from "~/lib/partners";
import { useRemembered } from "~/lib/remembered";
import { api, type RouterOutputs } from "~/trpc/react";

const th = "text-ink-500 border-ink-200/60 border-b px-3 py-2.5 text-[10px] font-medium tracking-wider whitespace-nowrap uppercase";
const td = "border-ink-200/40 border-b px-3 py-2.5 align-top text-[13px] font-light";

type ContactDraft = { name: string; role: string; email: string; phone: string };
const noContact: ContactDraft = { name: "", role: "", email: "", phone: "" };

/**
 * An event's Partners tab (doc §3.15, the owner 2026-12-17): the city, tourism and other offices we
 * work with on it — who we speak to there and what we are working on with them. A click on a row
 * opens its page; + New partner adds one.
 */
export function PartnerList({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [search, setSearch] = useRemembered(`partners:event:${eventId}:search`, "");
  const [kind, setKind] = useRemembered<string>(`partners:event:${eventId}:kind`, "");
  const list = api.partner.list.useQuery({ eventId });
  const [making, setMaking] = useState(false);

  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const rows = (list.data ?? []).filter((partner) => {
    if (kind && partner.kind !== kind) return false;
    const text = `${partner.name} ${partner.about ?? ""} ${partnerKindLabels[partner.kind]} ${partner.contacts.map((c) => `${c.name} ${c.role ?? ""} ${c.email ?? ""}`).join(" ")} ${partner.topics.map((t) => t.title).join(" ")}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <div className="space-y-4">
      <p className="text-ink-500 text-[13px] font-light">
        The city, tourism and other offices we work with on this event — not properties, providers or clients. Each keeps its people, what we are working on with them, and
        its emails, notes and tasks.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-64 flex-1">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, a person or a topic" aria-label="Search partners" />
        </span>
        <span className="w-56">
          <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="What they are">
            <option value="">Every kind</option>
            {partnerKinds.map((option) => (
              <option key={option} value={option}>
                {partnerKindLabels[option]}
              </option>
            ))}
          </Select>
        </span>
        <span className="ml-auto">
          <Button type="button" onClick={() => setMaking(true)}>
            + New partner
          </Button>
        </span>
      </div>

      {list.isLoading ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">
          {list.data?.length ? "No partner matches." : "No partners on this event yet. Add the city, tourism and other offices we work with using + New partner."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl bg-white">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th className={`${th} pl-4`}>Partner</th>
                <th className={th}>Kind</th>
                <th className={th}>People</th>
                <th className={th}>Working on</th>
                <th className={th}>Open tasks</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((partner) => (
                <tr
                  key={partner.id}
                  className="hover:bg-brand-50/40 cursor-pointer"
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("a, button")) return;
                    const href = partnerHref(eventId, partner.id);
                    if (e.metaKey || e.ctrlKey) window.open(href, "_blank");
                    else router.push(href);
                  }}
                >
                  <td className={`${td} text-ink-900 pl-4`}>
                    <Link href={partnerHref(eventId, partner.id)} className="hover:text-brand-700 text-sm font-semibold">
                      {partner.name}
                    </Link>
                    {partner.about && <span className="text-ink-500 block text-xs">{partner.about}</span>}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{partnerKindLabels[partner.kind]}</td>
                  <td className={td}>
                    {partner.contacts.length === 0 ? (
                      <span className="text-ink-500">—</span>
                    ) : (
                      partner.contacts.slice(0, 3).map((contact) => (
                        <span key={contact.id} className="block">
                          {contact.name}
                          {contact.role && <span className="text-ink-500 text-xs"> · {contact.role}</span>}
                        </span>
                      ))
                    )}
                    {partner.contacts.length > 3 && <span className="text-ink-500 text-xs">+{partner.contacts.length - 3} more</span>}
                  </td>
                  <td className={td}>
                    {partner.topics.length === 0 ? (
                      <span className="text-ink-500">—</span>
                    ) : (
                      partner.topics.map((topic) => (
                        <span key={topic.id} className="mb-1 flex items-baseline gap-2">
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${partnerTopicStatusStyle[topic.status]}`}>{partnerTopicStatusLabels[topic.status]}</span>
                          {topic.title}
                        </span>
                      ))
                    )}
                  </td>
                  <td className={td}>{partner._count.tasks || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {making && <NewPartner eventId={eventId} onClose={() => setMaking(false)} />}
    </div>
  );
}

/** A new partner: who they are and the person we speak to — the rest on its page, which opens straight after. */
function NewPartner({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PartnerKind>("CITY");
  const [about, setAbout] = useState("");
  const [contact, setContact] = useState<ContactDraft>(noContact);
  const create = api.partner.create.useMutation({ onSuccess: (made) => router.push(partnerHref(eventId, made.id)) });
  return (
    <Popup size="medium" title="New partner" subtitle="A city, tourism or other office we work with on this event. Its page opens next, for its notes, emails, topics and tasks." onClose={onClose}>
      <form
        className="space-y-4 rounded-xl bg-white p-5"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ eventId, name, kind, about, contacts: contact.name.trim() ? [contact] : [] });
        }}
      >
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="City of Santa Monica — Tourism Bureau" autoFocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kind">
            <Select value={kind} onChange={(e) => setKind(e.target.value as PartnerKind)}>
              {partnerKinds.map((option) => (
                <option key={option} value={option}>
                  {partnerKindLabels[option]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="What they are to us — optional">
            <Input value={about} onChange={(e) => setAbout(e.target.value)} placeholder="Short-term rental rules during the Games" />
          </Field>
        </div>
        <Fieldset title="The person we speak to — optional">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
            </Field>
            <Field label="Role">
              <Input value={contact.role} onChange={(e) => setContact({ ...contact, role: e.target.value })} placeholder="Director of Tourism" />
            </Field>
            <Field label="Email">
              <Input type="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
            </Field>
            <Field label="Phone">
              <Input value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
            </Field>
          </div>
        </Fieldset>
        <FormError message={create.error ? friendlyError(create.error) : null} />
        <Button type="submit" disabled={!name.trim() || create.isPending}>
          {create.isPending ? "Adding…" : "Add partner"}
        </Button>
      </form>
    </Popup>
  );
}

type Partner = NonNullable<RouterOutputs["partner"]["byId"]>;

/** A partner's own details: what it is, how to reach it, and its people. */
function PartnerForm({ partner, onSaved }: { partner: Partner; onSaved?: () => void }) {
  const router = useRouter();
  const [draft, setDraft] = useState({
    name: partner.name,
    kind: partner.kind,
    about: partner.about ?? "",
    website: partner.website ?? "",
    email: partner.email ?? "",
    phone: partner.phone ?? "",
    notes: partner.notes ?? "",
  });
  const [contacts, setContacts] = useState<ContactDraft[]>(partner.contacts.map((c) => ({ name: c.name, role: c.role ?? "", email: c.email ?? "", phone: c.phone ?? "" })));
  const set = (key: keyof typeof draft, value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const setContact = (index: number, patch: Partial<ContactDraft>) => setContacts((list) => list.map((contact, i) => (i === index ? { ...contact, ...patch } : contact)));
  const save = api.partner.update.useMutation({
    onSuccess: () => {
      router.refresh();
      onSaved?.();
    },
  });
  const remove = api.partner.remove.useMutation({ onSuccess: ({ eventId }) => router.push(`/events/${eventId}/partners`) });

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ id: partner.id, ...draft, contacts: contacts.filter((contact) => contact.name.trim()) });
      }}
    >
      <Fieldset title="The partner">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input value={draft.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="Kind">
            <Select value={draft.kind} onChange={(e) => set("kind", e.target.value)}>
              {partnerKinds.map((option) => (
                <option key={option} value={option}>
                  {partnerKindLabels[option]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="What they are to us" className="sm:col-span-2">
            <Input value={draft.about} onChange={(e) => set("about", e.target.value)} />
          </Field>
          <Field label="General email">
            <Input type="email" value={draft.email} onChange={(e) => set("email", e.target.value)} />
          </Field>
          <Field label="Phone">
            <Input value={draft.phone} onChange={(e) => set("phone", e.target.value)} />
          </Field>
          <Field label="Website">
            <Input value={draft.website} onChange={(e) => set("website", e.target.value)} placeholder="https://…" />
          </Field>
          <Field label="Notes" className="sm:col-span-2">
            <Textarea value={draft.notes} rows={3} onChange={(e) => set("notes", e.target.value)} />
          </Field>
        </div>
      </Fieldset>

      <Fieldset
        title="People"
        description="Who we speak to there."
        action={
          <Button type="button" variant="secondary" onClick={() => setContacts([...contacts, noContact])}>
            Add person
          </Button>
        }
      >
        <div className="space-y-3">
          {contacts.map((contact, index) => (
            <div key={index} className="border-ink-200/60 grid gap-3 rounded-lg border p-4 sm:grid-cols-4">
              <Field label="Name">
                <Input value={contact.name} onChange={(e) => setContact(index, { name: e.target.value })} />
              </Field>
              <Field label="Role">
                <Input value={contact.role} onChange={(e) => setContact(index, { role: e.target.value })} placeholder="Director of Tourism" />
              </Field>
              <Field label="Email">
                <Input type="email" value={contact.email} onChange={(e) => setContact(index, { email: e.target.value })} />
              </Field>
              <div className="flex gap-2">
                <Field label="Phone" className="flex-1">
                  <Input value={contact.phone} onChange={(e) => setContact(index, { phone: e.target.value })} />
                </Field>
                <div className="flex items-end pb-1">
                  <Button type="button" variant="ghost" onClick={() => setContacts(contacts.filter((_, i) => i !== index))}>
                    Remove
                  </Button>
                </div>
              </div>
            </div>
          ))}
          {contacts.length === 0 && <p className="text-ink-500 text-sm font-light">No one yet.</p>}
        </div>
      </Fieldset>

      <FormError message={friendlyError(save.error) ?? friendlyError(remove.error)} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={!draft.name.trim() || save.isPending}>
          {save.isPending ? "Saving…" : "Save partner"}
        </Button>
        <Button
          type="button"
          variant="danger"
          className="ml-auto"
          disabled={remove.isPending}
          onClick={() => {
            if (window.confirm(`Delete ${partner.name}? Its people, topics and notes go with it; tasks stay, about nothing.`)) remove.mutate({ id: partner.id });
          }}
        >
          Delete partner
        </Button>
      </div>
    </form>
  );
}

/** What we are working on with a partner, and where each stands — added and changed in a popup. */
export function PartnerTopics({ partner }: { partner: Partner }) {
  const [editing, setEditing] = useState<Partner["topics"][number] | "new" | null>(null);
  return (
    <div className="space-y-3">
      {partner.topics.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">Nothing yet — add what we are working on with them, like a temporary housing exemption for the Games.</p>
      ) : (
        <ul className="divide-ink-200/60 divide-y">
          {partner.topics.map((topic) => (
            <li key={topic.id} className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 text-[13px] ${topic.status === "CLOSED" ? "opacity-60" : ""}`}>
              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${partnerTopicStatusStyle[topic.status]}`}>{partnerTopicStatusLabels[topic.status]}</span>
              <span className="text-ink-900 min-w-0 flex-1 font-medium">
                {topic.title}
                {topic.notes && <span className="text-ink-700 mt-0.5 block font-light whitespace-pre-line">{topic.notes}</span>}
              </span>
              <span className="text-ink-500 text-xs font-light">{formatDate(topic.updatedAt)}</span>
              <button type="button" onClick={() => setEditing(topic)} className="text-brand-700 text-xs hover:underline">
                Change
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => setEditing("new")} className="text-brand-700 text-[13px] font-medium hover:underline">
        + Add what we are working on
      </button>
      {editing && <TopicPopup partnerId={partner.id} topic={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TopicPopup({ partnerId, topic, onClose }: { partnerId: string; topic: Partner["topics"][number] | null; onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState(topic?.title ?? "");
  const [status, setStatus] = useState<PartnerTopicStatus>(topic?.status ?? "IN_PROGRESS");
  const [notes, setNotes] = useState(topic?.notes ?? "");
  const done = () => {
    router.refresh();
    onClose();
  };
  const save = api.partner.saveTopic.useMutation({ onSuccess: done });
  const remove = api.partner.removeTopic.useMutation({ onSuccess: done });
  return (
    <Popup size="medium" title={topic ? "Change topic" : "What we are working on"} subtitle="Something we are working on with them, and where it stands." onClose={onClose}>
      <form
        className="space-y-4 rounded-xl bg-white p-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ id: topic?.id, partnerId, title, status, notes });
        }}
      >
        <Field label="What it is">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Temporary housing exemption for the Games" autoFocus />
        </Field>
        <Field label="Where it stands">
          <Select value={status} onChange={(e) => setStatus(e.target.value as PartnerTopicStatus)}>
            {partnerTopicStatuses.map((option) => (
              <option key={option} value={option}>
                {partnerTopicStatusLabels[option]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Notes — optional" hint="Where it stands and what comes next, in words. Next steps with a date are best as tasks.">
          <Textarea value={notes} rows={4} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <FormError message={friendlyError(save.error) ?? friendlyError(remove.error)} />
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={!title.trim() || save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          {topic && (
            <Button
              type="button"
              variant="ghost"
              className="ml-auto"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Remove "${topic.title}"? To keep it on record, set it to Closed instead.`)) remove.mutate({ id: topic.id });
              }}
            >
              Remove
            </Button>
          )}
        </div>
      </form>
    </Popup>
  );
}

function SideCard({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-ink-200/60 rounded-xl border bg-white p-5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The right-hand column of a partner's page: its people and details — Edit opens the form in a popup. */
export function PartnerAside({ partner }: { partner: Partner }) {
  const [editing, setEditing] = useState(false);
  const edit = (
    <button type="button" onClick={() => setEditing(true)} className="text-brand-700 text-[13px] font-light hover:underline">
      Edit
    </button>
  );
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex gap-3">
      <dt className="text-ink-500 w-24 shrink-0">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
  return (
    <div className="space-y-4">
      <SideCard title="People" action={edit}>
        {partner.contacts.length === 0 && !partner.email && !partner.phone ? (
          <p className="text-ink-500 text-sm font-light">No one yet — Edit to add who we speak to at {partner.name}.</p>
        ) : (
          <ul className="space-y-3">
            {partner.contacts.map((contact) => (
              <li key={contact.id} className="text-sm font-light">
                <span className="text-ink-900 font-medium">{contact.name}</span>
                {contact.role && <span className="text-ink-500 block text-xs">{contact.role}</span>}
                {contact.email && (
                  <a href={`mailto:${contact.email}`} className="text-brand-700 block text-xs">
                    {contact.email}
                  </a>
                )}
                {contact.phone && <span className="text-ink-500 block text-xs">{contact.phone}</span>}
              </li>
            ))}
            {(partner.email ?? partner.phone) && (
              <li className="text-sm font-light">
                <span className="text-ink-900 font-medium">General</span>
                {partner.email && (
                  <a href={`mailto:${partner.email}`} className="text-brand-700 block text-xs">
                    {partner.email}
                  </a>
                )}
                {partner.phone && <span className="text-ink-500 block text-xs">{partner.phone}</span>}
              </li>
            )}
          </ul>
        )}
      </SideCard>

      <SideCard title="Details" action={edit}>
        <dl className="space-y-2 text-sm font-light">
          {row("Kind", partnerKindLabels[partner.kind])}
          {partner.about && row("To us", partner.about)}
          {partner.website &&
            row(
              "Website",
              <a href={/^https?:\/\//i.test(partner.website) ? partner.website : `https://${partner.website}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                {partner.website.replace(/^https?:\/\//i, "").replace(/\/$/, "")}
              </a>,
            )}
          {partner.notes && row("Notes", <span className="whitespace-pre-line">{partner.notes}</span>)}
        </dl>
      </SideCard>

      {editing && (
        <Popup title={`Edit ${partner.name}`} size="large" onClose={() => setEditing(false)}>
          <PartnerForm partner={partner} onSaved={() => setEditing(false)} />
        </Popup>
      )}
    </div>
  );
}
