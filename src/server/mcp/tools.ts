import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { unitInput, visitInput } from "~/lib/site-visits";

import { createCaller } from "~/server/api/root";
import { actingVia } from "~/server/audit";
import { db } from "~/server/db";
import { geocode } from "~/server/places";
import { OFFER_PAGE_TEMPLATE } from "~/lib/offer-page-template";
import { rateOf, serviceTotals, withMarkup } from "~/lib/client-services";

/**
 * What Claude can do in WeLodge OS (doc §2.10), as the person who connected
 * it: look things up, and make everyday changes. Every tool calls the same
 * action the site's own pages call — so the same rules apply, and every
 * change is written to the history in that person's name, "via Claude". No
 * tool deletes or buys rooms. Since 2026-11-20 it can add properties,
 * hotel quotations and contracts (with their payments and deadlines) from a PDF
 * the person shares; since 2026-12-01 it can request or block rooms for a sales
 * request and make or change an offer (the owner: "MCP should be able to do
 * this"); since 2026-12-04 it can sell rooms to a sales request's client — from
 * a signed client contract, say (the owner: "we might upload a contract that has
 * sold rooms and the system should be able to do that") — always shown to the
 * person and confirmed first.
 */

type Person = { id: string; name: string | null; email: string | null; image: string | null };

/** Nulls, empty strings and empty lists left out — less for Claude to read. */
const tidy = (value: unknown) =>
  JSON.stringify(
    value,
    (_, v: unknown) => (v === null || v === "" || (Array.isArray(v) && v.length === 0) ? undefined : v),
    1,
  );
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "A date as YYYY-MM-DD");
const read = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export function welodgeServer(person: Person, headers: Headers) {
  const caller = createCaller({ db, session: { user: person, expires: new Date(Date.now() + 3600_000).toISOString() }, headers });
  const server = new McpServer(
    { name: "welodge-os", title: "WeLodge OS", version: "1.0.0" },
    {
      instructions: [
        `You are working in WeLodge OS for ${person.name ?? person.email} of We Lodge, who buys accommodation from hotels and sells it to B2B clients for events.`,
        "Words matter: a room-night is Bought / Option / In progress with the hotel, and Sold / Blocked / Requested with the client. A sales request moves Initial interest → Specify → Proposal sent → Negotiation → Contracted, or is Lost/Declined.",
        "Look things up before changing them, use ids from what you found, and say what you changed. Every change is recorded as made by this person via Claude.",
        "You cannot delete anything — point the person to the site for that — except a room type: rename it (update_room_type), merge it into another (merge_room_types) or remove an unused one (remove_room_type), each after the person's yes. With the hotel you can record rooms (and parking spaces) bought, on option or in negotiation (supplier_rooms: preview first, then for real). You can request or block rooms for a sales request (room_availability, then block_rooms), sell rooms to its client (request_rooms and room_availability, then sell_rooms), and make or change an offer (offer_context, then make_offer or change_offer), parking and other charges included. Before any of these, show the person in a short list exactly what you will do — rooms, room type, dates, rates, how long a block holds, which contract a sale is under — and wait for them to confirm. Never invent a rate, a date or a term the person or their documents did not give.",
        "A signed client contract with rooms sold in it: find the client and their sales request at the event, register the contract (list_contracts first, then create_contract with the salesRequestId), check what the request already holds (request_rooms) — rooms the client has blocked or requested are sold from there (sell_rooms from BLOCKED or REQUESTED), anything more from the free rooms (sell_rooms from FREE, after room_availability) — all under that contract's id, at the contract's rates. Show the whole plan, room type by room type, before selling.",
        "Meeting feedback: when the person gives you notes of a meeting, find the property, provider, contractor, client or sales request it was with and post it with post_update as kind MEETING under its four headings — what was agreed kept apart from what was discussed, each next step with who and by when, their numbers as they gave them, nothing invented. On a client's or sales request's page never mention our buying rates, margins or other clients. Show it first; after posting, offer tasks for our next steps. Tasks or links that come from a meeting, call or email carry `from` — its name and day — so the team sees where they came from.",
        "Site visit reports: when the person gives you notes, a write-up or a PDF of a visit, post it with save_site_visit on the properties visited (each apartment its own property, under its landlord or chain as provider), keeping what the visitor saw and leaving out what they did not.",
        "Reports on an event (its Reports tab): when the person gives you feedback from exploring an area — notes, a write-up, a PDF, photos' links — find the event and post it with save_event_report: a title, the day, the area, who went, the report in clear paragraphs, and the Dropbox or Drive links as files. Keep what they saw and said; do not add what they did not. Show the person the report before posting it.",
        "Contractors — transport, furniture, cleaning, linen and other companies working on an event besides the hotels — are on each event's Contractors tab: find them with list_contractors, add one with create_contractor, and record their offers with add_contractor_quote (line by line for vehicles or services). A quote is not a contract: only register a contract once it is signed.",
        "The event map: a property you add is placed from its address (else its town's centre — say so, so the pin is moved); set_property_location puts one on the map or moves it. Venues, train stations, airports and other points go on with add_map_place (list_map_places first).",
        "Partners — city, tourism, permit and other offices we work with on an event (not properties, providers or clients) — are on each event's Partners tab (the owner, 2026-12-17). When the person writes to or meets an official, find the partner with list_partners (add it with create_partner, the person with add_partner_contact), post the email's gist, a meeting or a call on it with post_update partnerId, keep what we are working on with them with save_partner_topic (a temporary housing exemption…, and where it stands), and tie next steps as tasks with partnerId and `from`.",
        "Services for a client besides the rooms — airport transfers, a meeting room, parking, catering — go on their sales request's Services tab, never into an artifact (the owner, 2026-12-10). The usual flow: record the contractor's quote on the event (add_contractor_quote, from their PDF), then make the client's service from it on the sales request (save_service with contractorId and quoteId, and the markup). The tools: list_services to see them, save_service to add or change one (from a contractor's quote, a property or a named supplier; sold by us with a markup, or paid by the client to the supplier directly; optionally in the agreement), set_service_status when it is proposed, accepted or declined, and save_services_page for what applies to all of them (an opening, and notes like Vehicles, Included, To book). Show the person the lines, both prices and the markup before saving. A proposal for the client never shows our costs or margin.",
        "When the person asks for a page to show someone — a presentation, a comparison, a proposal, a scenario — build it as ONE self-contained HTML document (styles inline; fonts and libraries only from public CDNs; pictures as links or small inline images; under 4 MB) and save it with save_artifact. An offer of SERVICES to a client — transfers, a meeting room, parking, catering — is never an artifact: make it on the client's sales request with save_service (from the contractor's quote, with the markup), and the Services tab's proposal page is what is sent. Rooms are offered with make_offer. Only an offer that fits neither starts from offer_page_template, keeping its look exactly, so every offer looks the same. Other pages, in We Lodge's look: Lato, purple #614fc9, violet #ab6ce2, navy #1e2e5d, lime #cefa05 used sparingly; 'We Lodge' is two words; it must read well on a phone and print cleanly. A page for a client or a provider never shows our buying rates, margins, costs or other clients. Do not share it (share_artifact) until the person says so. To change a saved page, read it with get_artifact, then save_artifact with its id.",
        "Call log and additional requests (Operations): when the person says they had a call, a chat or a message about a problem during a stay, or a guest asked for something extra, find the event, the room and the guests (call_log_context — by the guest's name or room), and add it with log_call (kind ISSUE, or REQUEST for an extra bed, late check-out, transfer…): who and how, in a few words, the details, urgency, and status DONE with a note when it was already sorted. Never invent a charge. Say what you logged, with the link. Follow-ups go on the entry's history with update_call_log (list_call_log finds it). Problems the guests send from their room page are logged by themselves.",
        "Rooming lists: when the person shares a client's rooming list (Excel, CSV, PDF, an email), find the client's sales request at the event, read the file stay by stay — guests sharing a room together, with their dates, hotel, room type and room number as the file gives them — and run check_rooming_list. Show the person what would be added, changed, not placed (and why), missing from the file, and any problems; only after their yes run update_rooming_list, which saves it as the client's next version and says what changed since the last. Take guests out (takeOutMissing) only when the person says the file is the whole list.",
        "When the person shares a PDF — a hotel's quotation (their proposal to us), a contractor's quote (add_contractor_quote), a signed contract, a property's fact sheet — read it, find the event, property, client or contract it belongs to (search before adding, so nothing is added twice), then show the person in a short list what you will add and ask them to confirm before writing. Never guess a figure or a date the PDF does not give: leave it out and say so. Terms that do not fit a field go, in words, into the notes or terms. Afterwards say what you added, with the link.",
      ].join("\n"),
    },
  );

  /** Run with where it came from — a meeting, call or email — named in the history (the owner, 2026-12-17). */
  const fromWhere = <T,>(from: string | undefined, run: () => Promise<T>) => (from?.trim() ? actingVia.run({ via: "Claude", from: from.trim() }, run) : run());

  /** One tool: its action run as the person, "via Claude", an error said plainly. */
  const tool = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    annotations: typeof read,
    run: (args: z.objectOutputType<S, z.ZodTypeAny>) => Promise<unknown>,
  ) =>
    server.registerTool(name, { description, inputSchema: shape, annotations }, (async (args: z.objectOutputType<S, z.ZodTypeAny>) => {
      try {
        const result = await actingVia.run({ via: "Claude" }, () => run(args));
        // An empty list (or nothing) tidies away to no text at all, which Claude
        // reads as a broken reply — say so in words instead.
        const text = typeof result === "string" ? result : (tidy(result) ?? (Array.isArray(result) ? "None found." : "Done."));
        return { content: [{ type: "text" as const, text }] };
      } catch (error) {
        const message = error instanceof TRPCError || error instanceof Error ? error.message : "Something went wrong.";
        return { isError: true, content: [{ type: "text" as const, text: message }] };
      }
    }) as never);

  // --- Looking things up ------------------------------------------------------------

  tool("list_events", "Every event (LA28, EXPO Belgrade…) with its id and dates. Most other tools need an event id.", {}, read, async () =>
    (await caller.event.list()).map((event) => ({ id: event.id, name: event.name, from: event.startDate, to: event.endDate })),
  );

  tool("list_team", "The We Lodge team, with their ids — for account managers and task assignees.", {}, read, () => caller.user.list());

  tool(
    "search_clients",
    "Find clients by company name, short name, or a contact's name or email. Returns client ids.",
    { query: z.string().min(1).max(200) },
    read,
    async ({ query }) => caller.clients.search({ q: query }),
  );

  tool("get_client", "A client in full: details, contacts, and their sales requests.", { clientId: z.string() }, read, async ({ clientId }) => ({
    client: await caller.clients.byId({ id: clientId }),
    salesRequests: (await caller.sales.forClient({ clientId })).map((r) => ({ id: r.id, stage: r.stage, event: r.event?.name, description: r.description, owner: r.owner?.name })),
  }));

  tool(
    "list_sales_requests",
    "Sales requests, open ones by default. Filter by event, account manager, a search word, or follow-ups due today or earlier.",
    {
      show: z.enum(["open", "closed", "all"]).default("open"),
      eventId: z.string().optional(),
      accountManagerId: z.string().optional(),
      query: z.string().max(200).optional(),
      followUpDue: z.boolean().default(false),
    },
    read,
    async ({ show, eventId, accountManagerId, query, followUpDue }) =>
      (await caller.sales.list({ show, eventId, ownerId: accountManagerId, q: query ?? "", dueOnly: followUpDue })).map((r) => ({
        id: r.id,
        client: r.client.name,
        contact: r.contact?.name,
        event: r.event?.name,
        stage: r.stage,
        waitingOn: r.waitingOn,
        accountManager: r.owner?.name,
        followUpOn: r.followUpOn,
        nextStep: r.nextStep,
        description: r.description?.slice(0, 300),
        nightsSold: r.nightsSold,
        nightsBlocked: r.nightsBlocked,
      })),
  );

  tool("get_sales_request", "One sales request in full: what the client asked for, its stage, contacts, details and tasks.", { id: z.string() }, read, ({ id }) =>
    caller.sales.byId({ id }),
  );

  tool(
    "list_event_properties",
    "The hotels and apartments on an event's properties board, with their status and room types.",
    { eventId: z.string() },
    read,
    async ({ eventId }) =>
      (await caller.scouting.listForEvent({ eventId })).map((entry) => ({
        propertyId: entry.property.id,
        name: entry.property.name,
        type: entry.property.type,
        stars: entry.property.stars,
        city: entry.property.city,
        status: entry.status,
        roomTypes: entry.property.categories?.map((c: { name: string; unitCount: number }) => `${c.unitCount} × ${c.name}`),
      })),
  );

  tool("get_property", "A property in full: address, contacts, room types, amenities and terms.", { propertyId: z.string() }, read, ({ propertyId }) =>
    caller.property.byId({ id: propertyId }),
  );

  tool(
    "event_position",
    "An event's stock-sheet position: rooms bought, on option, sold and blocked, what is short or idle, and warnings. Optionally for one property or client.",
    { eventId: z.string(), propertyId: z.string().optional(), clientId: z.string().optional() },
    read,
    (scope) => caller.reporting.summary(scope),
  );

  tool(
    "list_emails",
    "The emails the team has with a client's, a property's or a provider's contacts, from their connected Gmail — for a sales request, a client, a property or a provider (one of them), newest first, with the text. Read-only.",
    { salesRequestId: z.string().optional(), clientId: z.string().optional(), propertyId: z.string().optional(), providerId: z.string().optional(), limit: z.number().int().min(1).max(50).default(15) },
    read,
    async ({ salesRequestId, clientId, propertyId, providerId, limit }) => {
      if ([salesRequestId, clientId, propertyId, providerId].filter(Boolean).length !== 1) throw new Error("Give one of: a sales request, a client, a property or a provider.");
      const emails = salesRequestId
        ? await caller.email.forRequest({ id: salesRequestId })
        : propertyId
          ? await caller.email.forProperty({ propertyId })
          : providerId
            ? await caller.email.forProvider({ providerId })
            : await caller.email.forClient({ clientId: clientId! });
      return emails.slice(0, limit).map((e) => ({
        sentAt: e.sentAt,
        from: e.fromName ? `${e.fromName} <${e.fromEmail}>` : e.fromEmail,
        to: e.to,
        cc: e.cc,
        subject: e.subject,
        text: e.bodyText?.slice(0, 4000),
        attachments: e.attachmentNames,
      }));
    },
  );

  tool(
    "list_tasks",
    "Tasks on the team's board. Filter by status, assignee, or a search word.",
    { status: z.enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE"]).optional(), assigneeId: z.string().optional(), query: z.string().max(200).optional() },
    read,
    async ({ status, assigneeId, query }) =>
      ((await caller.task.list({ status, assigneeId, search: query })) as { id: string; title: string; status: string; deadline: Date | null; startOn: Date | null; assignees: { name: string | null }[] }[]).map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        deadline: t.deadline,
        startsOn: t.startOn,
        assignees: t.assignees.map((a) => a.name),
      })),
  );

  // --- Everyday changes ---------------------------------------------------------------

  tool(
    "create_sales_request",
    "Register a new enquiry for a client (an existing client's id, or a new client's name), with what they asked for in their words.",
    {
      clientId: z.string().optional(),
      newClientName: z.string().max(200).optional(),
      eventId: z.string().optional(),
      contactId: z.string().optional(),
      accountManagerId: z.string().optional(),
      description: z.string().max(20_000),
      followUpOn: day.optional(),
      nextStep: z.string().max(2000).optional(),
    },
    write,
    async (input) => {
      const created = await caller.sales.create({
        clientId: input.clientId,
        newClientName: input.newClientName,
        eventId: input.eventId ?? null,
        contactId: input.contactId ?? null,
        ownerId: input.accountManagerId ?? person.id,
        description: input.description,
        followUpOn: input.followUpOn,
        nextStep: input.nextStep,
      });
      return { created: created.id, client: created.client.name, event: created.event?.name };
    },
  );

  tool(
    "update_sales_request",
    "Change a sales request's details: what they asked for, location, rooms, period, budget, follow-up date, next step, event, contact or account manager (to hand it over). Only what is given changes.",
    {
      id: z.string(),
      description: z.string().max(20_000).optional(),
      location: z.string().max(20_000).optional(),
      rooms: z.string().max(20_000).optional(),
      period: z.string().max(20_000).optional(),
      budget: z.string().max(20_000).optional(),
      followUpOn: z.union([day, z.literal("")]).optional(),
      nextStep: z.string().max(2000).optional(),
      eventId: z.string().nullable().optional(),
      contactId: z.string().nullable().optional(),
      accountManagerId: z.string().nullable().optional(),
    },
    write,
    async ({ accountManagerId, ...input }) => {
      const updated = await caller.sales.update({ ...input, ...(accountManagerId !== undefined && { ownerId: accountManagerId }) });
      return { updated: updated.id, accountManager: updated.owner?.name, event: updated.event?.name };
    },
  );

  tool(
    "set_sales_stage",
    "Move a sales request to a stage. LOST needs a reason: NOT_INTERESTED, DECLINED, NO_REPLY or RELEASED. CONTRACTED needs the client's contract registered on the site first.",
    {
      id: z.string(),
      stage: z.enum(["INITIAL_INTEREST", "SPECIFY", "PROPOSAL_SENT", "NEGOTIATION", "CONTRACTED", "LOST"]),
      lostReason: z.enum(["NOT_INTERESTED", "DECLINED", "NO_REPLY", "RELEASED"]).optional(),
    },
    write,
    async (input) => {
      const moved = await caller.sales.setStage(input);
      return { id: moved.id, stage: moved.stage };
    },
  );

  tool(
    "set_sales_waiting",
    "Mark what an open sales request is waiting on — CONTRACT_SENT, AWAITING_APPROVAL or PENDING — or null to clear it. It never changes the stage.",
    { id: z.string(), waitingOn: z.enum(["CONTRACT_SENT", "AWAITING_APPROVAL", "PENDING"]).nullable() },
    write,
    async (input) => {
      await caller.sales.setWaiting(input);
      return `Marked ${input.waitingOn ?? "not waiting"}.`;
    },
  );

  tool(
    "add_client_contact",
    "Add a person at a client.",
    {
      clientId: z.string(),
      name: z.string().min(1).max(200),
      title: z.string().max(300).optional(),
      email: z.string().email().optional(),
      mobile: z.string().max(100).optional(),
      phone: z.string().max(100).optional(),
    },
    write,
    async ({ clientId, ...contact }) => {
      const created = await caller.clients.saveContact({ clientId, contact });
      return { contactId: created.id, name: created.name };
    },
  );

  // Contacts on properties and providers too, not just clients (the owner 2026-12-08).
  const personShape = {
    name: z.string().min(1).max(200),
    role: z.string().max(200).optional().describe("Their job — General Manager, Sales, Reservations, the landlord…"),
    email: z.string().email().optional(),
    phone: z.string().max(100).optional(),
  };
  const shownContact = (contact: { id: string; name: string; role: string | null; email: string | null; phone: string | null }) => ({
    contactId: contact.id,
    name: contact.name,
    role: contact.role,
    email: contact.email,
    phone: contact.phone,
  });

  tool(
    "add_property_contact",
    "Add a person at a property — a hotel's general manager, sales or reservations, an apartment's landlord or manager. The same person again (same email, else same name) has their details filled in instead of being added twice. Find the property first (search_properties).",
    { propertyId: z.string(), ...personShape },
    write,
    async ({ propertyId, ...contact }) => {
      const saved = await caller.property.addContact({ propertyId, ...contact });
      return { ...shownContact(saved.contact), added: saved.added, link: `/properties/${propertyId}` };
    },
  );

  tool(
    "add_provider_contact",
    "Add a person at a provider — a hotel chain, group or landlord (from list_providers): their head office, regional sales, the landlord themself. The same person again (same email, else same name) has their details filled in instead of being added twice. Someone who is only at one hotel goes on that property (add_property_contact).",
    { providerId: z.string(), ...personShape },
    write,
    async ({ providerId, ...contact }) => {
      const saved = await caller.provider.addContact({ providerId, ...contact });
      return { ...shownContact(saved.contact), added: saved.added, link: `/providers/${providerId}` };
    },
  );

  tool(
    "post_update",
    "Post an update — a note, meeting feedback or call summary — on a sales request, a client, a property, a provider (a hotel chain, group or landlord, from list_providers), a contractor or a partner (a city or tourism office, from list_partners) — exactly one. An update on a sales request shows on its client's feed too; one on a provider shows on the provider's page and on each of its properties. News about a whole chain or landlord — a call with their head office, a portfolio-wide offer — goes on the provider, not on one of its properties.",
    {
      salesRequestId: z.string().optional(),
      clientId: z.string().optional(),
      propertyId: z.string().optional(),
      providerId: z.string().optional(),
      contractorId: z.string().optional(),
      partnerId: z.string().optional(),
      body: z.string().min(1).max(20_000),
      kind: z
        .enum(["NOTE", "MEETING", "CALL"])
        .default("NOTE")
        .describe(
          "MEETING = meeting feedback: write the body under the headings 'Who was there', 'What was discussed', 'What was agreed', 'Next steps', each heading alone on its line and its text beneath (headings with nothing to say left out). CALL: 'Who we spoke to', 'Summary', 'Next steps'. Show the person the text before posting.",
        ),
      happenedOn: day.optional(),
    },
    write,
    async (input) => {
      const on = [input.salesRequestId, input.clientId, input.propertyId, input.providerId, input.contractorId, input.partnerId].filter(Boolean);
      if (on.length !== 1) return "Give exactly one of salesRequestId, clientId, propertyId, providerId, contractorId or partnerId.";
      await caller.update.post(input as never);
      return "Posted.";
    },
  );

  tool(
    "create_task",
    "Put a task on the team's board, optionally assigned and tied to an event, property, client, sales request, contractor or partner.",
    {
      title: z.string().min(1).max(300),
      details: z.string().max(10_000).optional(),
      assigneeIds: z.array(z.string()).max(20).optional(),
      deadline: day.optional(),
      startOn: day.optional().describe("The day it starts: the task is kept off the board until then."),
      priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
      eventId: z.string().optional(),
      propertyId: z.string().optional(),
      clientId: z.string().optional(),
      salesRequestId: z.string().optional(),
      contractorId: z.string().optional(),
      partnerId: z.string().optional().describe("A partner — a city or tourism office, from list_partners — it is about."),
      links: z
        .array(z.object({ url: z.string().min(1).max(2000), title: z.string().max(200).optional() }))
        .max(20)
        .optional()
        .describe("Google Sheets, Docs or any page — put in the task's Links section (not only its description)."),
      from: z
        .string()
        .max(200)
        .optional()
        .describe("Where this came from, when it came from a meeting, call or email: its name and day as the person would say it — 'LA28 sales call, 15 Dec 2026'. Shown on the task and in the team's activity instead of only the person's name."),
    },
    write,
    async ({ links, from, ...input }) =>
      fromWhere(from, async () => {
        const created = await caller.task.create(input as never);
        const taskId = (created as { id: string }).id;
        for (const link of links ?? []) await caller.task.addLink({ taskId, url: link.url, title: link.title });
        return { taskId, links: links?.length ?? 0 };
      }),
  );

  tool(
    "add_task_link",
    "Put a link — a Google Sheet, Doc or any page — in the Links section of one or several tasks at once (up to 100). A task that already has that link is skipped.",
    {
      taskIds: z.array(z.string()).min(1).max(100),
      url: z.string().min(1).max(2000),
      title: z.string().max(200).optional().describe("What it is called on the task — 'Rooming tracker'. Empty shows what the link is."),
      from: z
        .string()
        .max(200)
        .optional()
        .describe("Where this came from, when it came from a meeting, call or email: its name and day as the person would say it — 'LA28 sales call, 15 Dec 2026'. Shown on the task and in the team's activity instead of only the person's name."),
    },
    write,
    async ({ taskIds, url, title, from }) =>
      fromWhere(from, async () => {
      const full = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
      let added = 0;
      let already = 0;
      for (const taskId of [...new Set(taskIds)]) {
        const existing = await caller.task.links({ taskId });
        if (existing.some((link) => link.url === full)) {
          already++;
          continue;
        }
        await caller.task.addLink({ taskId, url: full, title });
        added++;
      }
      return { added, alreadyThere: already };
      }),
  );

  tool(
    "update_task",
    "Change a task (or several at once, up to 100, the same way): its title, details, deadline, start day (kept off the board until then), priority, who completes it, or what it is about. Only what is given changes; an empty string clears a date, null clears a link. Find the tasks with list_tasks first.",
    {
      ids: z.array(z.string()).min(1).max(100),
      title: z.string().min(1).max(300).optional(),
      details: z.string().max(10_000).optional(),
      deadline: z.union([day, z.literal("")]).optional(),
      startOn: z.union([day, z.literal("")]).optional().describe("The day it starts: off the board until then. Empty clears it."),
      priority: z.enum(["LOW", "MEDIUM", "HIGH"]).nullable().optional(),
      assigneeIds: z.array(z.string()).max(20).optional().describe("Everyone who completes it — replaces the current list."),
      eventId: z.string().nullable().optional(),
      propertyId: z.string().nullable().optional(),
      clientId: z.string().nullable().optional(),
      salesRequestId: z.string().nullable().optional(),
      contractorId: z.string().nullable().optional(),
      partnerId: z.string().nullable().optional(),
    },
    write,
    async ({ ids, ...changes }) => {
      if (!Object.values(changes).some((value) => value !== undefined)) throw new TRPCError({ code: "BAD_REQUEST", message: "Say what to change." });
      for (const id of [...new Set(ids)]) await caller.task.update({ id, ...changes } as never);
      return `${ids.length} ${ids.length === 1 ? "task" : "tasks"} changed.`;
    },
  );

  tool(
    "update_task_status",
    "Move a task to BACKLOG, TODO, IN_PROGRESS or DONE.",
    { id: z.string(), status: z.enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE"]) },
    write,
    async (input) => {
      await caller.task.update(input);
      return `Task now ${input.status}.`;
    },
  );

  tool("comment_on_task", "Add a comment to a task.", { taskId: z.string(), body: z.string().min(1).max(10_000) }, write, async (input) => {
    await caller.task.comment(input);
    return "Commented.";
  });

  // ── From a PDF: properties, hotel quotations and contracts (the owner, 2026-11-20) ──

  /** Money as the PDF says it — 198450.5 — into cents. */
  const cents = (amount: number | null | undefined) => (amount === null || amount === undefined ? null : Math.round(amount * 100));
  /** A percentage as the PDF says it — 20 or 12.5 — into hundredths of a percent. */
  const bp = (pct: number | null | undefined) => (pct === null || pct === undefined ? null : Math.round(pct * 100));
  const money = z.number().min(0).max(1_000_000_000);
  const pct = z.number().min(0).max(100);

  /** The event's entry for a property — put on the event's board first if it is not yet. */
  const entryFor = async (eventId: string, propertyId: string) => {
    const found = await db.scoutingEntry.findFirst({ where: { eventId, propertyId }, select: { id: true } });
    return found ?? (await caller.scouting.add({ eventId, propertyId }));
  };

  /** A room type by name on a property — added (with these rooms) if it is not there yet. */
  const categoryFor = async (propertyId: string, name: string, rooms: number, capacity: number) => {
    const existing = await db.roomCategory.findFirst({ where: { propertyId, name: { equals: name.trim(), mode: "insensitive" } }, select: { id: true } });
    if (existing) return existing.id;
    const made = await caller.property.saveCategory({ propertyId, category: { name: name.trim(), unitCount: rooms, capacity, currency: "USD" } });
    return made.id;
  };

  tool(
    "search_properties",
    "Find properties (hotels, apartments…) already in the system by name, city or address — always look before adding one, so it is not added twice. Returns property ids and the events each is on.",
    { query: z.string().min(2).max(200) },
    read,
    async ({ query }) => {
      const words = query.trim();
      const found = await db.property.findMany({
        where: { OR: [{ name: { contains: words, mode: "insensitive" } }, { city: { contains: words, mode: "insensitive" } }, { address: { contains: words, mode: "insensitive" } }] },
        select: { id: true, name: true, type: true, city: true, address: true, scoutingEntries: { select: { event: { select: { id: true, name: true } } } } },
        take: 25,
        orderBy: { name: "asc" },
      });
      return found.map(({ scoutingEntries, ...property }) => ({ ...property, events: scoutingEntries.map((entry) => entry.event) }));
    },
  );

  tool(
    "create_property",
    "Add a new property to the system — and, with an event id, onto that event's properties board. Search first. Refused if it looks like one already there; pass confirmedDifferent only when the person has said it is a different property. Room types can be given here or added later.",
    {
      name: z.string().min(1).max(300),
      type: z.enum(["HOTEL", "APARTHOTEL", "FURNISHED_APARTMENT", "UNFURNISHED_APARTMENT", "MOTEL", "HOSTEL", "BED_AND_BREAKFAST", "EXTENDED_STAY", "STUDENT_HOUSING", "GUEST_HOUSE", "INDIVIDUAL_HOME", "RESORT_LODGE", "OTHER"]),
      eventId: z.string().optional(),
      providerId: z.string().optional().describe("The chain or landlord it belongs to (list_providers / create_provider)."),
      address: z.string().max(500).optional(),
      city: z.string().max(200).optional(),
      country: z.string().max(200).optional(),
      stars: z.number().int().min(1).max(5).optional(),
      totalRooms: z.number().int().min(0).optional(),
      website: z.string().max(500).optional(),
      phone: z.string().max(100).optional(),
      generalEmail: z.string().max(300).optional(),
      checkInTime: z.string().max(50).optional(),
      checkOutTime: z.string().max(50).optional(),
      tradeName: z.string().max(300).optional(),
      vatNumber: z.string().max(100).optional(),
      registrationNumber: z.string().max(100).optional(),
      signatoryName: z.string().max(200).optional(),
      signatoryTitle: z.string().max(200).optional(),
      contractEmail: z.string().max(300).optional(),
      notes: z.string().max(5000).optional(),
      roomTypes: z
        .array(z.object({ name: z.string().min(1).max(200), rooms: z.number().int().min(0), sleeps: z.number().int().min(1).default(2), bedConfiguration: z.string().max(200).optional(), size: z.string().max(200).optional() }))
        .max(40)
        .default([]),
      contacts: z.array(z.object({ name: z.string().min(1).max(200), role: z.string().max(200).optional(), email: z.string().email().optional(), phone: z.string().max(100).optional() })).max(20).default([]),
      confirmedDifferent: z.boolean().optional(),
    },
    write,
    async ({ eventId, roomTypes, contacts, ...property }) => {
      // Placed on the map from its address, as the form does (doc §3.9): the full address first,
      // else the town — a property with no position is on no map (2026-12-17, Alpes 2030).
      const exact = property.address ? await geocode([property.address, property.city, property.country]) : null;
      const town = exact ? null : await geocode([property.city, property.country]);
      const at = exact ?? town;
      const created = await caller.property.create({
        ...property,
        ...(at && { latitude: at.latitude, longitude: at.longitude }),
        categories: roomTypes.map((room) => ({ name: room.name, unitCount: room.rooms, capacity: room.sleeps, bedConfiguration: room.bedConfiguration, size: room.size, currency: "USD" })),
        contacts,
      });
      if (eventId) await caller.scouting.add({ eventId, propertyId: created.id });
      return {
        propertyId: created.id,
        name: created.name,
        onEvent: eventId ?? null,
        onMap: exact ? "at its address" : town ? "at the town's centre only — tell the person to drag the pin to the right place on the property" : "not placed: the address was not found — tell the person to set it on the property",
      };
    },
  );

  tool(
    "add_property_to_event",
    "Put a property that is already in the system onto an event's properties board.",
    { eventId: z.string(), propertyId: z.string() },
    write,
    async ({ eventId, propertyId }) => {
      const entry = await entryFor(eventId, propertyId);
      return { onEvent: true, entryId: entry.id };
    },
  );

  tool(
    "add_room_type",
    "Add a room type to a property (Double, 1-bedroom apartment…), with how many rooms and how many people one sleeps. Parking is added the same way with kind PARKING and rooms = the number of spaces, and a meeting room or event space with kind MEETING_ROOM: they are quoted, bought and sold like rooms but never counted as rooms and never on the rooming list with guests.",
    {
      propertyId: z.string(),
      name: z.string().min(1).max(200),
      rooms: z.number().int().min(0),
      kind: z.enum(["ROOM", "PARKING", "MEETING_ROOM"]).default("ROOM").describe("PARKING for parking spaces, MEETING_ROOM for a meeting room or event space"),
      sleeps: z.number().int().min(1).default(2),
      bedConfiguration: z.string().max(200).optional(),
      bedrooms: z.number().int().min(0).optional(),
      bathrooms: z.number().min(0).optional(),
      size: z.string().max(200).optional(),
    },
    write,
    async ({ propertyId, name, rooms, sleeps, ...rest }) => {
      const made = await caller.property.saveCategory({ propertyId, category: { name, unitCount: rooms, capacity: sleeps, currency: "USD", ...rest } });
      return { roomTypeId: made.id, name: made.name };
    },
  );

  // Rename, merge or remove a room type (the owner, 2026-12-18). get_property gives their ids.
  tool(
    "update_room_type",
    "Rename a room type, or change how many people it sleeps, its beds, bedrooms, bathrooms, size or notes. Give only what changes. Its number of rooms is changed on the stock sheet (or with add/merge), not here.",
    {
      roomTypeId: z.string(),
      name: z.string().min(1).max(200).optional(),
      sleeps: z.number().int().min(1).optional(),
      bedConfiguration: z.string().max(200).optional(),
      bedrooms: z.number().int().min(0).optional(),
      bathrooms: z.number().min(0).optional(),
      size: z.string().max(200).optional(),
      notes: z.string().max(2000).optional(),
    },
    write,
    async ({ roomTypeId, sleeps, ...changes }) => {
      const now = await db.roomCategory.findUniqueOrThrow({ where: { id: roomTypeId } });
      const saved = await caller.property.saveCategory({
        propertyId: now.propertyId,
        category: {
          id: now.id,
          name: changes.name ?? now.name,
          unitCount: now.unitCount,
          capacity: sleeps ?? now.capacity,
          kind: now.kind,
          bedConfiguration: changes.bedConfiguration ?? now.bedConfiguration ?? undefined,
          bedrooms: changes.bedrooms ?? now.bedrooms ?? undefined,
          bathrooms: changes.bathrooms ?? now.bathrooms ?? undefined,
          indicativePriceMinCents: now.indicativePriceMinCents ?? undefined,
          indicativePriceMaxCents: now.indicativePriceMaxCents ?? undefined,
          currency: now.currency,
          size: changes.size ?? now.size ?? undefined,
          notes: changes.notes ?? now.notes ?? undefined,
        },
      });
      return { roomTypeId: saved.id, name: saved.name, wasCalled: now.name === saved.name ? undefined : now.name };
    },
  );

  tool(
    "merge_room_types",
    "Merge one room type into another at the same property, when they are really the same: its rooms join the other's after its own (with everything on them — bought, sold, blocked, guests), its quotations, offers and rate-card lines move across, and the first type is gone. Refused between rooms and parking, or where the two have different rates agreed for the same event. Show the person both names and room counts and wait for their yes first — it cannot be undone from here.",
    { fromRoomTypeId: z.string().describe("The room type that goes"), intoRoomTypeId: z.string().describe("The room type that stays") },
    { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    async ({ fromRoomTypeId, intoRoomTypeId }) => caller.property.mergeCategories({ fromId: fromRoomTypeId, intoId: intoRoomTypeId }),
  );

  tool(
    "remove_room_type",
    "Remove a room type added by mistake. Only while nothing uses it: no room bought, on option, in negotiation, blocked, sold or requested, and no quotation, offer or rate card line — otherwise it is refused, saying what is on it (merge it into the right type instead). Ask the person first.",
    { roomTypeId: z.string() },
    { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    async ({ roomTypeId }) => {
      const type = await db.roomCategory.findUniqueOrThrow({
        where: { id: roomTypeId },
        select: { name: true, _count: { select: { quotationLines: true, offerLines: true, rateCardLines: true } } },
      });
      const { quotationLines, offerLines, rateCardLines } = type._count;
      if (quotationLines || offerLines || rateCardLines) {
        const on = [quotationLines && `${quotationLines} quotation line(s)`, offerLines && `${offerLines} offer line(s)`, rateCardLines && `${rateCardLines} rate card line(s)`].filter(Boolean).join(", ");
        throw new Error(`"${type.name}" is used on ${on} — merge it into the right room type instead (merge_room_types), so nothing is lost.`);
      }
      await caller.property.removeCategory({ id: roomTypeId });
      return `Removed "${type.name}".`;
    },
  );

  // --- Providers: hotel chains and landlords (doc §3.9) ----------------------------

  tool("list_providers", "Every provider — hotel chain, group or landlord (\"Babak\") — with its id and how many properties it has.", {}, read, async () =>
    (await caller.provider.list()).map((p) => ({ id: p.id, name: p.name, properties: p._count.properties })),
  );

  tool("get_provider", "One provider — a hotel chain, group or landlord — with its contacts and its properties.", { providerId: z.string() }, read, async ({ providerId }) => {
    const provider = await caller.provider.byId({ id: providerId });
    if (!provider) throw new TRPCError({ code: "NOT_FOUND", message: "That provider no longer exists." });
    return {
      id: provider.id,
      name: provider.name,
      website: provider.website,
      notes: provider.notes,
      contacts: provider.contacts.map((c) => ({ contactId: c.id, name: c.name, role: c.role, email: c.email, phone: c.phone })),
      properties: provider.properties.map((p) => ({ id: p.id, name: p.name, city: p.city, events: p.scoutingEntries.map((e) => e.event.name) })),
      link: `/providers/${provider.id}`,
    };
  });

  tool(
    "create_provider",
    "Add a provider — a hotel chain, group or landlord whose properties we deal with. List the providers first; a name already there is refused.",
    { name: z.string().min(1).max(200) },
    write,
    async ({ name }) => {
      const created = await caller.provider.create({ name });
      return { providerId: created.id, name: created.name };
    },
  );

  tool(
    "set_property_provider",
    "Say which provider (chain or landlord) a property belongs to — or none.",
    { propertyId: z.string(), providerId: z.string().nullable() },
    write,
    async ({ propertyId, providerId }) => {
      await caller.property.patch({ id: propertyId, providerId });
      return "Saved.";
    },
  );

  // --- The event map (doc §3.7, 2026-12-17: "update the MCP to allow to add to the map") --------

  /** Where to put something: the coordinates given, else the address looked up, else its town's centre. */
  const locate = async (given: { latitude?: number; longitude?: number }, address: (string | null | undefined)[], town: (string | null | undefined)[]) => {
    if (given.latitude !== undefined && given.longitude !== undefined) return { latitude: given.latitude, longitude: given.longitude, how: "at the coordinates given" };
    const exact = address.some((part) => part?.trim()) ? await geocode(address) : null;
    if (exact) return { latitude: exact.latitude, longitude: exact.longitude, how: "at its address" };
    const near = town.some((part) => part?.trim()) ? await geocode(town) : null;
    if (near) return { latitude: near.latitude, longitude: near.longitude, how: "at the town's centre only — tell the person to drag the pin to the right place" };
    return null;
  };

  tool(
    "set_property_location",
    "Put a property on the map, or move it: give latitude and longitude, or an address to look up — with neither, its own saved address is looked up. Say where it landed (at its address, or only the town's centre).",
    {
      propertyId: z.string(),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      address: z.string().max(500).optional().describe("An address to look up instead of the saved one."),
    },
    write,
    async ({ propertyId, latitude, longitude, address }) => {
      if ((latitude === undefined) !== (longitude === undefined)) return "Give both a latitude and a longitude, or neither.";
      const property = await db.property.findUnique({ where: { id: propertyId }, select: { name: true, address: true, city: true, country: true } });
      if (!property) return "No such property.";
      const at = await locate({ latitude, longitude }, [address ?? property.address, property.city, property.country], [property.city, property.country]);
      if (!at) return "The address could not be found. Ask the person for the coordinates or a fuller address.";
      await caller.property.patch({ id: propertyId, latitude: at.latitude, longitude: at.longitude });
      return { property: property.name, latitude: at.latitude, longitude: at.longitude, placed: at.how };
    },
  );

  tool(
    "list_map_places",
    "The points on an event's map besides properties: venues, train stations, airports and other places, with their layer.",
    { eventId: z.string() },
    read,
    async ({ eventId }) =>
      (await caller.place.listForEvent({ eventId })).map((place) => ({
        id: place.id,
        name: place.name,
        kind: place.category,
        layer: place.layer?.name ?? null,
        address: place.address,
        lines: place.lines,
        latitude: place.latitude,
        longitude: place.longitude,
      })),
  );

  tool(
    "add_map_place",
    "Add a point to an event's map: a venue (distances to properties are measured from venues), a train station (with its lines), an airport, or another place. Give latitude and longitude, or an address to look up. List the map's places first: a name already on the event is refused.",
    {
      eventId: z.string(),
      name: z.string().min(1).max(300),
      kind: z.enum(["VENUE", "TRAIN_STATION", "AIRPORT", "OTHER"]),
      address: z.string().max(500).optional(),
      latitude: z.number().min(-90).max(90).optional(),
      longitude: z.number().min(-180).max(180).optional(),
      lines: z.string().max(300).optional().describe("Train stations: the lines serving it, e.g. 'RER A, M1'."),
      notes: z.string().max(2000).optional(),
    },
    write,
    async ({ eventId, name, kind, address, latitude, longitude, lines, notes }) => {
      if ((latitude === undefined) !== (longitude === undefined)) return "Give both a latitude and a longitude, or neither.";
      const at = await locate({ latitude, longitude }, [address], []);
      if (!at) return "The place could not be found from that address. Ask the person for the coordinates or a fuller address.";
      const place = await caller.place.create({ eventId, name, category: kind, address, lines, notes, latitude: at.latitude, longitude: at.longitude });
      return { placeId: place.id, name: place.name, layer: place.layer?.name ?? null, placed: at.how };
    },
  );

  // --- Site visit reports (doc §3.12) --------------------------------------------------

  tool(
    "list_site_visits",
    "Site visit reports on a property or a provider, newest first — each place visited with its verdict and summary.",
    { propertyId: z.string().optional(), providerId: z.string().optional() },
    read,
    async (input) =>
      (await caller.siteVisit.list(input)).map((report) => ({
        id: report.id,
        title: report.title,
        visitedOn: report.visitedOn,
        visitors: report.visitors,
        places: report.units.map((unit) => ({ property: unit.property?.name, label: unit.label, verdict: unit.verdict, conclusion: unit.conclusion })),
        link: `/site-visits/${report.id}`,
      })),
  );

  tool("get_site_visit", "One site visit report in full, to read or change it (then save_site_visit with its id).", { id: z.string() }, read, async ({ id }) => {
    const report = await caller.siteVisit.byId({ id });
    if (!report) throw new TRPCError({ code: "NOT_FOUND", message: "That report no longer exists." });
    return report;
  });

  tool(
    "save_site_visit",
    [
      "Post a site visit report on the properties visited — one visit, one or several places (units), shown on each property's Site visits tab in We Lodge's report layout, and printable.",
      "For each place: the propertyId (search or create the property first — each apartment is its own property), a heading, a verdict (STRONG, NEEDS_WORK, NOT_READY or NO_GO) and optionally the badge in the visitor's words (verdictNote: 'Stronger option out of the 3'), a one- or two-line conclusion, the at-a-glance facts (Building, Sleeps, Bathrooms, Floors, Kitchen, Laundry, Outdoor, Entry, Condition — same labels across places, so they line up side by side), room by room (area → what was seen), issues and needs (a short bold title, the text, and the video link and time it shows in), and the videos (name and link).",
      "Where the videos are kept, give the link itself in the summary (the Dropbox folder's link, which shows as 'Dropbox folder ↗') — never a folder path in words like 'in Dropbox under Photos / Operations / …'. If the person gave no link, ask for it.",
      "A new report tags the @LA team by itself (bell and email) — no separate update is needed to tell them. Keep the visitor's facts and words; do not invent what was not seen — say 'Not seen'. Show the person what you will post and wait for them to confirm. Pass id to replace an existing report with a corrected one.",
    ].join(" "),
    {
      id: z.string().optional(),
      ...visitInput.shape,
      units: z.array(unitInput).min(1).max(30),
    },
    write,
    async ({ id, ...report }) => {
      const saved = id ? await caller.siteVisit.update({ id, ...report }) : await caller.siteVisit.create(report);
      return { id: saved.id, link: `/site-visits/${saved.id}`, places: saved.units.map((unit) => unit.property?.name ?? unit.label) };
    },
  );

  // --- Reports on an event (doc §3.13): feedback from exploring an area ---------------

  tool(
    "list_event_reports",
    "An event's reports — feedback from exploring an area — the latest day first, in full: title, day, area, who went, the report, its files and links.",
    { eventId: z.string() },
    read,
    async ({ eventId }) =>
      (await caller.eventReport.list({ eventId })).map((report) => ({
        id: report.id,
        title: report.title,
        reportedOn: report.reportedOn,
        area: report.area,
        people: report.people,
        author: report.author?.name,
        body: report.body,
        files: report.files,
        link: `/events/${eventId}/reports?report=${report.id}`,
      })),
  );

  tool(
    "save_event_report",
    [
      "Post a report on an event's Reports tab — feedback from exploring an area (neighbourhoods, transport, food, safety, distances…), for the whole team to read.",
      "Give the eventId (list_events), a short title ('Exploring Santa Monica and Venice'), the day explored (reportedOn), the area in words, who went in words (leave out if only the person themselves), and the report as plain text in paragraphs — a blank line between them, '- ' for a list; a web address in it shows as a link.",
      "files: links to go with it — a Dropbox folder of photos, a Google Doc or Drive file — each the whole address starting with https://. A file the person attached to the chat cannot be uploaded from here: say they can add it on the site with Edit.",
      "Keep the person's facts and words; do not invent what was not seen. Show them what you will post and wait for a yes. Pass id to replace an existing report with a corrected one — give every field again (list_event_reports first).",
    ].join(" "),
    {
      id: z.string().optional(),
      eventId: z.string(),
      title: z.string().min(1).max(200),
      reportedOn: day,
      area: z.string().max(300).optional(),
      people: z.string().max(300).optional(),
      body: z.string().max(100_000).optional(),
      files: z.array(z.string().url().max(2000)).max(50).optional(),
    },
    write,
    async ({ id, eventId, files = [], ...report }) => {
      const saved = id ? await caller.eventReport.update({ id, files, ...report }) : await caller.eventReport.create({ eventId, files, ...report });
      return { id: saved.id, title: saved.title, link: `/events/${saved.eventId}/reports?report=${saved.id}` };
    },
  );

  // --- Contractors (doc §3.11): furniture, cleaning, linen… companies on one event ---

  const contractorKind = z.enum(["FURNITURE", "CLEANING", "LINEN", "MAINTENANCE", "TRANSPORT", "SECURITY", "CATERING", "OTHER"]);
  const contactShape = z.object({ name: z.string().min(1).max(200), role: z.string().max(200).optional(), email: z.string().email().optional(), phone: z.string().max(100).optional() });
  const contractorDetails = {
    service: z.string().max(2000).optional().describe("What it does, in words — needed when the kind is OTHER."),
    website: z.string().max(500).optional(),
    email: z.string().email().optional(),
    phone: z.string().max(100).optional(),
    notes: z.string().max(2000).optional(),
    tradeName: z.string().max(300).optional(),
    vatNumber: z.string().max(100).optional(),
    registrationNumber: z.string().max(100).optional(),
    bankName: z.string().max(200).optional(),
    accountHolder: z.string().max(200).optional(),
    accountNumber: z.string().max(100).optional(),
    routingNumber: z.string().max(100).optional(),
    iban: z.string().max(100).optional(),
    bic: z.string().max(100).optional(),
    signatoryName: z.string().max(200).optional(),
    signatoryTitle: z.string().max(200).optional(),
    contractEmail: z.string().max(300).optional(),
  };
  /** Its fields as they stand, with what is given laid over — the site's save takes them all. */
  const saveContractor = async (id: string, given: Record<string, unknown>, addContacts: z.infer<typeof contactShape>[]) => {
    const current = await caller.contractor.byId({ id });
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "That contractor no longer exists." });
    const keep = (key: string) => (given[key] !== undefined ? given[key] : (current as Record<string, unknown>)[key]) ?? undefined;
    const keys = ["service", "website", "email", "phone", "notes", "tradeName", "vatNumber", "registrationNumber", "bankName", "accountHolder", "accountNumber", "routingNumber", "iban", "bic", "signatoryName", "signatoryTitle", "contractEmail"];
    const known = new Set(current.contacts.map((contact) => (contact.email ?? contact.name).toLowerCase()));
    await caller.contractor.update({
      id,
      name: (given.name as string | undefined) ?? current.name,
      kind: (given.kind as z.infer<typeof contractorKind> | undefined) ?? current.kind,
      ...(Object.fromEntries(keys.map((key) => [key, keep(key)])) as object),
      contacts: [
        ...current.contacts.map((contact) => ({ name: contact.name, role: contact.role ?? undefined, email: contact.email ?? undefined, phone: contact.phone ?? undefined })),
        ...addContacts.filter((contact) => !known.has((contact.email ?? contact.name).toLowerCase())),
      ],
    } as never);
  };

  tool(
    "list_contractors",
    "An event's contractors — furniture, cleaning, linen, maintenance, transport, security, catering or other companies working on it besides the hotels — with their ids, a first contact, and how many properties, contracts and tasks each has.",
    { eventId: z.string() },
    read,
    async ({ eventId }) =>
      (await caller.contractor.list({ eventId })).map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        service: c.service,
        email: c.email,
        phone: c.phone,
        contact: c.contacts[0] ? `${c.contacts[0].name}${c.contacts[0].email ? ` <${c.contacts[0].email}>` : ""}` : null,
        properties: c._count.properties,
        contracts: c._count.contracts,
        tasks: c._count.tasks,
      })),
  );

  tool(
    "list_partners",
    "An event's partners — city, tourism, permit, police, organising-committee and other offices we work with on it (not properties, providers or clients) — with their ids, people and what is open with them.",
    { eventId: z.string() },
    read,
    async ({ eventId }) =>
      (await caller.partner.list({ eventId })).map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        about: p.about,
        people: p.contacts.map((c) => `${c.name}${c.role ? `, ${c.role}` : ""}${c.email ? ` <${c.email}>` : ""}`),
        workingOn: p.topics.map((t) => ({ id: t.id, title: t.title, status: t.status })),
        openTasks: p._count.tasks,
        link: `/events/${eventId}/partners/${p.id}`,
      })),
  );

  tool("get_partner", "One partner in full: details, people and everything we are working on with them.", { id: z.string() }, read, async ({ id }) => {
    const partner = await caller.partner.byId({ id });
    if (!partner) throw new TRPCError({ code: "NOT_FOUND", message: "That partner no longer exists." });
    return { ...partner, link: `/events/${partner.eventId}/partners/${partner.id}` };
  });

  tool(
    "create_partner",
    "Add a partner to an event's Partners tab — a city, tourism or other office we work with on it (it belongs to that event). List the event's partners first — a name already there is refused. Its people can be given here.",
    {
      eventId: z.string(),
      name: z.string().min(1).max(200).describe("The office as they name it — 'City of Santa Monica — Tourism Bureau'."),
      kind: z.enum(["CITY", "TOURISM", "PERMITS", "POLICE", "ORGANISING_COMMITTEE", "GOVERNMENT", "VENUE", "COMMUNITY", "OTHER"]),
      about: z.string().max(2000).optional().describe("What they are to us, in a few words."),
      contacts: z
        .array(z.object({ name: z.string().min(1), role: z.string().optional(), email: z.string().optional(), phone: z.string().optional() }))
        .max(30)
        .optional(),
    },
    write,
    async ({ contacts, ...input }) => {
      const made = await caller.partner.create({ ...input, contacts: contacts ?? [] } as never);
      return { id: made.id, link: `/events/${made.eventId}/partners/${made.id}` };
    },
  );

  tool(
    "add_partner_contact",
    "Add one person to a partner — the official we write to or met — keeping the others.",
    { partnerId: z.string(), name: z.string().min(1).max(200), role: z.string().max(200).optional(), email: z.string().max(200).optional(), phone: z.string().max(100).optional() },
    write,
    async (input) => {
      const made = await caller.partner.addContact(input as never);
      return { contactId: made.id };
    },
  );

  tool(
    "save_partner_topic",
    "Keep something we are working on with a partner — 'Temporary housing exemption for the Games' — and where it stands: OPEN (to start), IN_PROGRESS (in discussion), AGREED, STALLED or CLOSED, with notes in words. Give its id (from get_partner) to change one.",
    {
      partnerId: z.string(),
      id: z.string().optional(),
      title: z.string().min(1).max(300),
      status: z.enum(["OPEN", "IN_PROGRESS", "AGREED", "STALLED", "CLOSED"]),
      notes: z.string().max(5000).optional(),
    },
    write,
    async (input) => {
      const topic = await caller.partner.saveTopic(input as never);
      return { topicId: topic.id };
    },
  );

  tool("get_contractor", "One contractor in full: details, contacts, contracting details and the properties it serves.", { id: z.string() }, read, async ({ id }) => {
    const contractor = await caller.contractor.byId({ id });
    if (!contractor) throw new TRPCError({ code: "NOT_FOUND", message: "That contractor no longer exists." });
    return { ...contractor, link: `/events/${contractor.eventId}/contractors/${contractor.id}` };
  });

  tool(
    "create_contractor",
    "Add a contractor to an event's Contractors tab (a contractor belongs to one event). List the event's contractors first — a name already there is refused. Contacts, contracting details and the properties it serves can be given here.",
    {
      eventId: z.string(),
      name: z.string().min(1).max(200),
      kind: contractorKind,
      ...contractorDetails,
      contacts: z.array(contactShape).max(20).default([]),
      serves: z.array(z.object({ propertyId: z.string(), what: z.string().max(500).optional().describe("What it does there, e.g. 'linen for 40 apartments'.") })).max(100).default([]),
    },
    write,
    async ({ eventId, name, kind, contacts, serves, ...details }) => {
      const created = await caller.contractor.create({ eventId, name, kind, service: details.service });
      await saveContractor(created.id, details, contacts);
      for (const one of serves) await caller.contractor.setProperty({ contractorId: created.id, propertyId: one.propertyId, on: true, what: one.what });
      return { contractorId: created.id, name: created.name, link: `/events/${eventId}/contractors/${created.id}` };
    },
  );

  tool(
    "update_contractor",
    "Fill in or correct a contractor: only the fields given change. Contacts given are added to its contacts (none are removed).",
    { id: z.string(), name: z.string().min(1).max(200).optional(), kind: contractorKind.optional(), ...contractorDetails, addContacts: z.array(contactShape).max(20).default([]) },
    write,
    async ({ id, addContacts, ...given }) => {
      await saveContractor(id, given, addContacts);
      return "Saved.";
    },
  );

  tool(
    "set_contractor_property",
    "Record that a contractor serves a property on its event, and what it does there (or change what it does).",
    { contractorId: z.string(), propertyId: z.string(), what: z.string().max(500).optional() },
    write,
    async ({ contractorId, propertyId, what }) => {
      await caller.contractor.setProperty({ contractorId, propertyId, on: true, what });
      return "Saved.";
    },
  );

  tool(
    "add_contractor_quote",
    "Record a contractor's quote (not yet accepted — a transport, furniture, cleaning… offer) — what it is for, the amount or its lines (each with quantity, unit and price), the currency, when received and how long it is valid, its file's link and notes. It shows on the contractor's page, where it can be accepted to make the contract.",
    {
      contractorId: z.string(),
      title: z.string().min(1).max(300),
      amount: z.number().min(0).optional().describe("The quote's total in the currency's main unit, e.g. 12500.50 — leave out when giving lines."),
      lines: z
        .array(
          z.object({
            description: z.string().min(1).max(500).describe("What it is, e.g. 'Mercedes Sprinter, 16 seats — airport transfers'"),
            quantity: z.number().int().min(1),
            unit: z.string().max(100).optional().describe("What one is: 'per vehicle per day', 'per trip'"),
            unitPrice: z.number().min(0).describe("Price of one, in the currency's main unit"),
          }),
        )
        .max(100)
        .optional()
        .describe("For a quote made of lines — vehicles, services, items: the total is their sum."),
      currency: z.string().length(3).default("USD"),
      receivedOn: day.optional(),
      validUntil: day.optional(),
      documentUrl: z.string().max(2000).optional(),
      notes: z.string().max(5000).optional(),
    },
    write,
    async ({ amount, lines, ...quote }) => {
      const created = await caller.contractor.addQuote({
        ...quote,
        amountCents: amount === undefined ? null : Math.round(amount * 100),
        lines: lines?.map(({ unitPrice, ...line }) => ({ ...line, unitPriceCents: Math.round(unitPrice * 100) })),
      });
      return { quoteId: created.id };
    },
  );

  tool(
    "offer_page_template",
    "The standard look for any offer or proposal page for a client (transfers, services, anything priced): a complete HTML document in the same style as the room offers. Start every such page from it, fill the marked parts, delete what is not needed, and keep its styles as they are.",
    {},
    read,
    async () => OFFER_PAGE_TEMPLATE,
  );

  // --- Services besides the rooms (doc §4.15, the owner 2026-12-10) ------------------

  tool(
    "list_services",
    "The services on a sales request besides the rooms — transfers, a meeting room, parking, catering: each with its supplier, who the client pays (THROUGH_US: we sell it with our markup; DIRECT: the client pays the supplier), its status, whether it is in the agreement, its lines with the supplier's and the client's price, and the totals and margin.",
    { salesRequestId: z.string() },
    read,
    async ({ salesRequestId }) => ({
      page: await caller.clientService.page({ salesRequestId }),
      services: (await caller.clientService.list({ salesRequestId })).map((service) => {
        const rate = rateOf(service);
        const totals = serviceTotals(service.lines, service.payment, rate);
        return {
          id: service.id,
          title: service.title,
          payment: service.payment,
          status: service.status,
          inAgreement: service.inAgreement,
          choice: service.choice,
          section: service.section,
          supplier: service.contractor ? { contractorId: service.contractor.id, name: service.contractor.name } : service.property ? { propertyId: service.property.id, name: service.property.name } : service.supplierName,
          fromQuote: service.quote?.title ?? null,
          clientCurrency: service.currency,
          supplierCurrency: service.supplierCurrency ?? service.currency,
          exchangeRate: service.supplierCurrency ? rate : null,
          description: service.description,
          notes: service.notes,
          lines: service.lines.map((line) => ({ description: line.description, unit: line.unit, quantity: line.quantity, supplierPrice: line.costCents / 100, clientPrice: line.priceCents / 100 })),
          clientTotal: totals.priceCents / 100,
          supplierTotal: totals.costCents / 100,
          supplierTotalInClientCurrency: totals.costInClientCents / 100,
          margin: service.payment === "THROUGH_US" ? totals.marginCents / 100 : null,
          marginPercent: service.payment === "THROUGH_US" && totals.costInClientCents ? Math.round((totals.marginCents / totals.costInClientCents) * 1000) / 10 : null,
        };
      }),
    }),
  );

  tool(
    "save_service",
    "Add a service to a sales request besides the rooms — airport transfers, a meeting room, parking, catering — or, with its id, replace one (send every line again). The usual way: the contractor's quote is recorded on the event first (add_contractor_quote), then the service is made from it — give contractorId and quoteId and leave out lines and currency: the quote's lines, prices and currency are copied, and markupPercent prices the client. The supplier is one of the event's contractors (contractorId, list_contractors; quoteId to note the quote it is priced from), one of the event's properties (propertyId), or a name (supplierName). payment THROUGH_US: the client pays us at clientPrice — give clientPrice per line, or markupPercent to set it from the supplier's price; DIRECT: the client pays the supplier directly at the supplier's price. inAgreement (THROUGH_US only) writes it into the client's agreement and its total. It starts as a draft unless a status is given. Show the person the lines, prices and markup first and wait for their yes.",
    {
      id: z.string().optional().describe("To replace an existing service"),
      salesRequestId: z.string(),
      title: z.string().min(1).max(200).describe("e.g. 'Airport transfers GIG ⇄ hotel'"),
      payment: z.enum(["THROUGH_US", "DIRECT"]),
      contractorId: z.string().optional(),
      quoteId: z.string().optional(),
      propertyId: z.string().optional(),
      supplierName: z.string().max(200).optional(),
      currency: z.string().length(3).optional().describe("The client's currency. Left out with a quoteId, the quote's"),
      supplierCurrency: z.string().length(3).optional().describe("The supplier's currency when it is not the client's (a quote in BRL sold in USD). Left out with a quoteId, the quote's"),
      exchangeRate: z.number().positive().optional().describe("Client currency per 1 unit of the supplier's, e.g. 0.18 for BRL→USD. Left out, today's European Central Bank rate. The margin is worked out at it and kept."),
      markupPercent: z.number().min(-100).max(1000).optional().describe("Sets each line's client price from its supplier price, e.g. 15"),
      lines: z
        .array(
          z.object({
            description: z.string().min(1).max(300),
            unit: z.string().max(60).optional().describe("'per trip', 'per day', 'per night', 'per person', 'per hour', 'once'"),
            quantity: z.number().int().min(1),
            supplierPrice: z.number().min(0).describe("What the supplier charges for one, in the currency's main unit"),
            clientPrice: z.number().min(0).optional().describe("What the client pays for one; left out, it is the supplier's price plus markupPercent"),
          }),
        )
        .min(1)
        .max(100)
        .optional()
        .describe("Left out with a quoteId, the quote's lines (a quote with no lines comes in as one line, once, at its amount)"),
      description: z.string().max(4000).optional().describe("For the client: when, for whom, what is included — shown on the proposal"),
      notes: z.string().max(4000).optional().describe("For us only"),
      inAgreement: z.boolean().default(false),
      section: z.string().max(200).optional().describe("A heading on the client's proposal over several services, e.g. 'Airport transfers GIG ⇄ Othon Palace' over Group A, Group B and Group C. Give the same heading to each; then title each service by what is its own ('Group A — 3 passengers with luggage', or for an option just 'Car')."),
      choice: z.string().max(120).optional().describe("For options the client chooses ONE of (e.g. 'Group B': car or van): give each option its own service with the same choice. They are shown as 'choose one' and never added together; accepting one declines the others."),
      status: z.enum(["DRAFT", "PROPOSED", "ACCEPTED", "DECLINED"]).optional(),
    },
    write,
    async ({ markupPercent, lines: given, status, currency: givenCurrency, supplierCurrency: givenSupplier, exchangeRate: givenRate, ...service }) => {
      let lines = given;
      let currency = givenCurrency;
      let supplierCurrency = givenSupplier;
      if (service.quoteId && (!lines || !currency || !supplierCurrency)) {
        const quote = await db.contractorQuote.findUnique({ where: { id: service.quoteId }, include: { lines: { orderBy: { position: "asc" } } } });
        if (!quote) throw new Error("That quote was not found.");
        supplierCurrency ??= quote.currency;
        currency ??= quote.currency;
        lines ??= quote.lines.length
          ? quote.lines.map((line) => ({ description: line.description, unit: line.unit ?? undefined, quantity: line.quantity, supplierPrice: line.unitPriceCents / 100 }))
          : [{ description: quote.title, unit: "once", quantity: 1, supplierPrice: (quote.amountCents ?? 0) / 100 }];
      }
      if (!lines?.length) throw new Error("Give the lines, or a quoteId to copy them from.");
      if (!currency) throw new Error("Give the currency, or a quoteId to take it from.");
      // A supplier in another currency: today's rate unless one is given.
      const twoCurrencies = service.payment === "THROUGH_US" && Boolean(supplierCurrency) && supplierCurrency !== currency;
      const rate = twoCurrencies ? (givenRate ?? (await caller.clientService.rate({ from: supplierCurrency!, to: currency }))?.rate) : 1;
      if (!rate) throw new Error(`No rate from ${supplierCurrency} to ${currency} today: give exchangeRate.`);
      const saved = await caller.clientService.save({
        ...service,
        currency,
        supplierCurrency: twoCurrencies ? supplierCurrency : null,
        exchangeRate: twoCurrencies ? rate : null,
        lines: lines.map((line) => {
          const costCents = Math.round(line.supplierPrice * 100);
          const priceCents = line.clientPrice !== undefined ? Math.round(line.clientPrice * 100) : withMarkup(costCents, markupPercent ?? 0, rate);
          return { description: line.description, unit: line.unit, quantity: line.quantity, costCents, priceCents };
        }),
      });
      if (status && status !== saved.status) await caller.clientService.setStatus({ id: saved.id, status });
      const totals = serviceTotals(saved.lines, service.payment, rate);
      return {
        serviceId: saved.id,
        status: status ?? saved.status,
        clientTotal: `${totals.priceCents / 100} ${currency}`,
        supplierTotal: `${totals.costCents / 100} ${twoCurrencies ? supplierCurrency : currency}`,
        ...(twoCurrencies ? { rate: `1 ${supplierCurrency} = ${rate} ${currency}` } : {}),
        margin: service.payment === "THROUGH_US" ? `${totals.marginCents / 100} ${currency}` : null,
        link: `/sales/${service.salesRequestId}#services`,
      };
    },
  );

  tool(
    "save_services_page",
    "The text of a sales request's services proposal for the client, for all its services: an opening section at the top (introTitle, 'The service' when empty, and intro text), notes shown once at the bottom side by side (each a heading and its points — Vehicles, Included, To book, Conditions), and hideTotal to hide the total We Lodge invoices (for prices the client picks per group). Only what is given changes; notes replace the notes. Put what applies to every service here, not in each service's description.",
    {
      salesRequestId: z.string(),
      introTitle: z.string().max(200).optional(),
      intro: z.string().max(4000).optional(),
      notes: z.array(z.object({ heading: z.string().max(120), points: z.array(z.string().max(600)).max(30) })).max(12).optional(),
      hideTotal: z.boolean().optional(),
    },
    write,
    async ({ salesRequestId, ...page }) => {
      await caller.clientService.savePage({ salesRequestId, ...page });
      return { saved: await caller.clientService.page({ salesRequestId }), proposal: `/sales/${salesRequestId}/services` };
    },
  );

  tool(
    "share_services_proposal",
    "The client's link to a sales request's services proposal (no sign-in; always the proposal as it is now, never our costs or margin). Only when the person says to share it.",
    { salesRequestId: z.string() },
    write,
    async ({ salesRequestId }) => {
      const { token } = await caller.clientService.share({ salesRequestId });
      const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "os.welodge.net";
      return { clientLink: `https://${host}/services/${token}` };
    },
  );

  tool(
    "set_service_status",
    "Where a service stands with the client: DRAFT (not shown to them), PROPOSED (on the proposal sent), ACCEPTED or DECLINED. Accepting an option of a choice declines the other options. Accepted services we sell count in the cost analysis and the margin.",
    { id: z.string(), status: z.enum(["DRAFT", "PROPOSED", "ACCEPTED", "DECLINED"]) },
    write,
    async (input) => {
      const service = await caller.clientService.setStatus(input);
      return `${service.title}: ${input.status.toLowerCase()}.`;
    },
  );

  tool(
    "add_contractor_link",
    "Keep a link on a contractor's page under Files and links — a Google Sheet, Doc, Drive folder or any page — with an optional name.",
    { contractorId: z.string(), url: z.string().min(1).max(2000), name: z.string().max(300).optional() },
    write,
    async (input) => {
      await caller.contractor.addFile(input);
      return "Added.";
    },
  );

  tool(
    "list_quotations",
    "The quotations a hotel or apartment sent us for an event, with their lines and totals.",
    { eventId: z.string(), propertyId: z.string() },
    read,
    async ({ eventId, propertyId }) => {
      const entry = await db.scoutingEntry.findFirst({ where: { eventId, propertyId }, select: { id: true } });
      if (!entry) return "That property is not on this event's board yet, so it has no quotations for it.";
      return caller.quotation.forEntry({ scoutingEntryId: entry.id });
    },
  );

  tool(
    "add_quotation",
    [
      "Record a hotel's or apartment's quotation (their proposal to us) for an event — from the PDF they sent. The property is put on the event's board if it is not yet.",
      "Each line is rooms of one room type, for one stay (checkIn–checkOut), at one rate per room per night in the quotation's currency. A line charged by the day instead — a meeting room, day use — has per 'DAY': then checkIn is the first day and checkOut the last day, both counted, and the rate is per day. A room type is matched by name; one not on the property yet is added with that many rooms.",
      "Payments and cancellation terms as the hotel quotes them; anything that does not fit goes, in words, into paymentTerms, cancellationTerms or notes. Amounts are plain numbers (189.5), percentages plain numbers (20).",
    ].join(" "),
    {
      eventId: z.string(),
      propertyId: z.string(),
      name: z.string().min(1).max(300).describe("The group or scenario, like 'Austria House staff' or 'Main block'"),
      currency: z.string().length(3).default("USD"),
      receivedOn: day.optional(),
      validUntil: day.optional(),
      lines: z
        .array(
          z.object({
            roomType: z.string().min(1).max(200),
            checkIn: day,
            checkOut: day,
            per: z.enum(["NIGHT", "DAY"]).default("NIGHT").describe("Charged by the night, or by the day (a meeting room) — then checkOut is the last day"),
            rooms: z.number().int().min(1),
            ratePerNight: money.describe("The rate per room per night — or per day for a line charged by the day"),
            sleeps: z.number().int().min(1).max(20).optional(),
          }),
        )
        .min(1)
        .max(200),
      rateIncludes: z.array(z.enum(["BREAKFAST", "WIFI", "TAXES", "PARKING"])).default([]),
      rateIncludesOther: z.string().max(2000).default(""),
      cleaning: z.enum(["DAILY", "WEEKLY", "OTHER"]).nullable().default(null),
      cleaningOther: z.string().max(500).default(""),
      taxes: z
        .array(
          z.object({
            kind: z.enum(["OCCUPANCY", "CITY", "VAT", "SALES", "ISS", "SERVICE_CHARGE", "TOURISM", "TOURISM_DISTRICT", "RESORT_FEE", "OTHER"]),
            label: z.string().max(200).default(""),
            percent: pct.optional(),
            amountPerNight: money.optional(),
          }),
        )
        .max(20)
        .default([]),
      otherTaxes: z.string().max(2000).default(""),
      payments: z.array(z.object({ onSignature: z.boolean().default(false), dueOn: day.optional(), percent: pct, plusTaxes: z.boolean().default(false) })).max(20).default([]),
      cancellations: z
        .array(
          z.object({
            kind: z.enum(["ATTRITION", "RELEASE", "OTHER"]),
            cutoffOn: day.optional(),
            rooms: z.number().int().min(1).optional(),
            roomType: z.string().max(200).default(""),
            percent: pct.optional(),
            feePercent: pct.optional(),
            remarks: z.string().max(500).default(""),
          }),
        )
        .max(20)
        .default([]),
      paymentTerms: z.string().max(5000).default(""),
      cancellationTerms: z.string().max(5000).default(""),
      documentUrl: z.string().max(2000).default("").describe("A Google Drive link to the PDF, if the person gives one"),
      notes: z.string().max(5000).default(""),
      salesRequestId: z.string().optional().describe("The client request it was quoted for, if any"),
    },
    write,
    async (input) => {
      const entry = await entryFor(input.eventId, input.propertyId);
      const lines = [];
      for (const line of input.lines) {
        const categoryId = await categoryFor(input.propertyId, line.roomType, line.rooms, line.sleeps ?? 2);
        lines.push({ categoryId, checkIn: line.checkIn, checkOut: line.checkOut, per: line.per, rooms: line.rooms, rateCents: cents(line.ratePerNight)!, occupancy: line.sleeps ?? null });
      }
      const saved = await caller.quotation.save({
        scoutingEntryId: entry.id,
        quotation: {
          name: input.name,
          receivedOn: input.receivedOn ?? "",
          validUntil: input.validUntil ?? "",
          rooms: null,
          currency: input.currency.toUpperCase(),
          paymentTerms: input.paymentTerms,
          cancellationTerms: input.cancellationTerms,
          rateIncludes: input.rateIncludes,
          rateIncludesOther: input.rateIncludesOther,
          cleaning: input.cleaning,
          cleaningOther: input.cleaningOther,
          taxes: input.taxes.map((tax) => ({ kind: tax.kind, label: tax.label, basisPoints: bp(tax.percent), amountCents: tax.percent === undefined ? cents(tax.amountPerNight) : null })),
          otherTaxes: input.otherTaxes,
          documentUrl: input.documentUrl,
          notes: input.notes,
          salesRequestId: input.salesRequestId ?? null,
          agreementOn: null,
          payments: input.payments.map((payment) => ({ onSignature: payment.onSignature, dueOn: payment.dueOn ?? "", percentBasisPoints: bp(payment.percent)!, plusTaxes: payment.plusTaxes })),
          cancellations: input.cancellations.map((cut) => ({
            kind: cut.kind,
            cutoffOn: cut.cutoffOn ?? "",
            rooms: cut.rooms ?? null,
            roomType: cut.roomType,
            percentBasisPoints: bp(cut.percent),
            feeBasisPoints: bp(cut.feePercent),
            remarks: cut.remarks,
          })),
          lines,
        },
      });
      const quotation = saved as { id: string; totalCents?: number; payableCents?: number };
      return { quotationId: quotation.id, total: quotation.totalCents !== undefined ? quotation.totalCents / 100 : undefined, payable: quotation.payableCents !== undefined ? quotation.payableCents / 100 : undefined };
    },
  );

  tool(
    "list_contracts",
    "Contracts, filtered by event, property, client, contractor or sales request — each with what it still lacks (payment terms, cancellation terms, total, signed PDF).",
    {
      eventId: z.string().optional(),
      propertyId: z.string().optional(),
      clientId: z.string().optional(),
      contractorId: z.string().optional(),
      salesRequestId: z.string().optional(),
      party: z.enum(["SUPPLIER", "CLIENT"]).optional(),
    },
    read,
    async (input) =>
      (await caller.finance.contracts(input)).map((contract) => ({
        id: contract.id,
        name: contract.name,
        party: contract.party,
        event: contract.event.name,
        with: contract.property?.name ?? contract.contractor?.name ?? contract.client?.name,
        signedOn: contract.signedOn,
        total: contract.totalCents === null ? null : contract.totalCents / 100,
        currency: contract.currency,
        accountManager: contract.owner?.name,
        payments: contract._count.payments,
        cancellationDeadlines: contract._count.cancellations,
        missing: contract.missing,
      })),
  );

  tool("get_contract", "One contract in full: total, taxes, signed date, account manager, reminders, every payment (with its amount and status) and cancellation deadline.", { id: z.string() }, read, async ({ id }) => {
    const contract = await caller.finance.contract({ id });
    if (!contract) return "No such contract.";
    return {
      ...contract,
      totalCents: undefined,
      taxCents: undefined,
      total: contract.totalCents === null ? null : contract.totalCents / 100,
      taxes: contract.taxCents === null ? null : contract.taxCents / 100,
      payments: contract.payments.map((payment) => ({ ...payment, amountCents: undefined, amount: payment.amount === null ? null : payment.amount / 100 })),
    };
  });

  const paymentShape = z.object({
    description: z.string().min(1).max(500).describe("Like '1st deposit' or 'Final payment + tax'"),
    dueOn: day,
    percent: pct.optional().describe("A share of the contract total, like 20"),
    amount: money.optional().describe("Or a set amount instead of a share"),
    plusTaxes: z.boolean().default(false).describe("This payment also takes all of the contract's taxes"),
    deposit: z.boolean().default(false).describe("Paid on top of the contract's total, not part of it — a security deposit, a deposit covering a tax"),
    status: z.enum(["TO_BE_PAID", "INVOICE_REQUESTED", "INVOICE_RECEIVED", "INVOICE_ISSUED", "PAID", "REFUND"]).default("TO_BE_PAID"),
    paidOn: day.optional(),
  });
  const deadlineShape = z.object({
    kind: z.enum(["ATTRITION", "RELEASE", "CLIENT_CANCELLATION", "OTHER"]).describe("ATTRITION/RELEASE on a hotel contract, CLIENT_CANCELLATION on a client contract"),
    cutoffOn: day,
    percent: pct.optional().describe("The share that may go by this date"),
    appliesTo: z.string().max(500).default("").describe("The agreement's words, like '63 room-nights' — a note, not counted"),
    roomType: z.string().max(200).default(""),
    feePercent: pct.optional(),
    remarks: z.string().max(5000).default(""),
    counts: z.enum(["UNITS", "NIGHTS"]).optional().describe("UNITS: whole rooms or units go for their whole stay; NIGHTS: room-nights go one by one. Leave out when the agreement does not say"),
    agreedNumber: z.number().int().min(0).optional().describe("The agreement's own number that may go — like 3 rooms — in what `counts` says; used instead of the share"),
  });
  const addPayment = (contractId: string, payment: z.infer<typeof paymentShape>) =>
    caller.finance.savePayment({
      contractId,
      payment: {
        description: payment.description,
        dueOn: payment.dueOn,
        percentBasisPoints: bp(payment.percent),
        amountCents: payment.percent === undefined ? cents(payment.amount) : null,
        plusTaxes: payment.plusTaxes,
        deposit: payment.deposit,
        status: payment.status,
        paidOn: payment.paidOn ?? "",
        invoiceUrl: "",
        proofUrl: "",
        beneficiary: "",
      },
    });
  const addDeadline = (contractId: string, cut: z.infer<typeof deadlineShape>) =>
    caller.finance.saveCancellation({
      contractId,
      cancellation: {
        kind: cut.kind,
        cutoffOn: cut.cutoffOn,
        percentBasisPoints: bp(cut.percent),
        appliesTo: cut.appliesTo,
        roomType: cut.roomType,
        feeBasisPoints: bp(cut.feePercent),
        remarks: cut.remarks,
        counts: cut.counts ?? null,
        agreedQuantity: cut.agreedNumber ?? null,
      },
    });

  tool(
    "create_contract",
    [
      "Register a signed contract from its PDF: with a hotel or apartment (SUPPLIER + propertyId), a contractor (SUPPLIER + contractorId) or a client (CLIENT + clientId, and the salesRequestId if it came from one), with its payments and cancellation deadlines.",
      "Look first with list_contracts that it is not there already. The total is the rooms before tax; taxes on top go in taxes; each payment is a share of the total (percent) or a set amount.",
      "It never buys or sells rooms itself and never moves a sales request to Contracted. For a client contract with rooms in it, sell them next with sell_rooms under the new contract's id; buying is done on the site.",
    ].join(" "),
    {
      party: z.enum(["SUPPLIER", "CLIENT"]),
      eventId: z.string(),
      propertyId: z.string().optional(),
      alsoPropertyIds: z
        .array(z.string())
        .max(50)
        .optional()
        .describe("When one signed contract covers several properties of the same provider (landlord or chain): the others, besides propertyId. They share its payments and deadlines"),
      contractorId: z.string().optional(),
      clientId: z.string().optional(),
      salesRequestId: z.string().optional(),
      name: z.string().min(1).max(300).describe("Like 'Group Sales Agreement — Courtyard Culver City'"),
      signedOn: day.optional(),
      total: money.optional(),
      taxes: money.optional(),
      currency: z.string().length(3).default("USD"),
      documentUrl: z.string().max(2000).optional().describe("A Google Drive link to the signed PDF, if the person gives one"),
      notes: z.string().max(5000).optional(),
      paymentInstructions: z.string().max(5000).optional().describe("Where invoices must go or how payment is made, when the contract or person says: an email address, a portal to upload to, a PO to quote"),
      accountManagerId: z.string().optional().describe("Defaults to the person you are working for; they get the payment and deadline reminders"),
      noCancellationTerms: z.boolean().optional().describe("Only when the contract truly has no cancellation deadlines"),
      payments: z.array(paymentShape).max(30).default([]),
      cancellationDeadlines: z.array(deadlineShape).max(30).default([]),
    },
    write,
    async (input) => {
      const contract = await caller.finance.createContract({
        party: input.party,
        eventId: input.eventId,
        propertyId: input.propertyId,
        alsoPropertyIds: input.alsoPropertyIds,
        contractorId: input.contractorId,
        clientId: input.clientId,
        salesRequestId: input.salesRequestId,
        name: input.name,
        signedOn: input.signedOn ?? "",
        totalCents: cents(input.total),
        taxCents: cents(input.taxes),
        currency: input.currency.toUpperCase(),
        documentUrl: input.documentUrl ?? "",
        notes: input.notes ?? "",
        paymentInstructions: input.paymentInstructions,
        ownerId: input.accountManagerId ?? person.id,
        noCancellationTerms: input.noCancellationTerms,
      });
      const problems: string[] = [];
      for (const payment of input.payments) {
        await addPayment(contract.id, payment).catch((error: Error) => problems.push(`Payment "${payment.description}": ${error.message}`));
      }
      for (const cut of input.cancellationDeadlines) {
        await addDeadline(contract.id, cut).catch((error: Error) => problems.push(`Deadline ${cut.cutoffOn}: ${error.message}`));
      }
      // A hotel's contract and the stock sheet (2026-11-27): say what is booked there and not yet bought under it.
      const stock = await caller.roomMove.contractStock({ contractId: contract.id }).catch(() => null);
      const stockSheet =
        stock && stock.openNights > 0
          ? `${stock.openNights} booked nights at this property on the event are not bought yet on the stock sheet. Tell the person to open the contract's page — "On the stock sheet" — to mark them bought under this contract (it picks out the rooms the contract names, and flags rooms that do not match).`
          : undefined;
      return { contractId: contract.id, link: `/events/${input.eventId}/contracts/${contract.id}`, notAdded: problems, ...(stockSheet && { stockSheet }) };
    },
  );

  tool(
    "update_contract",
    "Fill in or correct a contract's own details from its PDF — name, signed date, total, taxes, currency, signed PDF link, notes, where invoices go (payment instructions), account manager, the rooms or units and room-nights the agreement covers, and which of the provider's other properties it also covers. Only what is given changes.",
    {
      id: z.string(),
      alsoPropertyIds: z.array(z.string()).max(50).optional().describe("The full list of the same provider's other properties it covers besides its own; [] for none"),
      name: z.string().min(1).max(300).optional(),
      signedOn: day.optional(),
      total: money.nullable().optional(),
      taxes: money.nullable().optional(),
      currency: z.string().length(3).optional(),
      documentUrl: z.string().max(2000).optional(),
      notes: z.string().max(5000).optional(),
      paymentInstructions: z.string().max(5000).optional().describe("Where invoices must go or how payment is made, when the contract or person says: an email address, a portal to upload to, a PO to quote"),
      accountManagerId: z.string().nullable().optional(),
      noCancellationTerms: z.boolean().optional(),
      agreedUnits: z.number().int().min(0).nullable().optional().describe("How many rooms or units the signed agreement covers, as it counts them — checked against the stock sheet"),
      agreedNights: z.number().int().min(0).nullable().optional().describe("How many room-nights the signed agreement covers — checked against the stock sheet"),
    },
    write,
    async ({ id, total, taxes, accountManagerId, ...rest }) => {
      await caller.finance.updateContract({
        id,
        ...rest,
        ...(rest.currency && { currency: rest.currency.toUpperCase() }),
        ...(total !== undefined && { totalCents: cents(total) }),
        ...(taxes !== undefined && { taxCents: cents(taxes) }),
        ...(accountManagerId !== undefined && { ownerId: accountManagerId }),
      });
      return "Contract updated.";
    },
  );

  tool("add_contract_payment", "Add a payment to a contract — its share of the total or a set amount, and its due date.", { contractId: z.string(), payment: paymentShape }, write, async ({ contractId, payment }) => {
    const saved = await addPayment(contractId, payment);
    return { paymentId: (saved as { id: string }).id };
  });

  tool(
    "add_contract_deadline",
    "Add a cancellation deadline to a contract — attrition, release or client cancellation, its date, share and fee.",
    { contractId: z.string(), deadline: deadlineShape },
    write,
    async ({ contractId, deadline }) => {
      const saved = await addDeadline(contractId, deadline);
      return { deadlineId: (saved as { id: string }).id };
    },
  );

  // --- Ops details: what is included at a property for an event (doc §6.15, the team 2026-12-15) ------
  // Kept on the property for the event, never on the contract (the owner, 2026-12-15).

  const opsDetailShape = z.object({
    kind: z.enum(["INCLUDED", "IN_UNIT", "SHARED", "EXTRA"]).describe("INCLUDED in the rate (Wi-Fi, cleaning); IN_UNIT, in each unit (a fridge); SHARED by the units (2 washing machines for 4 apartments); EXTRA at a cost"),
    item: z.string().min(1).max(200).describe("Like 'Cleaning', 'Microwave', 'Washing machine'"),
    details: z.string().max(1000).optional().describe("Like 'Twice weekly' or 'shared by the 4 apartments'"),
    quantity: z.number().int().min(0).max(9999).optional().describe("How many: in each unit for IN_UNIT, in all for SHARED"),
    cost: money.optional().describe("An extra's cost, as the document gives it: for information, it adds no payment"),
    currency: z.string().length(3).optional(),
    costPer: z.string().max(100).optional().describe("Like 'per clean', 'once per unit'"),
    categoryId: z.string().optional().describe("Only one of the property's room types; leave out for every one"),
    source: z.enum(["CONTRACT", "COST_ANALYSIS", "MEETING", "EMAIL", "OTHER"]).default("MEETING").describe("Where it was agreed: the contract, the CA (cost analysis), a meeting, an email"),
    agreedOn: day.optional(),
    sourceUrl: z.string().max(2000).optional().describe("A link to the email, minutes or document"),
    toDecide: z.boolean().default(false).describe("Agreed in principle, the details still to decide, e.g. 'decided at a later stage before move-in'"),
  });
  const opsDetailLine = ({ cost, ...line }: z.infer<typeof opsDetailShape>) => ({ ...line, costCents: cost === undefined ? null : Math.round(cost * 100) });

  tool(
    "list_ops_details",
    "Ops details: what is included at a property for an event, each line (in the rate, in each unit, shared, extra at a cost) with its details, how many, cost, room type and where it was agreed, and the property's room types with ids. Give eventId and propertyId; or eventId alone for every contracted property of the event.",
    { eventId: z.string(), propertyId: z.string().optional() },
    read,
    async ({ eventId, propertyId }) => {
      const withCost = <T extends { costCents: number | null }>({ costCents, ...line }: T) => ({ ...line, cost: costCents === null ? null : costCents / 100 });
      if (propertyId) {
        const data = await caller.opsDetail.forEntry({ eventId, propertyId });
        return { ...data, lines: data.lines.map(withCost) };
      }
      return (await caller.opsDetail.forEvent({ eventId })).map((one) => ({ ...one, lines: one.lines.map(withCost) }));
    },
  );

  tool(
    "add_ops_details",
    "Record what is included at a property for an event, from the contract, its annex, the CA or what was agreed later by email or in a meeting: one line per item. This never changes the contract. Read list_ops_details first so nothing is added twice. Show the person every line (kind, item, how many, details, cost, where agreed) and wait for their yes. Only what the document or the person says; never invent a cost or a quantity.",
    { eventId: z.string(), propertyId: z.string(), lines: z.array(opsDetailShape).min(1).max(60) },
    write,
    async ({ eventId, propertyId, lines }) => {
      const added = [];
      for (const line of lines) added.push((await caller.opsDetail.add({ eventId, propertyId, line: opsDetailLine(line) })).id);
      return { added: added.length, ids: added };
    },
  );

  tool(
    "update_ops_detail",
    "Change one line of a property's ops details, say the cleaning became three times a week after a meeting: give the whole line as it now stands, with where and when it was agreed.",
    { id: z.string(), line: opsDetailShape },
    write,
    async ({ id, line }) => {
      await caller.opsDetail.update({ id, line: opsDetailLine(line) });
      return "Changed.";
    },
  );

  // --- Rooming lists (doc §6.9; the owner 2026-12-02: "can the MCP please upload and update rooming lists,
  // also identify issues and changes if it's a new version") ------------------------------------------

  const guestShape = z.object({
    name: z.string().max(200).optional().describe("Full name as written; the last word is taken as the last name. Or give firstName and lastName."),
    firstName: z.string().max(100).optional(),
    lastName: z.string().max(100).optional(),
    gender: z.string().max(40).optional(),
    nationality: z.string().max(100).optional(),
    passport: z.string().max(60).optional(),
    email: z.string().max(200).optional(),
    car: z.string().max(60).optional().describe("The car plate, when the guest parks — only where the list asks for parking"),
    airport: z.string().max(60).optional().describe("The airport this guest lands at"),
    flight: z.string().max(20).optional().describe("This guest's arriving flight number, \"LH 5692\" — each guest their own, they may fly in apart"),
    lands: z.string().max(40).optional().describe("This guest's landing time"),
  });
  const stayShape = z.object({
    rows: z.array(z.number().int()).max(50).default([]).describe("The file's row (or line) numbers this stay came from, to point at problems"),
    guests: z.array(guestShape).max(20).describe("Everyone sharing the room for these dates"),
    checkIn: day.nullable().default(null).describe("Leave empty if the file gives none — the room's booked dates are used"),
    checkOut: day.nullable().default(null),
    property: z.string().max(200).nullable().default(null).describe("The hotel, when the client has rooms at more than one"),
    roomType: z.string().max(200).nullable().default(null),
    roomNumber: z.string().max(40).nullable().default(null).describe("The building's own room number, if the file has one"),
    roomLine: z.string().max(100).nullable().default(null).describe("The file's own room line (Apt #, Room 3): stays on the same line go in the same room"),
    hasArrivals: z.boolean().default(false).describe("True when the file has arrival columns (airport, flight, landing time) — put on each guest. False keeps each guest's arrival as the list has it"),
    notes: z.string().max(2000).nullable().optional().describe("Leave out when the file has no notes column, so what we have is kept"),
  });
  type StayArg = z.infer<typeof stayShape>;
  const site = (() => {
    const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "os.welodge.net";
    return `${headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`;
  })();

  const toGuest = (guest: z.infer<typeof guestShape>) => {
    let { firstName = "", lastName = "" } = guest;
    if (!firstName && !lastName && guest.name) {
      const words = guest.name.trim().split(/\s+/);
      lastName = words.length > 1 ? words.pop()! : "";
      firstName = words.join(" ");
    }
    const extra = Object.fromEntries((["gender", "nationality", "passport", "email", "car", "airport", "flight", "lands"] as const).filter((key) => guest[key]?.trim()).map((key) => [key, guest[key]!.trim()]));
    return { firstName: firstName.trim(), lastName: lastName.trim(), ...extra };
  };
  const toSheet = (stays: StayArg[]) =>
    stays.map((stay, index) => ({
      rows: stay.rows?.length ? stay.rows : [index + 1],
      guests: stay.guests.map(toGuest),
      checkIn: stay.checkIn ?? null,
      checkOut: stay.checkOut ?? null,
      property: stay.property ?? null,
      roomType: stay.roomType ?? null,
      roomNumber: stay.roomNumber ?? null,
      roomKey: stay.roomLine ?? null,
      travel: stay.hasArrivals,
      ...(stay.notes !== undefined && { notes: stay.notes }),
    }));
  const fullName = (guest: { firstName: string; lastName: string }) => [guest.firstName, guest.lastName].filter(Boolean).join(" ");
  const personKey = (name: string) => name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  /** Within the file itself: the same person twice on overlapping dates. */
  const fileIssues = (sheet: ReturnType<typeof toSheet>) => {
    const out: string[] = [];
    const seen = new Map<string, { rows: number[]; checkIn: string | null; checkOut: string | null }[]>();
    for (const stay of sheet) {
      for (const guest of stay.guests) {
        const key = personKey(fullName(guest));
        if (!key) continue;
        for (const other of seen.get(key) ?? []) {
          const overlap = !stay.checkIn || !other.checkIn || (stay.checkIn < other.checkOut! && other.checkIn < stay.checkOut!);
          if (overlap) out.push(`${fullName(guest)} is in the file twice on overlapping dates (rows ${other.rows.join(", ")} and ${stay.rows.join(", ")}).`);
        }
        seen.set(key, [...(seen.get(key) ?? []), { rows: stay.rows, checkIn: stay.checkIn, checkOut: stay.checkOut }]);
      }
    }
    return out;
  };

  /** The client's list now, room by room, with everything that needs a look. */
  const roomingNow = async (salesRequestId: string) => {
    const [list, submissions] = await Promise.all([caller.rooming.forRequest({ salesRequestId }), caller.rooming.submissions({ salesRequestId })]);
    const issues: string[] = [];
    const people = new Map<string, { where: string; checkIn: string; checkOut: string }[]>();
    let nights = 0;
    let named = 0;
    const properties = list.properties.map((property) => ({
      property: property.name,
      propertyId: property.id,
      times: property.times,
      hotelHas: property.version ? `V${property.version}, sent ${property.sentAt ? new Date(property.sentAt).toISOString().slice(0, 10) : ""}${property.sentBy ? ` by ${property.sentBy}` : ""}` : "Nothing sent to the property yet",
      // Parking: spaces sold here against the cars on the list (2026-12-10).
      parking: (() => {
        if (!property.parking) return undefined;
        const { spaces, cars, over } = property.parking;
        if (over.length) issues.push(`${property.name}: more cars on the list than parking spaces sold on ${over.length} night${over.length === 1 ? "" : "s"} (first ${over[0]!.night}: ${over[0]!.cars} cars, ${over[0]!.spaces} spaces).`);
        return { spacesSold: spaces, mostCarsOneNight: cars };
      })(),
      rooms: property.rooms.map((room) => {
        const where = `${property.name} · Room ${room.slotNumber}${room.unitNumber ? ` (No. ${room.unitNumber})` : ""} · ${room.category}`;
        nights += room.nights;
        named += room.named;
        const live = room.stays.filter((stay) => !stay.removed);
        if (live.length && room.named + room.leftEmpty < room.nights) issues.push(`${where}: ${room.nights - room.named - room.leftEmpty} of ${room.nights} booked nights have nobody named.`);
        for (const stay of live) {
          const who = stay.guests.map(fullName).join(", ") || "nobody named";
          if (stay.extraNights) issues.push(`${where}: ${who} asks for ${stay.extraNights} extra night${stay.extraNights === 1 ? "" : "s"} beyond the booking (${stay.extra.map((run) => `${run.checkIn} → ${run.checkOut}`).join(", ")}) — an extension request for acquisitions.`);
          if (stay.guests.length > room.capacity) issues.push(`${where}: ${stay.guests.length} guests but the room sleeps ${room.capacity}.`);
          // No car plate is no car, not a missing detail.
          for (const field of list.fields.filter((one) => one !== "car")) {
            const missing = stay.guests.filter((guest) => !(guest as Record<string, string | undefined>)[field]?.trim());
            if (missing.length) issues.push(`${where}: no ${field === "passport" ? "passport no." : field} for ${missing.map(fullName).join(", ")}.`);
          }
          for (const guest of stay.guests) {
            const key = personKey(fullName(guest));
            if (!key) continue;
            for (const other of people.get(key) ?? [])
              if (stay.checkIn < other.checkOut && other.checkIn < stay.checkOut) issues.push(`${fullName(guest)} is in two rooms on overlapping dates: ${other.where} and ${where}.`);
            people.set(key, [...(people.get(key) ?? []), { where, checkIn: stay.checkIn, checkOut: stay.checkOut }]);
          }
        }
        return {
          room: `Room ${room.slotNumber}${room.unitNumber ? ` · No. ${room.unitNumber}` : ""}`,
          slotId: room.slotId,
          type: room.category,
          sleeps: room.capacity,
          booked: room.booked.map((run) => `${run.checkIn} → ${run.checkOut}`),
          nightsNamed: `${room.named} of ${room.nights}${room.leftEmpty ? ` (${room.leftEmpty} left empty on purpose)` : ""}`,
          stays: room.stays.map((stay) => ({
            stayId: stay.id,
            guests: stay.guests,
            checkIn: stay.checkIn,
            checkOut: stay.checkOut,
            endsEarlyBecause: stay.endReason ?? undefined,
            notes: stay.notes,
            takenOut: stay.removed || undefined,
            sinceSentToProperty: stay.sinceSent ? `${stay.sinceSent}${stay.changes.length ? `: ${stay.changes.join("; ")}` : ""}` : undefined,
            changedBy: stay.changedBy,
          })),
        };
      }),
    }));
    return {
      client: list.client,
      event: list.event?.name,
      extraDetailsAsked: list.fields,
      clientLink: list.token ? `${site}/rooming/${list.token}` : "Not made",
      nightsNamed: `${named} of ${nights} booked nights named`,
      lastVersion: submissions.last ? `V${submissions.last.number}, ${new Date(submissions.last.submittedAt).toISOString().slice(0, 10)}` : "No version saved yet",
      changesSinceLastVersion: submissions.pending,
      issues,
      properties,
    };
  };

  // --- The call log and additional requests on Operations (doc §6.14, the owner 2026-12-11) -------

  tool(
    "call_log_context",
    "What a call-log entry or an additional request can be about, at an event: the properties with rooms sold, each room (slotId, its type and number, the client) and the stays in it (stayId, the guests and their dates); and the team, to hand it to. Find the guest the person talks about here.",
    { eventId: z.string() },
    read,
    ({ eventId }) => caller.opsCase.context({ eventId }),
  );

  tool(
    "list_call_log",
    "The call log (kind ISSUE: problems called, written or sent from a guest's room page) or the additional requests (kind REQUEST: extra bed, late check-out…) at an event — open ones by default — each with its id, property, room, guests, client, who reported it and how, status, who handles it and its history.",
    { eventId: z.string(), kind: z.enum(["ISSUE", "REQUEST"]).default("ISSUE"), openOnly: z.boolean().default(true) },
    read,
    async ({ eventId, kind, openOnly }) => {
      const { cases } = await caller.opsCase.list({ eventId, kind });
      return cases
        .filter((one) => !openOnly || one.status === "OPEN" || one.status === "IN_PROGRESS")
        .map((one) => ({
          id: one.id,
          title: one.title,
          details: one.details,
          requestType: one.requestType,
          property: one.property?.name ?? null,
          room: one.room,
          guests: one.guests,
          client: one.client,
          reportedBy: one.reportedBy,
          channel: one.channel,
          reportedAt: one.reportedAt,
          urgency: one.urgency,
          status: one.status,
          dates: one.fromDate ? { from: one.fromDate, to: one.toDate } : null,
          hotelCharges: one.costCents != null ? one.costCents / 100 : null,
          weCharge: one.priceCents != null ? one.priceCents / 100 : null,
          currency: one.currency,
          handledBy: one.assignee?.name ?? null,
          defect: one.defect ? one.defect.status : null,
          history: one.notes.map((note) => ({ at: note.at, by: note.by, text: note.text, status: note.status })),
        }));
    },
  );

  tool(
    "log_call",
    "Add to the call log (kind ISSUE) — a call, chat or message the person had about a problem during a stay — or to the additional requests (kind REQUEST: an extra bed, early check-in, late check-out, transfer…). Find the room and guests first with call_log_context; give what is known, leave out what is not. status and note record what was already done (a call that was solved on the spot: status DONE with a note). Changing an existing entry: pass its id with every field as it should be.",
    {
      id: z.string().optional().describe("To change an entry from list_call_log"),
      eventId: z.string(),
      kind: z.enum(["ISSUE", "REQUEST"]),
      propertyId: z.string().optional(),
      slotId: z.string().optional().describe("The room, from call_log_context"),
      stayId: z.string().optional().describe("The guests' stay, from call_log_context — the client follows from it"),
      reportedBy: z.string().max(200).optional().describe("Who called, wrote or asked: the guest's name, the client's coordinator, the hotel"),
      channel: z.enum(["CALL", "WHATSAPP", "EMAIL", "IN_PERSON", "OTHER"]).optional(),
      reportedAt: z.string().optional().describe("When it came, ISO date-time — leave out for now"),
      title: z.string().min(1).max(300).describe("The issue or request in a few words"),
      details: z.string().max(5000).optional(),
      urgency: z.enum(["URGENT", "NORMAL", "LOW"]).default("NORMAL"),
      requestType: z.string().max(100).optional().describe("REQUEST: Extra bed, Baby cot, Early check-in, Late check-out, Room change, Transfer, Extra cleaning…"),
      fromDate: z.string().optional().describe("REQUEST: YYYY-MM-DD"),
      toDate: z.string().optional().describe("REQUEST: YYYY-MM-DD"),
      hotelCharges: z.number().min(0).optional().describe("REQUEST: what the hotel charges us, in the currency"),
      weCharge: z.number().min(0).optional().describe("REQUEST: what we charge the client"),
      currency: z.string().length(3).optional(),
      assigneeId: z.string().optional().describe("Who handles it, from call_log_context's team — told by bell and email"),
      status: z.enum(["OPEN", "IN_PROGRESS", "DONE", "DECLINED"]).optional(),
      note: z.string().max(5000).optional().describe("What was done or said, for its history"),
    },
    write,
    async ({ status, note, hotelCharges, weCharge, reportedAt, ...input }) => {
      const saved = await caller.opsCase.save({
        ...input,
        reportedAt: reportedAt ? new Date(reportedAt) : null,
        costCents: hotelCharges != null ? Math.round(hotelCharges * 100) : null,
        priceCents: weCharge != null ? Math.round(weCharge * 100) : null,
      });
      if (note || (status && status !== "OPEN")) await caller.opsCase.addNote({ id: saved.id, text: note ?? "", status: status ?? null });
      return { id: saved.id, link: `/events/${input.eventId}/operations/${input.kind === "ISSUE" ? "issues" : "requests"}?case=${saved.id}` };
    },
  );

  tool(
    "update_call_log",
    "Add to an entry's history in the call log or the additional requests: what was done or said, and its new status — ISSUE: OPEN, IN_PROGRESS, DONE (solved) or DECLINED (not an issue); REQUEST: OPEN (asked), IN_PROGRESS (confirmed with the hotel), DONE or DECLINED.",
    { id: z.string(), note: z.string().max(5000).default(""), status: z.enum(["OPEN", "IN_PROGRESS", "DONE", "DECLINED"]).optional() },
    write,
    ({ id, note, status }) => caller.opsCase.addNote({ id, text: note, status: status ?? null }),
  );

  tool(
    "get_rooming_list",
    "A client's rooming list at an event (one list, whichever of their sales requests you open it from): every room they bought, with its booked dates and who stays when; the last version saved, what changed since; what each property was last sent; and the issues to look at — nights nobody is named for, extension requests (nights beyond the booking), too many guests for a room, the same guest in two rooms at once, missing passport or other details the list asks for.",
    { salesRequestId: z.string().describe("Any of the client's sales requests at the event (get_client lists them)") },
    read,
    ({ salesRequestId }) => roomingNow(salesRequestId),
  );

  tool(
    "check_rooming_list",
    "Read a rooming list the person shares (the client's Excel, CSV, PDF or email) against the client's list in OS — nothing is changed. Give one stay per guest or per room-share, as the file has it. Returns what it would do: to add (each new stay and the room it goes in), to change (a guest already on the list, with what differs), already right, not placed (with the file's rows and why: not booked, outside the booking, no room left, too many guests, no name), on the list but not in the file, warnings (extension requests, unknown room numbers), and problems inside the file itself. Show the person this, then update_rooming_list once they confirm.",
    { salesRequestId: z.string(), stays: z.array(stayShape).min(1).max(2000) },
    read,
    async ({ salesRequestId, stays }) => {
      const sheet = toSheet(stays);
      const [preview, submissions] = await Promise.all([caller.rooming.previewImport({ salesRequestId, sheet }), caller.rooming.submissions({ salesRequestId })]);
      const line = (item: (typeof preview.matched)[number]) => ({
        rows: item.rows,
        guests: item.guests.map(fullName).join(", "),
        room: item.room,
        dates: `${item.checkIn} → ${item.checkOut}`,
        ...(item.changes.length && { changes: item.changes }),
        ...(item.warning && { warning: item.warning }),
      });
      return {
        comparedWith: submissions.last ? `The list in OS now (last saved as V${submissions.last.number}; the file would become V${submissions.last.number + 1})` : "The list in OS now (no version saved yet; the file would become V1)",
        toAdd: preview.matched.filter((item) => item.action === "add").map(line),
        toChange: preview.matched.filter((item) => item.action === "update").map(line),
        alreadyRight: preview.matched.filter((item) => item.action === "same").length,
        notPlaced: preview.problems,
        onListNotInFile: preview.missing.map((stay) => ({ stayId: stay.stayId, guests: stay.guests, room: stay.room, dates: stay.dates })),
        problemsInFile: fileIssues(sheet),
        ...(preview.missing.length && preview.problems.some((problem) => problem.message.startsWith("No room left")) && { note: "Some 'No room left' stays may fit once the guests on the list but not in the file are taken out (takeOutMissing) — update_rooming_list checks again after taking them out." }),
        unsavedChangesInOS: submissions.pending.length ? submissions.pending : undefined,
      };
    },
  );

  tool(
    "update_rooming_list",
    "Apply a rooming list the person shared to the client's list in OS — only after check_rooming_list and the person's confirmation. Each stay is added or changed on its own, by the same rules as typing it in; what cannot be placed is left out and reported. takeOutMissing removes guests on the list but not in the file — only when the file is the whole list and the person agreed. Then saves the list as the client's next version (unless saveAsVersion is false), so the team is told and the change against the last version is recorded. Returns what was done, what changed since the last version, and the issues still open.",
    {
      salesRequestId: z.string(),
      stays: z.array(stayShape).min(1).max(2000),
      fileName: z.string().max(300).default("").describe("The file's name, for the request's history"),
      takeOutMissing: z.boolean().default(false),
      saveAsVersion: z.boolean().default(true),
    },
    write,
    async ({ salesRequestId, stays, fileName, takeOutMissing, saveAsVersion }) => {
      const done = await caller.rooming.applyImport({ salesRequestId, sheet: toSheet(stays), removeMissing: takeOutMissing, fileName: fileName || "a list shared with Claude" });
      let version: string | undefined;
      let changes: unknown;
      if (saveAsVersion) {
        const before = await caller.rooming.submissions({ salesRequestId });
        changes = before.pending;
        if (before.pending.length || !before.last) {
          const saved = await caller.rooming.submit({ salesRequestId });
          version = `Saved as V${saved.number}${before.last ? ` — changes since V${before.last.number} below` : ""}`;
        } else version = `Nothing changed since V${before.last.number}, so no new version`;
      }
      const now = await roomingNow(salesRequestId);
      return {
        added: done.added,
        changed: done.changed,
        takenOut: done.removed,
        notPlaced: done.problems,
        failed: done.failed,
        version,
        changesSinceLastVersion: changes,
        nightsNamed: now.nightsNamed,
        issues: now.issues,
        link: `${site}/sales/${salesRequestId}#rooming`,
      };
    },
  );

  // --- Rooms and offers for a sales request (doc §4.11; the owner 2026-12-01: "MCP should be able to do this") ---

  tool(
    "room_availability",
    "For a sales request: the room types at its event, and — given dates and a room type — how many rooms are free for every night of the stay (held by no other client), how many of those we have bought, and how many the client already has. Use before block_rooms.",
    { salesRequestId: z.string(), categoryId: z.string().optional(), checkIn: day.optional(), checkOut: day.optional() },
    read,
    async ({ salesRequestId, categoryId, checkIn, checkOut }) => {
      const roomTypes = await caller.sales.roomOptions({ id: salesRequestId });
      if (!categoryId || !checkIn || !checkOut) return { roomTypes, note: "Give categoryId, checkIn and checkOut for how many are free." };
      const free = await caller.sales.availability({ id: salesRequestId, categoryId, checkIn, checkOut });
      return { roomType: roomTypes.find((one) => one.id === categoryId)?.label ?? categoryId, checkIn, checkOut, ...free };
    },
  );

  // Charged by the day — a meeting room, day use (doc §3.10): its last day is used, so it is held
  // until the day after. Left out, a room type whose quotations are all by the day counts as one
  // (2026-12-09: a meeting room quoted 18 Jun–25 Jul, 38 days, was blocked a day short).
  const perShape = z
    .enum(["NIGHT", "DAY"])
    .optional()
    .describe("Charged by the night (checkOut = departure day) or by the day — a meeting room, day use (checkOut = the last day, counted). Left out: by the day when the room type's quotations are by the day");
  const departureOf = async (categoryId: string, checkOut: string, per: "NIGHT" | "DAY" | undefined) => {
    let byDay = per === "DAY";
    if (per === undefined) {
      const lines = await db.quotationLine.findMany({ where: { categoryId }, select: { per: true } });
      byDay = lines.length > 0 && lines.every((line) => line.per === "DAY");
    }
    if (!byDay) return { checkOut, note: null };
    const departure = new Date(Date.parse(`${checkOut}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    return { checkOut: departure, note: `Charged by the day: ${checkOut} is the last day and is included.` };
  };

  tool(
    "block_rooms",
    "Request or block rooms of one room type for a sales request's client, for a stay (checkOut is the departure day, never a night). BLOCK holds them for this client until blockUntil — nobody else can be given them; REQUEST only asks for them. The rooms are picked as on the site (free every night, the client's own stay carrying on first, then bought ones), through the same rules, ledger and undo. Show the person what you will block and get their yes first. To sell, use sell_rooms.",
    {
      salesRequestId: z.string(),
      categoryId: z.string().describe("The room type, from room_availability"),
      rooms: z.number().int().min(1).max(500),
      checkIn: day,
      checkOut: day,
      action: z.enum(["BLOCK", "REQUEST"]).default("BLOCK"),
      blockUntil: day.optional().describe("Until when a block holds — required for BLOCK"),
      pricePerNight: z.number().min(0).optional().describe("The client's rate per room per night, if agreed"),
      currency: z.string().length(3).optional(),
      clientRef: z.string().max(200).optional(),
      per: perShape,
    },
    write,
    async ({ salesRequestId, categoryId, rooms, checkIn, checkOut: lastGiven, action, blockUntil, pricePerNight, currency, clientRef, per }) => {
      if (action === "BLOCK" && !blockUntil) throw new Error("A block needs a date it holds until (blockUntil).");
      const { checkOut, note } = await departureOf(categoryId, lastGiven, per);
      const done = await caller.sales.addRooms({
        id: salesRequestId,
        categoryId,
        rooms,
        checkIn,
        checkOut,
        action,
        blockExpiry: blockUntil ?? "",
        sellPriceCents: cents(pricePerNight),
        ...(currency && { sellCurrency: currency.toUpperCase() }),
        ...(clientRef && { clientRef }),
      });
      return { done, ...(note && { note }), link: `/sales/${salesRequestId}` };
    },
  );

  tool(
    "supplier_rooms",
    [
      "Record rooms of one room type with the hotel for a stay (the owner, 2026-12-10): BUY (bought — our stock, at the price per night we pay, under the hotel's signed contract when there is one: supplierContractId from list_contracts or create_contract), TAKE_OPTION (the hotel holds them for us until optionUntil) or START_NEGOTIATION.",
      "Parking is recorded the same way, on the hotel's parking room type (rooms = spaces).",
      "The rooms are picked as the site would: those the move is allowed on every night, the ones already sold or blocked for a client first, then those on option. checkOut is the departure day, never a night.",
      "Run it with preview: true first and show the person the plan — hotel, room type, how many, dates, price, contract — then run it again with preview: false only after their yes. Through the same rules, ledger and undo as the stock sheet.",
    ].join(" "),
    {
      eventId: z.string(),
      categoryId: z.string().describe("The room type, from get_property or list_quotations"),
      rooms: z.number().int().min(1).max(2000),
      checkIn: day,
      checkOut: day,
      action: z.enum(["BUY", "TAKE_OPTION", "START_NEGOTIATION"]),
      pricePerNight: z.number().min(0).optional().describe("What we pay per room per night — required to BUY"),
      currency: z.string().length(3).optional(),
      optionUntil: day.optional().describe("Until when the hotel holds an option — required for TAKE_OPTION"),
      supplierContractId: z.string().optional(),
      supplierRef: z.string().max(200).optional().describe("The hotel's booking or contract number"),
      preview: z.boolean().default(true),
    },
    write,
    async ({ eventId, categoryId, rooms, checkIn, checkOut, action, pricePerNight, currency, optionUntil, supplierContractId, supplierRef, preview }) => {
      const date = (value: string) => new Date(`${value}T00:00:00Z`);
      // Left out, the price is in the event's currency (BRL for an event in Brazil).
      const eventCurrency = (await db.event.findUnique({ where: { id: eventId }, select: { currency: true } }))?.currency ?? "USD";
      const done = await caller.inventory.supplierRooms({
        eventId,
        categoryId,
        rooms,
        checkIn: date(checkIn),
        checkOut: date(checkOut),
        action,
        ...(optionUntil && { optionExpiry: date(optionUntil) }),
        ...(pricePerNight !== undefined && { buyPriceCents: Math.round(pricePerNight * 100), buyCurrency: (currency ?? eventCurrency).toUpperCase() }),
        ...(supplierContractId && { acquisitionContractId: supplierContractId }),
        ...(supplierRef && { supplierRef }),
        preview,
      });
      return { ...done, link: `/events/${eventId}/inventory` };
    },
  );

  tool(
    "request_rooms",
    "What a sales request holds now, by property, room type and state (SOLD, BLOCKED, REQUESTED, CANCELLED): rooms, room-nights, first and last night, how long a block holds, and the rate — with the categoryId sell_rooms needs. Read it before selling, so rooms the client already holds are sold rather than taken again.",
    { salesRequestId: z.string() },
    read,
    async ({ salesRequestId }) => {
      const rooms = await caller.sales.rooms({ id: salesRequestId });
      if (!rooms) return "This request has no event yet — rooms belong to an event.";
      return { ...rooms, link: `/sales/${salesRequestId}` };
    },
  );

  tool(
    "sell_rooms",
    [
      "Sell rooms of one room type to a sales request's client (the owner, 2026-12-04) — say, from a signed client contract.",
      "from BLOCKED or REQUESTED: every room of that room type the request holds in that state becomes sold, as the site's Sell does — check with request_rooms first; rooms, checkIn and checkOut are not used.",
      "from FREE: that many rooms free for every night of the stay (checkOut is the departure day, never a night) are sold, picked as on the site (the client's own stay carrying on first, then rooms bought) — check with room_availability first. Rooms we have not bought yet can be sold; they show as short on the stock sheet.",
      "Give the client contract it is sold under (salesContractId, from create_contract or list_contracts) whenever there is one, and the rate per room per night — or periods for different rates on different dates.",
      "Through the same rules, ledger and undo as the site. Show the person exactly what you will sell and get their yes first.",
    ].join(" "),
    {
      salesRequestId: z.string(),
      categoryId: z.string().describe("The room type, from request_rooms or room_availability"),
      from: z.enum(["FREE", "BLOCKED", "REQUESTED"]).default("FREE"),
      rooms: z.number().int().min(1).max(500).optional().describe("How many rooms — from FREE only"),
      checkIn: day.optional().describe("From FREE only"),
      checkOut: day.optional().describe("From FREE only: the departure day"),
      pricePerNight: z.number().min(0).optional().describe("The client's rate per room per night, as the contract says"),
      currency: z.string().length(3).optional(),
      periods: z
        .array(z.object({ checkIn: day, checkOut: day, pricePerNight: z.number().min(0) }))
        .max(20)
        .optional()
        .describe("From FREE only: different rates for different dates, covering the stay; needs currency"),
      salesContractId: z.string().optional().describe("The signed client contract these rooms are sold under"),
      clientRef: z.string().max(200).optional(),
      per: perShape,
    },
    write,
    async ({ salesRequestId, categoryId, from, rooms, checkIn, checkOut: lastGiven, pricePerNight, currency, periods, salesContractId, clientRef, per }) => {
      const sellCurrency = currency?.toUpperCase();
      if ((pricePerNight !== undefined || periods?.length) && !sellCurrency) throw new Error("Give the currency of the rate.");
      if (from !== "FREE") {
        const done = await caller.sales.changeRooms({
          id: salesRequestId,
          categoryId,
          state: from === "BLOCKED" ? "BLOCKED" : "REQUESTED",
          action: "SELL",
          blockExpiry: "",
          // No rate given: the rate the held rooms already carry stays.
          ...(pricePerNight !== undefined && { sellPriceCents: cents(pricePerNight) }),
          ...(sellCurrency && { sellCurrency }),
          ...(salesContractId && { salesContractId }),
        });
        return { done, link: `/sales/${salesRequestId}` };
      }
      if (!rooms || !checkIn || !lastGiven) throw new Error("To sell from the free rooms, give rooms, checkIn and checkOut.");
      const { checkOut, note } = await departureOf(categoryId, lastGiven, per);
      // By the day, each period's last day is included too.
      const periodEnd = async (end: string) => (note ? (await departureOf(categoryId, end, "DAY")).checkOut : end);
      const periodEnds = periods?.length ? await Promise.all(periods.map((period) => periodEnd(period.checkOut))) : [];
      const done = await caller.sales.addRooms({
        id: salesRequestId,
        categoryId,
        rooms,
        checkIn,
        checkOut,
        action: "SELL",
        blockExpiry: "",
        sellPriceCents: cents(pricePerNight),
        ...(sellCurrency && { sellCurrency }),
        ...(clientRef && { clientRef }),
        ...(salesContractId && { salesContractId }),
        ...(periods?.length && sellCurrency && {
          periods: periods.map((period, index) => ({ checkIn: period.checkIn, checkOut: periodEnds[index]!, priceCents: Math.round(period.pricePerNight * 100), currency: sellCurrency })),
        }),
      });
      return { done, ...(note && { note }), link: `/sales/${salesRequestId}` };
    },
  );

  tool(
    "offer_context",
    "Before making an offer on a sales request: the client's rate card answer (rooms, dates, our rates), the room types at the event with their ids, the currency, the default holding date, the terms of the last offer on this event, whether the contracting details are in — and the request's offers so far.",
    { salesRequestId: z.string() },
    read,
    async ({ salesRequestId }) => ({
      context: await caller.offer.formContext({ salesRequestId, responseId: null }),
      offers: (await caller.offer.forRequest({ salesRequestId })).map((offer) => ({
        id: offer.id,
        status: offer.status,
        currency: offer.currency,
        total: offer.totalCents / 100,
        // Options the client chooses between: each property's own total — never add them up.
        options: offer.choices?.map((choice) => ({
          option: choice.title,
          propertyId: choice.propertyId,
          property: choice.propertyName,
          label: choice.label,
          ownSubtotal: choice.subtotalCents / 100,
          total: choice.totalCents / 100,
          inclusions: choice.inclusions,
        })),
        validUntil: offer.validUntil,
        agreementSentOn: offer.agreementSentOn,
        lines: offer.lines.map((line) => ({
          roomType: `${line.category.property.name} · ${line.category.name}`,
          categoryId: line.categoryId,
          rooms: line.rooms,
          checkIn: line.checkIn,
          checkOut: line.checkOut,
          ratePerNight: line.rateCents / 100,
          ...(offer.options && { fixed: line.fixed }),
        })),
        extras: offer.extras.map((extra) => ({
          name: extra.name,
          forWhat: extra.forWhat,
          quantity: extra.quantity,
          per: extra.per,
          from: extra.fromDate,
          until: extra.untilDate,
          rate: extra.rateCents / 100,
          ...(offer.options && { optionPropertyId: extra.optionPropertyId }),
        })),
        optionLabels: offer.optionLabels,
        payments: offer.payments.map((payment) => ({ onSignature: payment.onSignature, dueOn: payment.dueOn, percent: payment.percentBasisPoints / 100 })),
        cancellations: offer.cancellations,
        noCancellation: offer.noCancellation,
        inclusions: offer.inclusions,
        conditions: offer.conditions,
      })),
    }),
  );

  const offerShape = {
    salesRequestId: z.string(),
    currency: z.string().length(3).default("USD"),
    validUntil: day.describe("The offer holds until. Its rooms are requested, not blocked — first come, first served: the first client to sign gets them"),
    lines: z
      .array(
        z.object({
          categoryId: z.string().describe("Room type id, from offer_context"),
          rooms: z.number().int().min(1).max(500),
          checkIn: day,
          checkOut: day,
          ratePerNight: z.number().min(0),
          fixed: z.boolean().default(false).describe("With options: included in every option (a base package), not one to choose. A property is either fixed or an option, never both"),
        }),
      )
      .min(1)
      .max(50)
      .describe("Rooms by room type and period — one line per period at its own rate"),
    extras: z
      .array(
        z.object({
          name: z.string().min(1).max(120).describe("Parking, Production office…"),
          forWhat: z.string().max(300).default("").describe("Who it is for — Rooms 1, 2 and 9"),
          quantity: z.number().int().min(1).max(5000).describe("Spaces, rooms…"),
          per: z.enum(["NIGHT", "DAY"]).default("NIGHT").describe("NIGHT: first night to departure day, like a room. DAY: first and last day both counted"),
          from: day,
          until: day,
          rate: z.number().min(0).describe("Per unit per night or per day"),
          optionPropertyId: z.string().nullable().default(null).describe("With options: only in this property's option; leave empty for every option"),
        }),
      )
      .max(50)
      .default([])
      .describe("Charges besides the rooms — parking, a meeting room"),
    payments: z
      .array(z.object({ onSignature: z.boolean().default(false), dueOn: day.optional(), percent: pct }))
      .max(20)
      .default([])
      .describe("The payment schedule, adding up to 100%"),
    cancellations: z
      .array(
        z.object({
          cutoffOn: day.optional().describe("Up to and including this day — leave out for a term in words"),
          rooms: z.number().int().min(1).optional().describe("A number of rooms that may be cancelled, rather than a share"),
          roomType: z.string().max(200).default(""),
          percent: pct.optional().describe("A share of the rooms that may be cancelled"),
          feePercent: pct.optional().describe("The cancellation fee, as a % of the booking's value"),
          remarks: z.string().max(500).default(""),
        }),
      )
      .max(20)
      .default([]),
    noCancellation: z.boolean().default(false).describe("No cancellation allowed at all — then give no cancellations"),
    inclusions: z.string().max(3000).default("").describe("What the rate includes, one per line"),
    conditions: z.string().max(3000).default("").describe("Special conditions, one per line"),
    options: z.boolean().default(false).describe("The client chooses ONE of the properties — each property's rooms an option with its own total, never added together"),
    optionInclusions: z.record(z.string(), z.string().max(3000)).default({}).describe("With options: what each option includes on top of `inclusions` (which every option has), by property id, one per line"),
    optionLabels: z.record(z.string(), z.string().max(80)).default({}).describe('With options: a name for each option by property id — "Wilshire" shows as "Option A: Wilshire"; none, "Option A"'),
  };
  type OfferArgs = z.objectOutputType<typeof offerShape, z.ZodTypeAny>;
  const offerValues = (input: OfferArgs) => ({
    salesRequestId: input.salesRequestId,
    responseId: null,
    currency: input.currency.toUpperCase(),
    validUntil: input.validUntil,
    inclusions: input.inclusions,
    conditions: input.conditions,
    noCancellation: input.noCancellation,
    options: input.options,
    optionInclusions: input.optionInclusions,
    optionLabels: input.optionLabels,
    lines: input.lines.map((line) => ({ categoryId: line.categoryId, rooms: line.rooms, checkIn: line.checkIn, checkOut: line.checkOut, rateCents: cents(line.ratePerNight)!, fixed: line.fixed })),
    extras: input.extras.map((extra) => ({
      name: extra.name,
      forWhat: extra.forWhat,
      quantity: extra.quantity,
      per: extra.per,
      fromDate: extra.from,
      untilDate: extra.until,
      rateCents: cents(extra.rate)!,
      optionPropertyId: extra.optionPropertyId,
    })),
    payments: input.payments.map((payment) => ({ onSignature: payment.onSignature, dueOn: payment.dueOn ?? "", percentBasisPoints: bp(payment.percent)!, plusTaxes: false })),
    cancellations: input.cancellations.map((cut) => ({
      kind: "CLIENT_CANCELLATION" as const,
      cutoffOn: cut.cutoffOn ?? "",
      rooms: cut.rooms ?? null,
      roomType: cut.roomType,
      percentBasisPoints: bp(cut.percent),
      feeBasisPoints: bp(cut.feePercent),
      remarks: cut.remarks,
    })),
  });

  tool(
    "make_offer",
    "Make an offer to a sales request's client, as on the site: its rooms are requested for the client — not blocked: first come, first served, so other clients can be offered the same rooms, the request moves to Negotiation, and the agreement is drawn up from it. Parking and other charges go in extras and count in the total, the payments and the agreement. Show the person the whole offer — lines, extras, total, payments, cancellation, holding date — and get their yes first.",
    offerShape,
    write,
    async (input) => {
      const made = await caller.offer.create(offerValues(input));
      return { made, link: `/sales/${input.salesRequestId}`, agreement: `/offers/${made.id}/agreement` };
    },
  );

  tool(
    "change_offer",
    "Change an open offer — give it whole, as make_offer (offer_context shows it as it stands). Changing rooms, dates or rates lets go of the rooms held and takes the new ones in one step. Show the person what changes and get their yes first.",
    { offerId: z.string(), ...offerShape },
    write,
    async ({ offerId, ...input }) => {
      const changed = await caller.offer.update({ ...offerValues(input as OfferArgs), id: offerId });
      return { changed, link: `/sales/${input.salesRequestId}`, agreement: `/offers/${offerId}/agreement` };
    },
  );

  tool(
    "choose_option",
    "The client chose one option of an offer of options: the lines included in every option and the chosen option's stay on the offer; the other options' rooms are let go (their requests withdrawn) and their own charges removed. The offer then carries on as an ordinary one — share, agreement, signing. Confirm with the person which option first.",
    { offerId: z.string(), propertyId: z.string().describe("The chosen option's property id, from offer_context") },
    write,
    async ({ offerId, propertyId }) => caller.offer.chooseOption({ id: offerId, propertyId }),
  );

  // --- Artifacts (doc §4.13) ----------------------------------------------------------

  const origin = (() => {
    const host = headers.get("x-forwarded-host") ?? headers.get("host") ?? "os.welodge.net";
    const proto = headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
    return `${proto}://${host}`;
  })();
  const links = (row: { id: string; shareEnabled?: boolean; shareToken?: string | null }) => ({
    inOS: `${origin}/artifacts/${row.id}`,
    ...(row.shareEnabled && row.shareToken ? { clientLink: `${origin}/p/${row.shareToken}` } : {}),
  });

  tool(
    "list_artifacts",
    "The pages saved in OS (Sales › Artifacts) — presentations, comparisons, proposals — with who they are for and whether a client link is on. Search by title or who it is for.",
    { query: z.string().max(200).default("") },
    read,
    async ({ query }) =>
      (await caller.artifact.list({ q: query })).map((row) => ({
        id: row.id,
        title: row.title,
        for: row.forLabel,
        description: row.description,
        event: row.event?.name,
        changed: row.updatedAt,
        ...links(row),
      })),
  );

  tool("get_artifact", "Read a saved page's HTML, to change it. Then save it back with save_artifact and its id.", { id: z.string() }, read, async ({ id }) => {
    const row = await caller.artifact.html({ id });
    return { title: row.title, html: row.html };
  });

  tool(
    "save_artifact",
    "Save a page to OS (Sales › Artifacts): a new one, or — with its id — a new page for an existing one (the old page is kept as a version, and a client link shows the new one at once). The HTML must be one complete, self-contained document under 4 MB. Returns its link in OS, and the client link if sharing is on.",
    {
      id: z.string().optional().describe("Leave out for a new artifact"),
      title: z.string().min(1).max(160).optional().describe("Required for a new artifact"),
      html: z.string().min(20).max(4_000_000).describe("The whole page: <!doctype html>…"),
      for: z.string().max(160).optional().describe("Who it is for, e.g. Decron Properties"),
      description: z.string().max(500).optional().describe("One line on what it is, for the list"),
      eventId: z.string().optional().describe("The event it is for, from list_events"),
    },
    write,
    async ({ id, title, html, for: forLabel, description, eventId }) => {
      if (id) {
        const row = await caller.artifact.update({ id, html, note: "via Claude", ...(title && { title }), ...(forLabel !== undefined && { forLabel }), ...(description !== undefined && { description }), ...(eventId && { eventId }) });
        return { id: row.id, saved: "New page saved; the last one is kept as a version.", ...links(row) };
      }
      if (!title) throw new Error("A new artifact needs a title.");
      const row = await caller.artifact.create({ title, html, forLabel, description, eventId: eventId ?? null, note: "via Claude" });
      return { id: row.id, saved: "Saved. Not shared yet — share_artifact turns on the client link when the person asks.", ...links(row) };
    },
  );

  tool(
    "share_artifact",
    "Turn a saved page's client link on (or off). Anyone with the link can open it at os.welodge.net/p/…; it is not indexed by search engines. Only when the person asks — and after checking the page shows nothing a client should not see.",
    { id: z.string(), on: z.boolean().default(true) },
    write,
    async ({ id, on }) => {
      const row = await caller.artifact.share({ id, enabled: on });
      return on ? { clientLink: `${origin}/p/${row.shareToken}`, inOS: `${origin}/artifacts/${id}` } : "The client link is off; it no longer opens.";
    },
  );

  return server;
}
