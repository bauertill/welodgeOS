"use client";

import { useState } from "react";

import { Popup } from "~/app/_components/popup";
import { ProviderContractingLink } from "~/app/_components/provider-contracting";
import { ProviderForm } from "~/app/_components/provider-form";
import { ProviderProperties } from "~/app/_components/provider-list";
import { WebsiteLink } from "~/app/_components/website-link";
import { contractingFields } from "~/lib/contracting";
import type { RouterOutputs } from "~/trpc/react";

type Provider = NonNullable<RouterOutputs["provider"]["byId"]>;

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

/**
 * The right-hand side of a provider's page (the owner, 2026-12-02: "the contact card on the
 * right and the properties below it"): its contacts, its properties with their events and
 * statuses, and its details — website, notes, contracting details. *Edit* opens the provider's
 * form in a popup.
 */
export function ProviderAside({ provider, backTo }: { provider: Provider; backTo?: string }) {
  const [editing, setEditing] = useState(false);
  const edit = (
    <button type="button" onClick={() => setEditing(true)} className="text-brand-700 text-[13px] font-light hover:underline">
      Edit
    </button>
  );
  const filled = contractingFields.filter((field) => provider[field.key]);
  return (
    <div className="space-y-4">
      <SideCard title="Contacts" action={edit}>
        {provider.contacts.length === 0 ? (
          <p className="text-ink-500 text-sm font-light">None yet — Edit to add who we speak to at {provider.name}.</p>
        ) : (
          <ul className="space-y-3">
            {provider.contacts.map((contact) => (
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
          </ul>
        )}
      </SideCard>

      <SideCard title={`Properties (${provider.properties.length})`}>
        <ProviderProperties properties={provider.properties} backTo={backTo} />
      </SideCard>

      <SideCard title="Details" action={edit}>
        <dl className="space-y-2 text-sm font-light">
          {provider.website && (
            <div className="flex gap-3">
              <dt className="text-ink-500 w-28 shrink-0">Website</dt>
              <dd className="min-w-0 break-words">
                <WebsiteLink url={provider.website} />
              </dd>
            </div>
          )}
          {provider.notes && (
            <div className="flex gap-3">
              <dt className="text-ink-500 w-28 shrink-0">Notes</dt>
              <dd className="min-w-0 whitespace-pre-line">{provider.notes}</dd>
            </div>
          )}
          {filled.map((field) => (
            <div key={field.key} className="flex gap-3">
              <dt className="text-ink-500 w-28 shrink-0">{field.label}</dt>
              <dd className="min-w-0 break-words">{provider[field.key]}</dd>
            </div>
          ))}
          {!provider.website && !provider.notes && filled.length === 0 && (
            <p className="text-ink-500">No website, notes or contracting details yet. Contracting details here are used by its properties that have none of their own.</p>
          )}
        </dl>
        <ProviderContractingLink provider={provider} />
      </SideCard>

      {editing && (
        <Popup title={`Edit ${provider.name}`} size="medium" onClose={() => setEditing(false)}>
          <ProviderForm provider={provider} backTo={backTo} onDone={() => setEditing(false)} />
        </Popup>
      )}
    </div>
  );
}
