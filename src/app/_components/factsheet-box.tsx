"use client";

import { useEffect, useState } from "react";

import { FormError, friendlyError, Input, Select } from "~/app/_components/form";
import { formatDate } from "~/lib/format";
import { api } from "~/trpc/react";

/**
 * The factsheet for guests, made from the Media tab (doc §3.10, the owner
 * 2026-12-04): a link to a page of the photos below, the rooms, amenities and
 * what is nearby — never a rate — that also downloads as a PDF. Which event's
 * places it lists under "Nearby", and its closing line, are chosen here.
 */
export function FactsheetBox({ propertyId, eventId: openedFrom }: { propertyId: string; eventId?: string }) {
  const utils = api.useUtils();
  const sheet = api.factsheet.forProperty.useQuery({ propertyId });
  const refresh = () => (void utils.factsheet.forProperty.invalidate({ propertyId }), void utils.audit.invalidate());
  const save = api.factsheet.save.useMutation({ onSuccess: refresh });
  const off = api.factsheet.switchOff.useMutation({ onSuccess: refresh });
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const [eventId, setEventId] = useState<string | null>(null);
  const [tagline, setTagline] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);

  if (!sheet.data) return null;
  const data = sheet.data;
  // The event it was made for; else the one the property was opened from; else its latest.
  const chosenEvent = eventId ?? data.eventId ?? data.events.find((event) => event.id === openedFrom)?.id ?? data.events[0]?.id ?? "";
  const chosenTagline = tagline ?? data.tagline ?? "";
  const changed = data.token !== null && (chosenEvent !== (data.eventId ?? "") || chosenTagline.trim() !== (data.tagline ?? ""));
  const url = data.token ? `${origin}/factsheet/${data.token}` : null;
  const submit = () =>
    save.mutate(
      { propertyId, eventId: chosenEvent || null, tagline: chosenTagline.trim() || null },
      { onSuccess: () => (setEventId(null), setTagline(null)) },
    );
  const error = save.error ?? off.error;

  return (
    <section className="border-brand-200 bg-brand-50/50 rounded-xl border px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-ink-900 text-[14px] font-medium">Factsheet for guests</h3>
        {data.madeAt && <span className="text-ink-500 text-xs font-light">Link made {formatDate(data.madeAt)}</span>}
      </div>
      <p className="text-ink-500 mt-0.5 text-xs font-light">
        A page to share with guests — the photos below in their order (the first is the cover; a photo tagged with a room type gets that room its own page), the
        rooms, amenities and the nearest of the event&apos;s places. Never a rate. It opens on a phone and downloads as a PDF. No sign-in, so anyone with the link
        can see it.
      </p>
      {data.photos === 0 && <p className="mt-1.5 text-xs font-medium text-[#a15c00]">Add a few photos below first — the factsheet is mostly pictures.</p>}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-ink-700 text-xs font-medium">Nearby places from</span>
          <Select value={chosenEvent} onChange={(e) => setEventId(e.target.value)} className="mt-1">
            {data.events.length === 0 && <option value="">No event — no nearby places</option>}
            {data.events.map((event) => (
              <option key={event.id} value={event.id}>
                {event.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block">
          <span className="text-ink-700 text-xs font-medium">Closing line</span>
          <Input value={chosenTagline} onChange={(e) => setTagline(e.target.value)} maxLength={120} placeholder="Stay close to the action!" className="mt-1" />
        </label>
      </div>

      {url ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <code className="bg-white text-ink-700 max-w-full truncate rounded px-2 py-1 text-xs">{url}</code>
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
          {changed && (
            <button type="button" disabled={save.isPending} onClick={submit} className="bg-brand-400 hover:bg-brand-500 rounded-full px-3 py-1 text-xs font-medium text-white">
              {save.isPending ? "Saving…" : "Save changes"}
            </button>
          )}
          <button type="button" disabled={off.isPending} onClick={() => off.mutate({ propertyId })} className="text-xs font-light text-[#c03654] hover:underline">
            Switch off
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={save.isPending}
          onClick={submit}
          className="bg-brand-400 hover:bg-brand-500 mt-3 rounded-full px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50"
        >
          {save.isPending ? "Making the factsheet…" : "Make the factsheet link"}
        </button>
      )}
      {error && <FormError message={friendlyError(error)} />}
    </section>
  );
}
