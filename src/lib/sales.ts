import type { LostReason, SalesRequestStage, WaitingOn } from "generated/prisma";

/**
 * The words for a sales request (doc §4.11): where it stands, and the fields a
 * request is made of, labelled once so the form, the page and the history
 * all say the same thing.
 */

export const salesStageLabels: Record<SalesRequestStage, string> = {
  INITIAL_INTEREST: "Initial interest",
  SPECIFY: "Specify",
  PROPOSAL_SENT: "Proposal sent",
  NEGOTIATION: "Negotiation",
  CONTRACTED: "Contracted",
  LOST: "Lost/Declined",
};

export const salesStageHints: Record<SalesRequestStage, string> = {
  INITIAL_INTEREST: "The client has asked. We are finding out exactly what they need.",
  SPECIFY: "The details are in. We are sourcing properties and preparing a rate card.",
  PROPOSAL_SENT: "The client has a rate card and we are waiting for their answer.",
  NEGOTIATION: "The client is interested and terms are being agreed — rooms may be held for them.",
  CONTRACTED: "The client has signed and their contract is registered. Closed.",
  LOST: "The client declined, went elsewhere, never replied or let their block go. Closed.",
};

/** Still being worked, in the order a request moves through them. */
export const openStages: SalesRequestStage[] = ["INITIAL_INTEREST", "SPECIFY", "PROPOSAL_SENT", "NEGOTIATION"];
/** The ways a request ends. */
export const closedStages: SalesRequestStage[] = ["CONTRACTED", "LOST"];
export const salesStageOrder: SalesRequestStage[] = [...openStages, ...closedStages];

export const isClosed = (stage: SalesRequestStage) => closedStages.includes(stage);

export const salesStageStyles: Record<SalesRequestStage, string> = {
  INITIAL_INTEREST: "bg-[#fff4e0] text-[#a15c00]",
  SPECIFY: "bg-[#e6f0fb] text-[#1d5fa8]",
  PROPOSAL_SENT: "bg-[#ffe9e0] text-[#b33f12]",
  NEGOTIATION: "bg-brand-50 text-brand-800",
  CONTRACTED: "bg-[#e3f8ee] text-[#0a7a47]",
  LOST: "bg-[#fde8ec] text-[#a3243d]",
};

/** Why a request was lost or declined, chosen when it is closed that way. */
export const lostReasonLabels: Record<LostReason, string> = {
  NOT_INTERESTED: "Not interested",
  DECLINED: "Declined",
  NO_REPLY: "No reply",
  RELEASED: "Released",
};
export const lostReasonHints: Record<LostReason, string> = {
  NOT_INTERESTED: "Not one to take further — closed rather than deleted, so it stays on record.",
  DECLINED: "The client went elsewhere or dropped the plan.",
  NO_REPLY: "The client never came back to us.",
  RELEASED: "The client let their block go.",
};

/**
 * What an open request is waiting on (doc §4.11, 2026-10-30), chosen under
 * Mark as… beside the ways it can end. It says where the request stands
 * within its stage; it never moves the stage, and it is cleared once the
 * request closes.
 */
export const waitingOnLabels: Record<WaitingOn, string> = {
  CONTRACT_SENT: "Contract sent",
  AWAITING_APPROVAL: "Waiting for approval",
  PENDING: "Pending",
};
export const waitingOnHints: Record<WaitingOn, string> = {
  CONTRACT_SENT: "The agreement or addendum is with the client; we are waiting for the signed copy.",
  AWAITING_APPROVAL: "The client is getting it approved on their side.",
  PENDING: "On hold — waiting on something else before it moves.",
};
export const waitingOnOrder: WaitingOn[] = ["CONTRACT_SENT", "AWAITING_APPROVAL", "PENDING"];

/** The client's initial interest, as they put it. */
export const interestFields = [
  { key: "description", label: "What they asked for", placeholder: "In their words — \"About 15 rooms for our team, close to the Expo, in July\"" },
  { key: "location", label: "Location and/or property", placeholder: "Santa Monica, within an hour by public transport" },
  { key: "rooms", label: "No. of rooms / room category / occupancy", placeholder: "35–40 twin rooms, 10–20 single rooms" },
  { key: "period", label: "Period", placeholder: "7 – 31 July 2028" },
  { key: "budget", label: "Budget / proposed rate", placeholder: "About USD 100 per person per night" },
  { key: "prePost", label: "Pre and post", placeholder: "Two nights before, one after" },
  { key: "rateIncludes", label: "Rate includes", placeholder: "Breakfast, Wi-Fi" },
  { key: "extraServices", label: "Extra services required", placeholder: "Meeting room, laundry" },
] as const;

/** What the lawyers need to draw up the contract. */
export const contractingFields = [
  { key: "tradeName", label: "Trade name", placeholder: "Österreichisches Olympisches Comité" },
  { key: "companyAddress", label: "Company address", placeholder: "Street, postcode, city, country" },
  { key: "vatNumber", label: "VAT number" },
  { key: "registrationNumber", label: "Registration number" },
  { key: "signatory1Name", label: "Name of signatory 1" },
  { key: "signatory1Designation", label: "Designation of signatory 1", placeholder: "Secretary General" },
  { key: "signatory2Name", label: "Name of signatory 2" },
  { key: "signatory2Designation", label: "Designation of signatory 2" },
  { key: "contractContacts", label: "Contact persons", placeholder: "Name, job title, email — one person per line" },
  { key: "invoiceInstructions", label: "Where to send invoices", placeholder: "accounts@… — or the portal to upload to, and any PO number to quote" },
  { key: "propertyNameAndAddress", label: "Hotel / apartments and address" },
  { key: "paymentSchedule", label: "Payment schedule" },
  { key: "cancellationPolicy", label: "Cancellation policy" },
  { key: "otherServices", label: "Other services / facilities, with rate" },
] as const;

export type InterestKey = (typeof interestFields)[number]["key"];

/**
 * What a request said in words before its details had fields of their own
 * (doc §4.11): kept, and shown under More detail where a request has any.
 */
export const earlierInterestFields = interestFields.filter((field) => field.key !== "description");
export type ContractingKey = (typeof contractingFields)[number]["key"];

/**
 * The contracting details the client fills in themselves, through the link
 * (doc §4.11) — their company and who signs. The rest are our terms, and are
 * never shown to them.
 */
export const clientContractingKeys = [
  "tradeName",
  "companyAddress",
  "vatNumber",
  "registrationNumber",
  "signatory1Name",
  "signatory1Designation",
  "signatory2Name",
  "signatory2Designation",
  "contractContacts",
  "invoiceInstructions",
] as const satisfies readonly ContractingKey[];

export type ClientContractingKey = (typeof clientContractingKeys)[number];

/** A contact person for the contract, as the link's form asks for one. */
export type ContractContact = { name: string; jobTitle: string; email: string };

/** "Name, Job title, email" per line — how the contact persons are kept. */
export function joinContractContacts(people: ContractContact[]) {
  return people
    .map((person) => [person.name, person.jobTitle, person.email].map((part) => part.trim().replace(/,/g, " ")).filter(Boolean).join(", "))
    .filter(Boolean)
    .join("\n");
}

/** The lines back into people; a line in another shape is kept whole as the name. */
export function splitContractContacts(text: string | null): ContractContact[] {
  return (text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(",").map((part) => part.trim());
      const email = parts.length > 1 && parts[parts.length - 1]!.includes("@") ? parts.pop()! : "";
      return parts.length === 2 ? { name: parts[0]!, jobTitle: parts[1]!, email } : { name: parts.join(", "), jobTitle: "", email };
    });
}

/**
 * What a client can ask for, line by line (doc §4.11): units — a hotel room,
 * or a whole apartment of a size. Anything else is said in words.
 */
export const roomTypeGroups = [
  {
    kind: "HOTEL",
    label: "Hotel rooms",
    types: [
      { name: "Single room", short: "Single" },
      { name: "Double room", short: "Double" },
      { name: "Twin room", short: "Twin" },
      { name: "Triple room", short: "Triple" },
      { name: "Suite", short: "Suite" },
    ],
  },
  {
    kind: "APARTMENT",
    label: "Apartments",
    types: [
      { name: "Studio apartment", short: "Studio" },
      { name: "1-bedroom apartment", short: "1 bedroom" },
      { name: "2-bedroom apartment", short: "2 bedrooms" },
      { name: "3-bedroom apartment", short: "3 bedrooms" },
      { name: "4-bedroom apartment", short: "4 bedrooms" },
    ],
  },
] as const;


/** The currency of an event's country, to start a budget in (doc §4.11); euros when it is not known. */
export function currencyForCountry(country: string | null | undefined) {
  const name = (country ?? "").trim().toLowerCase();
  const byCountry: Record<string, string> = {
    "united states": "USD", usa: "USD", us: "USD", "united states of america": "USD",
    switzerland: "CHF", "united kingdom": "GBP", uk: "GBP", england: "GBP", scotland: "GBP",
    "saudi arabia": "SAR", "united arab emirates": "AED", uae: "AED", qatar: "QAR",
    canada: "CAD", australia: "AUD", japan: "JPY", "new zealand": "NZD", norway: "NOK", sweden: "SEK", denmark: "DKK",
  };
  return byCountry[name] ?? "EUR";
}

export type RoomTypeShort = (typeof roomTypeGroups)[number]["types"][number]["short"];

/**
 * Which of the few room types above a hotel's own room category is (doc §3.9,
 * the owner 2026-11-17: filters "should only be a few") — read from its name,
 * its beds and its bedrooms, since every hotel names its rooms its own way.
 * Null when it cannot be told (a bare room number, say).
 */
export function roomTypeOf(category: {
  name: string;
  bedrooms?: number | null;
  bedConfiguration?: string | null;
  capacity?: number | null;
}): RoomTypeShort | null {
  const name = category.name.toLowerCase();
  const beds = (category.bedConfiguration ?? "").toLowerCase();
  const words = `${name} ${beds}`;
  if (/\bstudio\b/.test(words)) return "Studio";
  const bedroomsInName = /(\d)\s*[- ]?\s*(?:bed ?rooms?|br)\b/.exec(name)?.[1];
  const bedrooms = category.bedrooms ?? (bedroomsInName ? Number(bedroomsInName) : null);
  const apartment = /\b(apartments?|apts?|condos?|residences?|homes?|houses?|villas?)\b/.test(name) || (category.bedrooms != null && !/\bsuite\b/.test(name));
  if (apartment && bedrooms) return bedrooms >= 4 ? "4 bedrooms" : bedrooms === 3 ? "3 bedrooms" : bedrooms === 2 ? "2 bedrooms" : "1 bedroom";
  if (/\bsuites?\b/.test(name)) return "Suite";
  if (/\btriple\b/.test(words)) return "Triple";
  // Two beds — twin, double-double, two queens — is a twin.
  if (/\btwin\b|\bdouble (queen|double|full)\b|\b(two|2) (queen|double|full|king|beds?)\b|\bqueen[- ]queen\b|\bqq\b/.test(words)) return "Twin";
  if (/\bsingle\b/.test(words)) return "Single";
  if (/\b(king|queen|double|full|standard|deluxe|superior|classic|room|run of house|roh)\b/.test(words)) return "Double";
  if (apartment) return "1 bedroom";
  return null;
}
