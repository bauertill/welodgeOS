"use client";

import { useEffect, useRef, useState } from "react";
import type { AcquisitionState, SalesState } from "generated/prisma";

import {
  Button,
  Field,
  FormError,
  Input,
  Select,
  Textarea,
} from "~/app/_components/form";
import { formatDay, formatMoney } from "~/lib/format";
import { belowCost } from "~/lib/position";
import { dayKey, nightsBetween, parseDay } from "~/lib/dates";
import {
  acquisitionLabels,
  acquisitionTarget,
  actionFields,
  actionGroups,
  actionHints,
  actionLabels,
  needsBuyPrice,
  needsSellPrice,
  salesLabels,
  salesTarget,
  type InventoryAction,
} from "~/lib/inventory";
import { periodProblem, RatePeriods, wholeStay, type RatePeriod } from "~/app/_components/rate-periods";
import { salesStageLabels } from "~/lib/sales";
import { api } from "~/trpc/react";
import { CURRENCIES } from "~/lib/currency";
import { FileField } from "~/app/_components/file-field";

/** What the grid already knows about one selected room-night. */
export type SelectedCell = {
  key: string;
  acquisitionState: AcquisitionState;
  supplierRef: string | null;
  optionExpiry: Date | null;
  buyPriceCents: number | null;
  buyCurrency: string | null;
  acquisitionOwner: string | null;
  acquisitionOwnerId: string | null;
  acquisitionNotes: string | null;
  salesState: SalesState;
  clientId: string | null;
  clientName: string | null;
  clientRef: string | null;
  blockExpiry: Date | null;
  dueDate: Date | null;
  sellPriceCents: number | null;
  sellCurrency: string | null;
  salesOwner: string | null;
  salesOwnerId: string | null;
  salesNotes: string | null;
  propertyId: string;
  acquisitionContractId: string | null;
  acquisitionContract: string | null;
  salesContractId: string | null;
  salesContract: string | null;
};

/**
 * One detail across the selected nights: the value they all share, or that
 * they differ. What is shared is filled in for editing; what differs is left
 * empty, and left empty keeps each night's own (doc §4.8).
 */
type Shared = { same: true; value: string } | { same: false; count: number; values: string[] };

function shared(cells: SelectedCell[], read: (cell: SelectedCell) => string): Shared {
  const values = new Set(cells.map(read));
  if (values.size <= 1) return { same: true, value: [...values][0] ?? "" };
  return { same: false, count: values.size, values: [...values] };
}

/** The selected nights inside a date range — what is known of them, once the range is changed. */
function within(cells: SelectedCell[], checkIn: string, checkOut: string) {
  return cells.filter((cell) => {
    const date = cell.key.split("|")[1] ?? "";
    return date >= checkIn && date < checkOut;
  });
}

/** What to send for one detail: left as it was → nothing (kept); emptied → cleared; else the new value. */
function changed(current: string, start: string): string | null | undefined {
  if (current.trim() === start.trim()) return undefined;
  return current.trim() === "" ? null : current;
}

const priceText = (cents: number | null) => (cents === null ? "" : String(cents / 100));


/** "5 Bought, 3 In progress" — a mixed selection said as counts, not one lie. */
function tally<T extends string>(
  values: T[],
  labels: Record<T, string>,
): string {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([state, count]) => `${count} ${labels[state]}`)
    .join(", ");
}

/**
 * Opened by highlighting cells in the inventory grid. Replaces the old
 * "Update rooms and nights" form: the rectangle comes from the selection
 * instead of typed room numbers and dates, but the mutation underneath
 * (`inventory.applyChange`) is the same one, so every existing rule and the
 * confirm-before-overwrite check both carry over unchanged.
 */
export function InventorySidePanel({
  eventId,
  slotIds,
  checkIn,
  checkOut,
  roomCount,
  roomTypes = [],
  cells,
  parts = [],
  onClose,
  onApplied,
}: {
  eventId: string;
  slotIds: string[];
  checkIn: Date;
  checkOut: Date;
  /**
   * Stays picked apart with ⌘/Ctrl on the sheet, when they are not all on the same dates (the
   * owner, 2026-12-09: "as in Excel"): each is changed on its own dates, the same way.
   */
  parts?: { slotIds: string[]; checkIn: Date; checkOut: Date }[];
  roomCount: number;
  /** How many of the selected rooms are of each room type, per hotel (Ami, 2026-11-09). */
  roomTypes?: { hotel: string; roomType: string; count: number }[];
  /** Only the selected room-nights that are actually in inventory. */
  cells: SelectedCell[];
  onClose: () => void;
  onApplied: () => void;
}) {
  const clients = api.clients.list.useQuery();
  const people = api.user.list.useQuery();
  const utils = api.useUtils();

  const [tab, setTab] = useState<"acquisition" | "sales">("acquisition");

  // Editable in case the drag on the grid caught the wrong nights — the
  // rooms stay as highlighted, only the date range can be corrected here.
  const [checkInInput, setCheckInInput] = useState(dayKey(checkIn));
  const [checkOutInput, setCheckOutInput] = useState(dayKey(checkOut));
  const dateRangeEdited =
    checkInInput !== dayKey(checkIn) || checkOutInput !== dayKey(checkOut);

  const effectiveCheckIn = checkInInput ? parseDay(checkInInput) : checkIn;
  const effectiveCheckOut = checkOutInput ? parseDay(checkOutInput) : checkOut;
  const validRange =
    !Number.isNaN(effectiveCheckIn.getTime()) &&
    !Number.isNaN(effectiveCheckOut.getTime()) &&
    effectiveCheckOut > effectiveCheckIn;
  const effectiveNights = validRange
    ? nightsBetween(effectiveCheckIn, effectiveCheckOut)
    : 0;

  const several = parts.length > 1;
  const totalNights = several ? parts.reduce((sum, part) => sum + part.slotIds.length * nightsBetween(part.checkIn, part.checkOut), 0) : roomCount * effectiveNights;
  // The cell data the grid handed over is for the *original* selection — once
  // the range is edited it can no longer be trusted for prefill or tallies,
  // so those fall back to nothing rather than showing something stale.
  const single =
    !dateRangeEdited && cells.length === 1 && totalNights === 1
      ? cells[0]
      : null;

  // The action starts as what the nights already are on that side — Option
  // nights open on "Take an option", sold ones on "Sell to a client" — so with
  // every detail filled in, amending an entry is change-what-differs and save.
  const currentAction = (side: "acquisition" | "sales"): InventoryAction => {
    const fallback = (side === "acquisition" ? actionGroups[0] : actionGroups[1])!.actions[0]!;
    if (dateRangeEdited || cells.length === 0) return fallback;
    const most = <T extends string>(values: T[]) => {
      const counts = new Map<T, number>();
      for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
      return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    };
    return side === "acquisition"
      ? (statusAction.acquisition[most(cells.map((cell) => cell.acquisitionState))] ?? fallback)
      : (statusAction.sales[most(cells.map((cell) => cell.salesState))] ?? fallback);
  };
  const [action, setAction] = useState<InventoryAction>(() => currentAction(tab));
  const [reason, setReason] = useState("");

  // What every selected night already says, detail by detail — the starting
  // point of each box, so what is recorded shows and only changes are sent.
  // Changing the dates keeps what is known of the nights still inside them (Ami's feedback, 2026-10-25).
  const known = several ? cells : validRange ? within(cells, dayKey(effectiveCheckIn), dayKey(effectiveCheckOut)) : [];
  const start = {
    supplierRef: shared(known, (cell) => cell.supplierRef ?? ""),
    optionExpiry: shared(known, (cell) => (cell.acquisitionState === "OPTION" && cell.optionExpiry ? dayKey(cell.optionExpiry) : "")),
    blockExpiry: shared(known, (cell) => (cell.salesState === "BLOCKED" && cell.blockExpiry ? dayKey(cell.blockExpiry) : "")),
    buyPrice: shared(known, (cell) => priceText(cell.buyPriceCents)),
    buyCurrency: shared(known, (cell) => cell.buyCurrency ?? ""),
    acquisitionOwnerId: shared(known, (cell) => cell.acquisitionOwnerId ?? ""),
    acquisitionNotes: shared(known, (cell) => cell.acquisitionNotes ?? ""),
    clientId: shared(known, (cell) => cell.clientId ?? ""),
    clientRef: shared(known, (cell) => cell.clientRef ?? ""),
    dueDate: shared(known, (cell) => (cell.dueDate ? dayKey(cell.dueDate) : "")),
    sellPrice: shared(known, (cell) => priceText(cell.sellPriceCents)),
    sellCurrency: shared(known, (cell) => cell.sellCurrency ?? ""),
    salesOwnerId: shared(known, (cell) => cell.salesOwnerId ?? ""),
    salesNotes: shared(known, (cell) => cell.salesNotes ?? ""),
    acquisitionContractId: shared(known, (cell) => cell.acquisitionContractId ?? ""),
    salesContractId: shared(known, (cell) => cell.salesContractId ?? ""),
  };
  // The one hotel the selection is in — a supplier contract is with one hotel.
  const hotels = [...new Set(known.map((cell) => cell.propertyId))];
  const initial = (detail: Shared) => (detail.same ? detail.value : "");

  const [supplierRef, setSupplierRef] = useState(initial(start.supplierRef));
  const [optionExpiry, setOptionExpiry] = useState(initial(start.optionExpiry));
  const [buyPrice, setBuyPrice] = useState(initial(start.buyPrice));
  const [buyCurrency, setBuyCurrency] = useState(initial(start.buyCurrency) || "USD");
  const [acquisitionOwnerId, setAcquisitionOwnerId] = useState(initial(start.acquisitionOwnerId));
  const [acquisitionNotes, setAcquisitionNotes] = useState(initial(start.acquisitionNotes));
  const [acquisitionContractId, setAcquisitionContractId] = useState(initial(start.acquisitionContractId));

  const [clientId, setClientId] = useState(initial(start.clientId));
  const [clientRef, setClientRef] = useState(initial(start.clientRef));
  const [addingClient, setAddingClient] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientShortName, setNewClientShortName] = useState("");
  const [blockExpiry, setBlockExpiry] = useState(() =>
    start.clientId.same && start.clientId.value ? initial(start.blockExpiry) : "",
  );
  const [dueDate, setDueDate] = useState(initial(start.dueDate));
  const [sellPrice, setSellPrice] = useState(initial(start.sellPrice));
  const [sellCurrency, setSellCurrency] = useState(initial(start.sellCurrency) || "USD");
  const [salesOwnerId, setSalesOwnerId] = useState(initial(start.salesOwnerId));
  const [salesNotes, setSalesNotes] = useState(initial(start.salesNotes));
  const [salesContractId, setSalesContractId] = useState(() =>
    start.clientId.same && start.clientId.value ? initial(start.salesContractId) : "",
  );
  // The client's details only carry over while it is the same client: for
  // another one, the boxes start empty (and the server clears the last one's).
  // Every night already what the action makes it — bought, or blocked/sold to this client —
  // keeps its price: changing only notes or a reference needs no price again (Ami, 2026-10-25).
  const alreadyBought =
    known.length > 0 &&
    known.length === totalNights &&
    known.every((cell) => cell.buyPriceCents !== null || cell.acquisitionState === acquisitionTarget[action]);
  const alreadySold =
    known.length > 0 &&
    known.length === totalNights &&
    known.every((cell) => cell.clientId === clientId && (cell.sellPriceCents !== null || cell.salesState === salesTarget[action]));
  const amending =
    known.length > 0 &&
    known.length === totalNights &&
    (acquisitionTarget[action]
      ? known.every((cell) => cell.acquisitionState === acquisitionTarget[action])
      : salesTarget[action]
        ? known.every((cell) => cell.salesState === salesTarget[action] && cell.clientId === clientId)
        : false);
  const sameClient = start.clientId.same && Boolean(start.clientId.value) && start.clientId.value === clientId;
  const clientStart = (detail: Shared) => (sameClient ? initial(detail) : "");
  // Switching to another client empties its boxes; switching back refills them.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    setClientRef(clientStart(start.clientRef));
    setBlockExpiry(clientStart(start.blockExpiry));
    setDueDate(clientStart(start.dueDate));
    setSellPrice(clientStart(start.sellPrice));
    setSellCurrency(clientStart(start.sellCurrency) || "USD");
    setSalesOwnerId(clientStart(start.salesOwnerId));
    setSalesNotes(clientStart(start.salesNotes));
    setSalesContractId(clientStart(start.salesContractId));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it becomes, or stops being, the same client
  }, [sameClient]);
  // Which of the client's sales requests these nights belong to (doc §4.11).
  // "" means none; left untouched, it follows the client's only open request.
  const [salesRequestId, setSalesRequestId] = useState<string | null>(null);
  const forRequest = action === "REQUEST" || action === "BLOCK" || action === "SELL";
  const clientRequests = api.sales.forClient.useQuery({ clientId }, { enabled: Boolean(clientId) && forRequest });
  // A sale happens on a contracted request too — only a lost one is out.
  const openRequests = (clientRequests.data ?? []).filter(
    (request) => request.event?.id === eventId && request.stage !== "LOST",
  );
  const needsRequest = (action === "BLOCK" || action === "SELL") && Boolean(clientId);
  const chosenRequest = salesRequestId ?? (openRequests.length === 1 ? openRequests[0]!.id : "");

  // What this client was offered for these rooms — to pick from rather than retype.
  const offered = api.sales.offeredRates.useQuery(
    { salesRequestId: chosenRequest, slotIds: [...new Set(cells.map((cell) => cell.key.split("|")[0]!))] },
    { enabled: Boolean(chosenRequest) && forRequest && cells.length > 0 },
  );
  // What the hotel quoted for these rooms — the same, on the supplier side (the owner, 2026-12-09).
  const quoted = api.quotation.quotedRates.useQuery(
    { eventId, slotIds: [...new Set([...slotIds, ...cells.map((cell) => cell.key.split("|")[0]!)])] },
    { enabled: slotIds.length > 0 },
  );
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  // Different rates for different dates — a pre rate, the event rate, a post
  // rate (doc §4.8) — in place of the one price.
  const [periodsMode, setPeriodsMode] = useState(false);
  const [periods, setPeriods] = useState<RatePeriod[]>([]);
  const periodsAllowed = !several && ["START_NEGOTIATION", "TAKE_OPTION", "BUY", "REQUEST", "BLOCK", "SELL", "REPRICE_BUY", "REPRICE_SELL"].includes(action);
  // The first period starts on check-in and the last ends on check-out, whatever the dates become.
  useEffect(() => {
    setPeriods((current) =>
      current.length
        ? current.map((period, i) => ({
            ...period,
            ...(i === 0 && { checkIn: checkInInput }),
            ...(i === current.length - 1 && { checkOut: checkOutInput }),
          }))
        : current,
    );
  }, [checkInInput, checkOutInput]);
  useEffect(() => {
    if (!periodsAllowed) setPeriodsMode(false);
  }, [periodsAllowed]);
  // A problem with one field is said under that field, not at the foot of the
  // panel where it has to be scrolled to (2026-10-01).
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<PanelField, string>>>({});
  const showProblems = (problems: Partial<Record<PanelField, string>>) => {
    setFieldErrors(problems);
    const first = panelFields.find((field) => problems[field]);
    if (!first) return;
    requestAnimationFrame(() => {
      const box = document.getElementById(`panel-field-${first}`);
      box?.scrollIntoView({ block: "center", behavior: "smooth" });
      box?.querySelector<HTMLElement>("input, select, textarea")?.focus({ preventScroll: true });
    });
  };
  const footer = useRef<HTMLDivElement>(null);
  // A message goes as soon as its field is put right, and all of them when the action changes.
  const clear = (field: PanelField) => setFieldErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  useEffect(() => clear("client"), [clientId]);
  useEffect(() => clear("optionExpiry"), [optionExpiry]);
  useEffect(() => clear("blockExpiry"), [blockExpiry]);
  useEffect(() => clear("buyPrice"), [buyPrice]);
  useEffect(() => clear("sellPrice"), [sellPrice]);
  useEffect(() => clear("acquisitionOwner"), [acquisitionOwnerId]);
  useEffect(() => clear("salesOwner"), [salesOwnerId]);
  useEffect(() => clear("acquisitionContract"), [acquisitionContractId]);
  useEffect(() => clear("salesContract"), [salesContractId]);
  useEffect(() => setFieldErrors({}), [action]);

  // While ⌘/Ctrl is held the sheet behind can be clicked, to add another stay (the owner, 2026-12-09).
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    const update = (e: KeyboardEvent) => setAdding(e.metaKey || e.ctrlKey);
    const reset = () => setAdding(false);
    window.addEventListener("keydown", update);
    window.addEventListener("keyup", update);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", update);
      window.removeEventListener("keyup", update);
      window.removeEventListener("blur", reset);
    };
  }, []);
  // Just opened by a click on the sheet, a second click there is a double click — taking one night
  // instead of the stay — so for a moment it reaches the sheet rather than closing the panel.
  const [justOpened, setJustOpened] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setJustOpened(false), 500);
    return () => clearTimeout(timer);
  }, []);
  // Several stays at once are applied one by one, without closing the panel between them.
  const applyOne = api.inventory.applyChange.useMutation();
  const [applyingSeveral, setApplyingSeveral] = useState(false);
  const apply = api.inventory.applyChange.useMutation({
    onSuccess: (outcome) => {
      setError(null);
      setResult(
        `${actionLabels[action]} applied to ${outcome.rooms} ${outcome.rooms === 1 ? "room" : "rooms"} — ${outcome.nights} room-nights.`,
      );
      onApplied();
    },
    onError: (e) => {
      setResult(null);
      // A refusal about one field goes under it; anything else — a night
      // already held by someone else, say — stays by the button, in view.
      const field = fieldOfMessage(e.message);
      if (field) {
        setError(null);
        showProblems({ [field]: e.message });
      } else {
        setError(e.message);
        requestAnimationFrame(() => footer.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      }
    },
  });

  const createClient = api.clients.create.useMutation({
    onSuccess: (client) => {
      void utils.clients.invalidate();
      setClientId(client.id);
      setAddingClient(false);
      setNewClientName("");
      setNewClientShortName("");
    },
    onError: (e) => setError(e.message),
  });

  const shows = (field: string) => actionFields[action].includes(field);

  // Priced below cost (the owner 2026-12-09): what is typed, else what the nights say — the dearest
  // buying price against the cheapest selling one — warned of before saving, never refused.
  const typedCents = (text: string) => {
    const value = Number(text.replace(/[\s',]/g, ""));
    return text.trim() && Number.isFinite(value) ? Math.round(value * 100) : null;
  };
  const recordedBuy = known.filter((cell) => cell.buyPriceCents !== null && cell.buyCurrency);
  const recordedSell = known.filter((cell) => cell.sellPriceCents !== null && cell.sellCurrency && cell.salesState !== "NONE" && cell.salesState !== "CANCELLED");
  const dearest = recordedBuy.sort((a, b) => b.buyPriceCents! - a.buyPriceCents!)[0];
  const cheapest = recordedSell.sort((a, b) => a.sellPriceCents! - b.sellPriceCents!)[0];
  const typedBuy = shows("buyPrice") && !periodsMode ? typedCents(buyPrice) : null;
  const typedSell = shows("sellPrice") && !periodsMode ? typedCents(sellPrice) : null;
  const lossWarning = belowCost({
    buyPriceCents: typedBuy ?? dearest?.buyPriceCents ?? null,
    buyCurrency: typedBuy !== null ? buyCurrency : (dearest?.buyCurrency ?? null),
    sellPriceCents: typedSell ?? cheapest?.sellPriceCents ?? null,
    sellCurrency: typedSell !== null ? sellCurrency : (cheapest?.sellCurrency ?? null),
  });
  const lossBox = lossWarning && (typedBuy !== null || typedSell !== null) && (
    <p role="alert" className="mt-2 rounded-lg bg-[#fff6e0] px-3 py-2 text-[13px] text-[#7a5600]">
      ⚠️ {lossWarning}. Check the prices before you save — you can still save it as it is.
    </p>
  );
  const nullableDay = (value: string | null | undefined) => (value === undefined ? undefined : value === null ? null : parseDay(value));
  /**
   * A price and its currency, cleared together. A price in the box is always sent, even unchanged:
   * the dates may have been stretched past the nights selected, and the new nights need it too —
   * left out, they were refused for having no price (Ami, 2026-12-10, extending a block of parking
   * already at 18). Nights that have it already are unchanged by it. An empty box sends nothing,
   * unless it was emptied on purpose.
   */
  const price = (side: "buy" | "sell", amount: string, currency: string, startAmount: string, _startCurrency: string) => {
    const cents = side === "buy" ? "buyPriceCents" : "sellPriceCents";
    const code = side === "buy" ? "buyCurrency" : "sellCurrency";
    if (!amount.trim()) return startAmount.trim() ? { [cents]: null } : {};
    return { [cents]: Math.round(Number(amount) * 100), [code]: currency };
  };
  /** What a box says while the selected nights differ on it. */
  const varies = (detail: Shared) => {
    if (detail.same) return undefined;
    const shown = detail.values.map((value) => value || "nothing");
    return `Varies across these nights — ${shown.slice(0, 4).join(" · ")}${shown.length > 4 ? ` · ${shown.length - 4} more` : ""}. Leave empty to keep each night's own.`;
  };

  const groups = tab === "acquisition" ? [actionGroups[0]!] : actionGroups.slice(1);

  const submit = async () => {
    setError(null);
    setResult(null);

    // What is plainly missing is said before anything is sent, field by field.
    const problems: Partial<Record<PanelField, string>> = {};
    const needs = (field: PanelField, missing: boolean, message: string) => {
      if (missing && !problems[field]) problems[field] = message;
    };
    const known = several ? cells : validRange ? within(cells, dayKey(effectiveCheckIn), dayKey(effectiveCheckOut)) : [];
    needs("client", shows("client") && !clientId, "Say which client this is for.");
    needs("optionExpiry", shows("optionExpiry") && !optionExpiry, "Give the option deadline.");
    needs("blockExpiry", shows("blockExpiry") && !blockExpiry, "Give the client's deadline — a block without one is inventory frozen for free.");
    needs(
      "buyPrice",
      (needsBuyPrice.includes(action) || action === "REPRICE_BUY") &&
        !buyPrice.trim() &&
        (action === "REPRICE_BUY" || !alreadyBought),
      "Give the price we pay per night — a night marked bought needs its price.",
    );
    needs(
      "sellPrice",
      (needsSellPrice.includes(action) || action === "REPRICE_SELL") &&
        !sellPrice.trim() &&
        (action === "REPRICE_SELL" || !alreadySold),
      `Give the price the client pays per night — a night ${action === "BLOCK" ? "blocked" : "sold"} for a client needs its agreed price.`,
    );
    needs("acquisitionOwner", action === "REASSIGN_ACQUISITION_OWNER" && !acquisitionOwnerId, "Pick who takes over with the supplier.");
    needs("salesOwner", action === "REASSIGN_SALES_OWNER" && !salesOwnerId, "Pick who takes over with the client.");
    if (periodsMode) {
      // The periods stand in for the one price: what they lack is said there.
      const side = shows("buyPrice") ? "buyPrice" : "sellPrice";
      delete problems.buyPrice;
      delete problems.sellPrice;
      const wrong = periodProblem(periods, checkInInput, checkOutInput);
      if (wrong) problems[side] = wrong;
    }
    showProblems(problems);
    if (Object.keys(problems).length) return;

    // A rectangle that already carries data on the axis this action touches
    // is about to be overwritten silently — ask first (doc §4), exactly as
    // the old bulk-action form did.
    const acquisitionTo = acquisitionTarget[action];
    const salesTo = salesTarget[action];
    if (acquisitionTo ?? salesTo) {
      const found = await Promise.all(
        (several ? parts : [{ slotIds, checkIn: effectiveCheckIn, checkOut: effectiveCheckOut }]).map((part) =>
          utils.inventory.existingActivity.fetch({ eventId, slotIds: part.slotIds, checkIn: part.checkIn, checkOut: part.checkOut }),
        ),
      );
      const activeCount = found.reduce((sum, existing) => sum + (acquisitionTo ? existing.acquisitionActive : existing.salesActive), 0);
      // Amending what the nights already are needs no "update them anyway?" (Ami, 2026-10-25).
      if (
        activeCount > 0 &&
        !amending &&
        !window.confirm(
          `${activeCount} of the ${totalNights} room-nights you selected already have an entry for this period. Update ${activeCount === 1 ? "it" : "them"} anyway? Details you leave as they are keep what each night has.`,
        )
      ) {
        return;
      }
    }

    const change = {
      eventId,
      slotIds,
      checkIn: effectiveCheckIn,
      checkOut: effectiveCheckOut,
      action,
      // Extending from the sheet: nights not in inventory yet are added first.
      addMissing: true,
      reason: reason.trim() || undefined,
      supplierRef: changed(supplierRef, initial(start.supplierRef)),
      optionExpiry: optionExpiry ? parseDay(optionExpiry) : undefined,
      ...(periodsMode ? {} : price("buy", buyPrice, buyCurrency, initial(start.buyPrice), initial(start.buyCurrency))),
      acquisitionOwnerId: changed(acquisitionOwnerId, initial(start.acquisitionOwnerId)),
      acquisitionNotes: changed(acquisitionNotes, initial(start.acquisitionNotes)),
      acquisitionContractId: shows("acquisitionContract") ? changed(acquisitionContractId, initial(start.acquisitionContractId)) ?? undefined : undefined,
      clientId: clientId || undefined,
      clientRef: changed(clientRef, clientStart(start.clientRef)),
      blockExpiry: blockExpiry ? parseDay(blockExpiry) : undefined,
      dueDate: nullableDay(changed(dueDate, clientStart(start.dueDate))),
      ...(periodsMode ? {} : price("sell", sellPrice, sellCurrency, clientStart(start.sellPrice), clientStart(start.sellCurrency))),
      ...(periodsMode && {
        periods: periods.map((period) => ({
          checkIn: parseDay(period.checkIn),
          checkOut: parseDay(period.checkOut),
          priceCents: Math.round(Number(period.price.replace(",", ".")) * 100),
          currency: shows("buyPrice") ? buyCurrency : sellCurrency,
        })),
      }),
      salesOwnerId: changed(salesOwnerId, clientStart(start.salesOwnerId)),
      salesNotes: changed(salesNotes, clientStart(start.salesNotes)),
      salesContractId: shows("salesContract") ? changed(salesContractId, clientStart(start.salesContractId)) ?? undefined : undefined,
      salesRequestId: forRequest && chosenRequest ? chosenRequest : undefined,
    };
    if (!several) {
      apply.mutate(change);
      return;
    }
    // Each stay on its own dates, one after the other; the first refusal stops the rest and says
    // how many stays were done.
    setApplyingSeveral(true);
    setError(null);
    let rooms = 0;
    let nights = 0;
    try {
      for (const [index, part] of parts.entries()) {
        try {
          const outcome = await applyOne.mutateAsync({ ...change, slotIds: part.slotIds, checkIn: part.checkIn, checkOut: part.checkOut });
          rooms += outcome.rooms;
          nights += outcome.nights;
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          setError(index ? `${index} of ${parts.length} stays were changed; then: ${message}` : message);
          if (index) void utils.inventory.invalidate();
          return;
        }
      }
      setResult(`${actionLabels[action]} applied to ${rooms} ${rooms === 1 ? "room" : "rooms"} — ${nights} room-nights.`);
      onApplied();
    } finally {
      setApplyingSeveral(false);
    }
  };

  return (
    <>
      <div
        className={`fixed inset-0 z-30 bg-black/20 ${adding || justOpened ? "pointer-events-none" : ""}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="border-ink-200/60 fixed inset-y-0 right-0 z-40 w-full max-w-md overflow-y-auto border-l bg-white p-5 shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-ink-900 text-[15px] font-medium">
              {roomCount} {roomCount === 1 ? "room" : "rooms"} ·{" "}
              {totalNights} room-{totalNights === 1 ? "night" : "nights"}
            </h2>
            {/* Which rooms, by type — "2 × Suite K, 1 × Fam 3" — the hotel named when the selection spans several. */}
            {roomTypes.length > 0 && (
              <p className="text-ink-700 mt-0.5 text-[13px] font-light">
                {(() => {
                  const hotels = [...new Set(roomTypes.map((type) => type.hotel))];
                  const of = (hotel: string) =>
                    roomTypes
                      .filter((type) => type.hotel === hotel)
                      .map((type) => `${type.count} × ${type.roomType}`)
                      .join(", ");
                  return hotels.length === 1 ? of(hotels[0]!) : hotels.map((hotel) => `${hotel}: ${of(hotel)}`).join(" · ");
                })()}
              </p>
            )}
            {several ? (
              <ul className="text-ink-700 mt-1.5 space-y-0.5 text-[13px] font-light">
                {parts.map((part, index) => (
                  <li key={index}>
                    {part.slotIds.length} {part.slotIds.length === 1 ? "room" : "rooms"} · {formatDay(part.checkIn)} – {formatDay(part.checkOut)}
                    <span className="text-ink-500"> · {nightsBetween(part.checkIn, part.checkOut)} {nightsBetween(part.checkIn, part.checkOut) === 1 ? "night" : "nights"}</span>
                  </li>
                ))}
                <li className="text-ink-500 text-xs">Each stay keeps its own dates.</li>
              </ul>
            ) : (<>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="w-36">
                <Input
                  type="date"
                  value={checkInInput}
                  onChange={(e) => setCheckInInput(e.target.value)}
                  invalid={!validRange}
                />
              </div>
              <span className="text-ink-400 text-xs">–</span>
              <div className="w-36">
                <Input
                  type="date"
                  value={checkOutInput}
                  onChange={(e) => setCheckOutInput(e.target.value)}
                  invalid={!validRange}
                />
              </div>
            </div>
            {!validRange ? (
              <p className="mt-1 text-xs font-medium text-[#c03654]">
                Check-out must be after check-in.
              </p>
            ) : dateRangeEdited ? (
              <p className="text-ink-500 mt-1 text-xs font-light">
                Adjusted from the highlighted range.
              </p>
            ) : null}
            </>)}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-ink-400 hover:text-ink-700"
          >
            ✕
          </button>
        </div>

        {known.length > 0 && <Recorded cells={known} partly={dateRangeEdited && known.length < totalNights} />}

        {roomCount === 1 && !several && known.length > 0 && validRange && (
          <MoveRoom
            eventId={eventId}
            slotId={slotIds[0]!}
            checkIn={dayKey(effectiveCheckIn)}
            checkOut={dayKey(effectiveCheckOut)}
            onMoved={() => {
              void utils.inventory.invalidate();
              onApplied();
            }}
          />
        )}

        <div className="border-ink-200/60 mb-4 flex gap-1 border-b">
          {(["acquisition", "sales"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setTab(t);
                setAction(currentAction(t));
              }}
              className={`-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors ${
                tab === t
                  ? "border-brand-400 text-ink-900 font-medium"
                  : "text-ink-500 hover:text-ink-900 border-transparent font-light"
              }`}
            >
              {t === "acquisition" ? "Acquisition" : "Sales"}
            </button>
          ))}
        </div>

        <div className="space-y-4">
          <Field
            label="What happened"
            hint={
              amending
                ? `These nights already are this. Change what you need — notes, reference, manager, contract, price — and save; anything left as it is stays as recorded.`
                : actionHints[action]
            }
          >
            <Select
              value={action}
              onChange={(e) => setAction(e.target.value as InventoryAction)}
            >
              {groups.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.actions.map((option) => (
                    <option key={option} value={option}>
                      {actionLabels[option]}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </Field>

          {shows("client") && (
            <div id="panel-field-client">
              <Field label="Client">
                {addingClient ? (
                  <div className="border-ink-200/60 space-y-2 rounded-lg border p-3">
                    <Input
                      value={newClientName}
                      onChange={(e) => setNewClientName(e.target.value)}
                      placeholder="Name"
                      autoFocus
                    />
                    <Input
                      value={newClientShortName}
                      onChange={(e) => setNewClientShortName(e.target.value)}
                      placeholder="Short name (used on the stock sheet)"
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        disabled={!newClientName.trim() || createClient.isPending}
                        onClick={() =>
                          createClient.mutate({
                            name: newClientName,
                            shortName: newClientShortName || undefined,
                          })
                        }
                      >
                        {createClient.isPending ? "Adding…" : "Add client"}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setAddingClient(false)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Select
                    value={clientId}
                    onChange={(e) => {
                      if (e.target.value === "__new__") setAddingClient(true);
                      else setClientId(e.target.value);
                    }}
                  >
                    <option value="">Choose…</option>
                    {(clients.data ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.shortName ? `${c.shortName} — ${c.name}` : c.name}
                      </option>
                    ))}
                    <option value="__new__">+ Add a new client…</option>
                  </Select>
                )}
              </Field>
              <FieldProblem message={fieldErrors.client} />
            </div>
          )}

          {shows("acquisitionContract") && (
            <div id="panel-field-acquisitionContract">
              <ContractPicker
                party="SUPPLIER"
                eventId={eventId}
                propertyId={hotels.length === 1 ? hotels[0]! : null}
                value={acquisitionContractId}
                onChange={setAcquisitionContractId}
                required={false}
                varies={!start.acquisitionContractId.same}
              />
              <FieldProblem message={fieldErrors.acquisitionContract} />
            </div>
          )}

          {shows("supplierRef") && (
            <Field label="Supplier reference" hint="Their contract or booking number.">
              <Input value={supplierRef} onChange={(e) => setSupplierRef(e.target.value)} placeholder={varies(start.supplierRef)} />
            </Field>
          )}

          {shows("optionExpiry") && (
            <div id="panel-field-optionExpiry">
              <Field
                label={action === "EXTEND_OPTION" ? "New option deadline" : "Option deadline"}
                hint="Required. An option without a date is invisible to every deadline report."
              >
                <Input
                  type="date"
                  value={optionExpiry}
                  onChange={(e) => setOptionExpiry(e.target.value)}
                />
              </Field>
              <FieldProblem message={fieldErrors.optionExpiry} />
            </div>
          )}

          {shows("blockExpiry") && (
            <div id="panel-field-blockExpiry">
              <Field
                label={action === "EXTEND_BLOCK" ? "New deadline" : "Deadline"}
                hint="Required. The date the client must decide by — a block without one is inventory frozen for free."
              >
                <Input
                  type="date"
                  value={blockExpiry}
                  onChange={(e) => setBlockExpiry(e.target.value)}
                />
              </Field>
              <FieldProblem message={fieldErrors.blockExpiry} />
            </div>
          )}

          {needsRequest && clientRequests.isSuccess && openRequests.length === 0 && (
            <p className="rounded-lg bg-[#fdecef] px-3 py-2 text-[13px] font-light text-[#a3283f]">
              This client has no sales request for this event. Rooms are only blocked or sold on a sales request — make one first, from Sales.
            </p>
          )}
          {forRequest && clientId && openRequests.length > 0 && (
            <Field label="Sales request" hint={needsRequest ? "Which of the client's requests these nights are blocked or sold on — every sale starts from a sales request." : "Which of the client's requests these nights belong to — they then show on it."}>
              <Select value={chosenRequest} onChange={(e) => setSalesRequestId(e.target.value)}>
                <option value="">{needsRequest ? "Choose a request" : "None"}</option>
                {openRequests.map((request) => (
                  <option key={request.id} value={request.id}>
                    {[salesStageLabels[request.stage], request.contact?.name, request.description?.slice(0, 50)].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {shows("salesContract") && (
            <div id="panel-field-salesContract">
              <ContractPicker
                party="CLIENT"
                eventId={eventId}
                clientId={clientId || null}
                value={salesContractId}
                onChange={setSalesContractId}
                required={false}
                varies={sameClient && !start.salesContractId.same}
              />
              <FieldProblem message={fieldErrors.salesContract} />
            </div>
          )}

          {shows("clientRef") && (
            <Field label="Client reference" hint="Their order or contract number.">
              <Input value={clientRef} onChange={(e) => setClientRef(e.target.value)} placeholder={sameClient ? varies(start.clientRef) : undefined} />
            </Field>
          )}

          {shows("dueDate") && (
            <Field label="Payment due" hint="Recorded before there was one deadline.">
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </Field>
          )}

          {shows("buyPrice") && (
            <div id="panel-field-buyPrice">
              {periodsMode ? (
                <div>
                  <span className="text-ink-700 mb-1.5 block text-[13px] font-medium">We pay, per night, by period</span>
                  <RatePeriods periods={periods} onChange={setPeriods} currency={buyCurrency} onCurrencyChange={setBuyCurrency} eventId={eventId} />
                </div>
              ) : (
                <Field
                  label={needsBuyPrice.includes(action) && !alreadyBought ? "We pay, per night — required" : "We pay, per night"}
                  hint={
                    needsBuyPrice.includes(action)
                      ? alreadyBought
                        ? "Left empty, each night keeps the price it has."
                        : "A night marked bought needs its price. Left empty, it is only accepted where every night already has one."
                      : undefined
                  }
                >
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      value={buyPrice}
                      onChange={(e) => setBuyPrice(e.target.value)}
                      placeholder={!start.buyPrice.same ? `Varies: ${start.buyPrice.values.map((v) => v || "none").join(" · ")}` : undefined}
                      title={varies(start.buyPrice)}
                    />
                    <Select
                      value={buyCurrency}
                      onChange={(e) => setBuyCurrency(e.target.value)}
                      className="w-24"
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </Select>
                  </div>
                </Field>
              )}
              {!periodsMode && (quoted.data?.length ?? 0) > 0 && (
                <div className="mt-2">
                  <span className="text-ink-500 block text-xs font-light">Quoted by the hotel — click one to use it:</span>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {quoted.data!.map((rate) => (
                      <button
                        key={`${rate.cents}|${rate.currency}|${rate.room}|${rate.from}`}
                        type="button"
                        onClick={() => {
                          setBuyPrice((rate.cents / 100).toFixed(2));
                          setBuyCurrency(rate.currency);
                        }}
                        title={`${rate.room} — ${rate.from}`}
                        className={`rounded-lg border px-2 py-1 text-left text-xs hover:border-brand-400 hover:bg-brand-50 ${
                          rate.sameRoom ? "border-brand-200 bg-white" : "border-ink-200 border-dashed bg-white"
                        }`}
                      >
                        <span className="text-ink-900 font-medium">
                          {formatMoney(rate.cents, rate.currency)}
                          {rate.cents !== rate.rateCents && <span className="text-ink-500 font-light"> all-in · {formatMoney(rate.rateCents, rate.currency)} + taxes</span>}
                        </span>
                        <span className="text-ink-500 block max-w-56 truncate font-light">
                          {rate.sameRoom ? "" : `${rate.room} · `}
                          {rate.from}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {periodsAllowed && (
                <button
                  type="button"
                  onClick={() => {
                    if (!periodsMode) setPeriods(wholeStay(checkInInput, checkOutInput, buyPrice));
                    setPeriodsMode(!periodsMode);
                  }}
                  className="text-brand-700 mt-1.5 text-xs font-medium hover:underline"
                >
                  {periodsMode ? "One rate for the whole stay" : "Different rates for different dates"}
                </button>
              )}
              <FieldProblem message={fieldErrors.buyPrice} />
              {lossBox}
            </div>
          )}

          {shows("sellPrice") && (
            <div id="panel-field-sellPrice">
              {periodsMode ? (
                <div>
                  <span className="text-ink-700 mb-1.5 block text-[13px] font-medium">Client pays, per night, by period</span>
                  <RatePeriods periods={periods} onChange={setPeriods} currency={sellCurrency} onCurrencyChange={setSellCurrency} eventId={eventId} />
                </div>
              ) : (
                <Field
                  label={needsSellPrice.includes(action) && !alreadySold ? "Client pays, per night — required" : "Client pays, per night"}
                  hint={
                    needsSellPrice.includes(action)
                      ? alreadySold
                        ? "Left empty, each night keeps the price it has."
                        : "The agreed price. Left empty, it is only accepted where every night already has this client's price."
                      : undefined
                  }
                >
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      step="0.01"
                      min={0}
                      value={sellPrice}
                      onChange={(e) => setSellPrice(e.target.value)}
                      placeholder={sameClient && !start.sellPrice.same ? `Varies: ${start.sellPrice.values.map((v) => v || "none").join(" · ")}` : undefined}
                      title={sameClient ? varies(start.sellPrice) : undefined}
                    />
                    <Select
                      value={sellCurrency}
                      onChange={(e) => setSellCurrency(e.target.value)}
                      className="w-24"
                    >
                      {CURRENCIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </Select>
                  </div>
                </Field>
              )}
              {!periodsMode && (offered.data?.length ?? 0) > 0 && (
                <div className="mt-2">
                  <span className="text-ink-500 block text-xs font-light">Offered to this client — click one to use it:</span>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {offered.data!.map((rate) => (
                      <button
                        key={`${rate.cents}|${rate.currency}|${rate.room}|${rate.from}`}
                        type="button"
                        onClick={() => {
                          setSellPrice((rate.cents / 100).toFixed(2));
                          setSellCurrency(rate.currency);
                        }}
                        title={`${rate.room} — ${rate.from}`}
                        className={`rounded-lg border px-2 py-1 text-left text-xs hover:border-brand-400 hover:bg-brand-50 ${
                          rate.sameRoom ? "border-brand-200 bg-white" : "border-ink-200 border-dashed bg-white"
                        }`}
                      >
                        <span className="text-ink-900 font-medium">{formatMoney(rate.cents, rate.currency)}</span>
                        <span className="text-ink-500 block max-w-56 truncate font-light">
                          {rate.sameRoom ? "" : `${rate.room} · `}
                          {rate.from}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {periodsAllowed && (
                <button
                  type="button"
                  onClick={() => {
                    if (!periodsMode) setPeriods(wholeStay(checkInInput, checkOutInput, sellPrice));
                    setPeriodsMode(!periodsMode);
                  }}
                  className="text-brand-700 mt-1.5 text-xs font-medium hover:underline"
                >
                  {periodsMode ? "One rate for the whole stay" : "Different rates for different dates"}
                </button>
              )}
              <FieldProblem message={fieldErrors.sellPrice} />
              {lossBox}
            </div>
          )}

          {shows("acquisitionOwner") && (
            <div id="panel-field-acquisitionOwner">
              <Field label="Accommodation Manager">
                <Select
                  value={acquisitionOwnerId}
                  onChange={(e) => setAcquisitionOwnerId(e.target.value)}
                >
                  <option value="">Nobody yet</option>
                  {(people.data ?? []).map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name ?? person.email}
                    </option>
                  ))}
                </Select>
              </Field>
              <FieldProblem message={fieldErrors.acquisitionOwner} />
            </div>
          )}

          {shows("salesOwner") && (
            <div id="panel-field-salesOwner">
              <Field label="Sales Manager">
                <Select
                  value={salesOwnerId}
                  onChange={(e) => setSalesOwnerId(e.target.value)}
                >
                  <option value="">Nobody yet</option>
                  {(people.data ?? []).map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name ?? person.email}
                    </option>
                  ))}
                </Select>
              </Field>
              <FieldProblem message={fieldErrors.salesOwner} />
            </div>
          )}

          {shows("acquisitionNotes") && (
            <Field label="Supplier notes">
              <Textarea
                rows={2}
                value={acquisitionNotes}
                onChange={(e) => setAcquisitionNotes(e.target.value)}
                placeholder={varies(start.acquisitionNotes)}
              />
            </Field>
          )}

          {shows("salesNotes") && (
            <Field label="Client notes">
              <Textarea
                rows={2}
                value={salesNotes}
                onChange={(e) => setSalesNotes(e.target.value)}
                placeholder={sameClient ? varies(start.salesNotes) : undefined}
              />
            </Field>
          )}

          <Field
            label="Why"
            hint="Kept on the record for good. Who changed what, and why."
          >
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Dana confirmed on the phone"
            />
          </Field>
        </div>

        <div ref={footer} className="mt-4 flex items-center gap-3">
          <Button
            type="button"
            disabled={!slotIds.length || (!several && !validRange) || apply.isPending || applyingSeveral}
            onClick={() => void submit()}
          >
            {apply.isPending || applyingSeveral ? "Applying…" : amending ? "Save changes" : actionLabels[action]}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>

        {error && (
          <div className="mt-4 whitespace-pre-line">
            <FormError message={error} />
          </div>
        )}
        {result && (
          <p className="mt-4 rounded-lg bg-[#12b878]/10 px-3 py-2 text-[13px] text-[#0d8f5d]">
            {result}
          </p>
        )}
      </div>
    </>
  );
}

/**
 * What is recorded on the selected nights right now (doc §5.4): the status on
 * each side, and every detail — prices, references, dates, managers, notes —
 * as the one value they share, or as varying where they differ.
 */
function Recorded({ cells, partly = false }: { cells: SelectedCell[]; partly?: boolean }) {
  const line = (label: string, read: (cell: SelectedCell) => string | null) => {
    const values = [...new Set(cells.map(read))];
    const known = values.filter((value): value is string => Boolean(value));
    if (known.length === 0) return null;
    const text =
      values.length === 1
        ? known[0]!
        : known.length === 1
          ? `${known[0]} on some nights, nothing on others`
          : `varies — ${known.slice(0, 4).join(" · ")}${known.length > 4 ? ` · ${known.length - 4} more` : ""}`;
    return (
      <div key={label} className="flex gap-2">
        <dt className="text-ink-500 w-32 shrink-0">{label}</dt>
        <dd className="text-ink-900 min-w-0 break-words whitespace-pre-line">{text}</dd>
      </div>
    );
  };
  const money = (cents: number | null, currency: string | null) =>
    cents !== null && currency ? formatMoney(cents, currency) : null;
  const day = (value: Date | null) => (value ? formatDay(value) : null);
  return (
    <div className="border-ink-200/60 mb-4 space-y-3 rounded-lg border p-3 text-xs font-light">
      <p className="text-ink-500 text-[10px] font-medium tracking-wider uppercase">Recorded now</p>
      {partly && <p className="text-ink-500 -mt-2">For the nights highlighted on the sheet within these dates — the others are not shown here.</p>}
      <dl className="space-y-1">
        <div className="flex gap-2">
          <dt className="text-ink-500 w-32 shrink-0">Supplier side</dt>
          <dd className="text-ink-900">{tally(cells.map((cell) => cell.acquisitionState), acquisitionLabels)}</dd>
        </div>
        {line("Buy price", (cell) => money(cell.buyPriceCents, cell.buyCurrency))}
        {line("Option deadline", (cell) => day(cell.optionExpiry))}
        {line("Supplier ref.", (cell) => cell.supplierRef)}
        {line("Supplier contract", (cell) => cell.acquisitionContract)}
        {line("Accommodation Mgr", (cell) => cell.acquisitionOwner)}
        {line("Supplier notes", (cell) => cell.acquisitionNotes)}
      </dl>
      <dl className="border-ink-200/60 space-y-1 border-t pt-3">
        <div className="flex gap-2">
          <dt className="text-ink-500 w-32 shrink-0">Client side</dt>
          <dd className="text-ink-900">{tally(cells.map((cell) => cell.salesState), salesLabels)}</dd>
        </div>
        {line("Client", (cell) => cell.clientName)}
        {line("Sell price", (cell) => money(cell.sellPriceCents, cell.sellCurrency))}
        {line("Deadline", (cell) => day(cell.blockExpiry))}
        {/* Only where it was recorded before there was one deadline (2026-10-01). */}
        {line("Payment due", (cell) => day(cell.dueDate))}
        {line("Client ref.", (cell) => cell.clientRef)}
        {line("Client contract", (cell) => cell.salesContract)}
        {line("Sales Manager", (cell) => cell.salesOwner)}
        {line("Client notes", (cell) => cell.salesNotes)}
      </dl>
      {(() => {
        // Already priced below cost: said here as on the sheet (the owner 2026-12-09).
        const losing = cells.filter((cell) => cell.salesState !== "NONE" && cell.salesState !== "CANCELLED" && belowCost(cell));
        if (!losing.length) return null;
        return (
          <p className="rounded-md bg-[#fdeef2] px-2.5 py-2 text-[#a3244a]">
            ⚠️ {belowCost(losing[0]!)}
            {cells.length > 1 ? ` (${losing.length} of ${cells.length} nights)` : ""}.
          </p>
        );
      })()}
    </div>
  );
}

/** The fields a problem can be pointed at, top to bottom as they appear. */
const panelFields = [
  "client",
  "acquisitionContract",
  "salesContract",
  "optionExpiry",
  "blockExpiry",
  "buyPrice",
  "sellPrice",
  "acquisitionOwner",
  "salesOwner",
] as const;
type PanelField = (typeof panelFields)[number];

/** Which field the server's refusal is about, when it is about one. */
function fieldOfMessage(message: string): PanelField | null {
  if (/supplier contract/i.test(message)) return "acquisitionContract";
  if (/client contract/i.test(message)) return "salesContract";
  if (/price we pay/i.test(message)) return "buyPrice";
  if (/price the client pays/i.test(message)) return "sellPrice";
  if (/which client/i.test(message)) return "client";
  if (/option deadline|option needs a date/i.test(message)) return "optionExpiry";
  if (/deadline/i.test(message) && !/payment/i.test(message)) return "blockExpiry";
  if (/option needs a date|option's new date/i.test(message)) return "optionExpiry";
  if (/takes over with the supplier/i.test(message)) return "acquisitionOwner";
  if (/takes over with the client/i.test(message)) return "salesOwner";
  return null;
}

/** A problem with one field, said right under it. */
function FieldProblem({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-[#c03654]">
      <span className="mt-px inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-[#c03654] text-[9px] font-bold text-white">
        !
      </span>
      {message}
    </p>
  );
}

/** The action that records each status, for opening the panel on what the nights already are. */
const statusAction: {
  acquisition: Partial<Record<AcquisitionState, InventoryAction>>;
  sales: Partial<Record<SalesState, InventoryAction>>;
} = {
  acquisition: { IN_PROGRESS: "START_NEGOTIATION", OPTION: "TAKE_OPTION", BOUGHT: "BUY", RELEASED: "RELEASE" },
  sales: { BLOCKED: "BLOCK", SOLD: "SELL", CANCELLED: "CANCEL_SALE" },
};

/**
 * The contract nights are bought or sold under (doc §7.1): this hotel's or
 * this client's, for this event — or a new one, added right here with its
 * name, total and PDF link. Its payment and cancellation terms follow on its
 * own page; until then it is flagged.
 */
function ContractPicker({
  party,
  eventId,
  propertyId,
  clientId,
  value,
  onChange,
  required,
  varies,
}: {
  party: "SUPPLIER" | "CLIENT";
  eventId: string;
  propertyId?: string | null;
  clientId?: string | null;
  value: string;
  onChange: (id: string) => void;
  required: boolean;
  varies: boolean;
}) {
  const utils = api.useUtils();
  const contracts = api.finance.contracts.useQuery({ eventId, party });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [total, setTotal] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [link, setLink] = useState("");
  const create = api.finance.createContract.useMutation({
    onSuccess: (contract) => {
      void utils.finance.invalidate();
      onChange(contract.id);
      setAdding(false);
      setName("");
      setTotal("");
      setLink("");
    },
  });
  const owner = party === "SUPPLIER" ? propertyId : clientId;
  const options = (contracts.data ?? []).filter((contract) =>
    // A supplier contract may cover several of one provider's properties (doc §7.1).
    party === "SUPPLIER" ? contract.propertyId === owner || contract.alsoCovers.some((property) => property.id === owner) : contract.clientId === owner,
  );
  const label = party === "SUPPLIER" ? "Supplier contract" : "Client contract";
  const chosen = options.find((contract) => contract.id === value);
  // The hotel's one supplier contract is chosen for you (the team, 2026-12-17: one agreement for
  // two properties, rooms at the second bought with none) — once, so "None" can still be picked.
  const suggested = useRef(false);
  const only = party === "SUPPLIER" && options.length === 1 ? options[0]!.id : null;
  useEffect(() => {
    if (suggested.current || !only || value || varies) return;
    suggested.current = true;
    onChange(only);
  }, [only, value, varies, onChange]);

  if (!owner) {
    return (
      <Field label={label}>
        <p className="text-ink-500 text-xs font-light">
          {party === "SUPPLIER" ? "Select rooms of one hotel to choose its contract." : "Choose the client first."}
        </p>
      </Field>
    );
  }
  return (
    <Field
      label={required ? `${label} — required` : label}
      hint={
        chosen && chosen.missing.length
          ? `This contract is still missing ${chosen.missing.join(", ")}.`
          : varies
            ? "These nights are under different contracts — leave it to keep each night's own."
            : suggested.current && value === only
              ? "Chosen for you — the only supplier contract for this hotel."
              : undefined
      }
    >
      {adding ? (
        <div className="border-ink-200/60 space-y-2 rounded-lg border p-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Contract name, like Group Sales Agreement" autoFocus />
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <Input value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" placeholder="Total of the contract" aria-label="Total" />
            </div>
            <Select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-24" aria-label="Currency">
              {CURRENCIES.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </Select>
          </div>
          <FileField value={link} onChange={setLink} label="Signed PDF" placeholder="…or paste a link to the signed PDF (can come later)" />
          {create.error && <FormError message={create.error.message} />}
          <div className="flex gap-2">
            <Button
              type="button"
              disabled={!name.trim() || create.isPending}
              onClick={() => {
                const cents = total.trim() ? Math.round(Number(total.replace(/[’'\s,]/g, "")) * 100) : null;
                create.mutate({
                  party,
                  eventId,
                  ...(party === "SUPPLIER" ? { propertyId: owner } : { clientId: owner }),
                  name,
                  totalCents: cents !== null && Number.isFinite(cents) ? cents : null,
                  currency,
                  documentUrl: link,
                });
              }}
            >
              {create.isPending ? "Adding…" : "Add contract"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
          <p className="text-ink-500 text-xs font-light">Its payment and cancellation terms are added on the contract's page.</p>
        </div>
      ) : (
        <Select
          value={value}
          onChange={(e) => (e.target.value === "__new__" ? setAdding(true) : onChange(e.target.value))}
        >
          <option value="">{varies ? "Varies — keep each night's own" : options.length ? (required ? "Choose…" : "None") : "None yet"}</option>
          {options.map((contract) => (
            <option key={contract.id} value={contract.id}>
              {contract.name}
              {contract.missing.length ? " — terms missing" : ""}
            </option>
          ))}
          <option value="__new__">+ New contract…</option>
        </Select>
      )}
    </Field>
  );
}

/**
 * The hotel changed the room (the owner, 2026-11-27: "we sold them 201–204,
 * the hotel changed it to 202–205"): this room's booking on these nights —
 * bought or not, held or sold, prices, contracts, guests — moved to another
 * room at the same property that is free on all of them. Nothing is overwritten.
 */
function MoveRoom({ eventId, slotId, checkIn, checkOut, onMoved }: { eventId: string; slotId: string; checkIn: string; checkOut: string; onMoved: () => void }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const targets = api.roomMove.targets.useQuery({ eventId, slotId, checkIn, checkOut }, { enabled: open });
  const move = api.roomMove.move.useMutation({ onSuccess: onMoved });
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-brand-700 mb-3 text-[13px] font-medium hover:underline">
        Move this booking to another room…
      </button>
    );
  }
  const rooms = targets.data?.rooms ?? [];
  return (
    <div className="bg-brand-50/60 mb-4 rounded-lg px-3 py-3 text-[13px]">
      <p className="text-ink-900 font-medium">Move {targets.data?.from.name ?? "this room"}&rsquo;s booking to another room</p>
      <p className="text-ink-500 mt-0.5 text-xs font-light">
        Everything on these nights goes with it — bought or not, the client, prices, contracts and the rooming list&rsquo;s guests. Only a room free on every
        one of these nights can take it.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Move to" className="min-w-0 flex-1 py-1.5 text-[13px]">
          <option value="">{targets.isLoading ? "Loading…" : "Choose the room…"}</option>
          {rooms.map((room) => (
            <option key={room.id} value={room.id} disabled={!room.free}>
              {room.name}
              {room.free ? "" : ` — not free (${room.usedNights} ${room.usedNights === 1 ? "night" : "nights"} taken)`}
            </option>
          ))}
        </Select>
        <Button type="button" disabled={!to || move.isPending} onClick={() => move.mutate({ eventId, fromSlotId: slotId, toSlotId: to, checkIn, checkOut })}>
          {move.isPending ? "Moving…" : "Move"}
        </Button>
        <button type="button" onClick={() => setOpen(false)} className="text-ink-500 text-xs hover:underline">
          Cancel
        </button>
      </div>
      {move.error && <p className="mt-1.5 text-xs text-[#c03654]">{move.error.message}</p>}
      {move.data && <p className="mt-1.5 text-xs text-[#0a7a47]">✓ {move.data.summary}</p>}
    </div>
  );
}
