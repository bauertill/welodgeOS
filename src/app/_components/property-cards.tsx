"use client";

import { guessKind, roomKinds, type RoomKind } from "~/lib/room-kind";
import type { PropertyType } from "generated/prisma";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";

import { Button, Field, FormError, friendlyError, Input, Select } from "~/app/_components/form";
import { InfoTip } from "~/app/_components/info-tip";
import { WebsiteLink } from "~/app/_components/website-link";
import { LocationPreview } from "~/app/_components/location-preview";
import { ContactList, ContractingDetails, PropertyFacts } from "~/app/_components/property-details";
import { ProviderPicker } from "~/app/_components/property-form";
import { Card, Pill, Table, Td, Th } from "~/app/_components/ui";
import {
  contractingFields,
  propertyDetailFields,
  propertyServiceFields,
  type Contracting,
} from "~/lib/contracting";
import { formatDate, formatMoneyRange, formatRange } from "~/lib/format";
import { Combobox } from "~/app/_components/combobox";
import { api } from "~/trpc/react";
import { isHotelLike } from "~/lib/scouting";

/**
 * The cards of a property's page, each editable where it stands (doc §3.9):
 * an Edit button in the corner turns the card into its own small form, which
 * saves only what that card shows. The full Edit page still does everything
 * at once.
 */

type Contact = { id: string; name: string; role: string | null; email: string | null; phone: string | null };
type Category = {
  kind?: RoomKind;
  id: string;
  name: string;
  unitCount: number;
  capacity: number;
  bedConfiguration: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  indicativePriceMinCents: number | null;
  indicativePriceMaxCents: number | null;
  currency: string;
  size: string | null;
  notes: string | null;
};
export type PropertyForCards = Contracting &
  Record<(typeof propertyDetailFields)[number]["key"] | (typeof propertyServiceFields)[number]["key"], string | null> & {
    id: string;
    type: PropertyType;
    address: string | null;
    city: string | null;
    country: string | null;
    latitude: number | null;
    longitude: number | null;
    phone: string | null;
    website: string | null;
    totalRooms: number | null;
    yearBuilt: number | null;
    providerId: string | null;
    provider: (Contracting & { id: string; name: string; contacts: Contact[] }) | null;
    contacts: Contact[];
    amenities: { id: string; label: string }[];
    categories: Category[];
    name?: string;
    /** The hotel's own contracting-details form, by link (doc §3.9). */
    contractingToken?: string | null;
    contractingLinkMadeAt?: Date | null;
    contractingSubmittedAt?: Date | null;
    /** Each event it is on, with each category's event rate (doc §3.9). */
    eventRates?: {
      eventId: string;
      eventName: string;
      startDate: Date;
      endDate: Date;
      byCategory: Record<string, { minCents: number; maxCents: number; currency: string; from: "agreed" | "quotation"; label: string; wholeEvent: boolean }>;
    }[];
  };

/**
 * Inside the Details panel the cards are its sections rather than cards of
 * their own: divided by a line, and each folding open and shut, so a long
 * list of facts does not push everything else down the page.
 */
const InPanel = createContext(false);

/** The property's facts as one panel of folding sections, not a stack of cards. */
export function DetailsPanel({ children }: { children: React.ReactNode }) {
  return (
    // Empty facts are left out here — the section's summary says how many are
    // filled, and Edit shows every field.
    <div className="border-ink-200/60 divide-ink-200/60 divide-y rounded-xl border bg-white px-5 [&_[data-empty]]:hidden [&_dt]:w-24">
      <InPanel.Provider value={true}>{children}</InPanel.Provider>
    </div>
  );
}

/** One folding section of the Details panel. */
export function PanelSection({
  title,
  summary,
  defaultOpen = false,
  action,
  children,
}: {
  title: string;
  /** Said beside the title while the section is shut. */
  summary?: string | null;
  defaultOpen?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="py-4">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="group flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            className={`text-ink-400 group-hover:text-ink-700 h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
            aria-hidden
          >
            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <h2 className="text-ink-900 text-[14px] font-medium">{title}</h2>
          {!open && summary && <span className="text-ink-500 truncate text-xs font-light">{summary}</span>}
        </button>
        {open && action}
      </div>
      {open && <div className="mt-3 pl-5.5">{children}</div>}
    </section>
  );
}

/** A card with an Edit button in its corner, and the form it opens. */
function EditableCard({
  title,
  children,
  editor,
  summary,
  defaultOpen,
}: {
  title: string;
  children: React.ReactNode;
  editor: (done: () => void) => React.ReactNode;
  /** In the Details panel: what the section holds, said while it is shut. */
  summary?: string | null;
  defaultOpen?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const inPanel = useContext(InPanel);
  if (inPanel) {
    return (
      <PanelSection
        title={title}
        summary={summary}
        defaultOpen={defaultOpen}
        action={
          !editing && (
            <button type="button" onClick={() => setEditing(true)} className="text-brand-700 text-[13px] font-light hover:underline">
              Edit
            </button>
          )
        }
      >
        {editing ? editor(() => setEditing(false)) : children}
      </PanelSection>
    );
  }
  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-ink-900 text-[15px] font-medium">{title}</h2>
        {!editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-brand-700 text-[13px] font-light hover:underline"
          >
            Edit
          </button>
        )}
      </div>
      {editing ? editor(() => setEditing(false)) : children}
    </Card>
  );
}

function useSaved() {
  const router = useRouter();
  const utils = api.useUtils();
  return () => {
    void utils.scouting.invalidate();
    void utils.property.invalidate();
    router.refresh();
  };
}

function SaveRow({ pending, onCancel, error }: { pending: boolean; onCancel: () => void; error?: string | null }) {
  return (
    <div className="mt-4 space-y-2">
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

type FieldSpec = { key: string; label: string; placeholder?: string; kind?: "text" | "number" | "email" };

/** A card of plain fields: shows them as text, edits them as boxes. */
function FieldsEditor({
  propertyId,
  fields,
  values,
  onDone,
  extra,
  after,
  extraValues,
}: {
  propertyId: string;
  fields: FieldSpec[];
  /** The property; only the fields' keys are read from it. */
  values: object;
  onDone: () => void;
  /** Anything that is not a plain box (the provider picker). */
  extra?: (set: (key: string, value: string) => void, draft: Record<string, string>) => React.ReactNode;
  /** Anything to show after the boxes (the map for coordinates). */
  after?: (set: (key: string, value: string) => void, draft: Record<string, string>) => React.ReactNode;
  extraValues?: Record<string, string | null>;
}) {
  const saved = useSaved();
  const [draft, setDraft] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(
      fields.map((field) => {
        const value = (values as Record<string, unknown>)[field.key];
        return [field.key, value === null || value === undefined ? "" : String(value)];
      }),
    ),
    ...Object.fromEntries(Object.entries(extraValues ?? {}).map(([key, value]) => [key, value ?? ""])),
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const patch = api.property.patch.useMutation({
    onSuccess: () => {
      saved();
      onDone();
    },
  });
  const set = (key: string, value: string) => setDraft((current) => ({ ...current, [key]: value }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(null);
        const payload: Record<string, unknown> = { id: propertyId };
        for (const field of fields) {
          const value = draft[field.key]!.trim();
          if (field.kind === "number") {
            if (!value) payload[field.key] = null;
            else if (!Number.isFinite(Number(value))) {
              setProblem(`${field.label} should be a number.`);
              return;
            } else payload[field.key] = Number(value);
          } else payload[field.key] = value;
        }
        for (const key of Object.keys(extraValues ?? {})) payload[key] = draft[key] || null;
        patch.mutate(payload as Parameters<typeof patch.mutate>[0]);
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {extra?.(set, draft)}
        {fields.map((field) => (
          <Field key={field.key} label={field.label}>
            <Input
              type={field.kind === "email" ? "email" : "text"}
              inputMode={field.kind === "number" ? "decimal" : undefined}
              value={draft[field.key]}
              onChange={(e) => set(field.key, e.target.value)}
              placeholder={field.placeholder}
            />
          </Field>
        ))}
      </div>
      {after && <div className="mt-3">{after(set, draft)}</div>}
      <SaveRow pending={patch.isPending} onCancel={onDone} error={problem ?? friendlyError(patch.error)} />
    </form>
  );
}

/** "6 of 14 filled", or nothing when none are. */
function filledOf(property: object, keys: string[]) {
  const values = property as Record<string, unknown>;
  const filled = keys.filter((key) => values[key] !== null && values[key] !== undefined && values[key] !== "").length;
  return filled ? `${filled} of ${keys.length} filled` : null;
}

function Row({ label, value }: { label: string; value?: React.ReactNode }) {
  return (
    <div className="flex gap-3" data-empty={value == null || value === "" ? "" : undefined}>
      <dt className="text-ink-500 w-28 shrink-0">{label}</dt>
      <dd className="text-ink-900 min-w-0 break-words">{value ?? "—"}</dd>
    </div>
  );
}

// --- The cards -----------------------------------------------------------------

export function WhereItIsCard({ property, totalLabel }: { property: PropertyForCards; totalLabel: string | null }) {
  return (
    <EditableCard
      title="Where it is"
      defaultOpen
      summary={[property.area, property.city].filter(Boolean).join(", ") || null}
      editor={(done) => (
        <FieldsEditor
          propertyId={property.id}
          values={property}
          onDone={done}
          fields={[
            { key: "address", label: "Address" },
            { key: "area", label: "Area", placeholder: "Santa Monica" },
            { key: "city", label: "City" },
            { key: "country", label: "Country" },
            { key: "latitude", label: "Latitude", kind: "number", placeholder: "34.0219" },
            { key: "longitude", label: "Longitude", kind: "number", placeholder: "-118.3965" },
            { key: "phone", label: "Phone" },
            { key: "website", label: "Website", placeholder: "https://…" },
          ]}
          after={(set, draft) => (
            <LocationPreview
              latitude={draft.latitude ?? ""}
              longitude={draft.longitude ?? ""}
              onMove={(latitude, longitude) => {
                set("latitude", latitude);
                set("longitude", longitude);
              }}
            />
          )}
        />
      )}
    >
      <dl className="space-y-2 text-sm font-light">
        <Row label="Address" value={property.address} />
        <Row label="Area" value={property.area} />
        <Row label="City" value={[property.city, property.country].filter(Boolean).join(", ") || null} />
        <Row
          label="Coordinates"
          value={
            property.latitude !== null && property.longitude !== null
              ? `${property.latitude.toFixed(5)}, ${property.longitude.toFixed(5)}`
              : null
          }
        />
        <Row label="Total" value={totalLabel} />
        <Row label="Phone" value={property.phone} />
        <Row label="Website" value={property.website ? <WebsiteLink url={property.website} /> : null} />
      </dl>
    </EditableCard>
  );
}

/**
 * The property's provider — its landlord, chain or group — and what we hold on it, at the top of
 * the Details panel (the owner, 2026-12-01: "when a property has a provider, we should have a
 * space where the information relating to that provider can be found"): its contacts, website,
 * notes, its other properties, and the way to its own page. Edit chooses or adds the provider.
 */
export function ProviderCard({ property, backTo }: { property: PropertyForCards; backTo?: string }) {
  return (
    <EditableCard
      title="Provider"
      summary={property.provider?.name ?? "none"}
      defaultOpen
      editor={(done) => <ProviderEditor property={property} onDone={done} />}
    >
      {property.provider ? (
        <ProviderSummary providerId={property.provider.id} propertyId={property.id} backTo={backTo} />
      ) : (
        <p className="text-ink-500 text-sm font-light">None yet — Edit to choose its landlord, chain or group, or add a new one.</p>
      )}
    </EditableCard>
  );
}

function ProviderEditor({ property, onDone }: { property: PropertyForCards; onDone: () => void }) {
  const saved = useSaved();
  const [providerId, setProviderId] = useState(property.providerId ?? "");
  const patch = api.property.patch.useMutation({
    onSuccess: () => {
      saved();
      onDone();
    },
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        patch.mutate({ id: property.id, providerId: providerId || null });
      }}
    >
      <ProviderPicker value={providerId} onChange={setProviderId} />
      <SaveRow pending={patch.isPending} onCancel={onDone} error={patch.error ? friendlyError(patch.error) : null} />
    </form>
  );
}

function ProviderSummary({ providerId, propertyId, backTo }: { providerId: string; propertyId: string; backTo?: string }) {
  const provider = api.provider.byId.useQuery({ id: providerId });
  const back = backTo ? `?back=${encodeURIComponent(backTo)}` : "";
  if (!provider.data) return <p className="text-ink-500 text-sm font-light">Loading…</p>;
  const data = provider.data;
  const others = data.properties.filter((one) => one.id !== propertyId);
  return (
    <div className="space-y-3 text-sm font-light">
      <Link href={`/providers/${data.id}${back}`} className="text-brand-700 block font-medium hover:underline">
        {data.name} →
      </Link>
      {data.website && <WebsiteLink url={data.website} />}
      {data.notes && <p className="text-ink-700 whitespace-pre-line">{data.notes}</p>}
      <div>
        <p className="text-ink-500 mb-1 text-xs">Contacts</p>
        {data.contacts.length === 0 ? (
          <p className="text-ink-500 text-xs">None recorded on the provider.</p>
        ) : (
          <ul className="space-y-2">
            {data.contacts.map((contact) => (
              <li key={contact.id}>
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
      </div>
      {others.length > 0 && (
        <div>
          <p className="text-ink-500 mb-1 text-xs">
            Its other {others.length === 1 ? "property" : `${others.length} properties`}
          </p>
          <ul className="space-y-0.5">
            {others.map((one) => (
              <li key={one.id}>
                <Link href={`/properties/${one.id}${back}`} className="text-brand-700 hover:underline">
                  {one.name}
                </Link>
                {one.city && <span className="text-ink-500 text-xs"> · {one.city}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-ink-500 text-xs">Its site visits, updates and contracting details are on its page.</p>
    </div>
  );
}

export function MoreAboutCard({ property, backTo }: { property: PropertyForCards; backTo?: string }) {
  return (
    <EditableCard
      title="More about the property"
      summary={filledOf(property, [
        "providerId",
        "yearBuilt",
        ...propertyDetailFields.map((field) => field.key),
        ...propertyServiceFields.map((field) => field.key),
      ])}
      editor={(done) => (
        <FieldsEditor
          propertyId={property.id}
          values={property}
          onDone={done}
          extraValues={{ providerId: property.providerId }}
          extra={(set, draft) => (
            <Field label="Provider" className="sm:col-span-2">
              <ProviderPicker value={draft.providerId ?? ""} onChange={(id) => set("providerId", id)} />
            </Field>
          )}
          fields={[
            { key: "yearBuilt", label: "Year built", kind: "number", placeholder: "1998" },
            ...propertyDetailFields.filter((field) => field.key !== "area"),
            ...propertyServiceFields,
          ]}
        />
      )}
    >
      <PropertyFacts property={property} backTo={backTo} />
    </EditableCard>
  );
}

export function ContractingCard({ property }: { property: PropertyForCards }) {
  const filled = filledOf(property, contractingFields.map((field) => field.key));
  return (
    <EditableCard
      title="Contracting details"
      summary={filled ?? (property.provider ? `from ${property.provider.name}` : "none recorded")}
      editor={(done) => (
        <>
          <p className="text-ink-500 mb-3 text-xs font-light">
            The property&apos;s own. Leave them empty if its provider signs for it — the provider&apos;s are used instead.
          </p>
          <FieldsEditor
            propertyId={property.id}
            values={property}
            onDone={done}
            fields={contractingFields.map((field) => ({
              key: field.key,
              label: field.label,
              kind: field.key === "contractEmail" ? ("email" as const) : ("text" as const),
            }))}
          />
        </>
      )}
    >
      <ContractingDetails property={property} />
    </EditableCard>
  );
}

/**
 * Sending the hotel its own details form (doc §3.9): a private link, emailed
 * from your own mailbox, that the hotel fills in without signing in —
 * everything about the property but rates; its answers land on the property.
 * A new link replaces the old one.
 */
export function HotelDetailsLink({ property, bare = false }: { property: PropertyForCards; /** Without its own heading. */ bare?: boolean }) {
  const saved = useSaved();
  const me = api.user.me.useQuery();
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);
  const make = api.property.makeContractingLink.useMutation({ onSuccess: saved });
  const off = api.property.switchOffContractingLink.useMutation({ onSuccess: saved });
  const url = (token: string | null | undefined) => (token ? `${origin}/property-details/${token}` : null);
  const link = url(property.contractingToken);
  const record = property as unknown as Record<string, string | null>;
  const to = [record.contractEmail, record.generalEmail, ...property.contacts.map((contact) => contact.email)].find((email) => email?.trim()) ?? "";
  const name = property.name ?? "your property";

  const email = (target: string) => {
    const subject = `${name}: your property's details — We Lodge`;
    const body = [
      "Hello,",
      "",
      `To prepare our work together, could you please check and complete ${name}'s details on this page — your room categories and sizes, amenities, services and who we should talk to:`,
      "",
      target,
      "",
      "It takes a few minutes, and no account is needed.",
      "",
      "Thank you,",
      me.data?.name ?? "",
      "We Lodge",
    ].join("\n");
    window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  return (
    <div>
      {!bare && <p className="text-ink-900 text-[13px] font-medium">Ask the hotel to fill in its details</p>}
      <p className="text-ink-500 mb-2 text-xs font-light">
        {property.contractingSubmittedAt
          ? `The hotel sent its details on ${formatDate(property.contractingSubmittedAt)}. `
          : link
            ? "The hotel has a link to its form and has not sent it yet. "
            : "A private link to a form where the hotel checks and completes its details — rooms, sizes, amenities, services and contacts; not rates or contracting details. No account needed; what it sends lands here. "}
        {!to && "No email is known for the hotel — add one under Contacts, or copy the link."}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <button
          type="button"
          disabled={make.isPending}
          onClick={() => {
            if (link) email(link);
            else make.mutate({ id: property.id }, { onSuccess: (made) => email(url(made.contractingToken)!) });
          }}
          className="bg-brand-400 hover:bg-brand-500 rounded-full px-3.5 py-1.5 font-medium text-white disabled:opacity-60"
        >
          {make.isPending ? "Making the link…" : "Email it to the hotel"}
        </button>
        {link ? (
          <>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(link).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                });
              }}
              className="text-brand-700 font-light hover:underline"
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            <a href={link} target="_blank" rel="noreferrer" className="text-brand-700 font-light hover:underline">
              See what the hotel sees ↗
            </a>
            <button
              type="button"
              disabled={off.isPending}
              onClick={() => window.confirm("Switch the link off? It will open nothing any more; what the hotel sent stays.") && off.mutate({ id: property.id })}
              className="font-light text-[#c03654] hover:underline"
            >
              Switch off
            </button>
          </>
        ) : (
          <button type="button" disabled={make.isPending} onClick={() => make.mutate({ id: property.id })} className="text-brand-700 font-light hover:underline">
            {property.contractingLinkMadeAt ? "Make a new link" : "Just make the link"}
          </button>
        )}
      </div>
      <FormError message={friendlyError(make.error) ?? friendlyError(off.error)} />
    </div>
  );
}

export function AmenitiesCard({
  property,
  amenities,
}: {
  property: PropertyForCards;
  amenities: { id: string; label: string }[];
}) {
  return (
    <EditableCard
      title="Amenities"
      defaultOpen
      summary={property.amenities.length ? `${property.amenities.length}` : "none"}
      editor={(done) => <AmenitiesEditor property={property} amenities={amenities} onDone={done} />}
    >
      {property.amenities.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">None recorded.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {property.amenities.map((amenity) => (
            <Pill key={amenity.id}>{amenity.label}</Pill>
          ))}
        </div>
      )}
    </EditableCard>
  );
}

function AmenitiesEditor({
  property,
  amenities,
  onDone,
}: {
  property: PropertyForCards;
  amenities: { id: string; label: string }[];
  onDone: () => void;
}) {
  const saved = useSaved();
  const [chosen, setChosen] = useState(new Set(property.amenities.map((amenity) => amenity.id)));
  const save = api.property.setAmenities.useMutation({
    onSuccess: () => {
      saved();
      onDone();
    },
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ id: property.id, amenityIds: [...chosen] });
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {amenities.map((amenity) => (
          <label key={amenity.id} className="flex items-center gap-2 text-sm font-light">
            <input
              type="checkbox"
              className="accent-brand-400 h-4 w-4"
              checked={chosen.has(amenity.id)}
              onChange={() =>
                setChosen((current) => {
                  const next = new Set(current);
                  if (next.has(amenity.id)) next.delete(amenity.id);
                  else next.add(amenity.id);
                  return next;
                })
              }
            />
            {amenity.label}
          </label>
        ))}
      </div>
      <SaveRow pending={save.isPending} onCancel={onDone} error={friendlyError(save.error)} />
    </form>
  );
}

export function ContactsCard({ property }: { property: PropertyForCards }) {
  return (
    <EditableCard
      title="Contacts"
      defaultOpen
      summary={property.contacts.length ? `${property.contacts.length}` : "none"}
      editor={(done) => <ContactsEditor property={property} onDone={done} />}>
      <ContactList property={property} />
    </EditableCard>
  );
}

function ContactsEditor({ property, onDone }: { property: PropertyForCards; onDone: () => void }) {
  const saved = useSaved();
  const [contacts, setContacts] = useState(
    property.contacts.map((contact) => ({
      name: contact.name,
      role: contact.role ?? "",
      email: contact.email ?? "",
      phone: contact.phone ?? "",
    })),
  );
  // Contacts already in the system, to pick from (the team, 2026-12-15).
  const [picking, setPicking] = useState(false);
  const directory = api.property.contactDirectory.useQuery({ propertyId: property.id }, { enabled: picking, staleTime: 60_000 });
  const save = api.property.setContacts.useMutation({
    onSuccess: () => {
      saved();
      onDone();
    },
  });
  const change = (index: number, patch: Partial<(typeof contacts)[number]>) =>
    setContacts((list) => list.map((contact, i) => (i === index ? { ...contact, ...patch } : contact)));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ id: property.id, contacts });
      }}
    >
      <div className="space-y-3">
        {contacts.map((contact, index) => (
          <div key={index} className="border-ink-200/60 grid gap-2 rounded-lg border p-3">
            <Input value={contact.name} onChange={(e) => change(index, { name: e.target.value })} placeholder="Name" aria-label="Name" />
            <Input value={contact.role} onChange={(e) => change(index, { role: e.target.value })} placeholder="Role" aria-label="Role" />
            <Input type="email" value={contact.email} onChange={(e) => change(index, { email: e.target.value })} placeholder="Email" aria-label="Email" />
            <div className="flex gap-2">
              <Input value={contact.phone} onChange={(e) => change(index, { phone: e.target.value })} placeholder="Phone" aria-label="Phone" />
              <Button type="button" variant="ghost" onClick={() => setContacts(contacts.filter((_, i) => i !== index))}>
                Remove
              </Button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setContacts([...contacts, { name: "", role: "", email: "", phone: "" }])}
          >
            + Add contact
          </Button>
          {!picking && (
            <Button type="button" variant="ghost" onClick={() => setPicking(true)}>
              + Choose an existing contact
            </Button>
          )}
        </div>
        {picking && (
          <div className="space-y-1">
            <Combobox
              value=""
              onChange={(id) => {
                const found = directory.data?.find((contact) => contact.id === id);
                if (found) {
                  setContacts([...contacts, { name: found.name, role: found.role ?? "", email: found.email ?? "", phone: found.phone ?? "" }]);
                  setPicking(false);
                }
              }}
              placeholder={directory.isLoading ? "Loading contacts…" : "Search contacts already in the system — name, email, hotel"}
              options={(directory.data ?? [])
                .filter((contact) => !contacts.some((have) => (have.email && have.email.toLowerCase() === contact.email?.toLowerCase()) || have.name === contact.name))
                .map((contact) => ({
                  id: contact.id,
                  label: contact.name,
                  detail: [contact.role, contact.email, contact.places.slice(0, 2).join(", ") + (contact.places.length > 2 ? ` +${contact.places.length - 2}` : "")]
                    .filter(Boolean)
                    .join(" · "),
                }))}
            />
            <p className="text-ink-500 text-xs font-light">
              A copy is added here — change it if this property differs.{" "}
              <button type="button" onClick={() => setPicking(false)} className="text-brand-700 hover:underline">
                Close
              </button>
            </p>
          </div>
        )}
        {property.provider && property.provider.contacts.length > 0 && (
          <p className="text-ink-500 text-xs font-light">
            {property.provider.name}&apos;s own contacts are edited on its provider page.
          </p>
        )}
      </div>
      <SaveRow pending={save.isPending} onCancel={onDone} error={friendlyError(save.error)} />
    </form>
  );
}

// --- Room categories ---------------------------------------------------------------


export function RoomCategoriesCard({ property, bare = false }: { property: PropertyForCards; /** In a tab: no card, no title. */ bare?: boolean }) {
  const hotel = isHotelLike(property.type);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const savedOrder = useSaved();
  const move = api.property.moveCategory.useMutation({ onSuccess: () => savedOrder() });
  const Frame = bare ? "div" : Card;
  return (
    <Frame>
      <div className={`mb-3 flex items-baseline gap-3 ${bare ? "justify-end" : "justify-between"}`}>
        {!bare && <h2 className="text-ink-900 text-[15px] font-medium">{hotel ? "Room categories" : "Unit types"}</h2>}
        {editing === null && (
          <button type="button" onClick={() => setEditing("new")} className="text-brand-700 text-[13px] font-light hover:underline">
            + Add {hotel ? "room category" : "unit type"}
          </button>
        )}
      </div>

      {property.categories.length === 0 && editing !== "new" ? (
        <p className="text-ink-500 text-sm font-light">
          No categories recorded.{property.totalRooms ? ` The property has ${property.totalRooms} in total.` : ""}
        </p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Category</Th>
              <Th>{hotel ? "Rooms" : "Units"}</Th>
              <Th>Sleeps</Th>
              <Th>{hotel ? "Beds" : "Bed / bath"}</Th>
              <Th>Size</Th>
              <Th>
                Event rate
                {(property.eventRates?.length ?? 0) > 0 && (
                  <InfoTip
                    text={`What a night costs us during ${property
                      .eventRates!.map((event) => `${event.eventName} (${formatRange(event.startDate, event.endDate)})`)
                      .join(" and ")} — the rate agreed for the event, or else the quotations for those dates.`}
                  />
                )}
              </Th>
              <Th>{""}</Th>
            </tr>
          </thead>
          <tbody>
            {property.categories.map((category, index) =>
              editing === category.id ? (
                <CategoryEditor key={category.id} property={property} category={category} onDone={() => setEditing(null)} />
              ) : (
                <tr key={category.id}>
                  <Td>
                    <span className="font-medium">{category.name}</span>
                    {category.kind && category.kind !== "ROOM" && <span className="bg-ink-50 text-ink-500 ml-2 rounded-full px-2 py-0.5 text-[11px]">{roomKinds.find((one) => one.value === category.kind)?.label}</span>}
                    {category.notes && <span className="text-ink-500 block text-xs font-light">{category.notes}</span>}
                  </Td>
                  <Td>{category.unitCount || "—"}</Td>
                  <Td>{category.capacity}</Td>
                  <Td>
                    {hotel
                      ? (category.bedConfiguration ?? "—")
                      : [
                          category.bedrooms !== null ? `${category.bedrooms} bed` : null,
                          category.bathrooms !== null ? `${category.bathrooms} bath` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                  </Td>
                  <Td>{category.size ?? "—"}</Td>
                  <Td>
                    {(property.eventRates ?? []).length === 0 ? (
                      <span className="text-ink-500/70 text-xs font-light">Not on an event</span>
                    ) : (
                      property.eventRates!.map((event) => {
                        const rate = event.byCategory[category.id];
                        const several = property.eventRates!.length > 1;
                        return (
                          <span key={event.eventId} className="block">
                            {several && <span className="text-ink-500 text-xs font-light">{event.eventName}: </span>}
                            {rate ? (
                              <>
                                <span className="whitespace-nowrap">{formatMoneyRange(rate.minCents, rate.maxCents, rate.currency)}</span>
                                <span className="text-ink-500 block text-xs font-light">
                                  {rate.from === "agreed" ? "Agreed" : `Quoted · ${rate.label}`}
                                  {!rate.wholeEvent && " · part of the event"}
                                </span>
                              </>
                            ) : (
                              <span className="text-ink-500/70 text-xs font-light">No quote for the event dates</span>
                            )}
                          </span>
                        );
                      })
                    )}
                  </Td>
                  <Td>
                    {editing === null && (
                      <span className="flex items-center gap-2 whitespace-nowrap">
                        {/* Up and down among the property's own (the owner, 2026-12-18). */}
                        <button
                          type="button"
                          aria-label={`Move ${category.name} up`}
                          title="Move up"
                          disabled={index === 0 || move.isPending}
                          onClick={() => move.mutate({ id: category.id, direction: "up" })}
                          className="text-ink-500 hover:text-brand-700 text-sm disabled:opacity-25"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${category.name} down`}
                          title="Move down"
                          disabled={index === property.categories.length - 1 || move.isPending}
                          onClick={() => move.mutate({ id: category.id, direction: "down" })}
                          className="text-ink-500 hover:text-brand-700 text-sm disabled:opacity-25"
                        >
                          ↓
                        </button>
                        <button type="button" onClick={() => setEditing(category.id)} className="text-brand-700 text-xs font-light hover:underline">
                          Edit
                        </button>
                      </span>
                    )}
                  </Td>
                </tr>
              ),
            )}
            {editing === "new" && <CategoryEditor property={property} onDone={() => setEditing(null)} />}
          </tbody>
        </Table>
      )}
    </Frame>
  );
}

/** One room category, added or changed in place, as a full-width row. */
function CategoryEditor({
  property,
  category,
  onDone,
}: {
  property: PropertyForCards;
  category?: Category;
  onDone: () => void;
}) {
  const saved = useSaved();
  const hotel = isHotelLike(property.type);
  const text = (value: number | null | undefined, scale = 1) =>
    value === null || value === undefined ? "" : String(value / scale);
  const [draft, setDraft] = useState({
    name: category?.name ?? "",
    unitCount: text(category?.unitCount),
    capacity: text(category?.capacity ?? 2),
    bedConfiguration: category?.bedConfiguration ?? "",
    bedrooms: text(category?.bedrooms),
    bathrooms: text(category?.bathrooms),
    currency: category?.currency ?? "USD",
    size: category?.size ?? "",
    notes: category?.notes ?? "",
    kind: category?.kind ?? guessKind(category?.name ?? ""),
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof typeof draft, value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const done = { onSuccess: () => { saved(); onDone(); } };
  const save = api.property.saveCategory.useMutation(done);
  const remove = api.property.removeCategory.useMutation(done);

  const num = (value: string) => (value.trim() ? Number(value.replace(",", ".")) : undefined);
  const submit = () => {
    setProblem(null);
    if (!draft.name.trim()) {
      setProblem("Give the category a name.");
      return;
    }
    const numbers = [draft.unitCount, draft.capacity, draft.bedrooms, draft.bathrooms];
    if (numbers.some((value) => value.trim() && !Number.isFinite(Number(value.replace(",", "."))))) {
      setProblem("Rooms, sleeps, bedrooms and bathrooms should be numbers.");
      return;
    }
    save.mutate({
      propertyId: property.id,
      category: {
        id: category?.id,
        name: draft.name,
        unitCount: Math.round(num(draft.unitCount) ?? 0),
        capacity: Math.max(1, Math.round(num(draft.capacity) ?? 2)),
        kind: draft.kind as RoomKind,
        bedConfiguration: hotel ? draft.bedConfiguration.trim() || undefined : undefined,
        bedrooms: hotel ? undefined : num(draft.bedrooms),
        bathrooms: hotel ? undefined : num(draft.bathrooms),
        // No indicative price any more (doc §3.9): the event rate comes from the quotations.
        currency: draft.currency,
        size: draft.size,
        notes: draft.notes,
      },
    });
  };

  return (
    <tr>
      <td colSpan={7} className="bg-brand-50/40 border-ink-200/40 border-b p-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Name" className="sm:col-span-2">
            <Input value={draft.name} onChange={(e) => set("name", e.target.value)} placeholder="King Room" autoFocus />
          </Field>
          <Field label={draft.kind === "PARKING" ? "Spaces" : draft.kind === "MEETING_ROOM" ? "Meeting rooms" : hotel ? "Rooms" : "Units"}>
            <Input inputMode="numeric" value={draft.unitCount} onChange={(e) => set("unitCount", e.target.value)} placeholder="30" />
          </Field>
          {/* Parking is quoted, bought and sold like rooms, but is never a room (doc §3.9, 2026-12-10). */}
          <Field label="What it is" hint="Parking spaces and meeting rooms never count as rooms and show beside the rooming list, without guests.">
            <Select value={draft.kind} onChange={(e) => set("kind", e.target.value)}>
              {roomKinds.map((one) => (
                <option key={one.value} value={one.value}>
                  {one.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Sleeps">
            <Input inputMode="numeric" value={draft.capacity} onChange={(e) => set("capacity", e.target.value)} />
          </Field>
          {hotel ? (
            <Field label="Bed configuration" className="sm:col-span-2">
              <Input value={draft.bedConfiguration} onChange={(e) => set("bedConfiguration", e.target.value)} placeholder="1 King" />
            </Field>
          ) : (
            <>
              <Field label="Bedrooms">
                <Input inputMode="numeric" value={draft.bedrooms} onChange={(e) => set("bedrooms", e.target.value)} />
              </Field>
              <Field label="Bathrooms">
                <Input inputMode="decimal" value={draft.bathrooms} onChange={(e) => set("bathrooms", e.target.value)} placeholder="1.5" />
              </Field>
            </>
          )}
          <Field label="Size">
            <Input value={draft.size} onChange={(e) => set("size", e.target.value)} placeholder="28 m²" />
          </Field>
          <Field label="Notes" className="sm:col-span-4">
            <Input value={draft.notes} onChange={(e) => set("notes", e.target.value)} placeholder="King suite with separate living room" />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" disabled={save.isPending} onClick={submit}>
            {save.isPending ? "Saving…" : category ? "Save" : "Add"}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          {category && (
            <Button
              type="button"
              variant="danger"
              className="ml-auto"
              disabled={remove.isPending}
              onClick={() => {
                if (window.confirm(`Remove "${category.name}" from this property?`)) remove.mutate({ id: category.id });
              }}
            >
              Remove
            </Button>
          )}
        </div>
        <FormError message={problem ?? friendlyError(save.error) ?? friendlyError(remove.error)} />
      </td>
    </tr>
  );
}
