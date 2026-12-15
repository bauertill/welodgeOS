import type { Prisma, PrismaClient } from "generated/prisma";

import { addDays, dayKey, today } from "~/lib/dates";
import { contractHref, paymentAmount } from "~/lib/finance";
import { formatDate, formatMoney } from "~/lib/format";

/**
 * The payments that need attention (doc §7.1): not paid, and due within a week or already
 * overdue — to suppliers and from clients, across every event. The same rule makes the red
 * count beside Finances in the menu and the part of everyone's morning email (the team,
 * 2026-12-15: "show the number in red next to the finance and include those items in the daily
 * summary for everyone").
 */
export const ATTENTION_DAYS = 7;

export const paymentsDueWhere = (): Prisma.ContractPaymentWhereInput => ({
  status: { notIn: ["PAID", "REFUND"] },
  dueOn: { lte: addDays(today(), ATTENTION_DAYS) },
});

export type PaymentDue = {
  id: string;
  title: string;
  /** "2026-12-18" — the day it is due. */
  due: string;
  dueWords: string;
  party: "SUPPLIER" | "CLIENT";
  amount: string | null;
  event: string;
  link: string;
};

type Db = Prisma.TransactionClient | PrismaClient;

/** Every payment needing attention, the longest overdue first. */
export async function paymentsDue(db: Db): Promise<PaymentDue[]> {
  const payments = await db.contractPayment.findMany({
    where: paymentsDueWhere(),
    select: {
      id: true,
      description: true,
      dueOn: true,
      percentBasisPoints: true,
      amountCents: true,
      plusTaxes: true,
      contract: {
        select: {
          id: true,
          name: true,
          party: true,
          totalCents: true,
          taxCents: true,
          currency: true,
          eventId: true,
          event: { select: { name: true } },
          property: { select: { name: true } },
          client: { select: { name: true } },
          contractor: { select: { name: true } },
        },
      },
    },
    orderBy: [{ dueOn: "asc" }, { createdAt: "asc" }],
  });
  return payments.map((payment) => {
    const { contract } = payment;
    const amount = paymentAmount(payment, contract);
    const who = contract.property?.name ?? contract.contractor?.name ?? contract.client?.name ?? contract.name;
    return {
      id: payment.id,
      title: `${payment.description} — ${who}`,
      due: dayKey(payment.dueOn),
      dueWords: formatDate(payment.dueOn),
      party: contract.party === "SUPPLIER" ? "SUPPLIER" : "CLIENT",
      amount: amount !== null && contract.currency ? formatMoney(amount, contract.currency) : null,
      event: contract.event.name,
      link: contractHref(contract.eventId, contract.id),
    };
  });
}
