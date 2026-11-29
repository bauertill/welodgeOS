/**
 * The guests' room page (doc §6.11, the owner 2026-11-29, from the EXPO Osaka apartment guidelines):
 * one private link per stay — what guests need about their own room, the property and emergencies,
 * a way to report a problem, and the check-in inspection report with its 24 hours.
 */

import { dayKey, parseDay } from "~/lib/dates";
import { STORED_PREFIX } from "~/lib/file-link";

/**
 * The room's details show from the morning of the arrival day (the owner 2026-11-29: "the check-in
 * information will only become available that morning of their arrival"), and until the day after
 * check-out.
 */
export const OPENS_DAYS_BEFORE = 0;
export const CLOSES_DAYS_AFTER = 1;
/** How long guests have to say what does not match the check-in inspection report. */
export const REPORT_HOURS = 24;

const shift = (day: Date, days: number) => dayKey(new Date(day.getTime() + days * 86_400_000));

/** The office's time zone, where an event has none set. */
export const DEFAULT_EVENT_TIME_ZONE = "Europe/Zurich";

/** Today's date where the event is: "2028-07-12" — so "the morning of arrival" is the morning there. */
export function todayAt(timeZone: string | null | undefined, now = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || DEFAULT_EVENT_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return dayKey(now);
  }
}

/** When a stay's page shows its room's details: early, open, or over — by the date where the event is. */
export function pageWindow(stay: { checkIn: Date; checkOut: Date }, now = new Date(), timeZone?: string | null) {
  const today = todayAt(timeZone, now);
  const opensOn = shift(stay.checkIn, -OPENS_DAYS_BEFORE);
  const closesOn = shift(stay.checkOut, CLOSES_DAYS_AFTER);
  return { opensOn, closesOn, state: today < opensOn ? ("early" as const) : today > closesOn ? ("over" as const) : ("open" as const) };
}

export type ReportState = "before-arrival" | "waiting" | "open" | "confirmed" | "final";

/**
 * Where the check-in report stands for a stay: before the arrival day; waiting to be opened (the
 * guests' first visit on the day, or their check-in on site, starts it); open for 24 hours from then;
 * confirmed by the guests; or final — the 24 hours are over, and the inspection stands as the record.
 */
export function reportState(stay: { checkIn: Date; reportOpenedAt: Date | null; reportConfirmedAt: Date | null }, now = new Date(), timeZone?: string | null): { state: ReportState; deadline: Date | null } {
  if (stay.reportConfirmedAt) return { state: "confirmed", deadline: null };
  if (!stay.reportOpenedAt) return { state: todayAt(timeZone, now) < dayKey(stay.checkIn) ? "before-arrival" : "waiting", deadline: null };
  const deadline = new Date(stay.reportOpenedAt.getTime() + REPORT_HOURS * 3_600_000);
  return { state: now < deadline ? "open" : "final", deadline };
}

/** A file from the site's private store, as the guests' page opens it: through their own link. */
export function guestFileUrl(token: string, url: string) {
  if (!url.startsWith(STORED_PREFIX)) return url;
  const id = url.slice(STORED_PREFIX.length).split("/")[0];
  return `/api/room/${token}/file/${id}`;
}

/** The arrival day in words for the page: "Sun 12 Jul". */
export const dayWords = (day: string) => parseDay(day).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
