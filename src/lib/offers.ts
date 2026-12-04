/**
 * Who may vouch for a client — the trust guarantee: their rooms are sold and
 * the hotels secured before the agreement comes back signed (doc §4.11). Only
 * Volki for now (the owner, 2026-10-14).
 */
export const TRUST_ADMINS = ["volki@welodge.net"];

export const canTrust = (email: string | null | undefined) => Boolean(email && TRUST_ADMINS.includes(email.trim().toLowerCase()));

/**
 * An offer's charges besides its rooms — parking, a meeting room (the owner, 2026-12-01). By the night
 * they count first night to departure day, like a room; by the day, first day to last, both counted.
 */
export type OfferExtraTerms = { quantity: number; per: "NIGHT" | "DAY"; fromDate: Date; untilDate: Date; rateCents: number };
const DAY_MS = 86_400_000;
export const extraUnits = (extra: Pick<OfferExtraTerms, "per" | "fromDate" | "untilDate">) => {
  const between = Math.round((extra.untilDate.getTime() - extra.fromDate.getTime()) / DAY_MS);
  return Math.max(0, extra.per === "DAY" ? between + 1 : between);
};
export const extraTotal = (extra: OfferExtraTerms) => extra.quantity * extraUnits(extra) * extra.rateCents;

/**
 * An offer of options (the owner, 2026-12-04: "the offer must not add the 2
 * properties together, essentially they can choose between the 2"): each
 * property's rooms are one option, A, B…, in the order they first appear, with
 * its own total. Extra charges — parking — come with whichever is chosen, so
 * they are in every option's total.
 */
export function offerOptions<L extends { propertyId: string; propertyName: string; rooms: number; nights: number; rateCents: number }>(lines: L[], extras: OfferExtraTerms[] = []) {
  const extrasCents = extras.reduce((sum, extra) => sum + extraTotal(extra), 0);
  const options: { letter: string; propertyId: string; propertyName: string; lines: L[]; totalCents: number }[] = [];
  for (const line of lines) {
    let option = options.find((one) => one.propertyId === line.propertyId);
    if (!option) {
      option = { letter: String.fromCharCode(65 + options.length), propertyId: line.propertyId, propertyName: line.propertyName, lines: [], totalCents: extrasCents };
      options.push(option);
    }
    option.lines.push(line);
    option.totalCents += line.rooms * line.nights * line.rateCents;
  }
  return options;
}
