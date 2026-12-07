"use client";

import { useEffect, useMemo, useState } from "react";

import { FactsheetView } from "~/app/_components/factsheet-view";
import { Button, Field, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { Photo } from "~/app/_components/photo";
import { Popup } from "~/app/_components/popup";
import { defaultHighlights, DEFAULT_CLOSING, MAX_HIGHLIGHTS, MAX_PLACES, resolveFactsheet, type FactsheetContent, type FactsheetPhoto } from "~/lib/factsheet";
import { formatDate } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Loaded = RouterOutputs["factsheet"]["get"];
type Listed = RouterOutputs["factsheet"]["list"][number];

/**
 * A property's factsheets for guests on its Media tab (doc §3.10): one or more,
 * general or each for a client (the owner, 2026-12-07) — the same list as
 * Marketing's, for this property only.
 */
export function FactsheetBox({ propertyId, eventId: openedFrom }: { propertyId: string; eventId?: string }) {
  return (
    <section className="border-brand-200 bg-brand-50/50 rounded-xl border px-4 py-3">
      <h3 className="text-ink-900 text-[14px] font-medium">Factsheets for guests</h3>
      <p className="text-ink-500 mt-0.5 text-xs font-light">
        Pages to share with guests — photos, rooms, what&apos;s included and getting around, never a rate. Make one general, or one per client with its own photos and
        places. Each opens on a phone and downloads as a PDF; no sign-in, so anyone with the link can see it. All of them are also under Marketing.
      </p>
      <div className="mt-3">
        <FactsheetList propertyId={propertyId} openedFrom={openedFrom} />
      </div>
    </section>
  );
}

/**
 * Factsheets, as a list: every one (Marketing) or one property's (its Media
 * tab) — each with its link, and the editor a click away.
 */
export function FactsheetList({ propertyId, openedFrom }: { propertyId?: string; openedFrom?: string }) {
  const sheets = api.factsheet.list.useQuery({ propertyId });
  const [making, setMaking] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (sheets.data ?? []).filter((sheet) => {
    const text = [sheet.name, sheet.property.name, sheet.property.city, sheet.client?.name].filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => setMaking(true)}>
          + New factsheet
        </Button>
        {!propertyId && (sheets.data?.length ?? 0) > 0 && (
          <div className="min-w-56 flex-1 sm:max-w-sm">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search — a property, a client, a name…" />
          </div>
        )}
      </div>
      {sheets.data && sheets.data.length === 0 && (
        <p className="text-ink-500 text-xs font-light">{propertyId ? "No factsheet for this property yet." : "No factsheets yet — make the first one."}</p>
      )}
      {sheets.data && sheets.data.length > 0 && shown.length === 0 && <p className="text-ink-500 text-xs font-light">No factsheet matches “{search.trim()}”.</p>}
      {shown.length > 0 && (
        <ul className="divide-ink-200/50 divide-y overflow-hidden rounded-xl border border-ink-200/60 bg-white">
          {propertyId
            ? shown.map((sheet) => <FactsheetRow key={sheet.id} sheet={sheet} onEdit={() => setEditing(sheet.id)} />)
            : byProperty(shown).map((group) => <PropertyFactsheets key={group[0]!.property.id} sheets={group} onEdit={setEditing} />)}
        </ul>
      )}
      {making && (
        <NewFactsheet
          propertyId={propertyId}
          siblings={propertyId ? (sheets.data ?? []) : undefined}
          onClose={() => setMaking(false)}
          onMade={(id) => (setMaking(false), setEditing(id))}
        />
      )}
      {editing && <FactsheetEditor id={editing} openedFrom={openedFrom} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** The factsheets by property, in the order the first of each comes (last changed first). */
function byProperty(sheets: Listed[]) {
  const groups = new Map<string, Listed[]>();
  for (const sheet of sheets) groups.set(sheet.property.id, [...(groups.get(sheet.property.id) ?? []), sheet]);
  return [...groups.values()];
}

const whoFor = (sheet: Listed) => (sheet.client ? sheet.client.name : "General");

/**
 * Marketing's row for one property (the owner, 2026-12-07: "the property name as the bold, …
 * a dropdown from here with the different clients, or the general"): the dropdown picks which
 * of its factsheets the row's link and buttons are for.
 */
function PropertyFactsheets({ sheets: unsorted, onEdit }: { sheets: Listed[]; onEdit: (id: string) => void }) {
  // The general one first, then by client.
  const sheets = [...unsorted].sort((a, b) => Number(Boolean(a.client)) - Number(Boolean(b.client)) || whoFor(a).localeCompare(whoFor(b)));
  const [pickedId, setPicked] = useState(sheets[0]!.id);
  const sheet = sheets.find((one) => one.id === pickedId) ?? sheets[0]!;
  const heading = (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-ink-900 text-[14px] font-semibold">{sheet.property.name}</span>
      {sheet.property.city && <span className="text-ink-500 text-xs font-light">{sheet.property.city}</span>}
      {sheets.length > 1 ? (
        <select
          value={sheet.id}
          onChange={(e) => setPicked(e.target.value)}
          aria-label="Which factsheet"
          className="border-ink-200 text-ink-900 rounded-full border bg-white px-3 py-1 text-xs"
        >
          {sheets.map((one) => (
            <option key={one.id} value={one.id}>
              {whoFor(one)}
              {one.name !== whoFor(one) && one.name !== `For ${whoFor(one)}` ? ` — ${one.name}` : ""}
            </option>
          ))}
        </select>
      ) : (
        <span className="bg-ink-100 text-ink-700 rounded-full px-3 py-1 text-xs">{whoFor(sheet)}</span>
      )}
    </div>
  );
  return <FactsheetRow sheet={sheet} heading={heading} onEdit={() => onEdit(sheet.id)} />;
}

function FactsheetRow({ sheet, heading, onEdit }: { sheet: Listed; heading?: React.ReactNode; onEdit: () => void }) {
  const utils = api.useUtils();
  const changed = () => (void utils.factsheet.list.invalidate(), void utils.audit.invalidate());
  const off = api.factsheet.switchOff.useMutation({ onSuccess: changed });
  const remove = api.factsheet.remove.useMutation({ onSuccess: changed });
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);
  const url = sheet.token ? `${origin}/factsheet/${sheet.token}` : null;

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        {heading ?? (
          <div className="min-w-0">
            <button type="button" onClick={onEdit} className="text-ink-900 hover:text-brand-700 text-[14px] font-medium hover:underline">
              {sheet.name}
            </button>
            <span className="text-ink-500 ml-2 text-xs font-light">{[sheet.client ? `for ${sheet.client.name}` : "general", sheet.event?.name].filter(Boolean).join(" · ")}</span>
          </div>
        )}
        <span className="text-ink-500 text-xs font-light">
          {[heading ? sheet.event?.name : null, url ? `Link made ${formatDate(sheet.madeAt!)}` : "No link yet", `changed ${formatDate(sheet.updatedAt)}`].filter(Boolean).join(" · ")}
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {url ? (
          <>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(url).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)))}
              className="text-brand-700 font-medium hover:underline"
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            <a href={url} target="_blank" rel="noreferrer" className="text-brand-700 font-light hover:underline">
              Open — or download the PDF there ↗
            </a>
          </>
        ) : null}
        <button type="button" onClick={onEdit} className="text-brand-700 font-medium hover:underline">
          {url ? "Edit" : "Edit and make the link"}
        </button>
        {url && (
          <button type="button" disabled={off.isPending} onClick={() => off.mutate({ id: sheet.id })} className="font-light text-[#c03654] hover:underline">
            Switch the link off
          </button>
        )}
        {deleting ? (
          <span className="flex items-center gap-2">
            <span className="text-ink-900">Delete “{sheet.name}”? Its link stops working.</span>
            <button type="button" disabled={remove.isPending} onClick={() => remove.mutate({ id: sheet.id })} className="font-medium text-[#c03654] hover:underline">
              {remove.isPending ? "Deleting…" : "Delete"}
            </button>
            <button type="button" onClick={() => setDeleting(false)} className="text-ink-500 hover:underline">
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setDeleting(true)} className="text-ink-500 font-light hover:text-[#c03654] hover:underline">
            Delete
          </button>
        )}
      </div>
      {(off.error ?? remove.error) && <FormError message={friendlyError((off.error ?? remove.error)!)} />}
    </li>
  );
}

/** Search-as-you-type for a property or a client: the first few that match. */
function Pick({
  label,
  kind,
  chosen,
  onChoose,
  optional,
}: {
  label: string;
  kind: "properties" | "clients";
  chosen: { id: string; name: string } | null;
  onChoose: (one: { id: string; name: string } | null) => void;
  optional?: string;
}) {
  const [q, setQ] = useState("");
  const found = api.factsheet.choices.useQuery({ q }, { enabled: !chosen, placeholderData: (previous) => previous });
  const list = found.data?.[kind] ?? [];
  return (
    <Field label={label} hint={optional}>
      {chosen ? (
        <div className="border-ink-200 flex items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-[13px]">
          <span className="text-ink-900 font-medium">{chosen.name}</span>
          <button type="button" onClick={() => onChoose(null)} className="text-brand-700 text-xs hover:underline">
            Change
          </button>
        </div>
      ) : (
        <>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === "properties" ? "Type a property or a city…" : "Type a client…"} autoFocus={kind === "properties"} />
          {list.length > 0 && (
            <ul className="border-ink-200/60 mt-1 max-h-48 overflow-y-auto rounded-lg border bg-white">
              {list.map((one) => (
                <li key={one.id}>
                  <button type="button" onClick={() => onChoose({ id: one.id, name: one.name })} className="hover:bg-brand-50 w-full px-3 py-1.5 text-left text-[13px]">
                    {one.name}
                    {"city" in one && one.city ? <span className="text-ink-500 ml-1 font-light">· {String(one.city)}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {found.data && list.length === 0 && <p className="text-ink-500 mt-1 text-xs font-light">Nothing matches.</p>}
        </>
      )}
    </Field>
  );
}

/**
 * Make a factsheet (2026-12-07): the property (fixed on its Media tab), the
 * client it is for or none, its name — and, if the property has others, start
 * as a copy of one of them. Then the editor opens.
 */
function NewFactsheet({ propertyId, siblings, onClose, onMade }: { propertyId?: string; siblings?: Listed[]; onClose: () => void; onMade: (id: string) => void }) {
  const utils = api.useUtils();
  const [property, setProperty] = useState<{ id: string; name: string } | null>(null);
  const [client, setClient] = useState<{ id: string; name: string } | null>(null);
  const [name, setName] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const forProperty = propertyId ?? property?.id ?? null;
  const others = api.factsheet.list.useQuery({ propertyId: forProperty ?? "" }, { enabled: !siblings && Boolean(forProperty) });
  const choices = siblings ?? (forProperty ? (others.data ?? []) : []);
  const create = api.factsheet.create.useMutation({ onSuccess: (made) => (void utils.factsheet.list.invalidate(), onMade(made.id)) });

  return (
    <Popup title="New factsheet" subtitle="Choose the property and who it is for; the editor opens next." size="medium" onClose={onClose}>
      <div className="space-y-4">
        {!propertyId && <Pick label="Property" kind="properties" chosen={property} onChoose={(one) => (setProperty(one), setCopyFrom(""))} />}
        <Pick label="For a client" kind="clients" chosen={client} onChoose={setClient} optional="Leave empty for a general one." />
        <Field label="Name" hint="What the team calls it.">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={client ? `For ${client.name}` : "General"} maxLength={120} />
        </Field>
        {choices.length > 0 && (
          <Field label="Start from" hint="A copy keeps that one's words, photos and places, to change from there.">
            <Select value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
              <option value="">OS&apos;s own words and photos</option>
              {choices.map((one) => (
                <option key={one.id} value={one.id}>
                  A copy of “{one.name}”
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="flex items-center gap-3">
          <Button
            type="button"
            disabled={!forProperty || create.isPending}
            onClick={() => forProperty && create.mutate({ propertyId: forProperty, clientId: client?.id ?? null, name: name.trim(), copyFromId: copyFrom || null })}
          >
            {create.isPending ? "Making it…" : "Make it and open the editor"}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        </div>
        {create.error && <FormError message={friendlyError(create.error)} />}
      </div>
    </Popup>
  );
}

/** Small photos to pick from; the chosen ones are numbered in the order they were picked. */
function PhotoPicker({ photos, chosen, max, onChange }: { photos: FactsheetPhoto[]; chosen: string[]; max: number; onChange: (ids: string[]) => void }) {
  if (!photos.length) return <p className="text-ink-500 text-xs font-light">No photos on the Media tab yet.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {photos.map((photo) => {
        const at = chosen.indexOf(photo.id);
        const toggle = () => {
          if (at >= 0) onChange(chosen.filter((id) => id !== photo.id));
          else onChange(max === 1 ? [photo.id] : chosen.length < max ? [...chosen, photo.id] : [...chosen.slice(1), photo.id]);
        };
        return (
          <button
            key={photo.id}
            type="button"
            onClick={toggle}
            title={photo.caption ?? "Photo"}
            className={`relative h-14 w-20 overflow-hidden rounded-md ring-offset-1 ${at >= 0 ? "ring-brand-500 ring-2" : "opacity-70 hover:opacity-100"}`}
          >
            <Photo src={photo.src} alt={photo.caption ?? "Photo"} sizes="80px" />
            {at >= 0 && (
              <span className="bg-brand-600 absolute top-0.5 right-0.5 flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white">
                {max === 1 ? "✓" : at + 1}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="border-ink-200/60 space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
      <div>
        <h4 className="text-ink-900 text-[13px] font-medium">{title}</h4>
        {hint && <p className="text-ink-500 text-xs font-light">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * The editor: every text starts empty with OS's own words shown faintly in it —
 * leave it empty to keep them (and have them follow the property), type to
 * replace them. Photos are picked by clicking; nothing picked, OS chooses.
 */
function FactsheetEditor({ id, openedFrom, onClose }: { id: string; openedFrom?: string; onClose: () => void }) {
  const sheet = api.factsheet.get.useQuery({ id }, { refetchOnWindowFocus: false });
  if (!sheet.data)
    return (
      <Popup title="Factsheet" onClose={onClose}>
        {sheet.error ? <FormError message={friendlyError(sheet.error)} /> : <p className="text-ink-500 text-sm font-light">Opening…</p>}
      </Popup>
    );
  return <Editor data={sheet.data} openedFrom={openedFrom} onClose={onClose} />;
}

function Editor({ data, openedFrom, onClose }: { data: Loaded; openedFrom?: string; onClose: () => void }) {
  const utils = api.useUtils();
  const save = api.factsheet.save.useMutation({
    onSuccess: () => (void utils.factsheet.invalidate(), void utils.audit.invalidate(), onClose()),
  });
  const [content, setContent] = useState<FactsheetContent>(data.content);
  const [name, setName] = useState(data.name);
  const [chosenClient, setClient] = useState<{ id: string; name: string } | null>(data.client);
  const [eventId, setEventId] = useState(data.eventId ?? data.events.find((event) => event.id === openedFrom)?.id ?? data.events[0]?.id ?? "");
  const [placeSearch, setPlaceSearch] = useState("");
  const set = (change: Partial<FactsheetContent>) => setContent((now) => ({ ...now, ...change }));
  const setRoom = (id: string, change: NonNullable<FactsheetContent["rooms"]>[string]) =>
    setContent((now) => ({ ...now, rooms: { ...now.rooms, [id]: { ...now.rooms?.[id], ...change } } }));

  // The places, and so the preview, follow the event chosen here at once.
  const measured = api.factsheet.get.useQuery({ id: data.id, eventId: eventId || undefined }, { placeholderData: (previous) => previous });
  const base = measured.data?.base ?? data.base;
  // Ticked places always stay in view, so a search never hides what is chosen (2026-12-07).
  const placeWords = placeSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shownPlaces = base.places.filter(
    (place) => content.nearbyPlaceIds?.includes(place.id) || placeWords.every((word) => place.name.toLowerCase().includes(word)),
  );
  const resolved = useMemo(() => resolveFactsheet(base, content), [base, content]);
  const ownHighlights = defaultHighlights(base);
  const highlightsText = (content.highlights ?? ownHighlights).join("\n");
  const highlightCount = (content.highlights ?? ownHighlights).filter((line) => line.trim()).length;

  const submit = () => {
    const clean: FactsheetContent = {
      ...content,
      highlights: content.highlights?.map((line) => line.trim()).filter(Boolean),
    };
    save.mutate({ id: data.id, name: name.trim(), clientId: chosenClient?.id ?? null, eventId: eventId || null, content: clean });
  };

  return (
    <Popup
      title={`${data.token ? "Edit" : "Make"} the factsheet — ${data.base.name}`}
      subtitle="Leave a box empty to keep what OS knows about the property; it then follows the property."
      onClose={onClose}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Section title="Which one">
            <Field label="Name" hint="What the team calls it — guests do not see it.">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </Field>
            <Pick label="For a client" kind="clients" chosen={chosenClient} onChoose={setClient} optional="Leave empty for a general one. Guests do not see it." />
          </Section>
          <Section title="Words">
            <Field label="Title">
              <Input value={content.title ?? ""} onChange={(e) => set({ title: e.target.value })} placeholder={base.name} maxLength={120} />
            </Field>
            <Field label="Under the title">
              <Input value={content.subtitle ?? ""} onChange={(e) => set({ subtitle: e.target.value })} placeholder={resolveFactsheet(base, {}).subtitle ?? "The address"} maxLength={200} />
            </Field>
            <Field label="About it" hint={base.description ? "Empty: the words from its latest rate card." : "A few lines guests read on the cover."}>
              <Textarea rows={5} value={content.intro ?? ""} onChange={(e) => set({ intro: e.target.value })} placeholder={base.description ?? "A short welcome — what makes it a good place to stay."} maxLength={1200} />
            </Field>
            <Field label="What's included — one per line" hint={`${highlightCount} of up to ${MAX_HIGHLIGHTS}.`}>
              <Textarea rows={7} value={highlightsText} onChange={(e) => set({ highlights: e.target.value.split("\n").slice(0, MAX_HIGHLIGHTS) })} />
            </Field>
            {content.highlights && (
              <button type="button" onClick={() => set({ highlights: undefined })} className="text-brand-700 -mt-2 text-xs hover:underline">
                Back to the property&apos;s amenities
              </button>
            )}
          </Section>

          <Section title="Cover photo">
            <PhotoPicker photos={base.photos} chosen={resolved.cover ? [resolved.cover.id] : []} max={1} onChange={(ids) => set({ coverPhotoId: ids[0] })} />
          </Section>
          <Section title="Photos beside “Your stay”" hint="Up to three, in the order you click them.">
            <PhotoPicker photos={base.photos} chosen={content.galleryPhotoIds ?? resolved.gallery.map((photo) => photo.id)} max={3} onChange={(ids) => set({ galleryPhotoIds: ids.length ? ids : undefined })} />
          </Section>
          <Section title="Photo beside “Getting around”">
            <PhotoPicker photos={base.photos} chosen={resolved.nearbyPhoto ? [resolved.nearbyPhoto.id] : []} max={1} onChange={(ids) => set({ nearbyPhotoId: ids[0] })} />
          </Section>

          {base.rooms.length > 0 && (
            <Section title={base.apartments ? "Apartment types" : "Room types"} hint="A type with photos gets a page of its own — a floor plan, say. Untick one to leave it off.">
              {base.rooms.map((room) => {
                const own = content.rooms?.[room.id];
                const shown = resolved.rooms.find((one) => one.id === room.id);
                return (
                  <div key={room.id} className="border-ink-200/60 space-y-2 rounded-lg border bg-white p-3">
                    <label className="flex items-center gap-2 text-[13px] font-medium">
                      <input type="checkbox" checked={!own?.hidden} onChange={(e) => setRoom(room.id, { hidden: !e.target.checked })} />
                      {room.name}
                      <span className="text-ink-500 font-light">{room.facts.slice(0, 3).join(" · ")}</span>
                    </label>
                    {!own?.hidden && (
                      <>
                        <Textarea rows={2} value={own?.text ?? ""} onChange={(e) => setRoom(room.id, { text: e.target.value })} placeholder="A line about it — optional" maxLength={400} />
                        <PhotoPicker photos={base.photos} chosen={own?.photoIds ?? shown?.photos.map((photo) => photo.id) ?? []} max={2} onChange={(ids) => setRoom(room.id, { photoIds: ids.length ? ids : undefined })} />
                      </>
                    )}
                  </div>
                );
              })}
            </Section>
          )}

          <Section title="Getting around" hint={`Tick the places to show, up to ${MAX_PLACES} — none ticked, the nearest venues. The drive time shows once saved.`}>
            <Select value={eventId} onChange={(e) => (setEventId(e.target.value), set({ nearbyPlaceIds: undefined }))}>
              {data.events.length === 0 && <option value="">No event — no places</option>}
              {data.events.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.name}
                </option>
              ))}
            </Select>
            {base.places.length === 0 ? (
              <p className="text-ink-500 text-xs font-light">No places to show — the property needs its map location, and the event its places.</p>
            ) : (
              <>
              <Input value={placeSearch} onChange={(e) => setPlaceSearch(e.target.value)} placeholder="Search places — a venue, a station, a beach…" />
              {/* Four places in view, the rest a scroll away (the owner, 2026-12-07). */}
              <div className="border-ink-200/60 max-h-[132px] overflow-y-auto rounded-lg border bg-white">
                {shownPlaces.length === 0 && <p className="text-ink-500 px-3 py-2 text-xs font-light">No place matches “{placeSearch.trim()}”.</p>}
                {shownPlaces
                  .map((place) => {
                  const ticked = content.nearbyPlaceIds?.includes(place.id) ?? false;
                  const full = (content.nearbyPlaceIds?.length ?? 0) >= MAX_PLACES;
                  return (
                    <label key={place.id} className={`border-ink-200/40 flex items-center gap-2 border-b px-3 py-1.5 text-[13px] last:border-b-0 ${!ticked && full ? "opacity-50" : ""}`}>
                      <input
                        type="checkbox"
                        checked={ticked}
                        disabled={!ticked && full}
                        onChange={(e) => {
                          const now = content.nearbyPlaceIds ?? [];
                          const next = e.target.checked ? [...now, place.id] : now.filter((id) => id !== place.id);
                          set({ nearbyPlaceIds: next.length ? next : undefined });
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate">{place.name}</span>
                      <span className="text-ink-500 shrink-0 text-xs font-light">{place.km < 1 ? `${Math.round(place.km * 1000)} m` : `${place.km.toFixed(1)} km`}</span>
                    </label>
                  );
                })}
              </div>
              </>
            )}
          </Section>

          <Section title="Last line" hint="Under the photo beside Getting around, at the end of the factsheet.">
            <Input value={content.closing ?? ""} onChange={(e) => set({ closing: e.target.value })} placeholder={DEFAULT_CLOSING} maxLength={120} aria-label="Last line" />
          </Section>

          <div className="bg-white/95 sticky bottom-0 flex items-center gap-3 py-3">
            <Button type="button" disabled={save.isPending || !name.trim()} onClick={submit}>
              {save.isPending ? "Saving…" : data.token ? "Save" : "Save and make the link"}
            </Button>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            {save.error && <FormError message={friendlyError(save.error)} />}
          </div>
        </div>

        <div className="bg-ink-50 min-w-0 self-start rounded-xl p-3 lg:sticky lg:top-0 lg:max-h-[calc(100vh-10rem)] lg:overflow-y-auto">
          <p className="text-ink-500 mb-2 text-xs font-light">As guests will see it</p>
          <FactsheetView sheet={resolved} preview />
        </div>
      </div>
    </Popup>
  );
}
