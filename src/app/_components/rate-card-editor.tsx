"use client";

import { useEffect, useState } from "react";

import { Combobox } from "~/app/_components/combobox";
import { Button, FormError, friendlyError, Input, Textarea } from "~/app/_components/form";
import { Popup } from "~/app/_components/popup";
import { RateCardView, type ClientRateCard } from "~/app/_components/rate-card-view";
import { generalTermsTemplates, generalTermsText, standardGeneralTerms } from "~/lib/rate-card-terms";
import { Photo } from "~/app/_components/photo";
import { currencyOptions } from "~/lib/currency";
import { contractHref } from "~/lib/finance";
import { nightsBetween } from "~/lib/dates";
import { clientMedia } from "~/lib/media";
import { formatMoment, formatMoney, formatNights, formatRange } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Card = RouterOutputs["rateCard"]["byId"];
type Draft = {
  name: string;
  intro: string;
  markup: string;
  /** The link ends with "Request a proposal"; off, it is to look at only (2026-11-17). */
  canAnswer: boolean;
  /** Who it is sent to — chosen on a card without a request; "" is any client (2026-11-17). */
  clientId: string;
  /** Payment and cancellation terms: one set for the card, or each property its own — the sales person decides (2026-11-17). */
  termsPerProperty: boolean;
  /** What the client's map shows besides the properties: whole layers and single places (2026-11-17). */
  mapLayerIds: string[];
  mapPlaceIds: string[];
  paymentTerms: string;
  cancellationTerms: string;
  /** The general terms at the foot; "" is the standard line (2026-11-26). */
  generalTerms: string;
  properties: {
    id: string;
    description: string;
    /** What the rates include, as the client reads it (2026-11-17). */
    rateIncludes: string;
    paymentTerms: string;
    cancellationTerms: string;
    withoutMedia: boolean;
    photoIds: string[];
    /**
     * `off`: a room type we are not proposing at this property — kept, but not on the card (2026-11-11).
     * `added`: typed in on the card and not saved yet — saving adds it to the property's room types too (2026-11-17).
     */
    lines: { id: string; name: string; sleeps: string; selling: string; tbc: boolean; available: string; minNights: string; off: boolean; added?: boolean }[];
  }[];
  removed: string[];
};

const toCents = (text: string) => {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() && Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
};
const toText = (cents: number | null) => (cents === null ? "" : String(cents / 100));
const toCount = (text: string) => {
  const value = Number(text.trim());
  return text.trim() && Number.isInteger(value) && value > 0 ? value : null;
};
const draftOf = (card: Card): Draft => ({
  name: card.name,
  intro: card.intro ?? "",
  markup: card.markupBasisPoints === null ? "" : String(card.markupBasisPoints / 100),
  canAnswer: card.clientCanAnswer,
  clientId: card.clientId ?? "",
  termsPerProperty: card.termsPerProperty,
  mapLayerIds: card.mapLayerIds,
  mapPlaceIds: card.mapPlaceIds,
  paymentTerms: card.paymentTerms ?? "",
  cancellationTerms: card.cancellationTerms ?? "",
  generalTerms: card.generalTerms ?? "",
  properties: card.properties.map((property) => {
    // A room type with no client price is not offered — folded away, unless nothing at the property has a price yet.
    const anyPriced = property.lines.some((line) => line.sellingCents !== null || line.rateTbc);
    return {
      id: property.id,
      description: property.description ?? "",
      rateIncludes: property.rateIncludes ?? "",
      paymentTerms: property.paymentTerms ?? "",
      cancellationTerms: property.cancellationTerms ?? "",
      withoutMedia: property.withoutMedia,
      photoIds: property.photoIds,
      lines: property.lines.map((line) => ({
        id: line.id,
        name: line.name,
        sleeps: line.sleeps === null ? "" : String(line.sleeps),
        selling: toText(line.sellingCents),
        tbc: line.rateTbc,
        available: line.available === null ? "" : String(line.available),
        minNights: line.minNights === null ? "" : String(line.minNights),
        off: anyPriced && line.sellingCents === null && !line.rateTbc,
      })),
    };
  }),
  removed: [],
});
const distance = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

/**
 * A rate card, made and changed in a popup (doc §4.11): each property's short
 * description and each room category's selling
 * rate beside our buying rate, a markup applied to all at once, a preview of
 * exactly what the client sees, and the client's link.
 */
export function RateCardEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const utils = api.useUtils();
  const card = api.rateCard.byId.useQuery({ id }, { refetchOnWindowFocus: false });
  // Who a card without a request is sent to (2026-11-17).
  const clients = api.clients.list.useQuery(undefined, { enabled: Boolean(card.data && !card.data.salesRequestId), refetchOnWindowFocus: false });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  /** The room type being dragged to a new place at its property (the owner, 2026-12-18: "drag it instead of retyping"). */
  const [dragging, setDragging] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  /** The hotels' own terms, looked at beside the card: every property, or one (Ami, 2026-11-27). */
  const [hotelTerms, setHotelTerms] = useState<{ propertyId: string | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    if (card.data && !draft) {
      setDraft(draftOf(card.data));
      setSaved(JSON.stringify(draftOf(card.data)));
    }
  }, [card.data, draft]);

  // Opening the card is reading the client's answers: they stop counting as new (doc §4.11).
  const markSeen = api.rateCard.markSeen.useMutation({
    onSuccess: () => {
      void utils.rateCard.forRequest.invalidate();
      void utils.rateCard.newAnswers.invalidate();
      void utils.sales.list.invalidate();
    },
  });
  const hasNew = Boolean(card.data?.answers.some((answer) => answer.isNew));
  useEffect(() => {
    if (hasNew && markSeen.isIdle) markSeen.mutate({ id });
  }, [hasNew, id, markSeen]);

  const save = api.rateCard.save.useMutation({
    onSuccess: async () => {
      await utils.rateCard.invalidate();
      // Fresh from the database: room types added on the card now have their own ids.
      const fresh = await utils.rateCard.byId.fetch({ id });
      const next = draftOf(fresh);
      setDraft(next);
      setSaved(JSON.stringify(next));
      void utils.property.invalidate();
    },
  });
  // The card in another currency (2026-11-25): every rate converted at today's rate, the draft fresh from it.
  const setCurrency = api.rateCard.setCurrency.useMutation({
    onSuccess: async () => {
      await utils.rateCard.invalidate();
      const fresh = await utils.rateCard.byId.fetch({ id });
      const next = draftOf(fresh);
      setDraft(next);
      setSaved(JSON.stringify(next));
    },
  });
  // Properties added after the card was made (2026-11-17): they join the draft at the end, unsaved changes kept.
  const [adding, setAdding] = useState("");
  const addable = api.rateCard.addable.useQuery({ id }, { refetchOnWindowFocus: false });
  const addProperties = api.rateCard.addProperties.useMutation({
    onSuccess: async ({ added }) => {
      setAdding("");
      await utils.rateCard.invalidate();
      const fresh = await utils.rateCard.byId.fetch({ id });
      const extra = draftOf(fresh).properties.filter((property) => added.includes(property.id));
      setDraft((current) => (current ? { ...current, properties: [...current.properties, ...extra] } : current));
      setSaved((current) => {
        if (!current) return current;
        const before = JSON.parse(current) as Draft;
        return JSON.stringify({ ...before, properties: [...before.properties, ...extra] });
      });
    },
  });
  const share = api.rateCard.share.useMutation({
    onSuccess: () => {
      void utils.rateCard.byId.invalidate({ id });
      void utils.sales.invalidate();
    },
  });
  const unshare = api.rateCard.unshare.useMutation({ onSuccess: () => void utils.rateCard.byId.invalidate({ id }) });
  const remove = api.rateCard.remove.useMutation({
    onSuccess: () => {
      void utils.rateCard.invalidate();
      onClose();
    },
  });

  const c = card.data;
  const dirty = draft !== null && JSON.stringify(draft) !== saved;
  /**
   * The booking a margin is reckoned on (the owner, 2026-10-18): the rooms and
   * nights the client asked for — the event's dates where a line has none —
   * as far as the units available go.
   */
  const asked = (() => {
    if (!c) return null;
    const eventNights = c.event ? nightsBetween(c.event.startDate, c.event.endDate) : 0;
    const lines = c.asked.map((line) => ({ rooms: line.rooms, nights: line.checkIn && line.checkOut ? nightsBetween(line.checkIn, line.checkOut) : eventNights })).filter((line) => line.rooms > 0 && line.nights > 0);
    if (!lines.length) return null;
    const rooms = lines.reduce((sum, line) => sum + line.rooms, 0);
    return { rooms, roomNights: lines.reduce((sum, line) => sum + line.rooms * line.nights, 0), single: lines.length === 1 ? lines[0]! : null };
  })();
  /**
   * The booking reckoned on each room type offered (2026-11-11): the client's
   * rooms shared out over the room types on the card only — each up to its
   * units available, in proportion where together they offer more than asked
   * — at the nights they asked for. Room types not proposed take none.
   */
  const bookingsOf = (lines: { id: string; available: number | null }[]) => {
    const out = new Map<string, { roomNights: number; words: string }>();
    if (!asked || !lines.length) return out;
    const nightsEach = asked.roomNights / asked.rooms;
    const caps = lines.map((line) => Math.min(line.available ?? asked.rooms, asked.rooms));
    const offered = caps.reduce((sum, cap) => sum + cap, 0);
    lines.forEach((line, index) => {
      const rooms = offered > asked.rooms ? (caps[index]! * asked.rooms) / offered : caps[index]!;
      const roomNights = Math.round(rooms * nightsEach);
      const words =
        asked.single && Number.isInteger(rooms) ? `${rooms} ${rooms === 1 ? "unit" : "units"} × ${asked.single.nights} nights` : `${roomNights} room-nights`;
      out.set(line.id, { roomNights, words });
    });
    return out;
  };
  /** Rooms offered without how many units or the shortest stay — not saved until given (doc §4.11). */
  /** Properties with no photos or video, not ticked to go without — the card is not shared while there are any (doc §4.11). */
  const bare =
    c && draft
      ? c.properties.filter((property) => !draft.removed.includes(property.id) && !property.hasMedia && !draft.properties.find((one) => one.id === property.id)?.withoutMedia)
      : [];
  const incomplete = draft
    ? draft.properties
        .filter((property) => !draft.removed.includes(property.id))
        .flatMap((property) => property.lines)
        .filter((line) => !line.off && toCents(line.selling) !== null && (toCount(line.available) === null || toCount(line.minNights) === null)).length
    : 0;
  /** Room types left without a name — every room on the card, and on the property, needs one. */
  const unnamed = draft
    ? draft.properties.filter((property) => !draft.removed.includes(property.id)).flatMap((property) => property.lines).filter((line) => !line.name.trim()).length
    : 0;
  const close = () => {
    if (dirty && !window.confirm("Close without saving the rate card?")) return;
    onClose();
  };
  const link = c?.shareToken ? `${origin}/rate-card/${c.shareToken}` : null;

  const doSave = () => {
    if (!draft) return;
    save.mutate({
      id,
      name: draft.name,
      intro: draft.intro,
      markupBasisPoints: draft.markup.trim() ? Math.round(Number(draft.markup.replace(",", ".")) * 100) : null,
      clientCanAnswer: draft.canAnswer,
      ...(c?.salesRequestId ? {} : { clientId: draft.clientId || null }),
      termsPerProperty: draft.termsPerProperty,
      mapLayerIds: draft.mapLayerIds,
      mapPlaceIds: draft.mapPlaceIds,
      paymentTerms: draft.paymentTerms,
      cancellationTerms: draft.cancellationTerms,
      generalTerms: draft.generalTerms,
      properties: draft.properties.map((property) => ({
        id: property.id,
        description: property.description,
        rateIncludes: property.rateIncludes,
        paymentTerms: property.paymentTerms,
        cancellationTerms: property.cancellationTerms,
        withoutMedia: property.withoutMedia,
        photoIds: property.photoIds,
        lines: property.lines
          .filter((line) => !line.added)
          .map((line) => ({
            id: line.id,
            position: property.lines.indexOf(line),
            name: line.name.trim(),
            sleeps: toCount(line.sleeps),
            ...(line.off
              ? { sellingCents: null, rateTbc: false, available: null, minNights: null }
              : { sellingCents: line.tbc ? null : toCents(line.selling), rateTbc: line.tbc, available: toCount(line.available), minNights: toCount(line.minNights) }),
          })),
        added: property.lines
          .filter((line) => line.added && !line.off)
          .map((line) => ({
            position: property.lines.indexOf(line),
            name: line.name.trim(),
            sleeps: toCount(line.sleeps),
            sellingCents: line.tbc ? null : toCents(line.selling),
            rateTbc: line.tbc,
            available: toCount(line.available),
            minNights: toCount(line.minNights),
          })),
      })),
      removedPropertyIds: draft.removed,
    });
  };

  const setProperty = (propertyId: string, change: (property: Draft["properties"][number]) => Draft["properties"][number]) =>
    setDraft((current) => (current ? { ...current, properties: current.properties.map((property) => (property.id === propertyId ? change(property) : property)) } : current));

  // What the client will see, from the draft as it stands.
  const clientCard: ClientRateCard | null =
    c && draft
      ? {
          name: draft.name,
          currency: c.currency,
          intro: draft.intro.trim() || null,
          termsPerProperty: draft.termsPerProperty,
          paymentTerms: draft.paymentTerms.trim() || null,
          cancellationTerms: draft.cancellationTerms.trim() || null,
          generalTerms: draft.generalTerms.trim() || null,
          clientName: c.salesRequestId ? c.clientName : (clients.data?.find((one) => one.id === draft.clientId)?.name ?? (draft.clientId ? c.clientName : null)),
          event: c.event,
          asked: c.asked,
          properties: draft.properties
            .filter((property) => !draft.removed.includes(property.id))
            .map((property) => {
              const source = c.properties.find((one) => one.id === property.id)!;
              return {
                id: property.id,
                name: source.name,
                type: source.type,
                stars: source.stars,
                where: source.where,
                nearest: source.nearest,
                description: property.description.trim() || null,
                rateIncludes: property.rateIncludes.trim() || null,
                paymentTerms: property.paymentTerms.trim() || null,
                cancellationTerms: property.cancellationTerms.trim() || null,
                ...clientMedia({ ...source, photoIds: property.photoIds }),
                lines: property.lines
                  .map((line) => ({ line, source: source.lines.find((one) => one.id === line.id) }))
                  .filter(({ line }) => !line.off && (line.tbc || toCents(line.selling) !== null))
                  .map(({ line, source: lineSource }) => ({
                    id: line.id,
                    categoryId: lineSource?.categoryId ?? null,
                    name: line.name.trim() || lineSource?.name || "Room",
                    sleeps: toCount(line.sleeps),
                    sellingCents: line.tbc ? null : toCents(line.selling),
                    available: toCount(line.available),
                    minNights: toCount(line.minNights),
                  })),
              };
            })
            .filter((property) => property.lines.length > 0),
        }
      : null;

  return (
    <Popup
      title={draft?.name ?? "Rate card"}
      subtitle={
        c
          ? `${c.clientName ? `For ${c.clientName}` : "For any client — each answer starts its own sales request"}${c.event ? ` · ${c.event.name}` : ""} — buying rates are for us only; the client never sees them.`
          : undefined
      }
      onClose={close}
      aside={
        c && (
          <span className="flex items-center gap-4 text-[13px] font-light">
            <button type="button" onClick={() => setPreview(!preview)} className="text-brand-700 hover:underline">
              {preview ? "Back to editing" : "Preview what the client sees"}
            </button>
            <a href={`/rate-cards/${id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline" title="Save first — the printout shows what is saved">
              Print or save as PDF ↗
            </a>
          </span>
        )
      }
    >
      {hotelTerms && <HotelTermsPopup cardId={id} propertyId={hotelTerms.propertyId} onClose={() => setHotelTerms(null)} />}
      {!c || !draft ? (
        <p className="text-ink-500 text-sm font-light">{card.error ? friendlyError(card.error) : "Loading…"}</p>
      ) : preview && clientCard ? (
        <div className="pb-4">
          <RateCardView card={clientCard} />
        </div>
      ) : (
        <div className="space-y-4 pb-20">
          <div className="border-ink-200/60 grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-[1fr_auto]">
            <div className="sm:col-span-2">
              <span className="text-ink-700 mb-1 block text-[13px] font-medium">Sent to</span>
              {c.salesRequestId ? (
                <p className="text-ink-900 text-sm">
                  {c.clientName} <span className="text-ink-500 text-xs font-light">— the client of its sales request</span>
                </p>
              ) : (
                <>
                  <Combobox
                    value={draft.clientId}
                    onChange={(clientId) => setDraft({ ...draft, clientId })}
                    options={(clients.data ?? []).map((client) => ({ id: client.id, label: client.name, detail: client.shortName }))}
                    placeholder="Any client — or type a client's name"
                  />
                  <span className="text-ink-500 mt-1 block text-[11px] font-light">
                    {draft.clientId ? "Kept on the client's page; their answers come back to them." : "One link for several clients — each answer starts its own sales request."}
                  </span>
                </>
              )}
            </div>
            <label className="block">
              <span className="text-ink-700 mb-1 block text-[13px] font-medium">Name — for us</span>
              <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="block">
              <span className="text-ink-700 mb-1 block text-[13px] font-medium">Currency — the client&rsquo;s rates</span>
              <select
                value={c.currency}
                disabled={setCurrency.isPending}
                onChange={(e) => {
                  const next = e.target.value;
                  if (dirty) return window.alert("Save your changes first, then change the currency.");
                  if (window.confirm(`Change this card to ${next}? Every rate on it — the client's and our buying rate — is converted from ${c.currency} at today's exchange rate. Check the client's rates afterwards and round them as you want.`)) {
                    setCurrency.mutate({ id, currency: next });
                  }
                }}
                className="border-ink-200 focus:border-brand-400 w-full rounded-lg border bg-white px-3 py-2 text-[13px]"
              >
                {currencyOptions(c.currency).map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
              {setCurrency.isPending && <span className="text-ink-500 mt-1 block text-[11px] font-light">Converting…</span>}
              {setCurrency.data && setCurrency.data.rate !== 1 && <span className="mt-1 block text-[11px] font-light text-[#0a7a47]">Now in {setCurrency.data.currency} — check the client&rsquo;s rates.</span>}
              {setCurrency.error && <span className="mt-1 block text-[11px] text-[#c03654]">{friendlyError(setCurrency.error)}</span>}
            </label>
            {/* The markup box and "Apply to all" were taken off (the owner, 2026-11-17): client rates are typed per room. */}
            <label className="block sm:col-span-2">
              <span className="text-ink-700 mb-1 block text-[13px] font-medium">A word to the client — optional, at the top of the card</span>
              <Textarea rows={2} value={draft.intro} onChange={(e) => setDraft({ ...draft, intro: e.target.value })} placeholder="Thank you for your request. Here are the properties we can offer for your stay." />
            </label>
            <div className="border-ink-200/60 border-t pt-3 sm:col-span-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-ink-700 text-[13px] font-medium">Payment &amp; cancellation terms</span>
                <button type="button" onClick={() => setHotelTerms({ propertyId: null })} className="text-brand-700 text-xs font-medium hover:underline">
                  See the hotels&rsquo; terms
                </button>
                {(
                  [
                    [false, "The same for every property"],
                    [true, "Each property its own"],
                  ] as const
                ).map(([perProperty, label]) => (
                  <label key={label} className="text-ink-700 flex items-center gap-1.5 text-[13px] font-light">
                    <input type="radio" name={`terms-${id}`} checked={draft.termsPerProperty === perProperty} onChange={() => setDraft({ ...draft, termsPerProperty: perProperty })} className="accent-brand-500" />
                    {label}
                  </label>
                ))}
              </div>
              {draft.termsPerProperty ? (
                <p className="text-ink-500 mt-1 text-xs font-light">Written under each property below; the client sees them with that property.</p>
              ) : (
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <Textarea rows={2} value={draft.paymentTerms} onChange={(e) => setDraft({ ...draft, paymentTerms: e.target.value })} placeholder="Payment terms — e.g. 30% on signature, the balance 60 days before arrival" aria-label="Payment terms" />
                  <Textarea rows={2} value={draft.cancellationTerms} onChange={(e) => setDraft({ ...draft, cancellationTerms: e.target.value })} placeholder="Cancellation terms — e.g. free until 90 days before arrival, then 100%" aria-label="Cancellation terms" />
                </div>
              )}
            </div>
            <div className="border-ink-200/60 border-t pt-3 sm:col-span-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-ink-700 mr-2 text-[13px] font-medium">General terms — at the foot of the card</span>
                {generalTermsTemplates.map((template) => {
                  const text = template.text(c.currency);
                  const on = generalTermsText(draft.generalTerms, c.currency) === text;
                  return (
                    <button
                      key={template.label}
                      type="button"
                      onClick={() => setDraft({ ...draft, generalTerms: template.label === "Standard" ? "" : text })}
                      className={`rounded-full border px-2.5 py-0.5 text-xs ${on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200 text-ink-600 hover:bg-ink-50"}`}
                    >
                      {template.label}
                    </button>
                  );
                })}
              </div>
              <Textarea
                rows={2}
                className="mt-2"
                value={draft.generalTerms}
                onChange={(e) => setDraft({ ...draft, generalTerms: e.target.value })}
                placeholder={standardGeneralTerms(c.currency)}
                aria-label="General terms"
              />
              <p className="text-ink-500 mt-1 text-xs font-light">Pick a template, then change the words if you like — or write your own. Left empty, the card shows the standard line.</p>
            </div>
          </div>

          {draft.properties
            .filter((property) => !draft.removed.includes(property.id))
            .map((property) => {
              const source = c.properties.find((one) => one.id === property.id)!;
              const shown = property.lines.filter((line) => !line.off);
              const hidden = property.lines.filter((line) => line.off);
              const priced = shown.filter((line) => !line.tbc && toCents(line.selling) !== null && source.lines.find((one) => one.id === line.id)?.buyingCents);
              const bookings = bookingsOf(priced.map((line) => ({ id: line.id, available: toCount(line.available) })));
              const marginOf = (line: (typeof shown)[number]) => {
                const buying = source.lines.find((one) => one.id === line.id)?.buyingCents ?? null;
                const selling = toCents(line.selling);
                return selling !== null && buying ? selling - buying : null;
              };
              const total = priced.reduce(
                (sum, line) => {
                  const booking = bookings.get(line.id);
                  const margin = marginOf(line);
                  if (!booking || margin === null) return sum;
                  const buying = source.lines.find((one) => one.id === line.id)!.buyingCents!;
                  return { margin: sum.margin + margin * booking.roomNights, cost: sum.cost + buying * booking.roomNights, roomNights: sum.roomNights + booking.roomNights };
                },
                { margin: 0, cost: 0, roomNights: 0 },
              );
              const setLine = (lineId: string, change: Partial<Draft["properties"][number]["lines"][number]>) =>
                setProperty(property.id, (one) => ({ ...one, lines: one.lines.map((other) => (other.id === lineId ? { ...other, ...change } : other)) }));
              return (
                <section key={property.id} className="border-ink-200/60 rounded-xl border bg-white p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-ink-900 text-[15px] font-semibold">
                      {source.name}
                      {source.stars ? <span className="text-brand-700 ml-1.5 text-xs">{"★".repeat(source.stars)}</span> : null}
                      {source.lines.some((one) => one.likedAt) && (
                        <span className="ml-2 rounded-full bg-[#fde8ec] px-2 py-px text-[11px] font-medium text-[#c03654]">♥ The client likes {source.lines.filter((one) => one.likedAt).length === 1 ? "a room" : `${source.lines.filter((one) => one.likedAt).length} rooms`} here</span>
                      )}
                      <span className="text-ink-500 ml-2 text-xs font-light">
                        {source.nearest ? `${distance(source.nearest.km)} from ${source.nearest.name}` : "No distance — no coordinates or venue"}
                      </span>
                    </h3>
                    <span className="flex items-center gap-3">
                      {/* The order the client sees the properties in (2026-11-17). */}
                      {(["up", "down"] as const).map((way) => {
                        const onCard = draft.properties.filter((one) => !draft.removed.includes(one.id));
                        const at = onCard.findIndex((one) => one.id === property.id);
                        const swapWith = onCard[way === "up" ? at - 1 : at + 1];
                        return (
                          <button
                            key={way}
                            type="button"
                            disabled={!swapWith}
                            onClick={() => {
                              if (!swapWith) return;
                              const list = [...draft.properties];
                              const i = list.findIndex((one) => one.id === property.id);
                              const j = list.findIndex((one) => one.id === swapWith.id);
                              [list[i], list[j]] = [list[j]!, list[i]!];
                              setDraft({ ...draft, properties: list });
                            }}
                            title={way === "up" ? "Move up — the client sees it earlier" : "Move down — the client sees it later"}
                            aria-label={`Move ${source.name} ${way}`}
                            className="text-ink-500 hover:text-brand-700 text-xs disabled:opacity-30"
                          >
                            {way === "up" ? "↑ Up" : "↓ Down"}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => setDraft({ ...draft, removed: [...draft.removed, property.id] })}
                        className="text-xs font-light text-[#c03654] hover:underline"
                      >
                        Take off the card
                      </button>
                    </span>
                  </div>
                  <div className="mt-2">
                    <div className="mb-1">
                      <span className="text-ink-700 text-[13px] font-medium">Short description</span>
                    </div>
                    <Textarea
                      rows={2}
                      value={property.description}
                      onChange={(e) => setProperty(property.id, (one) => ({ ...one, description: e.target.value }))}
                      placeholder="Two or three sentences for the client — the area, the style, what makes it suit them."
                    />
                  </div>
                  <div className="mt-2">
                    <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-ink-700 text-[13px] font-medium">Rates include</span>
                      {/* What the agreed terms or quote say, in one click (2026-11-17). */}
                      {source.knownIncludes && source.knownIncludes !== property.rateIncludes.trim() && (
                        <button type="button" onClick={() => setProperty(property.id, (one) => ({ ...one, rateIncludes: source.knownIncludes! }))} className="text-brand-700 text-xs hover:underline">
                          Use what the quote says: {source.knownIncludes}
                        </button>
                      )}
                    </div>
                    <Input
                      value={property.rateIncludes}
                      onChange={(e) => setProperty(property.id, (one) => ({ ...one, rateIncludes: e.target.value }))}
                      placeholder="Breakfast, Wi-Fi, taxes — left empty, the client sees nothing about it"
                      aria-label={`Rates include — ${source.name}`}
                    />
                  </div>
                  {draft.termsPerProperty && (
                    <div className="mt-2 grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setHotelTerms({ propertyId: source.propertyId })}
                        className="text-brand-700 -mb-1 justify-self-start text-xs font-medium hover:underline sm:col-span-2"
                      >
                        See this hotel&rsquo;s payment and cancellation terms
                      </button>
                      <label className="block">
                        <span className="text-ink-700 mb-1 block text-[13px] font-medium">Payment terms</span>
                        <Textarea rows={2} value={property.paymentTerms} onChange={(e) => setProperty(property.id, (one) => ({ ...one, paymentTerms: e.target.value }))} placeholder="For this property" />
                      </label>
                      <label className="block">
                        <span className="text-ink-700 mb-1 block text-[13px] font-medium">Cancellation terms</span>
                        <Textarea rows={2} value={property.cancellationTerms} onChange={(e) => setProperty(property.id, (one) => ({ ...one, cancellationTerms: e.target.value }))} placeholder="For this property" />
                      </label>
                    </div>
                  )}
                  <CardPhotos
                    propertyId={source.propertyId}
                    photos={source.allPhotos}
                    chosen={property.photoIds}
                    hasVideo={Boolean(source.videoUrl)}
                    hasMedia={source.hasMedia}
                    withoutMedia={property.withoutMedia}
                    onWithoutMedia={(withoutMedia) => setProperty(property.id, (one) => ({ ...one, withoutMedia }))}
                    getMediaTaskId={source.getMediaTaskId}
                    onChange={(photoIds) => setProperty(property.id, (one) => ({ ...one, photoIds }))}
                  />
                  <table className="mt-3 w-full text-left text-[13px]">
                    <thead>
                      <tr className="text-ink-500 border-ink-200/60 border-b text-[10px] tracking-wider uppercase">
                        <th className="pb-1.5 font-medium">Room type</th>
                        <th className="pb-1.5 font-medium">Sleeps</th>
                        <th className="pb-1.5 font-medium">Our cost / night</th>
                        <th className="pb-1.5 font-medium">Client pays / night ({c.currency})</th>
                        <th className="pb-1.5 font-medium">Units available</th>
                        <th className="pb-1.5 font-medium">Min. stay (nights)</th>
                        <th className="pb-1.5 text-right font-medium">Margin</th>
                        <th className="pb-1.5">
                          <span className="sr-only">Not proposing</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((line, at) => {
                        // Up and down among the room types offered here (the owner, 2026-12-18) — the client sees this order.
                        const move = (way: -1 | 1) => {
                          const other = shown[at + way];
                          if (!other) return;
                          setProperty(property.id, (one) => {
                            const lines = [...one.lines];
                            const i = lines.findIndex((x) => x.id === line.id);
                            const j = lines.findIndex((x) => x.id === other.id);
                            [lines[i], lines[j]] = [lines[j]!, lines[i]!];
                            return { ...one, lines };
                          });
                        };
                        // Dropped on another room type: it takes that one's place, the rest close up.
                        const dropOn = (targetId: string) => {
                          if (!dragging || dragging === targetId) return;
                          setProperty(property.id, (one) => {
                            if (!one.lines.some((x) => x.id === dragging)) return one;
                            const lines = [...one.lines];
                            const from = lines.findIndex((x) => x.id === dragging);
                            const [moved] = lines.splice(from, 1);
                            lines.splice(
                              lines.findIndex((x) => x.id === targetId) + (from <= lines.findIndex((x) => x.id === targetId) ? 1 : 0),
                              0,
                              moved!,
                            );
                            return { ...one, lines };
                          });
                        };
                        const lineSource = { name: line.name.trim() || "this room", buyingCents: source.lines.find((one) => one.id === line.id)?.buyingCents ?? null };
                        const selling = line.tbc ? null : toCents(line.selling);
                        const margin = selling !== null && lineSource.buyingCents ? selling - lineSource.buyingCents : null;
                        return (
                          <tr
                            key={line.id}
                            onDragOver={(e) => dragging && e.preventDefault()}
                            onDrop={(e) => {
                              e.preventDefault();
                              dropOn(line.id);
                              setDragging(null);
                            }}
                            className={`border-ink-200/40 border-b last:border-0 ${dragging === line.id ? "opacity-40" : ""} ${source.lines.find((one) => one.id === line.id)?.likedAt ? "bg-[#fdf2f4]" : ""}`}
                          >
                            <td className="py-1.5 pr-2">
                              <span className="flex items-center gap-1">
                                {shown.length > 1 && (
                                  <span
                                    draggable
                                    onDragStart={(e) => {
                                      e.dataTransfer.effectAllowed = "move";
                                      e.dataTransfer.setData("text/plain", line.id);
                                      setDragging(line.id);
                                    }}
                                    onDragEnd={() => setDragging(null)}
                                    title="Drag to move it up or down — the client sees this order"
                                    aria-hidden
                                    className="text-ink-300 hover:text-brand-700 cursor-grab px-0.5 text-base leading-none select-none active:cursor-grabbing"
                                  >
                                    ⠿
                                  </span>
                                )}
                                {shown.length > 1 && (
                                  <span className="flex flex-col leading-none">
                                    <button
                                      type="button"
                                      disabled={at === 0}
                                      onClick={() => move(-1)}
                                      title="Move up — the client sees it earlier"
                                      aria-label={`Move ${lineSource.name} up`}
                                      className="text-ink-500 hover:text-brand-700 px-0.5 text-xs disabled:opacity-25"
                                    >
                                      ↑
                                    </button>
                                    <button
                                      type="button"
                                      disabled={at === shown.length - 1}
                                      onClick={() => move(1)}
                                      title="Move down — the client sees it later"
                                      aria-label={`Move ${lineSource.name} down`}
                                      className="text-ink-500 hover:text-brand-700 px-0.5 text-xs disabled:opacity-25"
                                    >
                                      ↓
                                    </button>
                                  </span>
                                )}
                                <span className={`block min-w-36 flex-1 rounded-lg ${line.name.trim() ? "" : "ring-2 ring-[#c03654]/50"}`}>
                                  <Input
                                    value={line.name}
                                    placeholder="Room type, e.g. Double"
                                    aria-label="Room type name"
                                    title={line.added ? "New — saving adds it to the property's room types too" : "Changing the name here changes it on the property too"}
                                    onChange={(e) => setLine(line.id, { name: e.target.value })}
                                  />
                                </span>
                              </span>
                              {line.added && <span className="text-brand-700 mt-0.5 block text-[11px] font-light">New — added to the property on save</span>}
                              {/* The client pressed "I like it!" on the link (2026-11-17). */}
                              {source.lines.find((one) => one.id === line.id)?.likedAt && (
                                <span className="mt-0.5 inline-block rounded-full bg-[#fde8ec] px-2 py-px text-[11px] font-medium text-[#c03654]">♥ The client likes this</span>
                              )}
                            </td>
                            <td className="py-1.5 pr-2">
                              <span className="block w-14">
                                <Input inputMode="numeric" value={line.sleeps} aria-label={`Sleeps — ${lineSource.name}`} onChange={(e) => setLine(line.id, { sleeps: e.target.value })} />
                              </span>
                            </td>
                            <td className="text-ink-500 py-1.5 font-light">
                              {lineSource.buyingCents !== null ? formatMoney(lineSource.buyingCents, c.currency) : <span className="text-ink-500/60">No rate yet</span>}
                            </td>
                            <td className="py-1.5">
                              <span className="block w-32">
                                <Input
                                  inputMode="decimal"
                                  value={line.tbc ? "" : line.selling}
                                  disabled={line.tbc}
                                  placeholder={line.tbc ? "Rate TBC" : "Not offered"}
                                  aria-label={`Selling rate for ${lineSource.name}`}
                                  onChange={(e) =>
                                    setProperty(property.id, (one) => ({
                                      ...one,
                                      lines: one.lines.map((other) => (other.id === line.id ? { ...other, selling: e.target.value } : other)),
                                    }))
                                  }
                                />
                              </span>
                              {/* Offered without a price yet: the client sees "Rate to be confirmed" (2026-11-17). */}
                              <label className="text-ink-500 mt-1 flex items-center gap-1 text-[11px] font-light" title="The client sees “Rate to be confirmed” instead of a price">
                                <input type="checkbox" checked={line.tbc} onChange={(e) => setLine(line.id, { tbc: e.target.checked })} aria-label={`Rate TBC for ${lineSource.name}`} />
                                Rate TBC
                              </label>
                            </td>
                            {(["available", "minNights"] as const).map((field) => {
                              const missing = selling !== null && toCount(line[field]) === null;
                              return (
                                <td key={field} className="py-1.5 pr-2">
                                  <span className={`block w-20 rounded-lg ${missing ? "ring-2 ring-[#c03654]/50" : ""}`}>
                                    <Input
                                      inputMode="numeric"
                                      value={line[field]}
                                      placeholder={selling !== null ? "Needed" : ""}
                                      aria-label={`${field === "available" ? "Units available" : "Minimum stay"} for ${lineSource.name}`}
                                      onChange={(e) =>
                                        setProperty(property.id, (one) => ({
                                          ...one,
                                          lines: one.lines.map((other) => (other.id === line.id ? { ...other, [field]: e.target.value } : other)),
                                        }))
                                      }
                                    />
                                  </span>
                                </td>
                              );
                            })}
                            <td className={`py-1.5 text-right whitespace-nowrap ${margin !== null && margin < 0 ? "text-[#c03654]" : "text-ink-500"}`}>
                              {margin !== null && lineSource.buyingCents ? (
                                <>
                                  {(() => {
                                    const booking = bookings.get(line.id);
                                    return booking ? (
                                      <span className={`block font-medium ${margin < 0 ? "" : "text-ink-900"}`} title="On the rooms and nights the client asked for">
                                        {formatMoney(margin * booking.roomNights, c.currency)}
                                        <span className="text-ink-500 font-light"> for {booking.words}</span>
                                      </span>
                                    ) : null;
                                  })()}
                                  <span className="block text-[11px] font-light">
                                    {formatMoney(margin, c.currency)} a night · {Math.round((margin / lineSource.buyingCents) * 100)}%
                                  </span>
                                </>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="py-1.5 pl-2 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  line.added
                                    ? setProperty(property.id, (one) => ({ ...one, lines: one.lines.filter((other) => other.id !== line.id) }))
                                    : setLine(line.id, { off: true, selling: "", tbc: false, available: "", minNights: "" })
                                }
                                title={`Not proposing ${lineSource.name} — take it off this card`}
                                aria-label={`Not proposing ${lineSource.name}`}
                                className="text-ink-400 text-lg leading-none hover:text-[#c03654]"
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    {total.roomNights > 0 && (
                      <tfoot>
                        <tr className="border-ink-200/60 border-t">
                          <td colSpan={6} className="text-ink-700 pt-2 text-[13px] font-medium">
                            Margin on the rooms proposed
                          </td>
                          <td className={`pt-2 text-right whitespace-nowrap ${total.margin < 0 ? "text-[#c03654]" : "text-ink-900"}`}>
                            <span className="block font-semibold">
                              {formatMoney(total.margin, c.currency)}
                              <span className="text-ink-500 font-light"> for {total.roomNights} room-nights</span>
                            </span>
                            <span className="text-ink-500 block text-[11px] font-light">{total.cost ? Math.round((total.margin / total.cost) * 100) : 0}% on our cost</span>
                          </td>
                          <td />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                  {hidden.length > 0 && (
                    <p className="text-ink-500 mt-2 text-xs font-light">
                      Not proposing:{" "}
                      {hidden.map((line, index) => {
                        const lineSource = { name: line.name, buyingCents: source.lines.find((one) => one.id === line.id)?.buyingCents ?? null };
                        const markup = Number(draft.markup.replace(",", "."));
                        return (
                          <span key={line.id}>
                            {index > 0 && " · "}
                            {lineSource.name}{" "}
                            <button
                              type="button"
                              onClick={() =>
                                setLine(line.id, {
                                  off: false,
                                  // Back with the card's markup on our cost, where both are known.
                                  selling:
                                    lineSource.buyingCents !== null && draft.markup.trim() && Number.isFinite(markup)
                                      ? String(Math.round(lineSource.buyingCents * (1 + markup / 100)) / 100)
                                      : "",
                                })
                              }
                              className="text-brand-700 hover:underline"
                            >
                              add back
                            </button>
                          </span>
                        );
                      })}
                    </p>
                  )}
                  {property.lines.length === 0 && <p className="text-ink-500 mt-2 text-xs font-light">No room types recorded for this property yet.</p>}
                  <button
                    type="button"
                    onClick={() =>
                      setProperty(property.id, (one) => ({
                        ...one,
                        lines: [...one.lines, { id: `new-${Date.now()}`, name: "", sleeps: "2", selling: "", tbc: false, available: "", minNights: "", off: false, added: true }],
                      }))
                    }
                    className="text-brand-700 mt-2 text-xs font-medium hover:underline"
                    title="A room type this property did not have — saving adds it to the property's room types, with the units available as its count"
                  >
                    + Add a room type
                  </button>
                </section>
              );
            })}

          <div className="border-ink-200/60 rounded-xl border border-dashed bg-white p-4 text-[13px]">
            <p className="text-ink-900 font-medium">Add a property</p>
            <p className="text-ink-500 mb-2 text-xs font-light">From the event&apos;s properties not on this card — its room types come with it at our cost plus 15% to start, as on a new card.</p>
            <span className="flex flex-wrap items-center gap-2">
              <Combobox
                value={adding}
                onChange={setAdding}
                options={addable.data ?? []}
                placeholder={addable.data && addable.data.length === 0 ? "Every property of the event is on the card" : "Choose a property…"}
                className="min-w-72 flex-1"
              />
              <Button type="button" variant="secondary" disabled={!adding || addProperties.isPending} onClick={() => addProperties.mutate({ id, propertyIds: [adding] })}>
                {addProperties.isPending ? "Adding…" : "Add to the card"}
              </Button>
            </span>
            {addProperties.error && <p className="mt-2 text-xs text-[#c03654]">{friendlyError(addProperties.error)}</p>}
          </div>

          {/* What the client's link shows besides the card: the map's places, and whether it ends with Request a proposal (moved to the bottom, 2026-11-17). */}
          <div className="border-ink-200/60 grid gap-3 rounded-xl border bg-white p-4">
            <MapChoice
              options={c.mapOptions}
              layerIds={draft.mapLayerIds}
              placeIds={draft.mapPlaceIds}
              onChange={(mapLayerIds, mapPlaceIds) => setDraft({ ...draft, mapLayerIds, mapPlaceIds })}
            />
            <label className="border-ink-200/60 flex items-start gap-2 border-t pt-3 text-[13px] ">
              <input type="checkbox" checked={draft.canAnswer} onChange={(e) => setDraft({ ...draft, canAnswer: e.target.checked })} className="accent-brand-500 mt-0.5 h-4 w-4" />
              <span>
                <span className="text-ink-900 font-medium">End the client&apos;s link with &ldquo;Request a proposal&rdquo;</span>
                <span className="text-ink-500 block text-xs font-light">
                  {draft.canAnswer
                    ? "They choose the rooms they want with dates and how many — as many periods as they need — add a note and send it to us. “I like it!” is always there."
                    : "Off: the link is to look at only — the rooms, rates, photos and map, and “I like it!” on each room."}
                </span>
              </span>
            </label>
          </div>

          {c.answers.length > 0 && <ClientAnswers answers={c.answers} currency={c.currency} />}

          <div className="border-ink-200/60 rounded-xl border bg-white p-4 text-[13px]">
            <p className="text-ink-900 font-medium">The client&apos;s link</p>
            <p className="text-ink-500 mb-2 text-xs font-light">A page with this rate card for the client — no account needed, never our buying rates. Save first: the link shows what is saved.</p>
            {link ? (
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <button
                  type="button"
                  onClick={() =>
                    void navigator.clipboard.writeText(link).then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    })
                  }
                  className="text-brand-700 font-medium hover:underline"
                >
                  {copied ? "Copied" : "Copy link"}
                </button>
                <a href={link} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                  Open ↗
                </a>
                <button type="button" onClick={() => window.confirm("Switch the link off? It will show nothing any more.") && unshare.mutate({ id })} className="text-[#c03654] hover:underline">
                  Switch off
                </button>
              </span>
            ) : (
              <>
                <Button type="button" variant="secondary" disabled={share.isPending || bare.length > 0} onClick={() => share.mutate({ id })}>
                  {share.isPending ? "Making the link…" : "Make a link for the client"}
                </Button>
                {bare.length > 0 && (
                  <p className="mt-2 text-xs text-[#a3243d]">
                    Not yet: {bare.map((property) => property.name).join(", ")} {bare.length === 1 ? "has" : "have"} no photos or video. Add them, or tick
                    &ldquo;Share without photos&rdquo; on {bare.length === 1 ? "it" : "each"} and save.
                  </p>
                )}
              </>
            )}
            {share.error && <p className="mt-2 text-xs text-[#c03654]">{friendlyError(share.error)}</p>}
          </div>
        </div>
      )}

      {c && draft && !preview && (
        <div className="sticky -bottom-6 -mx-6 -mb-6 flex items-center gap-2 border-t border-ink-200/60 px-6 py-3" style={{ backgroundColor: "#f3f3f3" }}>
          <FormError message={save.error ? friendlyError(save.error) : null} />
          <button
            type="button"
            onClick={() => window.confirm("Delete this rate card? Its link stops working.") && remove.mutate({ id })}
            className="text-xs font-light text-[#c03654] hover:underline"
          >
            Delete rate card
          </button>
          {unnamed > 0 ? (
            <span className="ml-auto text-xs text-[#c03654]">
              A name needed for {unnamed} {unnamed === 1 ? "room type" : "room types"}
            </span>
          ) : incomplete > 0 ? (
            <span className="ml-auto text-xs text-[#c03654]">
              Units available and minimum stay needed for {incomplete} {incomplete === 1 ? "room" : "rooms"}
            </span>
          ) : (
            <span className="text-ink-500 ml-auto text-xs font-light">{dirty ? "Not saved yet" : "Saved"}</span>
          )}
          <Button type="button" disabled={save.isPending || !dirty || incomplete > 0 || unnamed > 0} onClick={doSave}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      )}
    </Popup>
  );
}

/**
 * What the client sent back from the link (doc §4.11), newest first: the
 * rooms they are interested in, for which nights, their notes and any change
 * of dates. Each answer stands as sent — a later one does not rewrite it.
 */
function ClientAnswers({ answers, currency }: { answers: RouterOutputs["rateCard"]["byId"]["answers"]; currency: string }) {
  return (
    <div className="border-brand-200 bg-brand-50/50 rounded-xl border p-4 text-[13px]">
      <p className="text-ink-900 font-medium">The client&apos;s answers</p>
      <ul className="mt-2 space-y-3">
        {answers.map((answer) => (
          <li key={answer.id} className="rounded-lg bg-white px-3 py-2.5">
            <p className="text-ink-500 text-xs font-light">
              {answer.isNew && <span className="mr-1.5 rounded-full bg-[#e0234e] px-1.5 py-px text-[10px] font-medium text-white">New</span>}
              {formatMoment(answer.at)}
              {answer.company || answer.name || answer.email ? ` · ${[answer.company, answer.name, answer.email].filter(Boolean).join(" · ")}` : ""}
              {/* A general card's answer started its own sales request (doc §4.11). */}
              {answer.salesRequestId && answer.company && (
                <a href={`/sales/${answer.salesRequestId}`} className="text-brand-700 ml-2 font-medium hover:underline">
                  Their sales request →
                </a>
              )}
            </p>
            {answer.items.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {answer.items.map((item, index) => (
                  <li key={index} className="text-ink-700 font-light">
                    <span className="text-ink-900 font-medium">
                      {item.rooms} × {item.roomName}
                    </span>{" "}
                    at {item.propertyName}
                    {item.checkIn && item.checkOut ? ` · ${formatRange(item.checkIn, item.checkOut)} (${formatNights(nightsBetween(item.checkIn, item.checkOut))})` : ""}
                    {item.sellingCents !== null ? ` · ${formatMoney(item.sellingCents, currency)} a night` : ""}
                    {item.note && <span className="text-ink-500 block pl-3 italic">“{item.note}”</span>}
                  </li>
                ))}
              </ul>
            )}
            {answer.datesChanged && (
              <p className="mt-1 text-[#a35a00]">
                Dates have changed
                {answer.newCheckIn && answer.newCheckOut ? `: now ${formatRange(answer.newCheckIn, answer.newCheckOut)}` : ""}
                {answer.datesNote ? ` — ${answer.datesNote}` : ""}
              </p>
            )}
            {answer.note && <p className="text-ink-700 mt-1 font-light whitespace-pre-line">{answer.note}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Which of the property's photos this card shows (doc §4.11): every photo
 * picked for clients on its Media tab, those on the card numbered in the
 * order the client sees them — click to put one on or take it off.
 */
function CardPhotos({
  propertyId,
  photos,
  chosen,
  hasVideo,
  hasMedia,
  withoutMedia,
  onWithoutMedia,
  getMediaTaskId,
  onChange,
}: {
  propertyId: string;
  photos: { id: string; src: string; caption: string | null; categoryName: string | null }[];
  chosen: string[];
  hasVideo: boolean;
  hasMedia: boolean;
  withoutMedia: boolean;
  onWithoutMedia: (withoutMedia: boolean) => void;
  getMediaTaskId: string | null;
  onChange: (photoIds: string[]) => void;
}) {
  const mediaHref = `/properties/${propertyId}#media`;
  if (!hasMedia) {
    // Ticked: shared without (the owner, 2026-12-18) — the client sees the property with no pictures.
    const tick = (
      <label className="mt-1.5 flex items-center gap-2 font-medium">
        <input type="checkbox" checked={withoutMedia} onChange={(e) => onWithoutMedia(e.target.checked)} className="accent-brand-500 h-4 w-4" />
        Share without photos
      </label>
    );
    if (withoutMedia) {
      return (
        <div className="text-ink-700 mt-3 rounded-lg bg-[#f3f3f3] px-3 py-2 text-xs">
          <span className="font-light">No photos or video — the client sees this property without pictures.</span>
          {tick}
        </div>
      );
    }
    return (
      <div className="mt-3 rounded-lg bg-[#fde8ec] px-3 py-2 text-xs text-[#a3243d]">
        <span className="font-medium">No photos or video yet — the card cannot be shared until it has, or this is ticked.</span>{" "}
        {getMediaTaskId && (
          <a href={`/tasks/${getMediaTaskId}`} target="_blank" rel="noreferrer" className="font-medium underline">
            Get media task ↗
          </a>
        )}{" "}
        <a href={mediaHref} target="_blank" rel="noreferrer" className="underline">
          Media tab ↗
        </a>
        {tick}
      </div>
    );
  }
  // A YouTube video is media enough: it takes the photos' place on the card (the owner, 2026-10-18).
  if (photos.length === 0 && hasVideo) {
    return <p className="text-ink-500 mt-3 text-xs font-light">✓ Its YouTube video is the media on this card — it shows at the top.</p>;
  }
  if (photos.length === 0) {
    return (
      <p className="mt-3 rounded-lg bg-[#fff4e0] px-3 py-2 text-xs text-[#8a5a00]">
        No photos picked yet — the client gets the link to the photos folder only.{" "}
        <a href={mediaHref} target="_blank" rel="noreferrer" className="font-medium underline">
          Add them on its Media tab ↗
        </a>
      </p>
    );
  }
  return (
    <div className="mt-3">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-ink-700 text-[13px] font-medium">
          Photos on this card <span className="text-ink-500 font-light">— {chosen.length} of {photos.length}; the first is the cover</span>
        </span>
        <a href={mediaHref} target="_blank" rel="noreferrer" className="text-brand-700 text-xs hover:underline">
          Media tab ↗
        </a>
      </div>
      <ul className="flex flex-wrap gap-2">
        {photos.map((photo) => {
          const at = chosen.indexOf(photo.id);
          const on = at >= 0;
          return (
            <li key={photo.id}>
              <button
                type="button"
                aria-pressed={on}
                title={[photo.categoryName, photo.caption].filter(Boolean).join(" — ") || undefined}
                onClick={() => onChange(on ? chosen.filter((id) => id !== photo.id) : [...chosen, photo.id])}
                className={`relative block h-16 w-20 overflow-hidden rounded-lg border-2 transition ${on ? "border-brand-500" : "border-transparent opacity-45 hover:opacity-80"}`}
              >
                <Photo src={photo.src} alt={photo.caption ?? "Photo"} sizes="80px" />
                {on && <span className="bg-brand-500 absolute top-1 left-1 rounded-full px-1.5 text-[10px] font-medium text-white">{at + 1}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * What the client's map shows besides the properties (the owner, 2026-11-17:
 * "ideally we just see the property and then any points of interest we
 * decide"): whole layers of the event's places — Venues, say — and single
 * places picked by name. Nothing chosen: the properties only.
 */
function MapChoice({
  options,
  layerIds,
  placeIds,
  onChange,
}: {
  options: Card["mapOptions"];
  layerIds: string[];
  placeIds: string[];
  onChange: (layerIds: string[], placeIds: string[]) => void;
}) {
  const [adding, setAdding] = useState("");
  const inLayer = (place: Card["mapOptions"]["places"][number]) => Boolean(place.layerId && layerIds.includes(place.layerId));
  const picked = options.places.filter((place) => placeIds.includes(place.id));
  return (
    <div>
      <span className="text-ink-700 text-[13px] font-medium">On the client&apos;s map</span>
      <span className="text-ink-500 ml-2 text-xs font-light">the properties, and only what is ticked or added here</span>
      {options.places.length === 0 ? (
        <p className="text-ink-500 mt-1 text-xs font-light">The event has no places of interest yet — its map page is where they are added.</p>
      ) : (
        <>
          <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
            {options.layers.map((layer) => (
              <label key={layer.id} className="text-ink-700 flex items-center gap-1.5 text-[13px] font-light">
                <input
                  type="checkbox"
                  checked={layerIds.includes(layer.id)}
                  onChange={(e) => onChange(e.target.checked ? [...layerIds, layer.id] : layerIds.filter((id) => id !== layer.id), placeIds)}
                  className="accent-brand-500"
                />
                <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: layer.color }} />
                All {layer.name} ({layer.count})
              </label>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {picked.map((place) => (
              <span key={place.id} className="bg-brand-50 text-brand-800 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs">
                {place.name}
                <button type="button" aria-label={`Take ${place.name} off the map`} onClick={() => onChange(layerIds, placeIds.filter((id) => id !== place.id))} className="hover:text-[#c03654]">
                  ×
                </button>
              </span>
            ))}
            <span className="min-w-64 flex-1">
              <Combobox
                value={adding}
                onChange={(id) => {
                  if (id && !placeIds.includes(id)) onChange(layerIds, [...placeIds, id]);
                  setAdding("");
                }}
                options={options.places.filter((place) => !placeIds.includes(place.id) && !inLayer(place)).map((place) => ({ id: place.id, label: place.name, detail: place.layerName }))}
                placeholder="Add a single place — type to search"
              />
            </span>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * What the hotels on the card ask of us — payment and cancellation terms from
 * their contracts and quotations — opened over the card, read only, so the
 * client's terms can be written beside them without leaving the card (Ami,
 * 2026-11-27). Nothing here reaches the client.
 */
function HotelTermsPopup({ cardId, propertyId, onClose }: { cardId: string; propertyId: string | null; onClose: () => void }) {
  const terms = api.rateCard.supplierTerms.useQuery({ id: cardId });
  const list = (terms.data ?? []).filter((one) => !propertyId || one.propertyId === propertyId);
  return (
    <Popup
      size="medium"
      title={propertyId && list[0] ? `${list[0].name} — the hotel's terms` : "The hotels' terms"}
      subtitle="What each hotel asks of us — read only, never shown to the client. Keep the client's terms within them."
      onClose={onClose}
    >
      {terms.isLoading ? (
        <p className="text-ink-500 text-sm font-light">Loading…</p>
      ) : terms.error ? (
        <p className="text-sm text-[#c03654]">{friendlyError(terms.error)}</p>
      ) : list.length === 0 ? (
        <p className="text-ink-500 text-sm font-light">No properties on the card yet.</p>
      ) : (
        <div className="space-y-4">
          {list.map((property) => (
            <section key={property.propertyId} className="rounded-xl bg-white px-4 py-3">
              {!propertyId && <h3 className="text-ink-900 text-[15px] font-semibold">{property.name}</h3>}
              {property.sources.length === 0 ? (
                <p className="text-ink-500 mt-1 text-[13px] font-light">No contract or quotation from this hotel on the event yet.</p>
              ) : (
                <ul className="mt-1 space-y-3">
                  {property.sources.map((source, index) => (
                    <li key={source.key} className={index > 0 ? "border-ink-200/60 border-t pt-3" : ""}>
                      <p className="text-[13px]">
                        <span className="text-ink-900 font-medium">{source.name}</span>
                        <span className="text-ink-500 ml-2 text-xs font-light">{source.status}</span>
                      </p>
                      <dl className="mt-1.5 grid gap-x-3 gap-y-1 text-[13px] sm:grid-cols-[7rem_1fr]">
                        {(source.payments.length > 0 || !source.inWords) && (
                          <>
                            <dt className="text-ink-500 text-xs sm:pt-0.5">Payments</dt>
                            <dd className="text-ink-900 font-light">{source.payments.length ? source.payments.join(" · ") : "Not written down"}</dd>
                          </>
                        )}
                        {(source.cancellations.length > 0 || !source.inWords) && (
                          <>
                            <dt className="text-ink-500 text-xs sm:pt-0.5">Cancellation</dt>
                            <dd className="text-ink-900 font-light">{source.cancellations.length ? source.cancellations.join(" · ") : "Not written down"}</dd>
                          </>
                        )}
                        {source.inWords && (
                          <>
                            <dt className="text-ink-500 text-xs sm:pt-0.5">{source.kind === "contract" ? "Notes" : "In words"}</dt>
                            <dd className="text-ink-700 font-light whitespace-pre-line">{source.inWords}</dd>
                          </>
                        )}
                      </dl>
                      <p className="mt-1.5 flex flex-wrap gap-x-4 text-xs">
                        {source.documentUrl && (
                          <a href={source.documentUrl} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                            {source.kind === "contract" ? "The contract document ↗" : "The quotation as received ↗"}
                          </a>
                        )}
                        {source.contractId && source.eventId && (
                          <a href={contractHref(source.eventId, source.contractId)} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                            Open the contract in a new tab ↗
                          </a>
                        )}
                        {source.kind === "quotation" && (
                          <a href={`/properties/${property.propertyId}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                            The hotel&rsquo;s quotations in a new tab ↗
                          </a>
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
      <div className="mt-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          Back to the card
        </Button>
      </div>
    </Popup>
  );
}
