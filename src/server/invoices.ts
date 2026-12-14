import { put } from "@vercel/blob";
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { PrismaClient } from "generated/prisma";
import { dayKey } from "~/lib/dates";
import { paymentAmount, withTaxes } from "~/lib/finance";
import { storedLink } from "~/lib/file-link";
import { invoiceCity, invoiceDueOn, invoiceMoney, invoiceText, ordinal, purchaseOrder, type InvoiceRoom } from "~/lib/invoice";
import { filesConfigured, STORED_FILE_PREFIX } from "~/server/files";

/**
 * Client invoices made from OS in AbaNinja (doc §7.2, the owner 2026-12-14): what an invoice for
 * one payment of a client contract says, worked out from the contract, its rooms and its event;
 * and the schedule — the contract's rooms and payments, in our green and purple — joined behind
 * AbaNinja's invoice as one PDF, as the team made them by hand.
 */

const DAY_MS = 86_400_000;

export type ScheduleLine = { property: string; city: string | null; roomType: string; rooms: number; checkIn: Date; checkOut: Date; rateCents: number | null };

/** A contract's rooms: its offer's lines, or — a contract entered by hand — the nights sold under it, run by run. */
async function contractRooms(db: PrismaClient, contractId: string, offerLines: { rooms: number; checkIn: Date; checkOut: Date; rateCents: number; category: { name: string; property: { name: string; city: string | null } } }[] | null) {
  if (offerLines?.length)
    return offerLines.map((line) => ({ property: line.category.property.name, city: line.category.property.city, roomType: line.category.name, rooms: line.rooms, checkIn: line.checkIn, checkOut: line.checkOut, rateCents: line.rateCents }));
  const nights = await db.roomNight.findMany({
    where: { salesContractId: contractId },
    select: { date: true, sellPriceCents: true, slotId: true, slot: { select: { category: { select: { name: true, property: { select: { name: true, city: true } } } } } } },
    orderBy: [{ slotId: "asc" }, { date: "asc" }],
  });
  // Each room's nights in unbroken runs at one rate; runs alike counted together.
  const runs = new Map<string, ScheduleLine>();
  let current: { slotId: string; start: Date; last: Date; rate: number | null; property: string; city: string | null; roomType: string } | null = null;
  const close = () => {
    if (!current) return;
    const checkOut = new Date(current.last.getTime() + DAY_MS);
    const key = [current.property, current.roomType, dayKey(current.start), dayKey(checkOut), current.rate].join("|");
    const run = runs.get(key) ?? { property: current.property, city: current.city, roomType: current.roomType, rooms: 0, checkIn: current.start, checkOut, rateCents: current.rate };
    run.rooms += 1;
    runs.set(key, run);
  };
  for (const night of nights) {
    const property = night.slot.category.property.name;
    const city = night.slot.category.property.city;
    const roomType = night.slot.category.name;
    if (current && current.slotId === night.slotId && current.rate === night.sellPriceCents && night.date.getTime() - current.last.getTime() === DAY_MS) {
      current.last = night.date;
      continue;
    }
    close();
    current = { slotId: night.slotId, start: night.date, last: night.date, rate: night.sellPriceCents, property, city, roomType };
  }
  close();
  return [...runs.values()];
}

/** Everything an invoice for this payment needs, and what stops it being made. */
export async function invoiceDraft(db: PrismaClient, paymentId: string, invoiceDate: Date) {
  const payment = await db.contractPayment.findUniqueOrThrow({
    where: { id: paymentId },
    select: {
      id: true,
      description: true,
      dueOn: true,
      percentBasisPoints: true,
      amountCents: true,
      plusTaxes: true,
      invoiceNumber: true,
      invoiceUrl: true,
      contract: {
        select: {
          id: true,
          party: true,
          name: true,
          totalCents: true,
          taxCents: true,
          currency: true,
          signedOn: true,
          paymentInstructions: true,
          payments: { select: { id: true, dueOn: true, description: true, percentBasisPoints: true, amountCents: true, plusTaxes: true }, orderBy: [{ dueOn: "asc" }, { createdAt: "asc" }] },
          event: { select: { name: true, city: true, invoiceCode: true, abaninjaProductCode: true } },
          client: {
            select: { id: true, name: true, invoiceInstructions: true, abaninjaCompanyUuid: true, abaninjaAddressUuid: true, abaninjaCustomerNumber: true, abaninjaName: true },
          },
          salesRequest: { select: { invoiceInstructions: true, tradeName: true } },
          offer: {
            select: {
              inclusions: true,
              lines: { select: { rooms: true, checkIn: true, checkOut: true, rateCents: true, category: { select: { name: true, property: { select: { name: true, city: true } } } } }, orderBy: { position: "asc" } },
              payments: { select: { onSignature: true }, orderBy: { position: "asc" } },
            },
          },
        },
      },
    },
  });
  const contract = payment.contract;
  const index = contract.payments.findIndex((one) => one.id === payment.id);
  const amountCents = paymentAmount(payment, contract);
  const onSignature =
    /signature/i.test(payment.description) ||
    Boolean(contract.signedOn && payment.dueOn.getTime() <= contract.signedOn.getTime()) ||
    Boolean(contract.offer?.payments[index]?.onSignature);
  const dueOn = invoiceDueOn({ dueOn: payment.dueOn, onSignature }, invoiceDate);
  const lines = await contractRooms(db, contract.id, contract.offer?.lines ?? null);
  const currency = contract.currency ?? "USD";
  const totalCents = withTaxes(contract);

  const problems: string[] = [];
  if (contract.party !== "CLIENT" || !contract.client) problems.push("Only a client contract's payments are invoiced.");
  if (!contract.event.invoiceCode || !contract.event.abaninjaProductCode)
    problems.push(`${contract.event.name} has no invoice code or AbaNinja product code yet — set them on the event's details.`);
  if (amountCents === null) problems.push("This payment has no amount — the contract needs its total.");
  if (payment.invoiceNumber) problems.push(`This payment was already invoiced: ${payment.invoiceNumber}.`);

  const rooms: InvoiceRoom[] = lines.map((line) => ({ property: line.property, roomType: line.roomType, rooms: line.rooms }));
  return {
    payment,
    contract,
    client: contract.client,
    instalment: index + 1,
    onSignature,
    amountCents: amountCents ?? 0,
    currency,
    totalCents,
    dueOn,
    lines,
    inclusions: (contract.offer?.inclusions ?? "").split("\n").map((one) => one.trim()).filter(Boolean),
    reference: purchaseOrder(contract.paymentInstructions, contract.salesRequest?.invoiceInstructions, contract.client?.invoiceInstructions),
    text: invoiceText({
      eventCode: contract.event.invoiceCode ?? "[invoice code]",
      ...invoiceCity(contract.event.city, lines),
      rooms,
      totalCents,
      currency,
      dueOn,
      instalment: index + 1,
      percentBasisPoints: payment.percentBasisPoints,
      amountCents: amountCents ?? 0,
    }),
    problems,
  };
}

// --- The schedule page ------------------------------------------------------------------

const PURPLE = rgb(0x5f / 255, 0x4f / 255, 0xc9 / 255);
const LIME = rgb(0xce / 255, 0xfa / 255, 0x05 / 255);
const NAVY = rgb(0x1e / 255, 0x2e / 255, 0x5d / 255);
const LINE = rgb(0.2, 0.2, 0.2);
const WHITE = rgb(1, 1, 1);

/** Text the standard font can draw: anything it can't becomes "?". */
function drawable(font: PDFFont, text: string) {
  return [...text]
    .map((char) => {
      try {
        font.encodeText(char);
        return char;
      } catch {
        return "?";
      }
    })
    .join("");
}

function wrap(font: PDFFont, text: string, size: number, width: number) {
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && line) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

function cell(page: PDFPage, font: PDFFont, text: string, x: number, y: number, w: number, h: number, opts: { fill?: ReturnType<typeof rgb>; color?: ReturnType<typeof rgb>; size?: number; border?: boolean } = {}) {
  const size = opts.size ?? 8;
  if (opts.fill) page.drawRectangle({ x, y: y - h, width: w, height: h, color: opts.fill });
  if (opts.border) page.drawRectangle({ x, y: y - h, width: w, height: h, borderColor: LINE, borderWidth: 0.5 });
  const lines = wrap(font, text, size, w - 8).map((line) => drawable(font, line));
  const lead = size + 2;
  let ty = y - h / 2 + ((lines.length - 1) * lead) / 2 - size / 2.8;
  for (const line of lines) {
    page.drawText(line, { x: x + w / 2 - font.widthOfTextAtSize(line, size) / 2, y: ty, size, font, color: opts.color ?? NAVY });
    ty -= lead;
  }
}

const shortDate = (date: Date) => `${date.getUTCDate()} ${date.toLocaleString("en-GB", { month: "short", timeZone: "UTC" })} ${String(date.getUTCFullYear()).slice(2)}`;

/** The schedule: the contract's rooms, their dates and rates, and its payment plan — one landscape page, more if long. */
export async function schedulePdf(input: {
  title: string;
  currency: string;
  lines: ScheduleLine[];
  inclusions: string[];
  totalCents: number | null;
  payments: { label: string; when: string; share: string; amountCents: number | null }[];
}) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(await readFile(path.join(process.cwd(), "public", "agreement-logo.png")));
  const W = 842;
  const H = 595;
  const left = 40;
  const widths = [110, 110, 55, 70, 70, 55, 85, 95, 112];
  const heads = ["Property Name", "Room Type", "No. of Rooms", "Check-In Date", "Check-Out Date", "No. of Nights", "Rate per room per night", "Subtotal Price per period", "Notes"];
  const tableW = widths.reduce((a, b) => a + b, 0);
  const rowH = 30;

  let page = pdf.addPage([W, H]);
  let y = H - 40;
  const header = () => {
    const lw = 150;
    page.drawImage(logo, { x: W / 2 - lw / 2, y: y - lw / 4, width: lw, height: lw / 4 });
    y -= lw / 4 + 18;
    cell(page, bold, input.title, left, y, tableW, 36, { fill: LIME, color: NAVY, size: 15, border: true });
    y -= 36;
    let x = left;
    heads.forEach((head, i) => {
      cell(page, bold, head, x, y, widths[i]!, 34, { fill: PURPLE, color: WHITE, size: 8 });
      x += widths[i]!;
    });
    y -= 34;
  };
  header();

  const notes = input.inclusions.map((one) => `- ${one}`).join("\n");
  let roomNights = 0;
  let rooms = 0;
  // The notes column spans the rows of each page, its words on the first.
  const notesX = left + tableW - widths[8]!;
  let notesTop = y;
  let firstPage = true;
  const closeNotes = () => {
    const height = notesTop - y;
    if (height <= 0) return;
    page.drawRectangle({ x: notesX, y, width: widths[8]!, height, borderColor: LINE, borderWidth: 0.5 });
    if (firstPage && notes) {
      let ty = notesTop - 12;
      for (const line of wrap(font, notes, 7, widths[8]! - 8)) {
        if (ty < y + 4) break;
        page.drawText(drawable(font, line), { x: notesX + 4, y: ty, size: 7, font, color: NAVY });
        ty -= 9;
      }
    }
  };
  input.lines.forEach((line) => {
    if (y - rowH < 140) {
      closeNotes();
      firstPage = false;
      page = pdf.addPage([W, H]);
      y = H - 40;
      header();
      notesTop = y;
    }
    const nights = Math.round((line.checkOut.getTime() - line.checkIn.getTime()) / DAY_MS);
    roomNights += nights * line.rooms;
    rooms += line.rooms;
    const values = [
      line.property,
      line.roomType,
      String(line.rooms),
      shortDate(line.checkIn),
      shortDate(line.checkOut),
      String(nights),
      line.rateCents === null ? "—" : invoiceMoney(line.rateCents, input.currency),
      line.rateCents === null ? "—" : invoiceMoney(line.rateCents * nights * line.rooms, input.currency),
    ];
    let x = left;
    values.forEach((value, c) => {
      cell(page, c === 0 ? bold : font, value, x, y, widths[c]!, rowH, { border: true });
      x += widths[c]!;
    });
    y -= rowH;
  });
  // Notes need room: at least their lines, beside a short table.
  const notesNeed = firstPage && notes ? wrap(font, notes, 7, widths[8]! - 8).length * 9 + 10 : 0;
  if (notesTop - y < notesNeed) {
    const extra = notesNeed - (notesTop - y);
    let x = left;
    for (const w of widths.slice(0, 8)) {
      page.drawRectangle({ x, y: y - extra, width: w, height: extra, borderColor: LINE, borderWidth: 0.5 });
      x += w;
    }
    y -= extra;
  }
  closeNotes();
  // Totals row.
  const totals = [
    "",
    "",
    String(rooms),
    "",
    "Total RN",
    String(roomNights),
    "GRAND TOTAL",
    input.totalCents === null ? "—" : invoiceMoney(input.totalCents, input.currency),
    "",
  ];
  let x = left;
  totals.forEach((value, c) => {
    cell(page, bold, value, x, y, widths[c]!, 22, { fill: PURPLE, color: WHITE, size: 8 });
    x += widths[c]!;
  });
  y -= 34;

  // The payment plan, centred.
  const pw = [90, 100, 70, 100];
  const ptotal = pw.reduce((a, b) => a + b, 0);
  if (y - 28 * (input.payments.length + 1) < 30) {
    page = pdf.addPage([W, H]);
    y = H - 60;
  }
  for (const payment of input.payments) {
    let px = W / 2 - ptotal / 2;
    [payment.label, payment.when, payment.share, payment.amountCents === null ? "—" : invoiceMoney(payment.amountCents, input.currency)].forEach((value, c) => {
      cell(page, bold, value, px, y, pw[c]!, 28, { fill: PURPLE, color: WHITE, size: 9 });
      px += pw[c]!;
    });
    y -= 28;
  }
  let px = W / 2 - ptotal / 2;
  cell(page, bold, "GRAND TOTAL", px, y, pw[0]! + pw[1]!, 28, { fill: LIME, color: NAVY, size: 9 });
  px += pw[0]! + pw[1]!;
  cell(page, bold, "100%", px, y, pw[2]!, 28, { fill: LIME, color: NAVY, size: 9 });
  px += pw[2]!;
  cell(page, bold, input.totalCents === null ? "—" : invoiceMoney(input.totalCents, input.currency), px, y, pw[3]!, 28, { fill: LIME, color: NAVY, size: 9 });
  return pdf;
}

/** The schedule for a draft: titled "BBC - Schedule 2.1 - Hotel Carmel". */
export function scheduleFor(draft: Awaited<ReturnType<typeof invoiceDraft>>, clientShort: string) {
  const properties = [...new Set(draft.lines.map((line) => line.property))].join(", ");
  const payments = draft.contract.payments.map((full, i) => {
    const signature =
      /signature/i.test(full.description) || Boolean(draft.contract.signedOn && full.dueOn.getTime() <= draft.contract.signedOn.getTime()) || (i === 0 && draft.onSignature && full.id === draft.payment.id);
    return {
      label: `${ordinal(i + 1)} Payment`,
      when: signature ? "on signature" : shortDate(full.dueOn),
      share: full.percentBasisPoints === null ? "" : `${Number((full.percentBasisPoints / 100).toFixed(2))}%`,
      amountCents: paymentAmount(full, draft.contract),
    };
  });
  return schedulePdf({
    title: `${clientShort} - Schedule 2.1${properties ? ` - ${properties}` : ""}`,
    currency: draft.currency,
    lines: draft.lines,
    inclusions: draft.inclusions,
    totalCents: draft.totalCents,
    payments,
  });
}

/** AbaNinja's invoice with the schedule behind it, as one PDF. */
export async function joinPdfs(invoice: Uint8Array, schedule: PDFDocument) {
  const joined = await PDFDocument.load(invoice);
  const pages = await joined.copyPages(schedule, schedule.getPageIndices());
  for (const page of pages) joined.addPage(page);
  return joined.save();
}

/** Keep the PDF in the site's file store; returns its link for the payment's invoice field. */
export async function storeInvoicePdf(db: PrismaClient, bytes: Uint8Array, name: string, userId: string) {
  if (!filesConfigured()) throw new Error("The file store is not set up on this site.");
  const blob = await put(`${STORED_FILE_PREFIX}invoices/${name}`, Buffer.from(bytes), { access: "private", contentType: "application/pdf", addRandomSuffix: true });
  const file = await db.storedFile.create({ data: { pathname: blob.pathname, name, contentType: "application/pdf", size: bytes.length, uploadedById: userId } });
  return storedLink(file.id, file.name);
}
