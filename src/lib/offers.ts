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
