"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, FormError, friendlyError, Input } from "~/app/_components/form";
import { EmptyState, ScoutingStatusBadge, Table, Td, Th } from "~/app/_components/ui";
import { api } from "~/trpc/react";

/**
 * The providers — landlords, chains and groups (doc §3.9) — as one table: on an event's
 * Providers tab, those with a property on the event and just those properties (the owner,
 * 2026-12-02: "it should automatically come to this screen… providers are associated with an
 * event"); without an event, every provider. Searched by its name or a property's; a new one
 * added here or from a property.
 */
export function ProviderList({ eventId }: { eventId?: string }) {
  const router = useRouter();
  const providers = api.provider.overview.useQuery();
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const back = eventId ? `?back=${encodeURIComponent(`/events/${eventId}/providers`)}` : "";
  const create = api.provider.create.useMutation({ onSuccess: (provider) => router.push(`/providers/${provider.id}${back}`) });

  const term = q.trim().toLowerCase();
  const rows = (providers.data ?? [])
    .map((provider) => ({
      ...provider,
      properties: eventId ? provider.properties.filter((property) => property.scoutingEntries.some((entry) => entry.event.id === eventId)) : provider.properties,
    }))
    .filter((provider) => !eventId || provider.properties.length > 0)
    .filter((provider) => !term || provider.name.toLowerCase().includes(term) || provider.properties.some((property) => property.name.toLowerCase().includes(term)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a provider or one of its properties" className="max-w-sm" aria-label="Search providers" />
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate({ name });
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New provider's name" aria-label="New provider's name" />
          <Button type="submit" disabled={!name.trim() || create.isPending} className="whitespace-nowrap">
            {create.isPending ? "Adding…" : "+ Add provider"}
          </Button>
        </form>
      </div>
      <FormError message={create.error ? friendlyError(create.error) : null} />
      {!providers.data ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : rows.length === 0 ? (
        <EmptyState
          title={term ? "No provider matches" : eventId ? "No providers on this event yet" : "No providers yet"}
          description={term ? "Try another name." : "Add one above, or choose a property's provider in the Provider section of its page."}
        />
      ) : (
        <>
          {eventId && (
            <p className="text-ink-500 text-xs font-light">
              {rows.length} {rows.length === 1 ? "provider" : "providers"} with properties on this event. A provider added here shows on the event once one of its
              properties is on it.
            </p>
          )}
          <Table>
            <thead>
              <tr>
                <Th>Provider</Th>
                <Th>{eventId ? "Properties on this event" : "Properties"}</Th>
                {!eventId && <Th>Events</Th>}
                <Th className="text-right">Contacts</Th>
                <Th className="text-right">Site visits</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((provider) => {
                const events = [...new Map(provider.properties.flatMap((property) => property.scoutingEntries.map((entry) => [entry.event.id, entry.event.name] as const))).values()];
                return (
                  <tr key={provider.id} className="border-ink-200/60 hover:bg-ink-50/50 border-b last:border-0">
                    <Td>
                      <Link href={`/providers/${provider.id}${back}`} className="text-ink-900 hover:text-brand-700 font-medium">
                        {provider.name}
                      </Link>
                    </Td>
                    <Td>
                      {provider.properties.length === 0 ? (
                        <span className="text-ink-500">—</span>
                      ) : (
                        <span className="text-[13px] font-light">
                          {provider.properties.slice(0, 3).map((property, index) => (
                            <span key={property.id}>
                              {index > 0 && ", "}
                              <Link href={`/properties/${property.id}${back}`} className="hover:text-brand-700">
                                {property.name}
                              </Link>
                            </span>
                          ))}
                          {provider.properties.length > 3 && <span className="text-ink-500"> and {provider.properties.length - 3} more</span>}
                        </span>
                      )}
                    </Td>
                    {!eventId && (
                      <Td>
                        <span className="text-ink-700 text-[13px] font-light">{events.join(", ") || "—"}</span>
                      </Td>
                    )}
                    <Td>
                      <span className="block text-right">{provider._count.contacts || "—"}</span>
                    </Td>
                    <Td>
                      <span className="block text-right">{provider._count.siteVisits || "—"}</span>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </>
      )}
    </div>
  );
}

/** A provider's properties, each with the events it is on and its status there — beside the provider's contacts on its page. */
export function ProviderProperties({
  properties,
  backTo,
}: {
  properties: { id: string; name: string; city: string | null; scoutingEntries: { status: Parameters<typeof ScoutingStatusBadge>[0]["status"]; event: { id: string; name: string } }[] }[];
  backTo?: string;
}) {
  if (properties.length === 0) return <p className="text-ink-500 text-sm font-light">None yet — choose this provider in the Provider section of a property&apos;s page.</p>;
  const back = backTo ? `?back=${encodeURIComponent(backTo)}` : "";
  return (
    <ul className="divide-ink-200/60 -my-2 divide-y">
      {properties.map((property) => (
        <li key={property.id} className="py-2.5">
          <Link href={`/properties/${property.id}${back}`} className="text-ink-900 hover:text-brand-700 text-[13px] font-medium">
            {property.name}
          </Link>
          {property.city && <span className="text-ink-500 text-xs font-light"> · {property.city}</span>}
          {property.scoutingEntries.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {property.scoutingEntries.map((entry) => (
                <span key={entry.event.id} className="text-ink-500 flex items-center gap-1.5 text-[11px] font-light">
                  {entry.event.name} <ScoutingStatusBadge status={entry.status} />
                </span>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
