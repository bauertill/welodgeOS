import type { PartnerKind, PartnerTopicStatus } from "generated/prisma";

/** What a partner is (doc §3.15) — the city, its tourism office, the permit office… */
export const partnerKindLabels: Record<PartnerKind, string> = {
  CITY: "City",
  TOURISM: "Tourism office",
  PERMITS: "Permits & licensing",
  POLICE: "Police & safety",
  ORGANISING_COMMITTEE: "Organising committee",
  GOVERNMENT: "Government",
  VENUE: "Venue",
  COMMUNITY: "Community & business group",
  OTHER: "Other",
};

export const partnerKinds = Object.keys(partnerKindLabels) as PartnerKind[];

/** Where something we are working on with a partner stands. */
export const partnerTopicStatusLabels: Record<PartnerTopicStatus, string> = {
  OPEN: "To start",
  IN_PROGRESS: "In discussion",
  AGREED: "Agreed",
  STALLED: "Stalled",
  CLOSED: "Closed",
};

export const partnerTopicStatuses = Object.keys(partnerTopicStatusLabels) as PartnerTopicStatus[];

export const partnerTopicStatusStyle: Record<PartnerTopicStatus, string> = {
  OPEN: "bg-ink-100 text-ink-700",
  IN_PROGRESS: "bg-brand-50 text-brand-700",
  AGREED: "bg-[#e3f8ee] text-[#0a7a47]",
  STALLED: "bg-[#fdf1dc] text-[#9a6512]",
  CLOSED: "bg-ink-50 text-ink-500",
};

/** A partner's page, on its event's Partners tab (doc §3.15). */
export const partnerHref = (eventId: string, partnerId: string) => `/events/${eventId}/partners/${partnerId}`;
