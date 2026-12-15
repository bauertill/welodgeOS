import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ActivityLog } from "~/app/_components/activity-log";
import { ClientEmails } from "~/app/_components/client-emails";
import { DeleteProperty } from "~/app/_components/delete-property";
import { PropertyQuotations } from "~/app/_components/quotations";
import {
  AmenitiesCard,
  ContactsCard,
  ContractingCard,
  HotelDetailsLink,
  DetailsPanel,
  MoreAboutCard,
  PanelSection,
  ProviderCard,
  RoomCategoriesCard,
  WhereItIsCard,
} from "~/app/_components/property-cards";
import { PropertyContracts } from "~/app/_components/finance";
import { PropertyGuestInfo } from "~/app/_components/guest-info";
import { PropertyOpsDetails } from "~/app/_components/ops-details";
import { MasterRoomingList } from "~/app/_components/rooming-list";
import { PropertyContractors } from "~/app/_components/contractors";
import { PropertyDocuments } from "~/app/_components/property-documents";
import { PropertyMedia } from "~/app/_components/property-media";
import { PropertyTabs } from "~/app/_components/property-tabs";
import { SiteVisitList } from "~/app/_components/site-visits";
import { PageHeader, ScoutingStatusBadge } from "~/app/_components/ui";
import { UpdateThread } from "~/app/_components/update-thread";
import { isHotelLike, propertyTypeLabels, totalUnits } from "~/lib/scouting";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export default async function PropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ back?: string; event?: string; from?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/signin");

  const { id } = await params;
  const [property, amenities] = await Promise.all([api.property.byId({ id }), api.amenity.list()]);
  if (!property) notFound();

  // Opened from an event's Properties tab: "back" goes to that event. Only an
  // event this property is actually on is accepted.
  const { back, event: rosterEvent, from } = await searchParams;
  // Opened from Operations' Rooming lists view (the owner 2026-11-30): "back" goes there.
  const fromRooming = from === "rooming" ? property.scoutingEntries.find((entry) => entry.event.id === rosterEvent) : undefined;
  const cameFrom = property.scoutingEntries.find((entry) => back === `/events/${entry.event.id}`);
  const editHref = `/properties/${property.id}/edit${cameFrom ? `?back=${encodeURIComponent(back!)}` : ""}`;

  const units = totalUnits(property.categories) || property.totalRooms || 0;
  // The event it was opened from first.
  const entries = [...property.scoutingEntries].sort(
    (a, b) => Number(b.id === cameFrom?.id) - Number(a.id === cameFrom?.id),
  );

  return (
    <>
      <PageHeader
        back={
          fromRooming
            ? { href: `/events/${fromRooming.event.id}/operations/rooming`, label: `${fromRooming.event.name} · Rooming lists` }
            : cameFrom
            ? { href: `/events/${cameFrom.event.id}`, label: cameFrom.event.name }
            : property.scoutingEntries[0]
              ? {
                  href: `/events/${property.scoutingEntries[0].event.id}`,
                  label: property.scoutingEntries[0].event.name,
                }
              : { href: "/events", label: "All events" }
        }
        title={property.name}
        subtitle={[
          propertyTypeLabels[property.type],
          property.stars ? `${property.stars}-star` : null,
          [property.city, property.country].filter(Boolean).join(", ") || null,
        ]
          .filter(Boolean)
          .join(" · ")}
        action={
          <div className="flex items-start gap-2">
            <Link
              href={editHref}
              className="border-ink-200 text-ink-700 hover:bg-ink-50 inline-flex rounded-full border bg-white px-5 py-2.5 text-[13px] font-light transition-colors"
            >
              Edit
            </Link>
            <DeleteProperty id={property.id} name={property.name} />
          </div>
        }
      />

      {/* The events it is on, under its name, rather than a card of their own. */}
      {property.scoutingEntries.length > 0 && (
        <div className="-mt-5 mb-6 flex flex-wrap items-center gap-2 text-[13px] font-light">
          <span className="text-ink-500">On</span>
          {property.scoutingEntries.map((entry) => (
            <Link
              key={entry.id}
              href={`/events/${entry.eventId}`}
              className="border-ink-200 hover:border-brand-400 flex items-center gap-2 rounded-full border bg-white py-1 pr-1 pl-3 transition-colors"
            >
              {entry.event.name}
              <ScoutingStatusBadge status={entry.status} />
            </Link>
          ))}
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <PropertyTabs
            tabs={[
              { key: "updates", label: "Updates", content: <UpdateThread propertyId={property.id} /> },
              // Emails with its contacts and its provider's, as on a sales request (the owner, 2026-12-01).
              {
                key: "emails",
                label: "Emails",
                content: (
                  <ClientEmails
                    propertyId={property.id}
                    contacts={[...property.contacts, ...(property.provider?.contacts ?? []).map((contact) => ({ ...contact, name: `${contact.name} (${property.provider!.name})` }))]}
                  />
                ),
              },
              // Reports from visits, in Alex's layout (doc §3.12, 2026-11-26).
              {
                key: "visits",
                label: "Site visits",
                count: property._count.siteVisitUnits,
                content: <SiteVisitList propertyId={property.id} eventId={entries[0]?.event.id ?? null} propertyProviderId={property.providerId} />,
              },
              {
                key: "rooms",
                label: isHotelLike(property.type) ? "Room categories" : "Unit types",
                count: property.categories.length,
                content: <RoomCategoriesCard property={property} bare />,
              },
              {
                key: "media",
                label: "Media",
                count: property._count.photos,
                content: <PropertyMedia propertyId={property.id} eventId={cameFrom?.event.id ?? fromRooming?.event.id} />,
              },
              {
                key: "quotations",
                label: "Quotations",
                highlight: true,
                count: property.scoutingEntries.reduce((sum, entry) => sum + entry._count.quotations, 0),
                content: <PropertyQuotations entries={entries} categories={property.categories} />,
              },
              // Our old proposals and what the property shared with us (doc §3.14, 2026-12-10).
              {
                key: "documents",
                label: "Documents",
                count: property._count.documents,
                content: <PropertyDocuments propertyId={property.id} events={entries.map((entry) => ({ id: entry.event.id, name: entry.event.name }))} />,
              },
              {
                key: "contracts",
                label: "Contracts",
                count: property._count.contracts + property._count.contractsAlsoCovering,
                content: <PropertyContracts propertyId={property.id} events={entries.map((entry) => entry.event)} />,
              },
              // What is included here for each event, filled in by ops — never on the contract (doc §6.15, 2026-12-15).
              {
                key: "ops",
                label: "Ops details",
                content: <PropertyOpsDetails propertyId={property.id} events={entries.map((entry) => ({ id: entry.event.id, name: entry.event.name }))} />,
              },
              // What guests need to know, for the client's property information page (doc §6.8, 2026-11-23).
              { key: "guest", label: "Guest information", content: <PropertyGuestInfo propertyId={property.id} /> },
              // Every client's guests here, for the hotel (doc §6.9, 2026-11-23).
              { key: "rooming", label: "Rooming list", content: <MasterRoomingList propertyId={property.id} eventId={rosterEvent ?? null} /> },
              // Furniture, cleaning… companies serving it (doc §3.11, 2026-11-19).
              { key: "contractors", label: "Contractors", count: property._count.contractors, content: <PropertyContractors propertyId={property.id} /> },
              // Kept for the record, rarely read: a tab of its own, out of the way.
              { key: "log", label: "Log", content: <ActivityLog entity="Property" entityId={property.id} /> },
            ]}
          />
        </div>

        <div className="space-y-3">
          <DetailsPanel>
            {property.notes && (
              <PanelSection title="Notes" defaultOpen>
                <p className="text-ink-700 text-sm font-light whitespace-pre-line">{property.notes}</p>
              </PanelSection>
            )}
            {/* Its landlord, chain or group, and what we hold on them (the owner, 2026-12-01). */}
            <ProviderCard property={property} backTo={cameFrom ? `/events/${cameFrom.event.id}` : undefined} />
            <PanelSection
              title="The hotel's own form"
              summary={property.contractingSubmittedAt ? "details sent" : property.contractingToken ? "link out" : "not sent"}
              defaultOpen={Boolean(property.contractingToken && !property.contractingSubmittedAt)}
            >
              <HotelDetailsLink property={property} bare />
            </PanelSection>
            <WhereItIsCard property={property} totalLabel={units ? `${units} rooms` : null} />
            <ContactsCard property={property} />
            <AmenitiesCard property={property} amenities={amenities} />
            <MoreAboutCard property={property} backTo={cameFrom ? `/events/${cameFrom.event.id}` : undefined} />
            <ContractingCard property={property} />
          </DetailsPanel>

          {property.scoutedBy && (
            <p className="text-ink-500 px-1 text-xs font-light">
              Scouted by {property.scoutedBy.name ?? property.scoutedBy.email}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

