"use client";

import Link from "next/link";
import { keepPreviousData } from "@tanstack/react-query";
import type { AcquisitionState } from "generated/prisma";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Combobox } from "~/app/_components/combobox";
import { Input } from "~/app/_components/form";
import { InventorySidePanel, type SelectedCell } from "~/app/_components/inventory-side-panel";
import { EmptyState, SectionHeading, SeverityBadge } from "~/app/_components/ui";
import { addDays, dayKey, nightsBetween, parseDay } from "~/lib/dates";
import { periodColour, periodOfNight } from "~/lib/event-periods";
import { formatDay, formatMoney } from "~/lib/format";
import { acquisitionLabels, salesLabels } from "~/lib/inventory";
import { severityHints, severityLabels, type Cause, type Severity } from "~/lib/position";
import { blockKind, buildBlocks, continuesStay, type Block, type BlockKind } from "~/lib/stock-blocks";
import { useRemembered } from "~/lib/remembered";
import { readinessLabels, type Readiness } from "~/lib/inspections";
import { unitWords, type RoomKind } from "~/lib/room-kind";
import { api, type RouterOutputs } from "~/trpc/react";
import { RememberFilters } from "~/app/_components/remember-filters";

/** A drag-select anchor/end, addressed by position rather than id, so the
 * rectangle between two points is a simple index range. */
type CellRef = { rowIndex: number; dateIndex: number };

/**
 * The Inventory tab's primary view (doc §4, the "Duvet" rework): supplier /
 * room category / room down the rows, dates across the columns, one cell per
 * room-night. Replaces the old stock-sheet list. Editing happens by
 * highlighting cells here, which opens `InventorySidePanel` on the resulting
 * rectangle — the same `{ slotIds, checkIn, checkOut }` shape
 * `inventory.applyChange` already takes.
 */
export function InventoryGrid({
  eventId,
  defaultCheckIn,
  defaultCheckOut,
  onChanged,
  focus: opened,
}: {
  eventId: string;
  defaultCheckIn: string;
  defaultCheckOut: string;
  onChanged: () => void;
  /** Opened from elsewhere (an acquire task, 2026-11-12) on one hotel, one client and a few nights. */
  focus?: { propertyId?: string; clientId?: string; categoryIds?: string[]; checkIn?: string; checkOut?: string };
}) {
  // Kept as set until reset, per event (the team, 2026-11-12); a link (an acquire task) sets them.
  const [propertyId, setPropertyId] = useRemembered(`sheet:${eventId}:property`, "", opened?.propertyId);
  const [clientId, setClientId] = useRemembered(`sheet:${eventId}:client`, "", opened?.clientId);
  // Every room of every property on the list is on the sheet (doc §3.6); with
  // up to a hundred properties, the ones with nothing on them are hidden
  // until asked for — or until one property is chosen to work on.
  const [showEmpty, setShowEmpty] = useRemembered(`sheet:${eventId}:empty`, false);
  // The check-in/check-out window is remembered per event, in this browser,
  // so coming back to the tab does not snap it back to the event's dates.
  // Read after mount — storage only exists in the browser — and the sheet
  // waits for it, rather than loading the event's dates first and then the
  // remembered ones.
  const [checkIn, setCheckIn] = useState(defaultCheckIn);
  const [checkOut, setCheckOut] = useState(defaultCheckOut);
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const saved = opened?.checkIn && opened.checkOut ? { checkIn: opened.checkIn, checkOut: opened.checkOut } : readWindow(eventId);
    if (saved) {
      setCheckIn(saved.checkIn);
      setCheckOut(saved.checkOut);
    }
    setRestored(true);
  }, [eventId]);
  useEffect(() => {
    if (restored) writeWindow(eventId, checkIn, checkOut, defaultCheckIn, defaultCheckOut);
  }, [restored, eventId, checkIn, checkOut, defaultCheckIn, defaultCheckOut]);
  const isEventWindow = checkIn === defaultCheckIn && checkOut === defaultCheckOut;

  // What is in the two date boxes, which becomes the window only once it is a
  // real date and has stopped changing for a moment. The browser's calendar
  // changes the date with every month arrow; applying each of those at once
  // reloaded the sheet under the open calendar and closed it, so a day in
  // another month could never be clicked (Ami's review, 2026-10-01).
  const [checkInBox, setCheckInBox] = useState(checkIn);
  const [checkOutBox, setCheckOutBox] = useState(checkOut);
  useEffect(() => setCheckInBox(checkIn), [checkIn]);
  useEffect(() => setCheckOutBox(checkOut), [checkOut]);
  useEffect(() => {
    // A year still being typed ("0002") is not a date yet.
    const real = (value: string) => /^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parseDay(value).getTime());
    if (!real(checkInBox) || !real(checkOutBox) || checkOutBox <= checkInBox) return;
    if (checkInBox === checkIn && checkOutBox === checkOut) return;
    const timer = setTimeout(() => {
      setCheckIn(checkInBox);
      setCheckOut(checkOutBox);
    }, 500);
    return () => clearTimeout(timer);
  }, [checkInBox, checkOutBox, checkIn, checkOut]);

  const [expandedProperties, setExpandedProperties] = useState<Set<string>>(new Set(opened?.propertyId ? [opened.propertyId] : []));
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set(opened?.categoryIds ?? []));

  const [anchor, setAnchor] = useState<CellRef | null>(null);
  const [focus, setFocus] = useState<CellRef | null>(null);
  const [dragging, setDragging] = useState(false);
  const [committed, setCommitted] = useState<{ anchor: CellRef; focus: CellRef } | null>(null);
  /** Stays kept with ⌘/Ctrl while picking another, as in Excel (the owner, 2026-12-09). */
  const [extra, setExtra] = useState<{ anchor: CellRef; focus: CellRef }[]>([]);
  // Which drawn stay each night belongs to, for the click below (set once the blocks are worked out).
  const blockAtRef = useRef<(number | null)[][]>([]);
  /**
   * Picking with ⌘ held down (Ami, 2026-12-10: "select cells while I keep pressing command and not
   * click every time"): after a ⌘-click, every stay the pointer passes over joins the selection —
   * a room's whole stay, or the one night where there is none — until ⌘ is let go. Only after a
   * ⌘-click, so ⌘ held to zoom selects nothing.
   */
  const sweeping = useRef(false);
  useEffect(() => {
    const stop = (e: KeyboardEvent | FocusEvent) => {
      if (!("key" in e) || e.key === "Meta" || e.key === "Control") sweeping.current = false;
    };
    window.addEventListener("keyup", stop);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keyup", stop);
      window.removeEventListener("blur", stop);
    };
  }, []);
  /** The whole stay at a night — to its check-out day — or just that night. */
  const stayAt = (rowIndex: number, dateIndex: number) => {
    const row = blockAtRef.current[rowIndex];
    const id = row?.[dateIndex];
    if (!row || id == null) return { anchor: { rowIndex, dateIndex }, focus: { rowIndex, dateIndex } };
    let from = dateIndex;
    let to = dateIndex;
    while (from > 0 && row[from - 1] === id) from--;
    while (to + 1 < row.length && row[to + 1] === id) to++;
    return { anchor: { rowIndex, dateIndex: from }, focus: { rowIndex, dateIndex: to + 1 } };
  };
  /** Every room of a hotel or a room type, for the dates shown — a buyout in two clicks (Ami, 2026-10-26). */
  const [bulk, setBulk] = useState<{ slotIds: string[] } | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  // The latest drag state, for the window listeners below.
  const drag = useRef({ anchor, focus });
  drag.current = { anchor, focus };

  // While dragging, the selection keeps going when the pointer leaves the
  // grid: near or past an edge the grid scrolls that way, faster the further
  // out the pointer is, and the selection follows to whichever cell is now
  // under it. Letting go anywhere on the page finishes the selection.
  //
  // "Edge" means the edge you can see. The grid is as tall as the window, so
  // when the page is not scrolled right down to it, its own bottom sits below
  // the screen where the pointer cannot reach — dragging to the bottom of the
  // screen then scrolls the page until the grid is in view, and only then
  // the grid itself. The same going up.
  useEffect(() => {
    if (!dragging) return;
    let frame = 0;

    const cellUnderPointer = () => {
      const box = scroller.current;
      const at = pointer.current;
      if (!box || !at) return;
      const area = visibleCellArea(box);
      // Clamp into the visible cells, so a pointer over the pinned date row or
      // room column — or off the grid, or off the screen — still lands on one.
      const x = Math.min(Math.max(at.x, area.left + 2), area.right - 2);
      const y = Math.min(Math.max(at.y, area.top + 2), area.bottom - 2);
      const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>("td[data-row]");
      if (!cell) return;
      const rowIndex = Number(cell.dataset.row);
      const dateIndex = Number(cell.dataset.date);
      const current = drag.current.focus;
      if (current?.rowIndex !== rowIndex || current?.dateIndex !== dateIndex) {
        setFocus({ rowIndex, dateIndex });
      }
    };

    const step = () => {
      const box = scroller.current;
      const at = pointer.current;
      if (box && at) {
        const area = visibleCellArea(box);
        const speed = (overshoot: number) => Math.min(40, Math.max(0, overshoot) / 2 + 4);
        const edge = 32;
        let dx = 0;
        let dy = 0;
        if (at.x > area.right - edge) dx = speed(at.x - (area.right - edge));
        else if (at.x < area.left + edge) dx = -speed(area.left + edge - at.x);
        if (at.y > area.bottom - edge) dy = speed(at.y - (area.bottom - edge));
        else if (at.y < area.top + edge) dy = -speed(area.top + edge - at.y);
        if (dy) {
          // While that edge of the grid is off screen, the page scrolls just
          // far enough to bring it on — never past it, so the grid is not
          // carried away — and after that the grid scrolls.
          if (dy > 0 && area.overBottom > 0) window.scrollBy(0, Math.min(dy, area.overBottom));
          else if (dy < 0 && area.overTop > 0) window.scrollBy(0, Math.max(dy, -area.overTop));
          else box.scrollBy(0, dy);
        }
        if (dx) box.scrollBy(dx, 0);
        if (dx || dy) cellUnderPointer();
      }
      frame = requestAnimationFrame(step);
    };

    const onMove = (e: MouseEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
      cellUnderPointer();
    };
    const onUp = (e: MouseEvent) => {
      const { anchor: start, focus: end } = drag.current;
      // One click on a stay takes that room's whole stay — changing a few of its nights is rare
      // (the owner, 2026-12-09); a double click takes just the night clicked, as before.
      const clicked = start && end && start.rowIndex === end.rowIndex && start.dateIndex === end.dateIndex;
      const row = clicked ? blockAtRef.current[start.rowIndex] : undefined;
      const id = row?.[start!.dateIndex];
      if (clicked && e.detail < 2 && row && id != null) {
        // To the check-out day, the column after its last night.
        setCommitted(stayAt(start.rowIndex, start.dateIndex));
      } else if (start && end) setCommitted({ anchor: start, focus: end });
      // A ⌘-click: keep ⌘ held and pass over others to add them.
      sweeping.current = e.metaKey || e.ctrlKey;
      setDragging(false);
      pointer.current = null;
    };

    // Scrolling by wheel or trackpad mid-drag moves the cells under a still
    // pointer; the selection follows those too.
    const box = scroller.current;
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("scroll", cellUnderPointer, { passive: true });
    box?.addEventListener("scroll", cellUnderPointer, { passive: true });
    frame = requestAnimationFrame(step);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("scroll", cellUnderPointer);
      box?.removeEventListener("scroll", cellUnderPointer);
      cancelAnimationFrame(frame);
    };
  }, [dragging]);

  const grid = api.inventory.grid.useQuery({
    eventId,
    propertyId: propertyId || undefined,
    clientId: clientId || undefined,
    checkIn: parseDay(checkIn),
    checkOut: parseDay(checkOut),
    // The last sheet stays on screen while the next one loads, so nothing —
    // an open calendar least of all — disappears from under the pointer.
  }, { enabled: restored, placeholderData: keepPreviousData });
  // Rooms dragged into a new order within their room type, and renumbered to match (the owner, 2026-12-08).
  const gridUtils = api.useUtils();
  const [movingRoom, setMovingRoom] = useState<{ categoryId: string; slotId: string } | null>(null);
  const [roomDropAt, setRoomDropAt] = useState<string | null>(null);
  const reorderRooms = api.inventory.reorderRooms.useMutation({
    onSettled: () => void gridUtils.inventory.grid.invalidate(),
  });
  const dropRoom = (categoryId: string, slots: { id: string }[], targetId: string) => {
    const moving = movingRoom;
    setMovingRoom(null);
    setRoomDropAt(null);
    if (!moving || moving.categoryId !== categoryId || moving.slotId === targetId) return;
    const ids = slots.map((slot) => slot.id);
    const from = ids.indexOf(moving.slotId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    // Dropped on a room, it takes that room's place: before it going up, after it going down.
    ids.splice(to, 0, moving.slotId);
    reorderRooms.mutate({ categoryId, slotIds: ids });
  };
  // Only the clients on this sheet (the owner, 2026-11-18), not every client on file.
  const clients = api.inventory.clientsOnSheet.useQuery({ eventId, keep: clientId || undefined });
  // What is available over the window in view (doc §5.4): whole rooms held
  // by us and not sold on every night of it. Only a sale takes a room — a
  // block is a hold that may lapse, so a blocked room still counts here. This
  // is §5.3's optimistic figure; the Position tab leads with the conservative
  // one. Deliberately not narrowed by the client filter: what is free is free
  // whichever client is asking.
  const available = api.reporting.availability.useQuery(
    {
      eventId,
      propertyId: propertyId || undefined,
      checkIn: parseDay(checkIn),
      checkOut: parseDay(checkOut),
    },
    { enabled: restored, placeholderData: keepPreviousData },
  );

  const toggleSet = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    id: string,
  ) =>
    setter((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /*
   * The sheet runs on as it is scrolled (the owner, 2026-11-11: "would be
   * best if we could just scroll"). It opens wide enough for every night with
   * anything on it, and reaching either edge adds two more weeks there — the
   * dates stay pinned along the top, and the From/Until boxes follow.
   */
  const extent = api.inventory.extent.useQuery({ eventId });
  const widened = useRef(false);
  useEffect(() => {
    if (!restored || widened.current || !extent.data) return;
    widened.current = true;
    const { first, last } = extent.data;
    if (first) {
      const from = dayKey(addDays(first, -3));
      if (from < checkIn) setCheckIn(from);
    }
    if (last) {
      const to = dayKey(addDays(last, 4));
      if (to > checkOut) setCheckOut(to);
    }
  }, [restored, extent.data, checkIn, checkOut]);
  // Zoom (the owner, 2026-12-07: "the ability to zoom out on the inventory… hold CMD and scroll"):
  // the whole sheet drawn smaller or larger, kept in this browser. ⌘ or Ctrl + scroll, a trackpad
  // pinch, or the − / + buttons; the date under the pointer stays put.
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const kept = Number(window.localStorage.getItem(ZOOM_KEY));
    if (kept >= MIN_ZOOM && kept <= MAX_ZOOM) setZoom(kept);
  }, []);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const zoomTo = (next: number, anchorX?: number) => {
    const box = scroller.current;
    const from = zoomRef.current;
    const to = Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next)) * 100) / 100;
    if (to === from) return;
    // Keep what is under the pointer (or the middle) where it is.
    const x = anchorX ?? (box ? box.clientWidth / 2 : 0);
    const left = box ? ((box.scrollLeft + x) * to) / from - x : 0;
    const top = box ? (box.scrollTop * to) / from : 0;
    zoomRef.current = to;
    setZoom(to);
    window.localStorage.setItem(ZOOM_KEY, String(to));
    requestAnimationFrame(() => {
      if (!box) return;
      box.scrollLeft = Math.max(0, left);
      box.scrollTop = Math.max(0, top);
    });
  };
  const zoomToRef = useRef(zoomTo);
  zoomToRef.current = zoomTo;
  const hasSheet = Boolean(grid.data);
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    // Not React's onWheel: that one cannot stop the browser zooming the whole page.
    const onWheel = (event: WheelEvent) => {
      if (!event.metaKey && !event.ctrlKey) return;
      event.preventDefault();
      const rect = box.getBoundingClientRect();
      zoomToRef.current(zoomRef.current * Math.exp(-event.deltaY * 0.004), event.clientX - rect.left);
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [hasSheet]);
  const growing = useRef<"left" | "right" | null>(null);
  const columnWidth = useRef(36);
  const firstShown = useRef<string | null>(null);
  const STEP = 14;
  const lastLeft = useRef(0);
  const onSheetScroll = () => {
    const box = scroller.current;
    if (!box) return;
    // Only a sideways scroll grows the sheet — scrolling down the rooms never does.
    const moved = box.scrollLeft - lastLeft.current;
    lastLeft.current = box.scrollLeft;
    if (moved === 0 || growing.current || grid.isFetching) return;
    if (moved > 0 && box.scrollLeft + box.clientWidth > box.scrollWidth - 120) {
      growing.current = "right";
      setCheckOut(dayKey(addDays(parseDay(checkOut), STEP)));
    } else if (moved < 0 && box.scrollLeft < 40) {
      const cell = box.querySelector<HTMLElement>("thead th:nth-child(2)");
      if (cell) columnWidth.current = cell.getBoundingClientRect().width;
      growing.current = "left";
      setCheckIn(dayKey(addDays(parseDay(checkIn), -STEP)));
    }
  };
  // At either end there is nothing left to scroll, so no scroll happens: a sideways swipe there grows the sheet too.
  const onSheetWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const box = scroller.current;
    if (event.metaKey || event.ctrlKey) return; // Zooming, not scrolling.
    const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0;
    if (!box || sideways === 0 || growing.current || grid.isFetching) return;
    if (sideways < 0 && box.scrollLeft <= 0) {
      const cell = box.querySelector<HTMLElement>("thead th:nth-child(2)");
      if (cell) columnWidth.current = cell.getBoundingClientRect().width;
      growing.current = "left";
      setCheckIn(dayKey(addDays(parseDay(checkIn), -STEP)));
    } else if (sideways > 0 && box.scrollLeft + box.clientWidth >= box.scrollWidth - 1) {
      growing.current = "right";
      setCheckOut(dayKey(addDays(parseDay(checkOut), STEP)));
    }
  };

  // Zoomed out, the sheet may no longer fill the box: add days on the right until it does, as
  // scrolling to the end would (2026-12-07).
  useEffect(() => {
    const box = scroller.current;
    if (!box || zoom >= 1 || growing.current || grid.isFetching || !grid.data) return;
    if (box.scrollWidth > box.clientWidth + 1) return;
    if (nightsBetween(parseDay(checkIn), parseDay(checkOut)) > 730) return;
    growing.current = "right";
    setCheckOut(dayKey(addDays(parseDay(checkOut), STEP)));
  }, [zoom, grid.data, grid.isFetching, checkIn, checkOut]);

  // Days added on the left push the sheet right: keep what was in view where it was.
  const firstDate = grid.data?.dates[0] ? dayKey(grid.data.dates[0]) : null;
  useLayoutEffect(() => {
    const box = scroller.current;
    const before = firstShown.current;
    firstShown.current = firstDate;
    if (!firstDate) return;
    if (box && before && firstDate < before) {
      const added = Math.round((parseDay(before).getTime() - parseDay(firstDate).getTime()) / 86_400_000);
      box.scrollLeft += added * columnWidth.current;
      lastLeft.current = box.scrollLeft;
    }
    growing.current = null;
  }, [firstDate, grid.data?.dates.length]);

  /*
   * Open on the first night with anything on it (the owner, 2026-11-18: FDFA's
   * addendum, sold for July, looked missing because the sheet opened in
   * January). On first showing, and whenever the property or client filter
   * changes, the sheet scrolls sideways to bring that night into view; after
   * that it stays where the person scrolls it.
   */
  const placedFor = useRef<string | null>(null);
  useEffect(() => {
    const box = scroller.current;
    if (!box || !grid.data || grid.isFetching) return;
    const key = `${propertyId}|${clientId}`;
    if (placedFor.current === key) return;
    // A night with something on it: a client, someone asking, or anything started with the hotel.
    const nights = Object.entries(grid.data.cells)
      .filter(([, cell]) => cell.clientName || cell.requestedBy.length > 0 || (cell.acquisitionState !== "NONE" && cell.acquisitionState !== "RELEASED"))
      .map(([cellKey]) => cellKey.split("|")[1]!);
    if (!nights.length) return;
    placedFor.current = key;
    const first = nights.reduce((earliest, night) => (night < earliest ? night : earliest));
    const index = grid.data.dates.findIndex((date) => dayKey(date) === first);
    const cell = box.querySelector<HTMLElement>("thead th:nth-child(2)");
    const width = cell?.getBoundingClientRect().width ?? columnWidth.current;
    box.scrollLeft = Math.max(0, (index - 2) * width);
    lastLeft.current = box.scrollLeft;
  }, [grid.data, grid.isFetching, propertyId, clientId]);

  // The event's named periods (doc §3.10): a band over the dates, and a chip to jump to each.
  const periods = (api.event.periods.useQuery({ eventId }).data ?? []).map((period, index) => ({ ...period, colour: periodColour(index) }));

  const allProperties = grid.data?.properties ?? [];
  const dates = grid.data?.dates ?? [];
  // One more column than there are nights: the window's check-out day. It is
  // not a night — nothing is drawn in it but CO marks — but it lets a
  // selection end on it, since the last highlighted day is the check-out.
  const columns = useMemo(
    () => (dates.length ? [...dates, addDays(dates[dates.length - 1]!, 1)] : []),
    [dates],
  );
  const cells = grid.data?.cells ?? {};

  // Issues are counted per block, not per night (§5.4): one client at one
  // hotel with the same problem over the same stay is one thing to look at.
  // So the blocks are worked out over every room, open or not.
  const everyRow = useMemo(
    () =>
      allProperties.flatMap((property) =>
        property.categories.flatMap((category) =>
          category.slots.map((slot) => ({ slotId: slot.id, propertyId: property.id, categoryId: category.id })),
        ),
      ),
    [allProperties],
  );
  const everyBlock = useMemo(
    () =>
      buildBlocks(
        everyRow.length,
        dates.length,
        (row, date) => {
          const cell = cells[`${everyRow[row]!.slotId}|${dayKey(dates[date]!)}`];
          if (!cell || !blockKind(cell.position)) return null;
          return {
            sales: cell.position.sales,
            acquisition: cell.position.acquisition,
            clientName: cell.clientName,
            requestedBy: cell.requestedBy.map((r) => r.name),
            severity: cell.position.severity,
          };
        },
        (row) => everyRow[row]!.categoryId,
      ).blocks,
    [everyRow, dates, cells],
  );
  const issues = useMemo(() => {
    const byLevel = new Map<Severity, { keys: Set<string>; slots: Set<string> }>();
    for (const block of everyBlock) {
      if (block.severity === 0) continue;
      const level = byLevel.get(block.severity) ?? { keys: new Set<string>(), slots: new Set<string>() };
      const property = everyRow[block.rows[0]!]!.propertyId;
      // The same client, state and hotel is one issue, even across room types.
      level.keys.add([property, block.kind, block.client ?? "", block.acquisition].join("|"));
      for (const row of block.rows) level.slots.add(everyRow[row]!.slotId);
      byLevel.set(block.severity, level);
    }
    return byLevel;
  }, [everyBlock, everyRow]);

  // Clicking a "Look out for" count shows only the rooms with that issue.
  const [issueFilter, setIssueFilter] = useState<Severity | null>(null);
  const emptyRooms = useMemo(
    () => allProperties.reduce((sum, property) => sum + property.categories.reduce((n, category) => n + category.slots.filter((slot) => slot.empty).length, 0), 0),
    [allProperties],
  );
  const shownProperties = useMemo(() => {
    if (showEmpty || propertyId) return allProperties;
    return allProperties
      .map((property) => ({
        ...property,
        categories: property.categories
          .map((category) => ({ ...category, slots: category.slots.filter((slot) => !slot.empty) }))
          .filter((category) => category.slots.length > 0),
      }))
      // Hidden by default: a hotel with nothing on its rooms, or no rooms yet — Show empty brings them back (doc §3.6).
      .filter((property) => property.categories.length > 0);
  }, [allProperties, showEmpty, propertyId]);
  // Hotels with nothing to show unless asked: all rooms empty, or no room categories yet.
  const emptyHotels = useMemo(
    () => allProperties.filter((property) => property.categories.every((category) => category.slots.every((slot) => slot.empty))).length,
    [allProperties],
  );
  // Room types hidden too (Ami, 2026-10-25): all their rooms empty, in a hotel that still shows.
  const emptyCategories = useMemo(
    () =>
      allProperties
        .filter((property) => !property.categories.every((category) => category.slots.every((slot) => slot.empty)))
        .reduce((sum, property) => sum + property.categories.filter((category) => category.slots.every((slot) => slot.empty)).length, 0),
    [allProperties],
  );
  // Every room of each room type and hotel, empty ones included — what Select all takes.
  const slotsOfCategory = useMemo(
    () => new Map(allProperties.flatMap((property) => property.categories.map((category) => [category.id, category.slots.map((slot) => slot.id)] as const))),
    [allProperties],
  );
  // A hotel's rooms — its parking spaces are not rooms (doc §3.9), so "Select all rooms" leaves them out.
  const slotsOfProperty = useMemo(
    () => new Map(allProperties.map((property) => [property.id, property.categories.filter((category) => category.kind === "ROOM").flatMap((category) => category.slots.map((slot) => slot.id))] as const)),
    [allProperties],
  );
  // Which hotel and room type each room is — so the side panel can say what is selected, not only how many (Ami, 2026-11-09).
  const roomTypeOfSlot = useMemo(
    () =>
      new Map(
        allProperties.flatMap((property) =>
          property.categories.flatMap((category) => category.slots.map((slot) => [slot.id, { hotel: property.name, roomType: category.name }] as const)),
        ),
      ),
    [allProperties],
  );
  const selectAll = (slotIds: string[]) => {
    setCommitted(null);
    setAnchor(null);
    setFocus(null);
    setBulk({ slotIds });
  };
  // All of a property's rooms, before the empty ones are hidden — to say what its line holds.
  const roomsOf = useMemo(
    () => new Map(allProperties.map((property) => [property.id, property.categories.reduce((sum, category) => sum + (category.kind !== "ROOM" ? 0 : category.slots.length), 0)])),
    [allProperties],
  );
  const properties = useMemo(() => {
    const wanted = issueFilter ? issues.get(issueFilter)?.slots : null;
    // Hotels with rooms on the sheet first, then those whose rooms are all empty, then those with no rooms yet — by name within each.
    const rank = (property: (typeof shownProperties)[number]) =>
      property.categories.some((category) => category.slots.some((slot) => !slot.empty)) ? 0 : (roomsOf.get(property.id) ?? 0) > 0 ? 1 : 2;
    if (!wanted) return [...shownProperties].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    return shownProperties
      .map((property) => ({
        ...property,
        categories: property.categories
          .map((category) => ({ ...category, slots: category.slots.filter((slot) => wanted.has(slot.id)) }))
          .filter((category) => category.slots.length > 0),
      }))
      .filter((property) => property.categories.length > 0);
  }, [shownProperties, issueFilter, issues, roomsOf]);
  // ...and opens them, since the point is to see them.
  useEffect(() => {
    if (!issueFilter) return;
    setExpandedProperties((open) => new Set([...open, ...properties.map((property) => property.id)]));
    setExpandedCategories(
      (open) => new Set([...open, ...properties.flatMap((property) => property.categories.map((c) => c.id))]),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the filter is chosen
  }, [issueFilter]);
  // A filter for an issue that no longer exists — fixed, or out of the dates — lapses.
  useEffect(() => {
    if (issueFilter && !issues.has(issueFilter)) setIssueFilter(null);
  }, [issueFilter, issues]);

  // The flat, visible row order the drag-select rectangle is measured
  // against — only rooms belonging to an expanded hotel and category.
  const visibleRows = useMemo(() => {
    const rows: { slotId: string; slotNumber: number; categoryId: string; categorySize: number }[] = [];
    for (const property of properties) {
      if (!expandedProperties.has(property.id)) continue;
      for (const category of property.categories) {
        if (!expandedCategories.has(category.id)) continue;
        for (const slot of category.slots) {
          rows.push({
            slotId: slot.id,
            slotNumber: slot.slotNumber,
            categoryId: category.id,
            categorySize: category.slots.length,
          });
        }
      }
    }
    return rows;
  }, [properties, expandedProperties, expandedCategories]);

  const rowIndexBySlot = useMemo(() => {
    const map = new Map<string, number>();
    visibleRows.forEach((row, index) => map.set(row.slotId, index));
    return map;
  }, [visibleRows]);

  // Neighbouring nights that say the same thing, drawn as one block (§5.4).
  const { blocks, blockAt } = useMemo(
    () =>
      buildBlocks(
        visibleRows.length,
        dates.length,
        (row, date) => {
          const cell = cells[`${visibleRows[row]!.slotId}|${dayKey(dates[date]!)}`];
          if (!cell) return null;
          // Nobody holds it and neither do we: nothing to say, so it stays
          // blank rather than being drawn as a block.
          if (!blockKind(cell.position)) return null;
          return {
            sales: cell.position.sales,
            acquisition: cell.position.acquisition,
            clientName: cell.clientName,
            requestedBy: cell.requestedBy.map((r) => r.name),
            severity: cell.position.severity,
          };
        },
        (row) => visibleRows[row]!.categoryId,
      ),
    [visibleRows, dates, cells],
  );

  // The guests from the rooming lists (doc §6.9, the owner 2026-11-26): their names written on
  // the room, from the first night of their stay shown, across the nights they are there.
  const guestStarts = useMemo(() => {
    const starts = new Map<string, { names: string[]; span: number; arrival: string | null; stay: NonNullable<typeof grid.data>["guests"][number] }>();
    const keys = dates.map((date) => dayKey(date));
    for (const stay of grid.data?.guests ?? []) {
      let from = keys.findIndex((key) => key >= stay.checkIn);
      if (from < 0) continue;
      if (keys[from]! >= stay.checkOut) continue;
      const until = keys.findIndex((key) => key >= stay.checkOut);
      const span = (until < 0 ? keys.length : until) - from;
      if (span <= 0) continue;
      from = Math.max(0, from);
      starts.set(`${stay.slotId}|${keys[from]}`, { names: stay.names, span, arrival: stay.arrival, stay });
    }
    return starts;
  }, [grid.data?.guests, dates]);
  const namedSlots = useMemo(() => new Set((grid.data?.guests ?? []).map((stay) => stay.slotId)), [grid.data?.guests]);

  // "CO" goes in the cell after a client's last night — the check-out day,
  // which is not a night and would otherwise be blank — unless another
  // client's stay already starts there. The stay's bar runs half way into
  // that cell: the guest leaves during the day, not the night before.
  // Our own unsold stock is marked the same way where it ends — the day we hand
  // the room back to the hotel — so it reads like a sold stay (the team,
  // 2026-12-15: "confusing not to have CO mark on the stock bar to keep the same
  // visual as sold"), unless anything at all starts there.
  const checkOutMarks = useMemo(() => {
    const marks = new Map<string, number>();
    for (const block of blocks) {
      const ownStock = block.kind === "OUR_STOCK";
      if (!hasClient(block.kind) && !ownStock) continue;
      for (const run of block.runs) {
        const day = run.to + 1;
        if (day > dates.length) continue;
        if (day === dates.length) {
          // The window's check-out day: what happens there is the night just
          // after the window. A stay carrying on, or another client's, gets no CO.
          const next = grid.data?.edges.after[visibleRows[run.row]!.slotId];
          if (next && (continuesStay(block, next) || hasClient(blockKind(next)) || (ownStock && blockKind(next) !== null))) continue;
        } else {
          const there = blockAt[run.row]?.[day];
          if (there != null && (ownStock || hasClient(blocks[there]!.kind))) continue;
        }
        marks.set(`${run.row}|${day}`, block.id);
      }
    }
    return marks;
  }, [blocks, blockAt, dates.length, grid.data, visibleRows]);

  // Whether a block's stay really carries on past the window, from the night
  // either side of it — so "CI 10 Jul" is only said when it is true.
  // Where it does, the real check-in and check-out are read from beyond the window (the owner,
  // 2026-12-16: "Check-in and check-out dates info don't make sense"): "CI 17 Jun", not "before 24 Jun".
  // "before" and "after" stay only for a stay running more than a year past the window.
  const continues = useMemo(
    () =>
      blocks.map((block) => {
        let before = false;
        let after = false;
        const checkIns: Date[] = [];
        const checkOuts: Date[] = [];
        for (const run of block.runs) {
          const slotId = visibleRows[run.row]!.slotId;
          const earlier = grid.data?.edges.before[slotId];
          const later = grid.data?.edges.after[slotId];
          if (run.from === 0 && continuesStay(block, earlier)) {
            if (earlier?.stayFrom) checkIns.push(new Date(`${earlier.stayFrom}T00:00:00Z`));
            else (before = true), checkIns.push(dates[run.from]!);
          } else checkIns.push(dates[run.from]!);
          if (run.to === dates.length - 1 && continuesStay(block, later)) {
            if (later?.stayUntil) checkOuts.push(new Date(`${later.stayUntil}T00:00:00Z`));
            else (after = true), checkOuts.push(addDays(dates[run.to]!, 1));
          } else checkOuts.push(addDays(dates[run.to]!, 1));
        }
        return { before, after, checkIns, checkOuts };
      }),
    [blocks, grid.data, visibleRows, dates],
  );

  const [hovered, setHovered] = useState<{
    block: number;
    x: number;
    y: number;
    /** Set when the pointer is on the block's check-out day rather than one of its nights. */
    checkOutDay?: Date;
    /** The guests' stay in the room pointed at — its room's own details are shown, not the booking's. */
    stay?: GuestStay;
    rowIndex?: number;
  } | null>(null);


  blockAtRef.current = blockAt;

  const rectangle = (a: CellRef, b: CellRef) => {
    const rowFrom = Math.min(a.rowIndex, b.rowIndex);
    const rowTo = Math.max(a.rowIndex, b.rowIndex);
    const dateFrom = Math.min(a.dateIndex, b.dateIndex);
    const dateTo = Math.max(a.dateIndex, b.dateIndex);
    return { rowFrom, rowTo, dateFrom, dateTo };
  };

  /** Whether this column is the check-out day of the current selection. */
  // The rectangle being drawn or kept, and any kept with ⌘/Ctrl before it.
  const rectangles = () => {
    const ref = dragging ? focus : committed?.focus;
    const start = dragging ? anchor : committed?.anchor;
    return [...extra, ...(ref && start ? [{ anchor: start, focus: ref }] : [])].map((one) => rectangle(one.anchor, one.focus));
  };

  const isSelectionCheckOut = (dateIndex: number) =>
    rectangles().some(({ dateFrom, dateTo }) => dateTo > dateFrom && dateIndex === dateTo);

  const inRectangle = (rowIndex: number, dateIndex: number) =>
    rectangles().some(
      ({ rowFrom, rowTo, dateFrom, dateTo }) => rowIndex >= rowFrom && rowIndex <= rowTo && dateIndex >= dateFrom && dateIndex <= dateTo,
    );

  // What a highlighted run of days means (§5.4): the first is the check-in and
  // the last the check-out, which is not a night. A single day on its own is
  // that one night — a stay cannot check in and out on the same day — and the
  // check-out column alone is no stay at all.
  const stayOf = (dateFrom: number, dateTo: number) => {
    if (dateFrom >= dates.length) return null;
    const checkIn = columns[dateFrom];
    const checkOut = dateTo > dateFrom ? columns[dateTo] : addDays(columns[dateFrom]!, 1);
    if (!checkIn || !checkOut) return null;
    return { checkIn, checkOut, nights: Math.max(1, dateTo - dateFrom) };
  };

  // Live feedback while dragging, so a rep never has to count rows by eye —
  // committed selections get their own count in the side panel.
  const liveCount = useMemo(() => {
    if (!dragging || !anchor || !focus) return null;
    const { rowFrom, rowTo, dateFrom, dateTo } = rectangle(anchor, focus);
    const rooms = rowTo - rowFrom + 1;
    const stay = stayOf(dateFrom, dateTo);
    if (!stay) return null;
    return { rooms, ...stay };
  }, [dragging, anchor, focus, columns]);

  const selection = useMemo(() => {
    if (bulk && dates.length) return { slotIds: bulk.slotIds, checkIn: dates[0]!, checkOut: addDays(dates[dates.length - 1]!, 1), parts: [] };
    if (!committed) return null;
    // Each rectangle a stay on its dates; rooms on the same dates are one stay of several rooms.
    const parts: { slotIds: string[]; checkIn: Date; checkOut: Date }[] = [];
    for (const one of [...extra, committed]) {
      const { rowFrom, rowTo, dateFrom, dateTo } = rectangle(one.anchor, one.focus);
      const slotIds = visibleRows.slice(rowFrom, rowTo + 1).map((row) => row.slotId);
      const stay = stayOf(dateFrom, dateTo);
      if (!slotIds.length || !stay) continue;
      const same = parts.find((part) => part.checkIn.getTime() === stay.checkIn.getTime() && part.checkOut.getTime() === stay.checkOut.getTime());
      if (same) same.slotIds = [...new Set([...same.slotIds, ...slotIds])];
      else parts.push({ slotIds, checkIn: stay.checkIn, checkOut: stay.checkOut });
    }
    if (!parts.length) return null;
    const slotIds = [...new Set(parts.flatMap((part) => part.slotIds))];
    // A room picked twice on overlapping dates would be changed twice: the later pick wins.
    return { slotIds, checkIn: parts[0]!.checkIn, checkOut: parts[0]!.checkOut, parts: parts.length > 1 ? parts : [] };
  }, [bulk, dates, committed, extra, visibleRows, columns]);

  const selectedCells: SelectedCell[] = useMemo(() => {
    if (!selection) return [];
    const found = new Map<string, SelectedCell>();
    for (const part of selection.parts.length ? selection.parts : [selection]) {
      for (const date of dates) {
        if (date < part.checkIn || date >= part.checkOut) continue;
        for (const slotId of part.slotIds) {
          const key = `${slotId}|${dayKey(date)}`;
          const cell = cells[key];
          if (cell) found.set(key, { key, ...cell });
        }
      }
    }
    return [...found.values()];
  }, [selection, dates, cells]);

  const clearSelection = () => {
    setBulk(null);
    setExtra([]);
    setCommitted(null);
    setAnchor(null);
    setFocus(null);
  };

  if (!restored || grid.isLoading) return null;

  // Per room type: rooms with at least half their nights in view free (§5.4).
  const freeByCategory = new Map(
    (available.data ?? []).map((row) => [row.categoryId, row.mostlyFree]),
  );
  // Rooms only: a free parking space is not a room to offer (doc §3.9).
  const freeInProperty = (property: (typeof properties)[number]) =>
    property.categories.reduce((sum, category) => sum + (category.kind !== "ROOM" ? 0 : (freeByCategory.get(category.id) ?? 0)), 0);

  // A room type where nobody holds anything in view — no client, and nothing
  // secured from the supplier — is drawn blank (§5.4), so it says why rather
  // than looking broken.
  const nothingSecured = new Set(
    properties.flatMap((property) =>
      property.categories
        .filter((category) =>
          category.slots.every((slot) =>
            dates.every((date) => {
              const cell = cells[`${slot.id}|${dayKey(date)}`];
              // Being negotiated is not secured yet.
              const kind = cell ? blockKind(cell.position) : null;
              return !kind || kind === "IN_PROGRESS";
            }),
          ),
        )
        .map((category) => category.id),
    ),
  );
  // A client asking for rooms keeps them on the sheet though nothing is drawn — a request holds
  // nothing (§4.3) — so the line says who is asking (the team, 2026-12-15: "should be empty??").
  const askedFor = (slots: { id: string }[]) => {
    const names = new Set<string>();
    for (const slot of slots) for (const date of dates) for (const who of cells[`${slot.id}|${dayKey(date)}`]?.requestedBy ?? []) names.add(who.name);
    return [...names];
  };
  const blankWords = (slots: { id: string }[], short: boolean) => {
    const names = askedFor(slots);
    if (!names.length) return short ? "Nothing secured for these dates" : "Nothing secured from the supplier, and no client, for these dates.";
    const who = names.length > 2 ? `${names.slice(0, 2).join(", ")} +${names.length - 2}` : names.join(" and ");
    return `Requested by ${who} — nothing secured from the hotel yet`;
  };

  // Of those, the ones with nothing drawn at all — not even rooms being
  // negotiated — get the line across their first row; one with a block would
  // have the line written over it.
  const nothingDrawn = new Set(
    [...nothingSecured].filter((id) =>
      properties
        .flatMap((property) => property.categories)
        .find((category) => category.id === id)!
        .slots.every((slot) => dates.every((date) => !cells[`${slot.id}|${dayKey(date)}`] || !blockKind(cells[`${slot.id}|${dayKey(date)}`]!.position))),
    ),
  );

  return (
    <div>
      <SectionHeading
        title="Stock sheet"
        hint="One cell per room per night. Drag across rooms and dates to select, then edit or remove them in the panel."
      />

      {Object.values(cells).length === 0 ? null : (() => {
        const levels = ([4, 3, 2, 1] as const).filter((level) => issues.has(level));
        return levels.length === 0 ? (
          <p className="text-ink-500 mb-4 text-[13px] font-light">
            Nothing to look out for in this window — every cell is clear.
          </p>
        ) : (
          <>
          {(issues.has(4) || issues.has(3)) && (() => {
            // Critical and urgent are said loudly, above everything else.
            const critical = issues.get(4)?.keys.size ?? 0;
            const urgent = issues.get(3)?.keys.size ?? 0;
            const worst = critical ? 4 : 3;
            return (
              <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border-2 border-[#c03654] bg-[#fde8ec] px-4 py-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#c03654] text-sm font-bold text-white" aria-hidden="true">
                  !
                </span>
                <p className="min-w-0 flex-1 text-[13px] text-[#8e1f36]">
                  <span className="font-semibold">
                    {critical + urgent} room-night{critical + urgent === 1 ? " needs" : "s need"} attention now
                  </span>
                  {" — "}
                  {[critical ? `${critical} critical` : null, urgent ? `${urgent} urgent` : null].filter(Boolean).join(", ")}.
                  <span className="block text-xs font-light">Outlined in red on the sheet. Point at one to see why.</span>
                </p>
                <button
                  type="button"
                  onClick={() => setIssueFilter(issueFilter === worst ? null : worst)}
                  className="rounded-full bg-[#c03654] px-4 py-1.5 text-[13px] font-medium text-white hover:bg-[#a52b46]"
                >
                  {issueFilter === worst ? "Show everything" : "Show only those"}
                </button>
              </div>
            );
          })()}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="text-ink-500 text-[13px] font-light">Look out for:</span>
            {levels.map((level) => {
              const count = issues.get(level)!.keys.size;
              const active = issueFilter === level;
              return (
                <button
                  key={level}
                  type="button"
                  aria-pressed={active}
                  title={`${severityHints[level]} — ${active ? "click to show everything again" : `click to show only these`}`}
                  onClick={() => setIssueFilter(active ? null : level)}
                  className={`rounded-full transition-shadow ${
                    active ? "ring-ink-900 ring-2 ring-offset-2" : "hover:ring-ink-200 hover:ring-2 hover:ring-offset-1"
                  } ${issueFilter && !active ? "opacity-50" : ""}`}
                >
                  <SeverityBadge severity={level}>
                    {count} {severityLabels[level].toLowerCase()}
                  </SeverityBadge>
                </button>
              );
            })}
            {issueFilter && (
              <button
                type="button"
                onClick={() => setIssueFilter(null)}
                className="text-brand-700 ml-1 text-[13px] font-light hover:underline"
              >
                Show everything
              </button>
            )}
          </div>
          </>
        );
      })()}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Combobox
          className="w-52"
          value={propertyId}
          onChange={setPropertyId}
          placeholder="Every property"
          options={allProperties.map((property) => ({
            id: property.id,
            label: property.name,
          }))}
        />

        <Combobox
          className="w-52"
          value={clientId}
          onChange={setClientId}
          placeholder={clients.data && clients.data.length === 0 ? "No clients on the sheet yet" : "Every client"}
          options={(clients.data ?? []).map((client) => ({
            id: client.id,
            label: client.name,
            detail: client.shortName,
          }))}
        />

        {!propertyId && (emptyRooms > 0 || emptyHotels > 0 || emptyCategories > 0 || showEmpty) && (
          <button
            type="button"
            onClick={() => setShowEmpty(!showEmpty)}
            aria-pressed={showEmpty}
            title="Rooms with nothing on them in these dates — no supplier or client side, and nobody asking — room types whose rooms are all empty, and hotels on the list with no rooms yet"
            className={`rounded-full px-4 py-2 text-[13px] font-light transition-colors ${
              showEmpty ? "bg-brand-700 text-white" : "border-ink-200 text-ink-500 hover:border-brand-400 border bg-white"
            }`}
          >
            {showEmpty
              ? "Hide the empty ones"
              : emptyHotels || emptyCategories
                ? `Show empty (${[
                    emptyHotels ? `${emptyHotels} ${emptyHotels === 1 ? "hotel" : "hotels"}` : null,
                    emptyCategories ? `${emptyCategories} ${emptyCategories === 1 ? "room type" : "room types"}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")})`
                : "Show empty rooms"}
          </button>
        )}

        {(propertyId || clientId || showEmpty) && (
          <button
            type="button"
            onClick={() => {
              setPropertyId("");
              setClientId("");
              setShowEmpty(false);
            }}
            className="text-brand-700 text-[13px] font-light hover:underline"
          >
            Reset filters
          </button>
        )}
        <RememberFilters page="sheet" />

        <div className="ml-auto flex items-center gap-2">
          <div className="border-ink-200 mr-2 flex items-center rounded-full border bg-white text-[13px] print:hidden" title="Zoom — or hold ⌘ (Ctrl on Windows) and scroll over the sheet">
            <button type="button" onClick={() => zoomTo(zoom - 0.1)} disabled={zoom <= MIN_ZOOM} className="text-ink-700 hover:text-brand-700 px-3 py-1.5 disabled:opacity-30" aria-label="Zoom out">
              −
            </button>
            <button type="button" onClick={() => zoomTo(1)} className="text-ink-700 hover:text-brand-700 w-12 py-1.5 text-center font-light tabular-nums" aria-label="Back to 100%">
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" onClick={() => zoomTo(zoom + 0.1)} disabled={zoom >= MAX_ZOOM} className="text-ink-700 hover:text-brand-700 px-3 py-1.5 disabled:opacity-30" aria-label="Zoom in">
              +
            </button>
          </div>
          {!isEventWindow && (
            <button
              type="button"
              onClick={() => {
                setCheckIn(defaultCheckIn);
                setCheckOut(defaultCheckOut);
              }}
              className="text-brand-700 mr-1 text-[13px] font-light hover:underline"
            >
              Back to event dates
            </button>
          )}
          <div className="w-40">
            <Input
              type="date"
              value={checkInBox}
              onChange={(e) => setCheckInBox(e.target.value)}
              aria-label="From"
            />
          </div>
          <span className="text-ink-400">–</span>
          <div className="w-40">
            <Input
              type="date"
              value={checkOutBox}
              onChange={(e) => setCheckOutBox(e.target.value)}
              aria-label="Until"
            />
          </div>
        </div>
      </div>

      {periods.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-ink-500 font-light">Periods:</span>
          {periods.map((period) => {
            const shown = checkIn === period.from && checkOut === period.to;
            return (
              <button
                key={period.id}
                type="button"
                onClick={() => {
                  setCheckIn(period.from);
                  setCheckOut(period.to);
                }}
                aria-pressed={shown}
                title={`Show ${period.name}: ${formatDay(parseDay(period.from))} – check-out ${formatDay(parseDay(period.to))}`}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 transition-colors ${shown ? "border-ink-900 bg-ink-50 font-medium" : "border-ink-200 hover:border-ink-400 bg-white font-light"}`}
              >
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: period.colour }} />
                {period.name}
                <span className="text-ink-500 text-xs">
                  {formatDay(parseDay(period.from))} – {formatDay(parseDay(period.to))}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {properties.length > 0 && <Legend />}

      {properties.length === 0 ? (
        allProperties.length === 0 ? (
          <EmptyState
            title="No rooms yet"
            description="Rooms appear here as soon as a property on the Properties tab has room categories with a number of rooms."
          />
        ) : !showEmpty && !propertyId && !clientId && !issueFilter ? (
          <EmptyState
            title="Nothing on any room in these dates yet"
            description={`All ${emptyRooms} rooms are empty. Show the empty rooms, or choose a property, to start recording what is bought, blocked and sold.`}
          />
        ) : (
          <EmptyState
            title="Nothing matches"
            description="Nothing in this event's inventory matches the current filters and date window."
          />
        )
      ) : (
        // Scrolls both ways inside a box no taller than the window, so the
        // date row can stay pinned along its top and the room column down
        // its left, however far the sheet is scrolled.
        <div
          onMouseLeave={() => setHovered(null)}
          ref={scroller}
          onScroll={onSheetScroll}
          onWheel={onSheetWheel}
          className="border-ink-200/60 max-h-[calc(100vh-7rem)] overflow-auto overscroll-contain rounded-xl border bg-white"
        >
          {/* Zoomed as a whole: sizes shrink or grow, the box stays full width. */}
          <div style={zoom === 1 ? undefined : { zoom }}>
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-30 w-56 min-w-56 border-b border-r shadow-[inset_0_-1px_0_var(--color-ink-200)] border-ink-200/60 bg-white px-3 py-2 font-medium text-ink-500">
                  Hotel / room type / room
                </th>
                {columns.map((date, index) => {
                  const period = index < dates.length ? periodOfNight(periods, dayKey(date)) : undefined;
                  return (
                  <th
                    key={dayKey(date)}
                    title={index === dates.length ? "Check-out day only — the nights shown end the day before" : period ? `${period.name} night` : undefined}
                    className={`border-ink-200/60 sticky top-0 z-20 min-w-9 border-b bg-white shadow-[inset_0_-1px_0_var(--color-ink-200)] px-1 py-2 text-center font-medium ${
                      index === dates.length ? "text-ink-500/50" : "text-ink-500"
                    }`}
                  >
                    {period && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: period.colour }} />}
                    {date.getUTCDate()}
                    <span className="block text-[10px] font-light">
                      {date.toLocaleString("en-CH", { month: "short", timeZone: "UTC" })}
                    </span>
                  </th>
                  );
                })}
                {/* Takes up any spare width, so a short window neither
                    stretches the room column nor leaves the rows short. */}
                <th aria-hidden="true" className="sticky top-0 z-20 w-full border-b border-ink-200/60 bg-white shadow-[inset_0_-1px_0_var(--color-ink-200)]" />
              </tr>
            </thead>
            <tbody>
              {properties.map((property) => {
                const propertyOpen = expandedProperties.has(property.id);
                return (
                  <Fragment key={property.id}>
                    <tr className="bg-ink-50/60">
                      <td
                        colSpan={columns.length + 2}
                        className="border-b border-ink-200/60 bg-ink-50/60 px-0 py-2"
                      >
                        {/* The cell spans every date, so it is its content that stays at the left edge while the dates scroll (2026-11-11). */}
                        <div className="sticky left-0 z-10 w-fit px-3">
                        <button
                          type="button"
                          onClick={() => {
                            // Opening a hotel opens every room type in it (the owner 2026-11-30); each can still be folded.
                            if (!propertyOpen) setExpandedCategories((open) => new Set([...open, ...property.categories.map((category) => category.id)]));
                            toggleSet(setExpandedProperties, property.id);
                          }}
                          className="text-ink-900 flex items-center gap-1.5 font-medium"
                        >
                          <Chevron open={propertyOpen} />
                          {property.name}
                          {property.stars ? ` · ${property.stars}★` : ""}
                          {available.data && property.categories.length > 0 && <AvailableTag count={freeInProperty(property)} />}
                          {property.categories.length > 0 && property.categories.every((category) => nothingSecured.has(category.id)) && (
                            <span className="text-ink-500 ml-2 text-[11px] font-light">
                              {blankWords(
                                property.categories.flatMap((category) => category.slots),
                                true,
                              )}
                            </span>
                          )}
                        </button>
                        {(slotsOfProperty.get(property.id)?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            onClick={() => selectAll(slotsOfProperty.get(property.id)!)}
                            title="Every room of this hotel for the dates shown — to take an option, buy, block or sell them all at once"
                            className="text-brand-700 ml-4 text-[11px] font-light hover:underline print:hidden"
                          >
                            Select all {slotsOfProperty.get(property.id)!.length} rooms
                          </button>
                        )}
                        {property.categories.length === 0 &&
                          ((roomsOf.get(property.id) ?? 0) === 0 ? (
                            <span className="text-ink-500 ml-6 block text-[11px] font-light">
                              No room categories yet —{" "}
                              <Link href={`/properties/${property.id}#rooms`} className="text-brand-700 hover:underline">
                                add them on its page
                              </Link>
                            </span>
                          ) : (
                            <span className="text-ink-500 ml-6 block text-[11px] font-light">
                              {roomsOf.get(property.id)} rooms, nothing on them in these dates —{" "}
                              <button type="button" onClick={() => setShowEmpty(true)} className="text-brand-700 hover:underline">
                                show the empty rooms
                              </button>
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>

                    {propertyOpen &&
                      property.categories.map((category) => {
                        const categoryOpen = expandedCategories.has(category.id);
                        return (
                          <Fragment key={category.id}>
                            <tr>
                              <td
                                colSpan={columns.length + 2}
                                className="border-b border-ink-200/60 bg-white px-0 py-1.5"
                              >
                                <span className="sticky left-0 z-10 flex w-fit flex-wrap items-center gap-x-4 gap-y-1 pr-3 pl-6">
                                <button
                                  type="button"
                                  onClick={() => toggleSet(setExpandedCategories, category.id)}
                                  className="text-ink-700 flex items-center gap-1.5 text-[12px] font-medium"
                                >
                                  <Chevron open={categoryOpen} />
                                  {category.name}
                                  <span className="text-ink-500 font-light">
                                    {available.data
                                      ? ` · ${roomsAvailable(freeByCategory.get(category.id) ?? 0, category.kind)}`
                                      : ` · ${category.slots.length} ${unitWords(category.kind)[1]}`}
                                    {nothingSecured.has(category.id) && " · nothing secured"}
                                  </span>
                                </button>
                                <span className="text-ink-500 text-[11px] font-light">
                                  {(slotsOfCategory.get(category.id) ?? category.slots).length} {category.kind === "PARKING" ? "parking spaces" : unitWords(category.kind)[1]}
                                </span>
                                {(slotsOfCategory.get(category.id)?.length ?? 0) > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => selectAll(slotsOfCategory.get(category.id)!)}
                                    title="Every room of this type for the dates shown"
                                    className="text-brand-700 text-[11px] font-light hover:underline print:hidden"
                                  >
                                    Select all
                                  </button>
                                )}
                                <RoomCount categoryId={category.id} count={(slotsOfCategory.get(category.id) ?? category.slots).length} />
                                </span>
                              </td>
                            </tr>

                            {categoryOpen &&
                              category.slots.map((slot) => {
                                const rowIndex = rowIndexBySlot.get(slot.id) ?? -1;
                                return (
                                  <tr key={slot.id}>
                                    <td
                                      draggable
                                      onDragStart={(e) => {
                                        e.dataTransfer.effectAllowed = "move";
                                        e.dataTransfer.setData("text/plain", slot.id);
                                        setMovingRoom({ categoryId: category.id, slotId: slot.id });
                                      }}
                                      onDragEnd={() => {
                                        setMovingRoom(null);
                                        setRoomDropAt(null);
                                      }}
                                      onDragOver={(e) => {
                                        if (movingRoom?.categoryId !== category.id) return;
                                        e.preventDefault();
                                        e.dataTransfer.dropEffect = "move";
                                        if (roomDropAt !== slot.id) setRoomDropAt(slot.id);
                                      }}
                                      onDrop={(e) => {
                                        e.preventDefault();
                                        dropRoom(category.id, category.slots, slot.id);
                                      }}
                                      title="Drag onto another room to renumber: this room takes that number, and the rooms between move up or down one"
                                      className={`group/room border-ink-200/60 sticky left-0 z-10 cursor-grab border-b px-3 py-1 pl-10 font-medium text-ink-700 active:cursor-grabbing ${
                                        movingRoom?.slotId === slot.id
                                          ? "bg-brand-50 opacity-60"
                                          : roomDropAt === slot.id && movingRoom?.categoryId === category.id
                                            ? category.slots.findIndex((other) => other.id === movingRoom.slotId) < category.slots.indexOf(slot)
                                              ? "bg-brand-100 shadow-[inset_0_-2px_0_0_var(--color-brand-500)]"
                                              : "bg-brand-100 shadow-[inset_0_2px_0_0_var(--color-brand-500)]"
                                            : "bg-white"
                                      }`}
                                    >
                                      <span
                                        aria-hidden
                                        className="text-ink-300 group-hover/room:text-ink-500 absolute top-1/2 left-4 -translate-y-1/2 text-[11px] leading-none tracking-[-2px] print:hidden"
                                      >
                                        ⋮⋮
                                      </span>
                                      {/* The building's number when known — "202" — our slot number beside it (2026-11-27). */}
                                      {slot.unitNumber ? (
                                        <span title={`Room ${slot.slotNumber} of this type`}>
                                          {slot.unitNumber}
                                          <span className="text-ink-500 ml-1 text-[11px] font-light">#{slot.slotNumber}</span>
                                        </span>
                                      ) : (
                                        <>#{slot.slotNumber}</>
                                      )}
                                    </td>
                                    {columns.map((date, dateIndex) => {
                                      const key = `${slot.id}|${dayKey(date)}`;
                                      const cell = cells[key];
                                      const selected = rowIndex >= 0 && inRectangle(rowIndex, dateIndex);
                                      const blockId = rowIndex >= 0 ? blockAt[rowIndex]?.[dateIndex] : null;
                                      const block = blockId != null ? blocks[blockId] : undefined;
                                      const same = (r: number, d: number) =>
                                        blockId != null && blockAt[r]?.[d] === blockId;
                                      // A night joins what is above or below it when that is
                                      // the same block — or the same stay's check-out half-cell,
                                      // where rooms in one stay leave on different days.
                                      const joins = (r: number, d: number) =>
                                        same(r, d) || (blockId != null && checkOutMarks.get(`${r}|${d}`) === blockId);
                                      const edge = {
                                        top: !joins(rowIndex - 1, dateIndex),
                                        bottom: !joins(rowIndex + 1, dateIndex),
                                        left: !same(rowIndex, dateIndex - 1),
                                        // Open on the right when the stay runs on into its
                                        // check-out half-cell.
                                        right:
                                          !same(rowIndex, dateIndex + 1) &&
                                          checkOutMarks.get(`${rowIndex}|${dateIndex + 1}`) !== blockId,
                                      };
                                      const checkOutOf = checkOutMarks.get(`${rowIndex}|${dateIndex}`);
                                      const checkOut = checkOutOf != null ? blocks[checkOutOf] : undefined;
                                      const coJoins = (r: number) =>
                                        checkOutMarks.get(`${r}|${dateIndex}`) === checkOutOf ||
                                        blockAt[r]?.[dateIndex] === checkOutOf;
                                      const coEdge = checkOut && {
                                        top: !coJoins(rowIndex - 1),
                                        bottom: !coJoins(rowIndex + 1),
                                        // Joined to the same stay above or below, it runs to the
                                        // edge of the cell like the rest of that stay does, so the
                                        // shape steps cleanly instead of leaving a notch.
                                        flush: coJoins(rowIndex - 1) || coJoins(rowIndex + 1),
                                      };
                                      const isLabel =
                                        block && block.labelRow === rowIndex && block.labelDate === dateIndex;
                                      const explainBlank =
                                        dateIndex === 0 &&
                                        slot.id === category.slots[0]?.id &&
                                        nothingDrawn.has(category.id);
                                      return (
                                        <td
                                          key={key}
                                          data-row={rowIndex >= 0 ? rowIndex : undefined}
                                          data-date={dateIndex}
                                          onMouseDown={(e) => {
                                            if (rowIndex < 0 || e.button !== 0) return;
                                            e.preventDefault();
                                            pointer.current = { x: e.clientX, y: e.clientY };
                                            setHovered(null);
                                            setDragging(true);
                                            setBulk(null);
                                            // ⌘/Ctrl keeps what is picked and adds to it, as in Excel.
                                            const adding = e.metaKey || e.ctrlKey;
                                            const kept = committed;
                                            setExtra((before) => (adding && kept ? [...before, kept] : adding ? before : []));
                                            setAnchor({ rowIndex, dateIndex });
                                            setFocus({ rowIndex, dateIndex });
                                            setCommitted(null);
                                          }}
                                          onMouseMove={(e) => {
                                            if (dragging) return;
                                            if (sweeping.current && (e.metaKey || e.ctrlKey) && rowIndex >= 0) {
                                              if (!inRectangle(rowIndex, dateIndex)) {
                                                const kept = committed;
                                                setExtra((before) => (kept ? [...before, kept] : before));
                                                setCommitted(stayAt(rowIndex, dateIndex));
                                              }
                                              setHovered(null);
                                              return;
                                            }
                                            // On a check-out day, the stay leaving is what the rep is
                                            // pointing at.
                                            const shown = checkOutOf ?? blockId;
                                            // Closer to arrival, the room pointed at matters more than the booking
                                            // (the owner 2026-11-30): its guests' stay that night, if there is one.
                                            const night = dayKey(date);
                                            const stay = (grid.data?.guests ?? []).find((one) => one.slotId === slot.id && one.checkIn <= night && night < one.checkOut);
                                            setHovered(
                                              shown != null
                                                ? {
                                                    block: shown,
                                                    x: e.clientX,
                                                    y: e.clientY,
                                                    checkOutDay: checkOutOf != null ? date : undefined,
                                                    stay,
                                                    rowIndex,
                                                  }
                                                : null,
                                            );
                                          }}
                                          className="border-ink-200/60 relative h-8 w-9 min-w-9 cursor-pointer border-b p-0 select-none"
                                        >
                                          {block ? (
                                            <div
                                              style={warningStripes(block.severity, rowIndex, dateIndex, edge)}
                                              className={`absolute ${kindStyles[block.kind]} ${
                                                issueFilter && block.severity !== issueFilter ? "opacity-25" : ""
                                              } ${
                                                edge.top ? "top-[3px]" : "top-0"
                                              } ${edge.bottom ? "bottom-[3px]" : "-bottom-px"} ${
                                                edge.left ? "left-[2px]" : "left-0"
                                              } ${edge.right ? "right-[2px]" : "right-0"} ${
                                                edge.top && edge.left ? "rounded-tl-md" : ""
                                              } ${edge.top && edge.right ? "rounded-tr-md" : ""} ${
                                                edge.bottom && edge.left ? "rounded-bl-md" : ""
                                              } ${edge.bottom && edge.right ? "rounded-br-md" : ""} ${
                                                // An outline round the whole block, not every night —
                                                // thick and coloured where it needs attention.
                                                block.severity >= 2
                                                  ? `${edge.top ? "border-t-2" : ""} ${edge.bottom ? "border-b-2" : ""} ${edge.left ? "border-l-2" : ""} ${edge.right ? "border-r-2" : ""} ${
                                                      block.severity >= 3 ? "border-[#c03654]!" : "border-[#e0a02a]!"
                                                    }`
                                                  : outlined(block.kind)
                                                    ? `${edge.top ? "border-t" : ""} ${edge.bottom ? "border-b" : ""} ${edge.left ? "border-l" : ""} ${edge.right ? "border-r" : ""}`
                                                    : ""
                                              }`}
                                            />
                                          ) : null}
                                          {checkOut && coEdge && (
                                            // The stay's own bar, carried across its check-out day
                                            // and marked CO — drawn over whatever the room does
                                            // next, empty or back to unsold stock.
                                            <span
                                              className={`absolute left-0 z-[2] flex items-center justify-center text-[10px] font-semibold ${
                                                coEdge.flush ? "right-0" : "right-[2px]"
                                              } ${
                                                kindStyles[checkOut.kind]
                                              } ${kindText[checkOut.kind]} ${coEdge.top ? "top-[3px] rounded-tr-md" : "top-0"} ${
                                                coEdge.bottom ? "bottom-[3px] rounded-br-md" : "-bottom-px"
                                              } ${
                                                outlined(checkOut.kind)
                                                  ? `border-r ${coEdge.top ? "border-t" : ""} ${coEdge.bottom ? "border-b" : ""}`
                                                  : ""
                                              }`}
                                            >
                                              CO
                                            </span>
                                          )}
                                          {explainBlank && (
                                            // Free to run on into the empty space to the right: it is
                                            // the only thing on this row.
                                            <span className="text-ink-500 pointer-events-none absolute top-0 bottom-0 left-[6px] z-[1] flex items-center text-[11px] font-light whitespace-nowrap italic">
                                              {blankWords(category.slots, false)}
                                            </span>
                                          )}
                                          {selected && (
                                            // Over the bars, not under them: a tint on every
                                            // selected night and one outline round the whole
                                            // selection. Its last day is the check-out, not a
                                            // night, so it is tinted lighter and marked CO.
                                            <div
                                              className={`border-brand-900 pointer-events-none absolute inset-0 z-[3] flex items-center justify-center text-[10px] font-bold text-brand-900 ${
                                                isSelectionCheckOut(dateIndex) ? "bg-white/60" : "bg-brand-900/20"
                                              } ${
                                                inRectangle(rowIndex - 1, dateIndex) ? "" : "border-t-2"
                                              } ${inRectangle(rowIndex + 1, dateIndex) ? "" : "border-b-2"} ${
                                                inRectangle(rowIndex, dateIndex - 1) ? "" : "border-l-2"
                                              } ${inRectangle(rowIndex, dateIndex + 1) ? "" : "border-r-2"}`}
                                            >
                                              {isSelectionCheckOut(dateIndex) && "CO"}
                                            </div>
                                          )}
                                          {(() => {
                                            const guest = dateIndex < dates.length ? guestStarts.get(key) : undefined;
                                            if (!guest) return null;
                                            return (
                                              <span
                                                style={{ width: `calc(${guest.span * 100}% - 8px)` }}
                                                className={`pointer-events-none absolute left-[4px] z-[2] flex items-center overflow-hidden rounded px-1.5 text-[10px] leading-none font-medium whitespace-nowrap ${
                                                  block?.labelRow === rowIndex ? "bottom-[4px] h-[13px]" : "top-[6px] bottom-[6px]"
                                                } ${block?.kind === "SOLD" ? "bg-white/25 text-white" : "bg-white/80 text-ink-800 ring-1 ring-ink-200"}`}
                                              >
                                                <span className={`mr-1 inline-block h-2 w-2 shrink-0 rounded-full ${readinessDot[guest.stay.readiness]}`} />
                                                <span className="truncate">{guest.names.join(", ")}</span>
                                              </span>
                                            );
                                          })()}
                                          {block && isLabel && (
                                            <BlockLabel
                                              raised={namedSlots.has(slot.id)}
                                              faded={Boolean(issueFilter && block.severity !== issueFilter)}
                                              block={block}
                                              dates={dates}
                                              afterCheckOut={Boolean(checkOut)}
                                              continues={continues[block.id]}
                                            />
                                          )}
                                        </td>
                                      );
                                    })}
                                    <td aria-hidden="true" className="border-ink-200/60 border-b" />
                                  </tr>
                                );
                              })}
                          </Fragment>
                        );
                      })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {hovered && !dragging && hovered.stay && (
        <RoomStaySummary
          stay={hovered.stay}
          room={(() => {
            const row = hovered.rowIndex !== undefined ? visibleRows[hovered.rowIndex] : undefined;
            for (const property of grid.data?.properties ?? [])
              for (const category of property.categories)
                for (const slot of category.slots)
                  if (slot.id === row?.slotId) return { property: property.name, roomType: category.name, number: slot.unitNumber ?? `#${slot.slotNumber}` };
            return null;
          })()}
          client={(() => {
            const b = blocks[hovered.block];
            return b ? (b.client ?? null) : null;
          })()}
          x={hovered.x}
          y={hovered.y}
        />
      )}
      {hovered && !dragging && !hovered.stay && blocks[hovered.block] && (
        <BlockSummary
          block={blocks[hovered.block]!}
          dates={dates}
          rooms={blocks[hovered.block]!.rows.map((row) => visibleRows[row]!)}
          detail={(() => {
            const b = blocks[hovered.block]!;
            const row = visibleRows[b.labelRow];
            const date = dates[b.labelDate];
            const cell = row && date ? cells[`${row.slotId}|${dayKey(date)}`] : undefined;
            return cell?.position;
          })()}
          recorded={(() => {
            // Every night of the booking, for its notes and prices (doc §5.4).
            const b = blocks[hovered.block]!;
            const nights = b.runs.flatMap((run) =>
              dates.slice(run.from, run.to + 1).map((date) => cells[`${visibleRows[run.row]!.slotId}|${dayKey(date)}`]),
            );
            const distinct = (read: (cell: NonNullable<(typeof nights)[number]>) => string | null) => [
              ...new Set(nights.map((cell) => (cell ? read(cell) : null)).filter((value): value is string => Boolean(value))),
            ];
            // What makes the booking need attention, at its worst on any night.
            const causes: Partial<Record<Cause, Severity>> = {};
            for (const cell of nights) {
              if (!cell) continue;
              for (const [cause, level] of Object.entries(cell.position.causes) as [Cause, Severity][]) {
                if (level > (causes[cause] ?? 0)) causes[cause] = level;
              }
            }
            const dateOf = (read: (cell: NonNullable<(typeof nights)[number]>) => Date | null) =>
              distinct((cell) => {
                const value = read(cell);
                return value ? formatDay(value) : null;
              });
            return {
              causes,
              optionExpiries: dateOf((cell) => (cell.acquisitionState === "OPTION" ? cell.optionExpiry : null)),
              blockExpiries: dateOf((cell) => (cell.salesState === "BLOCKED" ? cell.blockExpiry : null)),
              dueDates: dateOf((cell) => (cell.salesState === "BLOCKED" ? cell.dueDate : null)),
              salesNotes: distinct((cell) => cell.salesNotes),
              supplierNotes: distinct((cell) => cell.acquisitionNotes),
              sellPrices: distinct((cell) =>
                cell.sellPriceCents !== null && cell.sellCurrency ? formatMoney(cell.sellPriceCents, cell.sellCurrency) : null,
              ),
            };
          })()}
          checkOutDay={hovered.checkOutDay}
          continuesBefore={continues[hovered.block]?.before ?? false}
          continuesAfter={continues[hovered.block]?.after ?? false}
          ends={continues[hovered.block]}
          room={(() => {
            // The room pointed at, on its own (the owner, 2026-12-16: "when we hover over a row… give
            // us the specifics of the row we are hovering over"): its stay, nights, rate and deadlines.
            const b = blocks[hovered.block]!;
            if (hovered.rowIndex === undefined || b.rows.length < 2) return undefined;
            // A room can have the booking in two stretches, with something else between them.
            const indexes = b.runs.flatMap((run, i) => (run.row === hovered.rowIndex ? [i] : []));
            const row = visibleRows[hovered.rowIndex];
            if (!indexes.length || !row) return undefined;
            const ends = continues[hovered.block];
            const stays = indexes.map((i) => ({ checkIn: ends?.checkIns[i] ?? dates[b.runs[i]!.from]!, checkOut: ends?.checkOuts[i] ?? addDays(dates[b.runs[i]!.to]!, 1) }));
            const own = indexes.flatMap((i) => dates.slice(b.runs[i]!.from, b.runs[i]!.to + 1)).map((date) => cells[`${row.slotId}|${dayKey(date)}`]).filter((cell): cell is NonNullable<typeof cell> => Boolean(cell));
            const first = own[0];
            const words = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => Boolean(value)))].join(", ") || null;
            let number = `#${row.slotNumber}`;
            for (const property of grid.data?.properties ?? [])
              for (const category of property.categories)
                for (const slot of category.slots) if (slot.id === row.slotId && slot.unitNumber) number = slot.unitNumber;
            return {
              number,
              stays,
              nights: stays.reduce((sum, stay) => sum + nightsBetween(stay.checkIn, stay.checkOut), 0),
              sellPrice: words(own.map((cell) => (cell.sellPriceCents !== null && cell.sellCurrency ? formatMoney(cell.sellPriceCents, cell.sellCurrency) : null))),
              optionExpiry: first?.acquisitionState === "OPTION" && first.optionExpiry ? formatDay(first.optionExpiry) : null,
              blockExpiry: first?.salesState === "BLOCKED" && first.blockExpiry ? formatDay(first.blockExpiry) : null,
            };
          })()}
          x={hovered.x}
          y={hovered.y}
        />
      )}

      {liveCount && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-full bg-ink-900 px-4 py-2 text-[13px] font-medium whitespace-nowrap text-white shadow-lg">
          CI {shortDay(liveCount.checkIn)} → CO {shortDay(liveCount.checkOut)} · {liveCount.rooms}{" "}
          {liveCount.rooms === 1 ? "room" : "rooms"} × {liveCount.nights}{" "}
          {liveCount.nights === 1 ? "night" : "nights"} = {liveCount.rooms * liveCount.nights} room-nights selected
        </div>
      )}

      {selection && (
        <InventorySidePanel
          // A new pick is a new panel: its boxes start from what that pick holds.
          key={selection.parts.length ? selection.parts.map((part) => `${part.slotIds.join(",")}@${dayKey(part.checkIn)}-${dayKey(part.checkOut)}`).join("|") : `${selection.slotIds.join(",")}@${dayKey(selection.checkIn)}-${dayKey(selection.checkOut)}`}
          eventId={eventId}
          parts={selection.parts}
          slotIds={selection.slotIds}
          checkIn={selection.checkIn}
          checkOut={selection.checkOut}
          roomCount={selection.slotIds.length}
          roomTypes={roomTypesOf(selection.slotIds, roomTypeOfSlot)}
          cells={selectedCells}
          onClose={clearSelection}
          onApplied={() => {
            onChanged();
            clearSelection();
          }}
        />
      )}
    </div>
  );
}

/**
 * The selected rooms by hotel and room type, in the order first selected —
 * "Courtyard by Marriott Culver City: 30 × ROH" — for the side panel's heading.
 */
function roomTypesOf(slotIds: string[], of: Map<string, { hotel: string; roomType: string }>) {
  const groups = new Map<string, { hotel: string; roomType: string; count: number }>();
  for (const id of slotIds) {
    const room = of.get(id);
    if (!room) continue;
    const key = `${room.hotel}|${room.roomType}`;
    const group = groups.get(key) ?? { ...room, count: 0 };
    group.count++;
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * The part of the grid's cells you can actually see: right of the pinned room
 * column, below the pinned date row, and within the window. The pinned
 * corner cell is measured rather than the header row, because the header row
 * as a whole scrolls away; only its cells are pinned.
 */
function visibleCellArea(box: HTMLElement) {
  const rect = box.getBoundingClientRect();
  const corner = box.querySelector("thead th")?.getBoundingClientRect();
  return {
    left: Math.max(corner?.right ?? rect.left, 0),
    right: Math.min(rect.right, window.innerWidth),
    top: Math.max(corner?.bottom ?? rect.top, 0),
    bottom: Math.min(rect.bottom, window.innerHeight),
    // How far the pinned date row is above the screen, and the grid's
    // bottom below it — what the page must scroll to bring each on.
    // In whole pixels: the page scrolls in whole pixels, so a fraction left
    // over would ask it to move by less than one, forever, and the grid would
    // never get its turn.
    overTop: Math.max(0, Math.floor(-(corner?.top ?? rect.top))),
    overBottom: Math.max(0, Math.floor(rect.bottom - window.innerHeight)),
  };
}

const windowKey = (eventId: string) => `welodge:inventory-window:${eventId}`;

/** The window last looked at for this event, if it was not the event's own. */
function readWindow(eventId: string): { checkIn: string; checkOut: string } | null {
  try {
    const saved = window.localStorage.getItem(windowKey(eventId));
    if (!saved) return null;
    const parsed = JSON.parse(saved) as { checkIn?: unknown; checkOut?: unknown };
    const valid = (value: unknown): value is string =>
      typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
    return valid(parsed.checkIn) && valid(parsed.checkOut)
      ? { checkIn: parsed.checkIn, checkOut: parsed.checkOut }
      : null;
  } catch {
    // No storage (private browsing, or rendering on the server): the event's dates.
    return null;
  }
}

/**
 * Remember the window — or forget it once it is back to the event's dates, so
 * an event whose dates are later corrected is not stuck on the old ones.
 */
function writeWindow(
  eventId: string,
  checkIn: string,
  checkOut: string,
  defaultCheckIn: string,
  defaultCheckOut: string,
) {
  try {
    if (checkIn === defaultCheckIn && checkOut === defaultCheckOut) {
      window.localStorage.removeItem(windowKey(eventId));
    } else {
      window.localStorage.setItem(windowKey(eventId), JSON.stringify({ checkIn, checkOut }));
    }
  } catch {
    // Losing this is a convenience, not a correctness problem.
  }
}

// --- Blocks (doc §5.4) -------------------------------------------------------

const kindLabels: Record<BlockKind, string> = {
  SOLD: "Sold",
  BLOCKED: "Blocked",
  OUR_STOCK: "Our stock, unsold",
  OPTION: "On option, not bought",
  IN_PROGRESS: "Being negotiated",
};

const kindStyles: Record<BlockKind, string> = {
  SOLD: "bg-brand-500",
  BLOCKED: "bg-brand-100 border-brand-300",
  // A solid tint rather than a see-through one, so the row lines behind a
  // block never show through it.
  OUR_STOCK: "bg-[#dcf4eb]",
  // Held for us by the hotel but not bought: an outline on near-white, like a
  // client's block, so it never passes for the solid green of real stock.
  OPTION: "bg-[#f4fbf8] border-[#3aa77a]",
  // Not ours yet: a dashed outline on a pale amber, so it reads as "coming", not "held".
  IN_PROGRESS: "bg-[#fff4dc] border-dashed border-[#d9a441]",
};

const kindText: Record<BlockKind, string> = {
  SOLD: "text-white",
  BLOCKED: "text-brand-800",
  OUR_STOCK: "text-[#0d8f5d]",
  OPTION: "text-[#0d8f5d]",
  IN_PROGRESS: "text-[#8a5a00]",
};


const outlined = (kind: BlockKind) => kind === "BLOCKED" || kind === "OPTION" || kind === "IN_PROGRESS";

/**
 * What a client's block stands on with the hotel, where it is not bought —
 * the sheet said only "Blocked" over rooms on option and rooms with nothing
 * started alike (2026-12-08).
 */
const supplyNote: Partial<Record<AcquisitionState, string>> = {
  OPTION: "on option",
  IN_PROGRESS: "being negotiated",
  NONE: "nothing bought",
  RELEASED: "released",
};

const hasClient = (kind: BlockKind | null) => kind === "SOLD" || kind === "BLOCKED";

const shortDay = (date: Date) =>
  date.toLocaleString("en-CH", { day: "numeric", month: "short", timeZone: "UTC" });

/** "10 Jul", or "10–12 Jul" where the rooms in a block start on different days. */
function dayRange(days: Date[]) {
  const times = days.map((day) => day.getTime());
  const first = new Date(Math.min(...times));
  const last = new Date(Math.max(...times));
  if (first.getTime() === last.getTime()) return shortDay(first);
  return first.getUTCMonth() === last.getUTCMonth()
    ? `${first.getUTCDate()}–${shortDay(last)}`
    : `${shortDay(first)} – ${shortDay(last)}`;
}

type StayEnds = { before: boolean; after: boolean; checkIns: Date[]; checkOuts: Date[] };

/** A block's check-in and check-out days — the real ones, when its stay carries on past the window. */
function stayDates(block: Block, dates: Date[], ends?: StayEnds) {
  const checkIns = ends?.checkIns ?? block.runs.map((run) => dates[run.from]!);
  const checkOuts = ends?.checkOuts ?? block.runs.map((run) => addDays(dates[run.to]!, 1));
  // Nights, when every room stays the same nights.
  const lengths = new Set(checkIns.map((day, i) => Math.round((checkOuts[i]!.getTime() - day.getTime()) / 86_400_000)));
  const sameDays = new Set(checkIns.map((day) => day.getTime())).size === 1 && new Set(checkOuts.map((day) => day.getTime())).size === 1;
  return { checkIn: dayRange(checkIns), checkOut: dayRange(checkOuts), nights: sameDays && lengths.size === 1 ? [...lengths][0]! : null };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The one label a block carries: who, what, check-in, check-out, how many rooms. */
function BlockLabel({
  block,
  dates,
  afterCheckOut,
  continues,
  faded,
  raised,
}: {
  faded?: boolean;
  /** The room has guests' names written along its bottom: the label sits at the top. */
  raised?: boolean;
  block: Block;
  dates: Date[];
  /** The block starts on another client's check-out day: leave that cell to the "CO". */
  afterCheckOut: boolean;
  continues?: StayEnds;
}) {
  const stay = stayDates(block, dates, continues);
  const checkIn = continues?.before ? `before ${stay.checkIn}` : stay.checkIn;
  const checkOut = continues?.after ? `after ${stay.checkOut}` : stay.checkOut;
  const parts = [
    block.client ?? kindLabels[block.kind],
    block.client ? kindLabels[block.kind] : null,
    hasClient(block.kind) ? (supplyNote[block.acquisition] ?? null) : null,
    hasClient(block.kind) ? `CI ${checkIn} · CO ${checkOut}` : `${checkIn} – ${checkOut}`,
    block.rows.length > 1 ? plural(block.rows.length, "room", "rooms") : null,
  ].filter(Boolean);
  return (
    <span
      // As wide as the block's first stretch of nights: the cells are all the
      // same width, so a multiple of this one is exactly that.
      style={
        afterCheckOut
          ? { left: "100%", width: `calc(${(block.labelSpan - 1) * 100}% - 6px)` }
          : { left: "6px", width: `calc(${block.labelSpan * 100}% - 10px)` }
      }
      className={`pointer-events-none absolute ${raised ? "top-[4px] h-3 text-[10px]" : "top-0 bottom-0 text-[11px]"} z-[1] ${faded ? "opacity-40" : ""} flex items-center gap-1 overflow-hidden leading-none font-medium whitespace-nowrap ${kindText[block.kind]}`}
    >
      {block.severity >= 2 && <AttentionMark severity={block.severity} />}
      <span
        className={`truncate ${
          // Where it needs attention, the words sit on the warning's own colour.
          block.severity >= 3
            ? "rounded bg-[#c03654] px-1.5 py-0.5 text-white"
            : block.severity === 2
              ? "rounded bg-[#b97b12] px-1.5 py-0.5 text-white"
              : ""
        }`}
      >
        {parts.join(" · ")}
      </span>
    </span>
  );
}

/** A cell of the sheet, in pixels — the stripes line up across a whole booking by it. */
const ZOOM_KEY = "stockSheetZoom";
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 1.5;

const CELL_WIDTH = 36;
const CELL_HEIGHT = 32;

/**
 * Diagonal stripes over a booking that needs attention — red for urgent or
 * critical, amber for a warning — so it stands out at a glance (2026-10-01).
 * Each cell shows its own part of one large striped sheet, so the stripes run
 * on unbroken from cell to cell across the whole booking.
 */
function warningStripes(
  severity: Severity,
  row: number,
  column: number,
  edge: { top: boolean; left: boolean } = { top: false, left: false },
): React.CSSProperties | undefined {
  if (severity < 2) return undefined;
  const colour = severity >= 3 ? "rgba(192, 54, 84, 0.5)" : "rgba(224, 160, 42, 0.6)";
  // A booking's outer cells start a little inside their cell (2px from the
  // left, 3px from the top); the stripes allow for it so they meet up.
  const x = column * CELL_WIDTH + (edge.left ? 2 : 0);
  const y = row * CELL_HEIGHT + (edge.top ? 3 : 0);
  return {
    backgroundImage: `repeating-linear-gradient(135deg, ${colour} 0 5px, transparent 5px 13px)`,
    backgroundSize: `${CELL_WIDTH * 600}px ${CELL_HEIGHT * 600}px`,
    backgroundPosition: `-${x}px -${y}px`,
  };
}

function AttentionMark({ severity }: { severity: Severity }) {
  return (
    <span
      aria-label={severityLabels[severity]}
      className={`inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white ${
        severity >= 3 ? "bg-[#c03654]" : "bg-[#e0a02a]"
      }`}
    >
      !
    </span>
  );
}

/** The hover card: who holds what, for when, and what we hold from the supplier. */
function BlockSummary({
  block,
  dates,
  rooms,
  detail,
  recorded,
  checkOutDay,
  continuesBefore,
  continuesAfter,
  ends,
  room,
  x,
  y,
}: {
  room?: { number: string; stays: { checkIn: Date; checkOut: Date }[]; nights: number; sellPrice: string | null; optionExpiry: string | null; blockExpiry: string | null };
  block: Block;
  dates: Date[];
  rooms: { slotNumber: number; categorySize: number }[];
  detail?: { headline: string; detail: string | null; flags: string[] };
  recorded: {
    causes: Partial<Record<Cause, Severity>>;
    optionExpiries: string[];
    blockExpiries: string[];
    dueDates: string[];
    salesNotes: string[];
    supplierNotes: string[];
    sellPrices: string[];
  };
  checkOutDay?: Date;
  continuesBefore: boolean;
  continuesAfter: boolean;
  ends?: StayEnds;
  x: number;
  y: number;
}) {
  const { checkIn, checkOut, nights } = stayDates(block, dates, ends);
  const numbers = rooms.map((room) => room.slotNumber).sort((a, b) => a - b);
  const contiguous = numbers.every((n, i) => i === 0 || n === numbers[i - 1]! + 1);
  const roomList =
    numbers.length === 1
      ? `#${numbers[0]}`
      : contiguous
        ? `#${numbers[0]}–#${numbers.at(-1)}`
        : numbers.slice(0, 8).map((n) => `#${n}`).join(", ") + (numbers.length > 8 ? "…" : "");
  // Keep the card on screen near the right and bottom edges.
  const left = Math.min(x + 14, window.innerWidth - 300);
  const top = y + 16 + 220 > window.innerHeight ? y - 16 - 220 : y + 16;

  return (
    <div
      className="pointer-events-none fixed z-[1030] w-72 rounded-xl bg-white p-3 text-[12px] shadow-xl ring-1 ring-black/5"
      style={{ left, top }}
    >
      {checkOutDay && (
        <p className="bg-brand-50 text-brand-800 -mx-1 mb-2 rounded-md px-2 py-1 text-[12px] font-medium">
          Check-out day: {shortDay(checkOutDay)}
          <span className="block text-[11px] font-light">
            The guest leaves this day — it is not a night of the stay.
          </span>
        </p>
      )}
      {room && (
        <div className="border-brand-200 bg-brand-50/60 -mx-1 mb-2 rounded-md border px-2 py-1.5">
          <p className="text-brand-800 text-[12px] font-semibold">This room: {room.number}</p>
          <p className="text-ink-900 text-[12px]">
            {room.stays.map((stay) => `${hasClient(block.kind) ? "CI" : "From"} ${shortDay(stay.checkIn)} · ${hasClient(block.kind) ? "CO" : "until"} ${shortDay(stay.checkOut)}`).join("; ")} ·{" "}
            {plural(room.nights, "night", "nights")}
          </p>
          {(room.sellPrice || room.optionExpiry || room.blockExpiry) && (
            <p className="text-ink-500 text-[11px] font-light">
              {[room.sellPrice ? `Client pays ${room.sellPrice} a night` : null, room.optionExpiry ? `option deadline ${room.optionExpiry}` : null, room.blockExpiry ? `client's deadline ${room.blockExpiry}` : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </div>
      )}
      <p className="text-ink-900 flex items-center gap-1.5 text-[13px] font-semibold">
        {block.severity >= 2 && <AttentionMark severity={block.severity} />}
        {block.client ?? kindLabels[block.kind]}
      </p>
      <dl className="mt-2 grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1 font-light">
        <dt className="text-ink-500">Sales</dt>
        <dd className="text-ink-900">
          {!hasClient(block.kind) ? "No client" : salesLabels[block.sales]}
          {block.client && hasClient(block.kind) ? ` — ${block.client}` : ""}
        </dd>
        {block.requestedBy.length > 0 && (
          <>
            <dt className="text-ink-500">Requested by</dt>
            <dd className="text-ink-900">{block.requestedBy.join(", ")}</dd>
          </>
        )}
        <dt className="text-ink-500">Acquisition</dt>
        <dd className="text-ink-900">
          <Culprit level={recorded.causes.acquisition}>{acquisitionLabels[block.acquisition]}</Culprit>
        </dd>
        {recorded.optionExpiries.length > 0 && (
          <>
            <dt className="text-ink-500">Option deadline</dt>
            <dd className="text-ink-900">
              <Culprit level={recorded.causes.optionExpiry}>{recorded.optionExpiries.join(", ")}</Culprit>
            </dd>
          </>
        )}
        {block.kind === "BLOCKED" && recorded.blockExpiries.length > 0 && (
          <>
            <dt className="text-ink-500">Deadline</dt>
            <dd className="text-ink-900">
              <Culprit level={recorded.causes.blockExpiry}>{recorded.blockExpiries.join(", ")}</Culprit>
            </dd>
          </>
        )}
        {block.kind === "BLOCKED" && recorded.dueDates.length > 0 && (
          <>
            <dt className="text-ink-500">Payment due</dt>
            <dd className="text-ink-900">
              <Culprit level={recorded.causes.dueDate}>{recorded.dueDates.join(", ")}</Culprit>
            </dd>
          </>
        )}
        <dt className="text-ink-500">{hasClient(block.kind) ? "Check-in" : "From"}</dt>
        <dd className="text-ink-900">
          {continuesBefore ? `before ${checkIn}` : checkIn}
        </dd>
        <dt className="text-ink-500">{hasClient(block.kind) ? "Check-out" : "Until"}</dt>
        <dd className="text-ink-900">
          {continuesAfter ? `after ${checkOut}` : checkOut}
          {nights && !continuesBefore && !continuesAfter && (
            <span className="text-ink-500"> · {plural(nights, "night", "nights")}</span>
          )}
        </dd>
        <dt className="text-ink-500">Rooms</dt>
        <dd className="text-ink-900">
          {plural(numbers.length, "room", "rooms")} of {rooms[0]?.categorySize ?? numbers.length} · {roomList}
        </dd>
        {hasClient(block.kind) && recorded.sellPrices.length > 0 && (
          <>
            <dt className="text-ink-500">Client pays</dt>
            <dd className="text-ink-900">
              {recorded.sellPrices.length === 1 ? `${recorded.sellPrices[0]} a night` : `varies — ${recorded.sellPrices.join(", ")}`}
            </dd>
          </>
        )}
        {recorded.salesNotes.length > 0 && (
          <>
            <dt className="text-ink-500">Client notes</dt>
            <dd className="text-ink-900 whitespace-pre-line">{recorded.salesNotes.join("\n")}</dd>
          </>
        )}
        {recorded.supplierNotes.length > 0 && (
          <>
            <dt className="text-ink-500">Supplier notes</dt>
            <dd className="text-ink-900 whitespace-pre-line">{recorded.supplierNotes.join("\n")}</dd>
          </>
        )}
      </dl>
      {!block.uniform && (
        <p className="text-ink-500 mt-2 font-light">Not every room checks in and out on the same day.</p>
      )}
      {detail && (
        <p className="border-ink-200/60 text-ink-700 mt-2 border-t pt-2 font-light">
          {detail.headline}
          {detail.detail && <span className="text-ink-500 block">{detail.detail}</span>}
          {detail.flags.map((flag) => (
            <span key={flag} className="block text-[#c03654]">
              {flag}
            </span>
          ))}
        </p>
      )}
      {(continuesBefore || continuesAfter) && (
        <p className="text-ink-500 mt-2 text-[11px] font-light">
          This carries on past the dates shown — widen them to see all of it.
        </p>
      )}
    </div>
  );
}

/**
 * A fact in the hover card, marked when it is what makes the booking need
 * attention — so the cause is the first thing the eye lands on.
 */
function Culprit({ level, children }: { level?: Severity; children: React.ReactNode }) {
  if (!level || level < 2) return <>{children}</>;
  const red = level >= 3;
  return (
    <span
      className={`-mx-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium ${
        red ? "bg-[#fde8ec] text-[#a3243d] ring-1 ring-[#c03654]/40" : "bg-[#fdf1dc] text-[#8a5a0f] ring-1 ring-[#e0a02a]/50"
      }`}
    >
      <AttentionMark severity={level} />
      {children}
    </span>
  );
}

function Legend() {
  const shown: BlockKind[] = ["SOLD", "BLOCKED", "OUR_STOCK", "OPTION", "IN_PROGRESS"];
  return (
    <div className="text-ink-500 mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] font-light">
      {shown.map((kind) => (
        <span key={kind} className="flex items-center gap-1.5">
          <span
            className={`relative inline-block h-3 w-5 overflow-hidden rounded-sm ${kindStyles[kind]} ${outlined(kind) ? "border" : ""}`}
          />
          {kindLabels[kind]}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className="bg-brand-500 inline-flex h-3 w-5 items-center justify-center rounded-sm text-[7px] font-semibold text-white">
          CO
        </span>
        Check-out day
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-brand-500 inline-block h-3 w-5 rounded-sm border-2 border-[#e0a02a]" style={warningStripes(2, 0, 0)} />
        <AttentionMark severity={2} /> Warning
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-brand-500 inline-block h-3 w-5 rounded-sm border-2 border-[#c03654]" style={warningStripes(3, 0, 0)} />
        <AttentionMark severity={3} /> Urgent or critical — point at it for why
      </span>
    </div>
  );
}

/** "25 rooms available" — always spelled out in full, so it cannot be misread. Parking: "3 spaces available". */
function roomsAvailable(count: number, kind?: RoomKind) {
  const [one, many] = unitWords(kind);
  if (count === 0) return `No ${many} available`;
  return `${count} ${count === 1 ? one : many} available`;
}

/** Beside a hotel's name — green when there is anything to offer. */
function AvailableTag({ count }: { count: number }) {
  return (
    <span
      className={`ml-2 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
        count > 0 ? "bg-[#12b878]/10 text-[#0d8f5d]" : "bg-ink-50 text-ink-500"
      }`}
    >
      {roomsAvailable(count)}
    </span>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={`h-3 w-3 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
    >
      <path
        d="M6 4l4 4-4 4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * A room type's number of rooms, changed on the sheet (doc §4.8; Ami, 2026-10-25):
 * more adds empty rooms, fewer removes empty ones from the top — refused,
 * naming the rooms, if any of them is in use.
 */
function RoomCount({ categoryId, count }: { categoryId: string; count: number }) {
  const utils = api.useUtils();
  const [draft, setDraft] = useState<string | null>(null);
  const save = api.property.setRoomCount.useMutation({
    onSuccess: () => {
      setDraft(null);
      void utils.inventory.invalidate();
      void utils.property.invalidate();
    },
  });
  if (draft === null) {
    return (
      <button type="button" onClick={() => setDraft(String(count))} className="text-brand-700 text-[11px] font-light hover:underline print:hidden">
        Change
      </button>
    );
  }
  const value = Number(draft);
  const valid = draft.trim() !== "" && Number.isInteger(value) && value >= 0;
  return (
    <span className="flex flex-wrap items-center gap-2 text-[11px] print:hidden">
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        inputMode="numeric"
        aria-label="Number of rooms"
        className="w-16 px-2 py-1 text-[12px]"
        autoFocus
        onKeyDown={(e) => {
          if (e.key === "Enter" && valid) save.mutate({ categoryId, unitCount: value });
          if (e.key === "Escape") setDraft(null);
        }}
      />
      <span className="text-ink-500">rooms</span>
      <button
        type="button"
        disabled={!valid || save.isPending}
        onClick={() => save.mutate({ categoryId, unitCount: value })}
        className="bg-brand-400 hover:bg-brand-500 rounded-full px-3 py-1 font-medium text-white disabled:opacity-50"
      >
        {save.isPending ? "Saving…" : "Save"}
      </button>
      <button type="button" onClick={() => (setDraft(null), save.reset())} className="text-ink-500 hover:underline">
        Cancel
      </button>
      {save.error && <span className="max-w-xl text-[#c03654]">{save.error.message}</span>}
    </span>
  );
}

/** The dot before the guests' names: where their room stands (doc §6.10). */
const readinessDot: Record<Readiness, string> = {
  NOT_PLANNED: "bg-ink-300",
  PLANNED: "bg-[#5b8fd6]",
  IN_PROGRESS: "bg-[#5b8fd6]",
  TO_FIX: "bg-[#c03654]",
  TO_CHECK: "bg-[#e09a3a]",
  READY: "bg-[#7bc043]",
};

type GuestStay = NonNullable<RouterOutputs["inventory"]["grid"]>["guests"][number];

/**
 * Pointing at a room with guests on the stock sheet (the owner 2026-11-30: "instead of the whole
 * booking, we are closer to arrival so would be better if we could see more info on the exact room we
 * are hovering over"): that room — who is in it and when, where it stands (its inspection, open
 * defects) and their check-in: link sent, passports, key, checked in or out.
 */
function RoomStaySummary({ stay, room, client, x, y }: { stay: GuestStay; room: { property: string; roomType: string; number: string } | null; client: string | null; x: number; y: number }) {
  const left = Math.min(x + 14, window.innerWidth - 300);
  const top = y + 16 + 300 > window.innerHeight ? y - 16 - 300 : y + 16;
  const line = (label: string, value: string, tone = "text-ink-900") => (
    <div className="flex justify-between gap-4">
      <dt className="text-ink-500">{label}</dt>
      <dd className={`text-right font-medium ${tone}`}>{value}</dd>
    </div>
  );
  const inspection = stay.inspection
    ? `${stay.inspection.kind === "CHECK_OUT" ? "Check-out" : stay.inspection.status === "DONE" ? "Done" : stay.inspection.status === "IN_PROGRESS" ? "Under way" : "Planned"}${stay.inspection.on ? ` · ${formatDay(new Date(stay.inspection.on))}` : ""}`
    : "Not planned";
  return (
    <div className="pointer-events-none fixed z-[1030] w-72 rounded-xl bg-white p-3 text-[12px] shadow-xl ring-1 ring-black/5" style={{ left, top }}>
      <p className="text-ink-900 text-[14px] font-semibold">
        {room ? room.number : "Room"} <span className="text-ink-500 text-[12px] font-light">· {room?.roomType}</span>
      </p>
      {room && <p className="text-ink-500 text-[11px]">{room.property}</p>}
      <p className="text-ink-900 mt-2 font-medium">{stay.names.join(", ")}</p>
      <p className="text-ink-500 text-[11px]">
        {client ? `${client} · ` : ""}
        {formatDay(parseDay(stay.checkIn))} – {formatDay(parseDay(stay.checkOut))}
        {stay.arrival ? ` · arriving ${stay.arrival}` : ""}
      </p>
      <dl className="border-ink-100 mt-2 space-y-1 border-t pt-2">
        {line("Room", readinessLabels[stay.readiness], stay.readiness === "READY" ? "text-[#0a7a47]" : stay.readiness === "TO_FIX" ? "text-[#c03654]" : "text-ink-900")}
        {line("Inspection", inspection)}
        {line("Open defects", stay.openDefects ? String(stay.openDefects) : "None", stay.openDefects ? "text-[#c03654]" : "text-ink-900")}
        {line("Check-in sent", stay.linkSent ? formatDay(new Date(stay.linkSent)) : "Not yet")}
        {line("Passports", `${stay.passports}/${Math.max(1, stay.guestCount)}`)}
        {stay.keyHandedOver && line("Key", "Handed over")}
        {line("Guests", stay.checkedOutAt ? "Checked out" : stay.checkedInAt ? "Checked in" : "Not arrived yet", stay.checkedInAt && !stay.checkedOutAt ? "text-[#0a7a47]" : "text-ink-900")}
      </dl>
    </div>
  );
}
