"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button, FormError, friendlyError, Input } from "~/app/_components/form";
import { EmptyState, Table, Td, Th } from "~/app/_components/ui";
import { api } from "~/trpc/react";

/**
 * Every provider — landlord, chain or group (doc §3.9) — with its properties,
 * the events they are on and what we hold on it; searched by its name or a
 * property's; a new one added here or from a property.
 */
export function ProviderList() {
  const router = useRouter();
  const providers = api.provider.overview.useQuery();
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const create = api.provider.create.useMutation({ onSuccess: (provider) => router.push(`/providers/${provider.id}`) });

  const term = q.trim().toLowerCase();
  const shown = (providers.data ?? []).filter(
    (provider) => !term || provider.name.toLowerCase().includes(term) || provider.properties.some((property) => property.name.toLowerCase().includes(term)),
  );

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
      ) : shown.length === 0 ? (
        <EmptyState
          title={term ? "No provider matches" : "No providers yet"}
          description={term ? "Try another name." : "Add one above, or choose a provider on a property's Details panel."}
        />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Provider</Th>
              <Th>Properties</Th>
              <Th>Events</Th>
              <Th className="text-right">Contacts</Th>
              <Th className="text-right">Site visits</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((provider) => {
              const events = [...new Map(provider.properties.flatMap((property) => property.scoutingEntries.map((entry) => [entry.event.id, entry.event.name] as const))).values()];
              return (
                <tr key={provider.id} className="border-ink-200/60 hover:bg-ink-50/50 border-b last:border-0">
                  <Td>
                    <Link href={`/providers/${provider.id}`} className="text-ink-900 hover:text-brand-700 font-medium">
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
                            <Link href={`/properties/${property.id}`} className="hover:text-brand-700">
                              {property.name}
                            </Link>
                          </span>
                        ))}
                        {provider.properties.length > 3 && <span className="text-ink-500"> and {provider.properties.length - 3} more</span>}
                      </span>
                    )}
                  </Td>
                  <Td>
                    <span className="text-ink-700 text-[13px] font-light">{events.join(", ") || "—"}</span>
                  </Td>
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
      )}
    </div>
  );
}
