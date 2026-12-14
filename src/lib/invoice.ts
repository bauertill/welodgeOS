/**
 * A client invoice's wording, as We Lodge AG writes it in AbaNinja (doc §7.2; the owner's
 * invoices R0234–R0250, 2026-12-14): the event's code, "Accommodation in <city>", each
 * property with its rooms, the contract's total, the settlement date, which instalment
 * and its share, and that VAT is 0%. Pure, so the popup and the server word it alike.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "13 October 2026". */
export const invoiceDay = (date: Date) => `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;

/** "1st", "2nd", "3rd", "4th"… */
export function ordinal(n: number) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

const SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£" };

/** "$429,640.00", "€4,680.00", "CHF 1,200.00" — as on the invoices. */
export function invoiceMoney(cents: number, currency: string) {
  const amount = (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const symbol = SYMBOLS[currency];
  return symbol ? `${symbol}${amount}` : `${currency} ${amount}`;
}

export type InvoiceRoom = { property: string; roomType: string; rooms: number };

/** Rooms of one type at one property, added together, in the order first seen. */
export function roomsByProperty(rooms: InvoiceRoom[]) {
  const properties = new Map<string, Map<string, number>>();
  for (const room of rooms) {
    const types = properties.get(room.property) ?? new Map<string, number>();
    types.set(room.roomType, (types.get(room.roomType) ?? 0) + room.rooms);
    properties.set(room.property, types);
  }
  return [...properties].map(([property, types]) => ({ property, types: [...types].map(([roomType, count]) => ({ roomType, count })) }));
}

/**
 * Where the invoice says the accommodation is. An event in one city (LA28) names it; an event in
 * several (the Women's World Cup, city "Many") names the contract's hotels' cities instead and
 * heads the invoice as those were written, "WWC - Rio Accommodation (1st Inst)" (R0254).
 */
export function invoiceCity(eventCity: string | null, rooms: { city: string | null }[]) {
  const several = !eventCity?.trim() || /^(many|various|multiple|several)\b/i.test(eventCity.trim());
  if (!several) return { city: eventCity, multiCity: false };
  const cities = [...new Set(rooms.map((room) => room.city?.trim()).filter((city): city is string => Boolean(city)))];
  return { city: cities.length ? cities.join(" / ") : null, multiCity: true };
}

export function invoiceText(input: {
  eventCode: string;
  city: string | null;
  /** An event in several cities: the invoice is headed with the hotels' city (invoiceCity). */
  multiCity?: boolean;
  rooms: InvoiceRoom[];
  totalCents: number | null;
  currency: string;
  dueOn: Date;
  instalment: number;
  percentBasisPoints: number | null;
  amountCents: number;
}) {
  const blocks = [
    input.multiCity
      ? [`${input.eventCode} - ${input.city ?? "[city]"} Accommodation (${ordinal(input.instalment)} Inst)`]
      : [input.eventCode, `Accommodation in ${input.city ?? "[city]"}`],
    ...roomsByProperty(input.rooms).map(({ property, types }) => [`${property}:`, ...types.map((one) => `${one.count} x ${one.roomType}`)]),
    ["Accommodation cost as per attached list", ...(input.totalCents !== null ? [`Total Cost: ${invoiceMoney(input.totalCents, input.currency)}`] : [])],
    ["Settlement Date:", invoiceDay(input.dueOn)],
    [
      `${ordinal(input.instalment)} Installment:`,
      input.percentBasisPoints !== null
        ? `${Number((input.percentBasisPoints / 100).toFixed(2))}% Payment = ${invoiceMoney(input.amountCents, input.currency)}`
        : `Payment = ${invoiceMoney(input.amountCents, input.currency)}`,
    ],
    ["VAT rate of 0% included in total amount"],
  ];
  return blocks.map((lines) => lines.join("\n")).join("\n\n");
}

/**
 * When the invoice is due (the owner, 2026-12-14): a payment due on signature — or already due —
 * seven days after the invoice; every other payment on its own due date.
 */
export function invoiceDueOn(payment: { dueOn: Date; onSignature: boolean }, invoiceDate: Date) {
  const seven = new Date(Date.UTC(invoiceDate.getUTCFullYear(), invoiceDate.getUTCMonth(), invoiceDate.getUTCDate() + 7));
  return payment.onSignature || payment.dueOn.getTime() <= invoiceDate.getTime() ? seven : payment.dueOn;
}

/** The client's PO, where their invoice instructions quote one ("quoting PO 4500123") — the invoice's reference. */
export function purchaseOrder(...texts: (string | null | undefined)[]) {
  for (const text of texts) {
    const found = /\bP\.?O\.?(?![a-z])\s*(?:number|no\.?|#|:)?\s*(\d[\dA-Z-]{3,})/i.exec(text ?? "");
    if (found) return `PO${found[1]}`;
  }
  return "";
}

/** "R0234_BBC_$85,928.00_261013.pdf" — as the invoices are named on the shared drive. */
export function invoiceFileName(number: string, client: string, amountCents: number, currency: string, dueOn: Date) {
  const short = (client.split(/[\s(]/)[0] ?? client).replace(/[^\p{L}\p{N}&-]/gu, "") || "Client";
  const day = `${String(dueOn.getUTCFullYear()).slice(2)}${String(dueOn.getUTCMonth() + 1).padStart(2, "0")}${String(dueOn.getUTCDate()).padStart(2, "0")}`;
  return `${number}_${short}_${invoiceMoney(amountCents, currency)}_${day}.pdf`;
}
