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
 * its own total.
 *
 * Since 2026-12-18 an offer can also have **fixed lines**, included in every option
 * ("515 Landfair for everyone, plus either 3 Wilshire apartments (A) or 10773 Ashton
 * (B)"), and each extra charge is for every option (no `optionPropertyId`) or for one
 * option only. An option's total is the fixed lines, the extras for every option,
 * its own lines and its own extras.
 */
export type OptionLine = { propertyId: string; propertyName: string; rooms: number; nights: number; rateCents: number; fixed?: boolean };
export type OptionExtra = OfferExtraTerms & { optionPropertyId?: string | null };

export function offerOptions<L extends OptionLine>(lines: L[], extras: OptionExtra[] = [], labels: Record<string, string> = {}) {
  const lineCents = (line: OptionLine) => line.rooms * line.nights * line.rateCents;
  const fixedLines = lines.filter((line) => line.fixed);
  const fixedCents = fixedLines.reduce((sum, line) => sum + lineCents(line), 0);
  const sharedExtrasCents = extras.filter((extra) => !extra.optionPropertyId).reduce((sum, extra) => sum + extraTotal(extra), 0);
  const options: { letter: string; propertyId: string; propertyName: string; label: string | null; lines: L[]; subtotalCents: number; totalCents: number }[] = [];
  for (const line of lines.filter((one) => !one.fixed)) {
    let option = options.find((one) => one.propertyId === line.propertyId);
    if (!option) {
      const own = extras.filter((extra) => extra.optionPropertyId === line.propertyId).reduce((sum, extra) => sum + extraTotal(extra), 0);
      option = {
        letter: String.fromCharCode(65 + options.length),
        propertyId: line.propertyId,
        propertyName: line.propertyName,
        label: labels[line.propertyId]?.trim() || null,
        lines: [],
        subtotalCents: own,
        totalCents: fixedCents + sharedExtrasCents + own,
      };
      options.push(option);
    }
    option.lines.push(line);
    option.subtotalCents += lineCents(line);
    option.totalCents += lineCents(line);
  }
  return Object.assign(options, { fixedLines, fixedCents, sharedExtrasCents });
}

/** How an option is called: "Option A: Wilshire" with a name given, else "Option A" (2026-12-18). */
export const optionTitle = (option: { letter: string; label: string | null }) => (option.label ? `Option ${option.letter}: ${option.label}` : `Option ${option.letter}`);

/**
 * What is wrong with an offer's options, if anything (2026-12-18): at least two properties to
 * choose between, and no property both in every option and an option of its own.
 */
export function optionsProblem(lines: { propertyId: string; propertyName: string; fixed?: boolean }[]) {
  for (const line of lines) {
    if (line.fixed && lines.some((other) => !other.fixed && other.propertyId === line.propertyId)) return `${line.propertyName} is both fixed and optional — a property is either in every option or an option of its own.`;
  }
  const choices = new Set(lines.filter((line) => !line.fixed).map((line) => line.propertyId));
  if (choices.size < 2) return "The client chooses between options: at least two properties have to be options (not included in every option).";
  return null;
}
