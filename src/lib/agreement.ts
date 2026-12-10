import { nightsBetween } from "~/lib/dates";
import { formatMoney } from "~/lib/format";
import { extraTotal, extraUnits } from "~/lib/offers";

/**
 * Filling the framework agreement (doc §4.11, 2026-10-14): its {{fields}}
 * from the client's contracting details, the offer and the event, and reading
 * the result back as a document. Anything missing is written as
 * [missing: …], highlighted on screen, so it is seen before the agreement goes.
 */

export const missing = (what: string) => `[missing: ${what}]`;

/**
 * Who signs the client's agreement for We Lodge: always Raphael Angelo Dornier, President of the
 * Board — for every event, the United States' too (the owner, 2026-12-09: "Raphael is always the
 * signatory"). Until then Volkhard Bauer, CEO, signed for an event in the United States.
 */
const SIGNATORY = {
  represented:
    "herein represented by **Raphael Angelo Dornier**, in his capacity as President of the Board of Directors, he being duly authorised hereto by resolution of the directors of We Lodge",
  signature: "@sign For and on behalf of We Lodge AG by Raphael Angelo Dornier | in his capacity as President of the Board of Directors of We Lodge AG, he being duly authorised hereto.",
};
export const inUnitedStates = (country: string | null) => /^(us|usa|u\.s\.a?\.?|united states( of america)?)$/i.test(country?.trim() ?? "");

export type AgreementData = {
  client: { name: string | null; address: string | null; signatories: { name: string; designation: string | null }[] };
  currency: string;
  /** The event's city and its venues (places of interest marked Venue, on the event's map). */
  event: { name: string; startDate: Date; endDate: Date; country: string | null; city?: string | null; venues?: string[] };
  lines: { property: string; propertyAddress: string | null; room: string; rooms: number; checkIn: Date; checkOut: Date; rateCents: number }[];
  /** Charges besides the rooms — parking, a meeting room (2026-12-01). */
  extras?: { name: string; forWhat: string | null; quantity: number; per: "NIGHT" | "DAY"; fromDate: Date; untilDate: Date; rateCents: number }[];
  /** Services besides the rooms ticked for the agreement — transfers, a meeting room (doc §4.15, 2026-12-10). */
  services?: { title: string; lines: { description: string; unit: string | null; quantity: number; priceCents: number }[] }[];
  payments: { onSignature: boolean; dueOn: Date | null; percentBasisPoints: number }[];
  /** No cancellation allowed at all (2026-12-01). */
  noCancellation?: boolean;
  cancellations: { kind: string; cutoffOn: Date | null; percentBasisPoints: number | null; feeBasisPoints: number | null; rooms: number | null; roomType: string | null; remarks: string | null }[];
  inclusions: string[];
  conditions: string[];
  validUntil: Date;
};


/** What a currency is, as the definitions put it. */
const currencies: Record<string, string> = {
  USD: "the United States Dollar, the lawful currency of the United States of America",
  EUR: "the Euro, the lawful currency of the member states of the euro area",
  CHF: "the Swiss Franc, the lawful currency of Switzerland",
  GBP: "the Pound Sterling, the lawful currency of the United Kingdom",
};

/**
 * Where clients pay, by currency. Only USD for now (the owner, 2026-10-14);
 * each event is to ask for its own account (docs/todos.md).
 */
const bankAccounts: Record<string, string[]> = {
  USD: ["**Account Name:** Current Account USD", "**Account Number:** 786158761406", "**IBAN:** CH43 0078 7786 1587 6140 6", "**BIC (SWIFT):** KBZGCH22XXX"],
};

const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

/** 35 → "Thirty Five", 100 → "One Hundred", 12.5 → "Twelve point Five". */
export function numberInWords(value: number): string {
  if (!Number.isInteger(value)) {
    const [whole, fraction] = String(value).split(".");
    return `${numberInWords(Number(whole))} point ${[...fraction!].map((digit) => (digit === "0" ? "Zero" : ones[Number(digit)])).join(" ")}`;
  }
  if (value === 0) return "Zero";
  if (value === 100) return "One Hundred";
  if (value < 20) return ones[value]!;
  return [tens[Math.floor(value / 10)], ones[value % 10]].filter(Boolean).join(" ");
}

const share = (basisPoints: number) => {
  const value = basisPoints / 100;
  return `${value}% (${numberInWords(value)} per centum)`;
};

export const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ordinal = (day: number) => `${day}${day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th"}`;
/** "the 15th of June 2027" — the agreement's way with dates. */
export const longDate = (date: Date) => `the ${ordinal(date.getUTCDate())} of ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
/** "21 October 2026". */
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "Thursday, the 24th of June 2027" — Schedule 1's way. */
const dayAndDate = (date: Date) => `${weekdays[date.getUTCDay()]}, ${longDate(date)}`;

/**
 * Schedule 1, as the blank agreement of 2026-12-01 puts it: "The (title) in (city), (year) currently
 * scheduled to take place from (day), the (date) of (month) (year) until …". A city written as "Many"
 * or "Various" gives the country instead; the year is left out when the name already has it.
 */
function eventDates(event: AgreementData["event"]) {
  const city = event.city?.trim() && !/^(many|various|multiple|several|tbc|tbd|n\/?a)$/i.test(event.city.trim()) ? event.city.trim() : null;
  const place = [city, event.country?.trim()].filter(Boolean).join(", ");
  const year = String(event.startDate.getUTCFullYear());
  // "The FIFA Women's World Cup", but "LA28": a name that is a code of letters and digits takes no "The"
  // (the owner, 2026-12-09: "it should not say The LA28 its just LA28").
  const code = /^[A-Za-z]+\d+$/.test(event.name.trim().split(/\s+/)[0] ?? "");
  const name = /^the\s/i.test(event.name) || code ? event.name : `The ${event.name}`;
  return `${name}${place ? ` in ${place}` : ""}${event.name.includes(year) ? "" : `, ${year}`}, currently scheduled to take place from ${dayAndDate(event.startDate)} until ${dayAndDate(event.endDate)}.`;
}

/** What a substitute is measured from (clauses 10.4 and 17.1): the event's venues, from its map. */
function eventVenue(event: AgreementData["event"]) {
  const venues = (event.venues ?? []).map((one) => one.trim()).filter(Boolean);
  if (!venues.length) return missing("the event's venue — mark it as a Venue on the event's map");
  if (venues.length === 1) return `the Event venue, ${venues[0]}`;
  return `the Event venues, ${venues.slice(0, -1).join(", ")} and ${venues.at(-1)}`;
}

/** A signatory written as "n/a", "none" or "-" in the contracting details is nobody. */
const isSomebody = (name: string) => Boolean(name.trim()) && !/^(n\/?a|none|nil|-+|–|tbc|tbd)$/i.test(name.trim());

export const plainDate = (date: Date) => `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;

/** The payment schedule, numbered under the clause it sits in. */
function paymentLines(data: AgreementData, under: string) {
  if (!data.payments.length) return [`${under}.1 ${missing("the payment schedule — add the payments to the offer")}`];
  return data.payments.map((payment, index) => {
    const when = payment.onSignature ? "on signature of this Agreement" : `on or before ${longDate(payment.dueOn!)}`;
    const end = index === data.payments.length - 1 ? "." : index === data.payments.length - 2 ? "; and" : ";";
    return `${under}.${index + 1} An amount equal to ${share(payment.percentBasisPoints)} of the total amount referred to in all applicable Cost Analysis (from time to time) ${when}${end}`;
  });
}

/** "Two (2) family rooms", "Three (3) rooms" — as the agreement writes a number of rooms. */
export function roomsInWords(rooms: number, roomType: string | null) {
  const words = numberInWords(rooms);
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} (${rooms}) ${roomType?.trim() || (rooms === 1 ? "room" : "rooms")}`;
}

function cancellationText(cut: AgreementData["cancellations"][number]) {
  // A term in words, with no date: as written (doc §4.11, 2026-11-18).
  if (!cut.cutoffOn) return cut.remarks ?? "";
  // A term in words, dated or not, is its words (2026-12-01).
  if (cut.kind === "OTHER" && cut.remarks?.trim() && !cut.percentBasisPoints && cut.feeBasisPoints === null && cut.rooms === null) return cut.remarks.trim().replace(/([^.])$/, "$1.");
  const by = `up to and including ${plainDate(cut.cutoffOn)}`;
  const said =
    // A number of rooms the client may cancel (2026-11-18): "Two (2) family rooms may be cancelled free of charge up to and including 1 September 2027."
    cut.rooms !== null
      ? `${roomsInWords(cut.rooms, cut.roomType)} may be cancelled ${cut.feeBasisPoints ? `with a ${share(cut.feeBasisPoints)} cancellation fee` : "free of charge"} ${by}.`
      : cut.feeBasisPoints !== null
      ? `From ${plainDate(cut.cutoffOn)}, a cancellation fee of ${share(cut.feeBasisPoints)} of the full value of the Booking applies.`
      : cut.kind === "ATTRITION"
        ? `Up to ${cut.percentBasisPoints !== null ? share(cut.percentBasisPoints) : "an agreed share"} of the rooms may be reduced free of charge ${by}.`
        : cut.kind === "RELEASE"
          ? `Up to ${cut.percentBasisPoints !== null ? share(cut.percentBasisPoints) : "an agreed share"} of the rooms may be released free of charge ${by}.`
          : `${cut.percentBasisPoints !== null ? `${share(cut.percentBasisPoints)}, ` : ""}${by}.`;
  return cut.remarks ? `${said} ${cut.remarks}` : said;
}

function scheduleTwo(data: AgreementData) {
  const properties = [...new Map(data.lines.map((line) => [line.property, line.propertyAddress])).entries()];
  const parts: [string, string[]][] = [
    ["Accommodation:", properties.map(([name, address]) => `${name} - ${address ?? missing(`the address of ${name}`)}`)],
    ["Number of Units and Unit Type: See Schedule 2.1 attached hereto; and", []],
    ["Arrival Date and Departure Date: See Schedule 2.1 attached hereto; and", []],
    [`Rate Per Room Per Night: See Schedule 2.1 attached hereto${data.inclusions.length ? ", which includes the following:" : "."}`, data.inclusions],
    // Parking and other charges besides the rooms (the owner, 2026-12-01), each said in full; also in Schedule 2.1.
    ...((data.extras ?? []).length
      ? ([["Additional Charges: See Schedule 2.1 attached hereto, being:", (data.extras ?? []).map((extra) => extraSentence(extra, data.currency))]] as [string, string[]][])
      : []),
    // Services besides the rooms, when ticked for the agreement (doc §4.15, 2026-12-10); also in Schedule 2.1.
    ...((data.services ?? []).length
      ? ([["Additional Services: See Schedule 2.1 attached hereto, being:", (data.services ?? []).flatMap((service) => service.lines.map((line) => serviceSentence(service.title, line, data.currency)))]] as [string, string[]][])
      : []),
    ["Payment Terms:", paymentLines(data, "x").map((line) => line.replace(/^x\.\d+ /, ""))],
    [
      "Cancellation Policy:",
      data.noCancellation
        ? ["No cancellation is permitted. All payments made by the Client to We Lodge are non-refundable."]
        : data.cancellations.length
        ? [
            ...data.cancellations.map(cancellationText),
            // The blank agreement's closing line (2026-12-01), after the dated cut-offs.
            ...(data.cancellations.some((cut) => cut.cutoffOn)
              ? ["After this date, no cancellation is permitted, but in case the Client wants to cancel rooms and We Lodge is able to resell the rooms at the same rates as contemplated in this agreement a handling fee of 15% applies."]
              : []),
          ]
        : ["As set out in clause 8 of this Agreement."],
    ],
    ...(data.conditions.length ? ([["Special Conditions:", data.conditions]] as [string, string[]][]) : []),
    ["Validity of this offer:", [`This offer is valid until ${plainDate(data.validUntil)}. The rooms are held for the Client until then.`]],
  ];
  return parts.flatMap(([head, items], index) => [`${index + 1}. ${head}`, ...items.map((item, i) => `${index + 1}.${i + 1} ${item}`)]);
}

/** "Parking for Rooms 1, 2 and 9: Three (3) spaces, 17 June 2027 to 27 July 2027 (40 nights), at US$ 25.00 per space per night." */
function extraSentence(extra: NonNullable<AgreementData["extras"]>[number], currency: string) {
  const units = extraUnits(extra);
  const unit = extra.per === "DAY" ? "day" : "night";
  return `${extra.name}${extra.forWhat ? ` for ${extra.forWhat}` : ""}: ${extra.quantity <= 100 ? `${numberInWords(extra.quantity)} (${extra.quantity})` : extra.quantity}, ${plainDate(extra.fromDate)} to ${plainDate(extra.untilDate)} (${units} ${unit}${units === 1 ? "" : "s"}), at ${formatMoney(extra.rateCents, currency)} each per ${unit} — ${formatMoney(extraTotal(extra), currency)}.`;
}

/** "Airport transfers — Car, airport → hotel: Four (4), per trip, at R$ 422.63 each — R$ 1,690.52." */
function serviceSentence(title: string, line: NonNullable<AgreementData["services"]>[number]["lines"][number], currency: string) {
  const what = line.description.trim() === title.trim() ? title : `${title} — ${line.description}`;
  const count = line.quantity <= 100 ? `${numberInWords(line.quantity)} (${line.quantity})` : String(line.quantity);
  return `${what}: ${count}${line.unit ? `, ${line.unit}` : ""}, at ${formatMoney(line.priceCents, currency)} each — ${formatMoney(line.quantity * line.priceCents, currency)}.`;
}

function scheduleTwoOne(data: AgreementData) {
  const rows = data.lines.map((line) => {
    const nights = nightsBetween(line.checkIn, line.checkOut);
    return `| ${line.property} | ${line.room} | ${line.rooms} | ${plainDate(line.checkIn)} | ${plainDate(line.checkOut)} | ${nights} | ${formatMoney(line.rateCents, data.currency)} | ${formatMoney(line.rooms * nights * line.rateCents, data.currency)} |`;
  });
  // Parking and other charges under the rooms: what, for whom, how many, the dates, nights (or days), the rate (2026-12-01).
  for (const extra of data.extras ?? []) {
    const units = extraUnits(extra);
    rows.push(
      `| ${extra.name} | ${extra.forWhat ?? ""} | ${extra.quantity} | ${plainDate(extra.fromDate)} | ${plainDate(extra.untilDate)} | ${units}${extra.per === "DAY" ? (units === 1 ? " day" : " days") : ""} | ${formatMoney(extra.rateCents, data.currency)} | ${formatMoney(extraTotal(extra), data.currency)} |`,
    );
  }
  // Services ticked for the agreement: what, which line, how many, the unit, the price (doc §4.15).
  for (const service of data.services ?? []) {
    for (const line of service.lines) {
      rows.push(`| ${service.title} | ${line.description} | ${line.quantity} |  |  | ${line.unit ?? ""} | ${formatMoney(line.priceCents, data.currency)} | ${formatMoney(line.quantity * line.priceCents, data.currency)} |`);
    }
  }
  const total =
    data.lines.reduce((sum, line) => sum + line.rooms * nightsBetween(line.checkIn, line.checkOut) * line.rateCents, 0) +
    (data.extras ?? []).reduce((sum, extra) => sum + extraTotal(extra), 0) +
    (data.services ?? []).reduce((sum, service) => sum + service.lines.reduce((s, line) => s + line.quantity * line.priceCents, 0), 0);
  return [
    "| Accommodation | Unit type | Units | Arrival | Departure | Nights | Rate per room per night | Total |",
    ...rows,
    `| **Total** |  |  |  |  |  |  | **${formatMoney(total, data.currency)}** |`,
  ];
}

function represented(data: AgreementData) {
  const people = data.client.signatories.filter((person) => isSomebody(person.name));
  if (!people.length) return `herein represented by ${missing("who signs for the client — their contracting details")}, duly authorised thereto by the Client.`;
  // Names in bold on the cover, as on our own agreements (the owner, 2026-12-09).
  const named = people.map((person) => (person.designation ? `**${person.name}**, ${person.designation}` : `**${person.name}**`));
  return `herein represented by ${named.join(", and ")}, ${people.length > 1 ? "both " : ""}being duly authorised thereto by the Client.`;
}

/**
 * The client's signature lines — one for each of its signatories, one under
 * the other, worded as ours is (the owner, 2026-12-08: "We now have 2
 * signatories. We need to have 2 places for them to sign … The system should
 * add this wording for the client like it does for Raphael").
 */
export function clientSignatures(data: Pick<AgreementData, "client">) {
  const client = data.client.name ?? missing("the client's company name");
  const people = data.client.signatories.filter((person) => isSomebody(person.name));
  if (!people.length) return [`@sign For and on behalf of ${client} by ${missing("the signatory")} | duly authorised hereto.`];
  return people.map(
    (person) =>
      `@sign For and on behalf of ${client} by ${person.name} | ${
        person.designation ? `in their capacity as ${person.designation} of ${client}, being duly authorised hereto.` : "being duly authorised hereto."
      }`,
  );
}

/** Whether a wording changed by hand still has a signature line for each of the client's signatories. */
export function hasClientSignatures(text: string, lines: string[]) {
  const signs = new Set(text.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("@sign ")));
  return lines.every((line) => signs.has(line));
}

/**
 * A wording changed by hand with the client's signature lines put back from
 * its contracting details. Our own line stays; the client's lines give way to
 * one for each signatory, where the first of them was. A line of theirs that
 * is not a "For and on behalf of" — an execution clause such as "Executed by
 * … in accordance with section 127(2) of the Corporations Act" — is kept, as
 * the words above their signatures.
 */
export function withClientSignatures(text: string, lines: string[]) {
  const ours = (line: string) => /^@sign\s+For and on behalf of We Lodge\b/i.test(line.trim());
  const out: string[] = [];
  let placed = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("@sign ") || ours(trimmed)) {
      out.push(line);
      continue;
    }
    const [who = "", how = ""] = trimmed.slice(6).split("|").map((part) => part.trim());
    if (!/^For and on behalf of\b/i.test(who)) out.push([who, how].filter(Boolean).join(" "));
    if (!placed) {
      out.push(...lines);
      placed = true;
    }
  }
  if (!placed) {
    // No line of theirs at all: under ours, or at the end.
    const at = out.findIndex((line) => ours(line));
    if (at >= 0) out.splice(at + 1, 0, ...lines);
    else out.push(...lines);
  }
  return out.join("\n");
}

/** The template with its fields filled in. */
export function fillAgreement(template: string, data: AgreementData) {
  const signatory = SIGNATORY;
  const blocks: Record<string, () => string[]> = {
    "{{welodge.represented}}": () => [signatory.represented],
    "{{welodge.signature}}": () => [signatory.signature],
    "{{client.signatures}}": () => clientSignatures(data),
    "{{bank}}": () => bankAccounts[data.currency] ?? [missing(`the bank account for payments in ${data.currency}`)],
    "{{schedule2}}": () => scheduleTwo(data),
    "{{schedule2.1}}": () => scheduleTwoOne(data),
  };
  const fields: Record<string, string> = {
    "{{client.name}}": data.client.name ?? missing("the client's company name"),
    "{{client.address}}": data.client.address?.replace(/\s*\n\s*/g, ", ") ?? missing("the client's registered address"),
    "{{client.represented}}": represented(data),
    "{{currency}}": data.currency,
    "{{currency.definition}}": currencies[data.currency] ?? missing(`what ${data.currency} is`),
    "{{event.dates}}": eventDates(data.event),
    "{{event.venue}}": eventVenue(data.event),
  };
  return template
    .split("\n")
    .flatMap((line) => {
      const trimmed = line.trim();
      const payments = /^\{\{payments:([\d.]+)\}\}$/.exec(trimmed);
      if (payments) return paymentLines(data, payments[1]!);
      if (blocks[trimmed]) return blocks[trimmed]();
      return [line.replace(/\{\{[a-z0-9.]+\}\}/g, (field) => fields[field] ?? field)];
    })
    .join("\n");
}

export type AgreementBlock =
  | { kind: "title"; text: string }
  | { kind: "clause"; text: string }
  | { kind: "schedule"; text: string }
  | { kind: "subheading"; text: string }
  | { kind: "numbered"; number: string; depth: number; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "table"; rows: string[][] }
  | { kind: "sign"; who: string; how: string }
  | { kind: "contents"; clauses: string[] }
  /** joined: written on the line straight under another, with no blank line between — kept close to it on the cover. */
  | { kind: "paragraph"; text: string; joined?: boolean };

/** The filled agreement as the blocks it is drawn with. */
export function readAgreement(text: string): AgreementBlock[] {
  const lines = text.split("\n");
  const clauses = lines.filter((line) => /^# /.test(line)).map((line) => line.slice(2).trim());
  const blocks: AgreementBlock[] = [];
  let blank = true;
  for (const raw of lines) {
    const line = raw.trimEnd();
    const afterBlank = blank;
    blank = !line.trim();
    if (!line.trim()) continue;
    const numbered = /^(\d+(?:\.\d+)*)\.?\s+(.*)$/.exec(line);
    if (line.startsWith("= ")) blocks.push({ kind: "title", text: line.slice(2) });
    else if (line.startsWith("### ")) blocks.push({ kind: "subheading", text: line.slice(4) });
    else if (line.startsWith("## ")) blocks.push({ kind: "schedule", text: line.slice(3) });
    else if (line.startsWith("# ")) blocks.push({ kind: "clause", text: line.slice(2) });
    else if (line.trim() === "[[contents]]") blocks.push({ kind: "contents", clauses });
    else if (line.startsWith("@sign ")) {
      const [who, how] = line.slice(6).split("|");
      blocks.push({ kind: "sign", who: who!.trim(), how: (how ?? "").trim() });
    } else if (line.startsWith("|")) {
      const cells = line.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
      const last = blocks.at(-1);
      if (last?.kind === "table") last.rows.push(cells);
      else blocks.push({ kind: "table", rows: [cells] });
    } else if (line.startsWith("- ")) blocks.push({ kind: "bullet", text: line.slice(2) });
    else if (numbered) blocks.push({ kind: "numbered", number: numbered[1]!, depth: numbered[1]!.split(".").length, text: numbered[2]! });
    else blocks.push({ kind: "paragraph", text: line, ...(!afterBlank && blocks.at(-1)?.kind === "paragraph" && { joined: true }) });
  }
  return blocks;
}

/**
 * The cover page and the rest (the owner, 2026-12-01): everything before the contents — the
 * logo, the title and the parties — is centred on a first page of its own; the contents follow
 * on the second, and the clauses start on the third. No contents, no cover.
 */
export function splitCover(blocks: AgreementBlock[]) {
  const at = blocks.findIndex((block) => block.kind === "contents");
  return at > 0 ? { cover: blocks.slice(0, at), rest: blocks.slice(at) } : { cover: [], rest: blocks };
}

/** The [missing: …] gaps left in a filled agreement. */
export const agreementGaps = (text: string) => [...new Set([...text.matchAll(/\[missing: ([^\]]+)\]/g)].map((match) => match[1]!))];

/** "4. PAYMENT TERMS" → its number and heading. */
export function splitClause(clause: string) {
  const match = /^(\d+(?:\.\d+)*\.?)\s+(.*)$/.exec(clause.trim());
  return match ? { number: match[1]!.endsWith(".") ? match[1]! : `${match[1]}.`, heading: match[2]! } : { number: "", heading: clause.trim() };
}
