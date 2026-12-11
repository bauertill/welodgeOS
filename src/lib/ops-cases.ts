/**
 * The call log and additional requests on Operations (doc §6.14, Ami 2026-12-11): the words for
 * each kind of entry, shared by the server and the page.
 */
export type OpsCaseKind = "ISSUE" | "REQUEST";
export type OpsCaseStatus = "OPEN" | "IN_PROGRESS" | "DONE" | "DECLINED";
export type OpsCaseUrgency = "URGENT" | "NORMAL" | "LOW";
export type OpsChannel = "CALL" | "WHATSAPP" | "EMAIL" | "IN_PERSON" | "GUEST_PAGE" | "OTHER";

export const opsStatusLabels: Record<OpsCaseKind, Record<OpsCaseStatus, string>> = {
  ISSUE: { OPEN: "Open", IN_PROGRESS: "In progress", DONE: "Solved", DECLINED: "Not an issue" },
  REQUEST: { OPEN: "Asked", IN_PROGRESS: "Confirmed with the hotel", DONE: "Done", DECLINED: "Declined" },
};

export const opsStatusStyles: Record<OpsCaseStatus, string> = {
  OPEN: "bg-[#fbd5dc] text-[#8f1d35]",
  IN_PROGRESS: "bg-[#fde3c4] text-[#8a4b00]",
  DONE: "bg-[#d9f99d] text-[#2f4a00]",
  DECLINED: "bg-ink-100 text-ink-600",
};

export const opsUrgencyLabels: Record<OpsCaseUrgency, string> = { URGENT: "Urgent", NORMAL: "Normal", LOW: "Low" };

export const opsChannelLabels: Record<OpsChannel, string> = { CALL: "Call", WHATSAPP: "WhatsApp", EMAIL: "Email", IN_PERSON: "In person", GUEST_PAGE: "Their room page", OTHER: "Other" };

/** What guests most often ask for — a request can be anything else too. */
export const requestTypes = ["Extra bed", "Baby cot", "Early check-in", "Late check-out", "Extra night", "Room change", "Transfer", "Extra cleaning", "Extra towels / linen", "Parking"];

export const isOpen = (status: OpsCaseStatus) => status === "OPEN" || status === "IN_PROGRESS";

export const kindWords: Record<OpsCaseKind, { one: string; add: string; tab: string }> = {
  ISSUE: { one: "issue", add: "+ Log a call or issue", tab: "Call log" },
  REQUEST: { one: "request", add: "+ New request", tab: "Additional requests" },
};
