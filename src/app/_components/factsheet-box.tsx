"use client";

import { useEffect, useMemo, useState } from "react";

import { FactsheetView } from "~/app/_components/factsheet-view";
import { Button, Field, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { Photo } from "~/app/_components/photo";
import { Popup } from "~/app/_components/popup";
import { defaultHighlights, DEFAULT_CLOSING, MAX_HIGHLIGHTS, MAX_PLACES, resolveFactsheet, type FactsheetContent, type FactsheetPhoto } from "~/lib/factsheet";
import { formatDate } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Loaded = RouterOutputs["factsheet"]["forProperty"];

/**
 * The factsheet for guests on the Media tab (doc §3.10, the owner 2026-12-04):
 * its link, and the editor — a popup with the words and photos on the left
 * and the factsheet as guests will see it on the right, changing as you type.
 */
export function FactsheetBox({ propertyId, eventId: openedFrom }: { propertyId: string; eventId?: string }) {
  const utils = api.useUtils();
  const sheet = api.factsheet.forProperty.useQuery({ propertyId });
  const off = api.factsheet.switchOff.useMutation({ onSuccess: () => (void utils.factsheet.forProperty.invalidate({ propertyId }), void utils.audit.invalidate()) });
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);

  if (!sheet.data) return null;
  const data = sheet.data;
  const url = data.token ? `${origin}/factsheet/${data.token}` : null;

  return (
    <section className="border-brand-200 bg-brand-50/50 rounded-xl border px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-ink-900 text-[14px] font-medium">Factsheet for guests</h3>
        {data.madeAt && <span className="text-ink-500 text-xs font-light">Link made {formatDate(data.madeAt)}</span>}
      </div>
      <p className="text-ink-500 mt-0.5 text-xs font-light">
        A page to share with guests — photos, rooms, what&apos;s included and getting around, never a rate. Change its words and swap its photos in the editor. It
        opens on a phone and downloads as a PDF; no sign-in, so anyone with the link can see it.
      </p>
      {data.base.photos.length === 0 && <p className="mt-1.5 text-xs font-medium text-[#a15c00]">Add a few photos below first — the factsheet is mostly pictures.</p>}

      {url ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <code className="text-ink-700 max-w-full truncate rounded bg-white px-2 py-1 text-xs">{url}</code>
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(url).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)))}
            className="text-brand-700 text-xs font-medium hover:underline"
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          <a href={url} target="_blank" rel="noreferrer" className="text-brand-700 text-xs font-light hover:underline">
            Open — or download the PDF there ↗
          </a>
          <button type="button" onClick={() => setEditing(true)} className="bg-brand-400 hover:bg-brand-500 rounded-full px-3 py-1 text-xs font-medium text-white">
            Edit factsheet
          </button>
          <button type="button" disabled={off.isPending} onClick={() => off.mutate({ propertyId })} className="text-xs font-light text-[#c03654] hover:underline">
            Switch off
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setEditing(true)} className="bg-brand-400 hover:bg-brand-500 mt-3 rounded-full px-4 py-2 text-[13px] font-medium text-white">
          Make the factsheet
        </button>
      )}
      {off.error && <FormError message={friendlyError(off.error)} />}
      {editing && <FactsheetEditor propertyId={propertyId} data={data} openedFrom={openedFrom} onClose={() => setEditing(false)} />}
    </section>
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
function FactsheetEditor({ propertyId, data, openedFrom, onClose }: { propertyId: string; data: Loaded; openedFrom?: string; onClose: () => void }) {
  const utils = api.useUtils();
  const save = api.factsheet.save.useMutation({
    onSuccess: () => (void utils.factsheet.forProperty.invalidate({ propertyId }), void utils.audit.invalidate(), onClose()),
  });
  const [content, setContent] = useState<FactsheetContent>(data.content);
  const [eventId, setEventId] = useState(data.eventId ?? data.events.find((event) => event.id === openedFrom)?.id ?? data.events[0]?.id ?? "");
  const [placeSearch, setPlaceSearch] = useState("");
  const set = (change: Partial<FactsheetContent>) => setContent((now) => ({ ...now, ...change }));
  const setRoom = (id: string, change: NonNullable<FactsheetContent["rooms"]>[string]) =>
    setContent((now) => ({ ...now, rooms: { ...now.rooms, [id]: { ...now.rooms?.[id], ...change } } }));

  // The places, and so the preview, follow the event chosen here at once.
  const measured = api.factsheet.forProperty.useQuery({ propertyId, eventId: eventId || undefined }, { placeholderData: (previous) => previous });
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
    save.mutate({ propertyId, eventId: eventId || null, content: clean });
  };

  return (
    <Popup title={data.token ? "Edit the factsheet" : "Make the factsheet"} subtitle="Leave a box empty to keep what OS knows about the property; it then follows the property." onClose={onClose}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="space-y-5">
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
            <Field label="Last line">
              <Input value={content.closing ?? ""} onChange={(e) => set({ closing: e.target.value })} placeholder={DEFAULT_CLOSING} maxLength={120} />
            </Field>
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
              <div className="border-ink-200/60 max-h-64 overflow-y-auto rounded-lg border bg-white">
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

          <div className="bg-white/95 sticky bottom-0 flex items-center gap-3 py-3">
            <Button type="button" disabled={save.isPending} onClick={submit}>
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
