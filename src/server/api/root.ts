import { opsCaseRouter } from "~/server/api/routers/ops-case";
import { activityRouter } from "~/server/api/routers/activity";
import { briefingRouter } from "~/server/api/routers/briefing";
import { costAnalysisRouter } from "~/server/api/routers/cost-analysis";
import { acquireRouter } from "~/server/api/routers/acquire";
import { amenityRouter } from "~/server/api/routers/amenity";
import { auditRouter } from "~/server/api/routers/audit";
import { chatRouter } from "~/server/api/routers/chat";
import { clientRouter } from "~/server/api/routers/client";
import { emailRouter } from "~/server/api/routers/email";
import { eventRouter } from "~/server/api/routers/event";
import { exchangeRouter } from "~/server/api/routers/exchange";
import { financeRouter } from "~/server/api/routers/finance";
import { opsDetailRouter } from "~/server/api/routers/ops-detail";
import { invoiceRouter } from "~/server/api/routers/invoice";
import { inventoryRouter } from "~/server/api/routers/inventory";
import { roomMoveRouter } from "~/server/api/routers/room-move";
import { mapLayerRouter } from "~/server/api/routers/map-layer";
import { mediaRouter } from "~/server/api/routers/media";
import { factsheetRouter } from "~/server/api/routers/factsheet";
import { mondayImportRouter } from "~/server/api/routers/monday-import";
import { quotationRouter } from "~/server/api/routers/quotation";
import { rateCardRouter } from "~/server/api/routers/rate-card";
import { placeRouter } from "~/server/api/routers/place";
import { propertyRouter } from "~/server/api/routers/property";
import { providerRouter } from "~/server/api/routers/provider";
import { contractorRouter } from "~/server/api/routers/contractor";
import { partnerRouter } from "~/server/api/routers/partner";
import { clientServiceRouter } from "~/server/api/routers/client-service";
import { inspectionRouter } from "~/server/api/routers/inspection";
import { eventReportRouter } from "~/server/api/routers/event-report";
import { siteVisitRouter } from "~/server/api/routers/site-visit";
import { reportingRouter } from "~/server/api/routers/reporting";
import { salesRouter } from "~/server/api/routers/sales";
import { scoutingRouter } from "~/server/api/routers/scouting";
import { notificationRouter } from "~/server/api/routers/notification";
import { offerRouter } from "~/server/api/routers/offer";
import { staggerRouter } from "~/server/api/routers/stagger";
import { artifactRouter } from "~/server/api/routers/artifact";
import { taskRouter } from "~/server/api/routers/task";
import { filesRouter } from "~/server/api/routers/files";
import { guestInfoRouter } from "~/server/api/routers/guest-info";
import { guestRoomRouter } from "~/server/api/routers/guest-room";
import { roomingRouter } from "~/server/api/routers/rooming";
import { teamTagRouter } from "~/server/api/routers/team-tag";
import { travelRouter } from "~/server/api/routers/travel";
import { updateRouter } from "~/server/api/routers/update";
import { userRouter } from "~/server/api/routers/user";
import { createCallerFactory, createTRPCRouter } from "~/server/api/trpc";

/**
 * The primary router. Phases 1 and 2 — operations routers arrive with Phase 3,
 * alongside §6 of docs/product-scope.md.
 */
export const appRouter = createTRPCRouter({
  event: eventRouter,
  place: placeRouter,
  property: propertyRouter,
  provider: providerRouter,
  contractor: contractorRouter,
  partner: partnerRouter,
  clientService: clientServiceRouter,
  siteVisit: siteVisitRouter,
  eventReport: eventReportRouter,
  inspection: inspectionRouter,
  teamTag: teamTagRouter,
  stagger: staggerRouter,
  artifact: artifactRouter,
  scouting: scoutingRouter,
  quotation: quotationRouter,
  amenity: amenityRouter,
  clients: clientRouter,
  sales: salesRouter,
  email: emailRouter,
  mondayImport: mondayImportRouter,
  rateCard: rateCardRouter,
  offer: offerRouter,
  costAnalysis: costAnalysisRouter,
  activity: activityRouter,
  briefing: briefingRouter,
  acquire: acquireRouter,
  media: mediaRouter,
  factsheet: factsheetRouter,
  mapLayer: mapLayerRouter,
  inventory: inventoryRouter,
  roomMove: roomMoveRouter,
  finance: financeRouter,
  opsDetail: opsDetailRouter,
  invoice: invoiceRouter,
  exchange: exchangeRouter,
  reporting: reportingRouter,
  travel: travelRouter,
  user: userRouter,
  update: updateRouter,
  audit: auditRouter,
  chat: chatRouter,
  task: taskRouter,
  files: filesRouter,
  guestInfo: guestInfoRouter,
  guestRoom: guestRoomRouter,
  rooming: roomingRouter,
  opsCase: opsCaseRouter,
  notification: notificationRouter,
});

export type AppRouter = typeof appRouter;

/**
 * Create a server-side caller for the tRPC API.
 * @example
 * const trpc = createCaller(createContext);
 * const res = await trpc.event.list();
 */
export const createCaller = createCallerFactory(appRouter);
