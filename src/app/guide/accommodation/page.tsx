import Link from "next/link";
import { redirect } from "next/navigation";

import { CopyPrompt } from "~/app/_components/copy-prompt";
import { VerdictBadge } from "~/app/_components/site-visits";
import { auth } from "~/server/auth";

export const metadata = { title: "Accommodation team guide" };

/**
 * The accommodation team's guide (doc §2.11; the owner, 2026-12-01, onboarding the Los Angeles team:
 * "a guideline for the properties board, scouting a new property, and how they can do this by
 * connecting Claude… where they should write their site inspection reports… upload the photos").
 * For whoever scouts, visits and negotiates on the ground: the board, scouting, reports, photos,
 * providers and updates, quotations, Claude, and the hand-over to the back office, who contract.
 */
export default async function AccommodationGuidePage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");

  return (
    <div className="mx-auto max-w-5xl space-y-12 pb-16">
      {/* Hero */}
      <div className="brand-gradient relative overflow-hidden rounded-2xl px-6 py-12 text-white shadow-sm md:px-12 md:py-16">
        <div className="pointer-events-none absolute -top-16 -right-16 h-64 w-64 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -right-4 -bottom-24 h-48 w-48 rounded-full bg-white/10" />
        <p className="text-[12px] font-medium tracking-[0.18em] text-white/70 uppercase">Guide · Accommodation team</p>
        <h1 className="mt-3 max-w-3xl text-3xl leading-tight font-semibold md:text-5xl">Find it, see it, negotiate it. OS keeps the record.</h1>
        <p className="mt-4 max-w-2xl text-[15px] font-light text-white/85 md:text-[17px]">
          You scout properties, visit them, meet providers and negotiate. The back office does the contracting. This is where each part of your work goes in OS, and how
          Claude can write most of it for you.
        </p>
        <nav className="mt-6 flex flex-wrap gap-2 text-[13px]">
          {contents.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="rounded-full bg-white/15 px-3 py-1 text-white hover:bg-white/25">
              {label}
            </a>
          ))}
        </nav>
      </div>

      {/* 1. Your work in OS */}
      <Section id="work" number={1} title="Your work, and where it goes" icon="M3 7h18M3 12h18M3 17h18">
        <p>Everything you do on the ground has one home in OS: the property (or provider) it is about. If it isn&apos;t in OS, it didn&apos;t happen.</p>
        <Table
          head={["On the ground", "Where it goes in OS", "Or ask Claude"]}
          rows={work.map(([a, b, c]) => [a, b, c])}
        />
      </Section>

      {/* 2. The board */}
      <Section id="board" number={2} title="The properties board" icon="M4 5h16v4H4zM4 11h16v4H4zM4 17h10v2H4z">
        <p>
          Open <strong className="text-ink-900 font-medium">Events → LA28 → Properties</strong>. Every property we are looking at for the event sits in a group you set by hand.
        </p>
        <div className="grid gap-2">
          {groups.map(([name, colour, meaning]) => (
            <div key={name} className="flex items-center gap-4 rounded-xl bg-white p-4">
              <span className={`w-32 shrink-0 text-[15px] font-semibold ${colour}`}>{name}</span>
              <span className="text-ink-700 text-[13px] font-light">{meaning}</span>
            </div>
          ))}
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <Card title="Move a property">Drag its row onto another group, or tick several and use Move to. Every move is in its history.</Card>
          <Card title="Quick view">Beside each name: rooms, quotations, agreed terms, contacts and travel times, without leaving the board. The name opens the full page.</Card>
          <Card title="Map">Switch to Map at the top left: every property and the event&apos;s venues. Click a pin for its details and address; Layers lists each layer&apos;s points.</Card>
        </div>
        <Note>The status under each group says what only you know, like Rate TBC, No availability or Under construction. The badge beside a name is its latest visit&apos;s verdict.</Note>
      </Section>

      {/* 3. Scouting */}
      <Section id="scout" number={3} title="Scouting a new property" icon="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM21 21l-5-5">
        <p>A property is entered once and reused on every event, so look for it before adding it.</p>
        <Steps items={scouting} />
        <Note>Each apartment is its own property, with its landlord or management company as its provider, so all their units sit together.</Note>
      </Section>

      {/* 4. Site visits */}
      <Section id="visits" number={4} title="After a visit: the site visit report" icon="M9 12l2 2 4-4M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z">
        <p>
          Every visit gets a report, on the <strong className="text-ink-900 font-medium">Site visits</strong> tab of each property visited. One report can cover several places, such
          as a landlord&apos;s three apartments.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <Card title="Fastest: with Claude">
            Paste your notes and video links into a new Claude chat and ask it to post the report. It shows you the report first, and posts it on your yes.{" "}
            <Link href="/guide/site-visits" className="text-brand-700 font-medium hover:underline">
              The prompt and the steps →
            </Link>
          </Card>
          <Card title="On the site">Property → Site visits → + New site visit report. Use + Add another place visited for each extra place.</Card>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {verdicts.map(([verdict, text]) => (
            <div key={verdict} className="flex items-start gap-3 rounded-xl bg-white p-4">
              <VerdictBadge verdict={verdict} />
              <span className="text-ink-700 text-[13px] font-light">{text}</span>
            </div>
          ))}
        </div>
        <Note>Posting a report tells the whole @LA team, in the bell and by email. Its verdict shows on the board, and Print or save as PDF sends it to anyone. A quick note instead? Updates → + Site inspection feedback.</Note>
      </Section>

      {/* 5. Photos */}
      <Section id="photos" number={5} title="Photos and videos" icon="M4 7h3l2-3h6l2 3h3v12H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z">
        <p>All the photos go in the team&apos;s Dropbox, and videos on YouTube or Dropbox. The best few for clients go into OS: picked from Dropbox, or dropped straight in from your computer or phone.</p>
        <Steps items={photos} />
        <Note>Walk-through videos from a visit go in the site visit report, as links beside the place and the issue they show.</Note>
      </Section>

      {/* 6. Providers and updates */}
      <Section id="updates" number={6} title="Providers, updates and insights" icon="M7 8h10M7 12h6m-9 8 3-3h11a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v15Z">
        <div className="grid gap-3 md:grid-cols-2">
          <Card title="Providers">
            The chains, management companies and landlords behind properties. Each event&apos;s Providers tab lists the ones on it. A provider&apos;s page has meeting notes and updates first, for general feedback from a meeting, with its contacts and
            properties. Under Details, <b>Email it to the provider</b> sends it a link to fill in its contracting details itself — company, bank details and who signs. On a property, the Provider section shows its provider: Edit there to choose one or add a new one. Or ask Claude.
          </Card>
          <Card title="Updates">
            The running history of a property: calls, meetings, news. Property → Updates, then post. Emails with its contacts show by themselves on its Emails tab, once your Gmail is connected (My profile). Templates: + Meeting feedback, + Call summary, + Site inspection feedback.
          </Card>
        </div>
        <ul className="space-y-2">
          <Rule ok>Tag who needs to know with @Name, or the whole team with @LA. They get it in the bell and by email.</Rule>
          <Rule ok>Write facts others can act on: rates mentioned, availability, who said what, what happens next.</Rule>
          <Rule ok>A meeting about several properties goes on each property it touched. Claude can post them all.</Rule>
          <Rule>Keep news in WhatsApp or email only. Post it on the property, so sales and the back office see it too.</Rule>
        </ul>
      </Section>

      {/* 7. Quotations */}
      <Section id="quotes" number={7} title="Negotiating: recording quotations" icon="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6">
        <p>Every offer a hotel or landlord makes goes in as a quotation, so the back office and sales always see the latest terms.</p>
        <Steps items={quotes} />
        <Note>A counter-offer is a new quotation, so the whole negotiation stays visible. Quick view on the board shows the lowest rate quoted for each room type.</Note>
      </Section>

      {/* 8. Claude */}
      <Section id="claude" number={8} title="Doing it with Claude" icon="M12 3l2.5 5.5L20 11l-5.5 2.5L12 19l-2.5-5.5L4 11l5.5-2.5Z">
        <p>Connected to OS, Claude writes reports, posts updates and adds properties and quotations for you, as you. It shows you what it will do and waits for your yes.</p>
        <div className="grid gap-3 md:grid-cols-4">
          {connect.map(([title, text], i) => (
            <Step key={title} n={i + 1} title={title}>
              {text}
            </Step>
          ))}
        </div>
        <Table head={["You want to", "Say something like"]} rows={asks} />
        <CopyPrompt text={scoutPrompt} />
        <Note>Every change Claude makes is in the history under your name, marked via Claude. It never invents a rate or a date, can&apos;t delete anything or buy rooms. It can sell rooms to a client — from a signed contract you give it, say — once you say yes.</Note>
      </Section>

      {/* 9. Hand-over */}
      <Section id="handover" number={9} title="Handing over to the back office" icon="M5 12h14M13 6l6 6-6 6">
        <p>You get a property to an agreed offer; the back office turns it into a contract. It works because everything is already on the property.</p>
        <ul className="space-y-2">
          {handover.map((line) => (
            <Rule key={line} ok>
              {line}
            </Rule>
          ))}
        </ul>
      </Section>

      {/* Close */}
      <div className="brand-gradient rounded-2xl px-6 py-10 text-center text-white md:px-12">
        <p className="text-2xl font-semibold">Scout it, visit it, post it. Tag who needs to know.</p>
        <p className="mx-auto mt-3 max-w-xl text-[14px] font-light text-white/85">Stuck? Message Brandon on chat, with a screenshot.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link href="/events" className="text-brand-700 rounded-lg bg-white px-5 py-2.5 text-[14px] font-medium shadow-sm hover:bg-white/90">
            Open the events
          </Link>
          <Link href="/guide/site-visits" className="rounded-lg border border-white/50 px-5 py-2.5 text-[14px] font-medium text-white hover:bg-white/10">
            Site visit reports with Claude
          </Link>
          <Link href="/guide" className="rounded-lg border border-white/50 px-5 py-2.5 text-[14px] font-medium text-white hover:bg-white/10">
            All guides
          </Link>
        </div>
      </div>
    </div>
  );
}

const contents: [string, string][] = [
  ["work", "Your work"],
  ["board", "The board"],
  ["scout", "Scouting"],
  ["visits", "Site visits"],
  ["photos", "Photos"],
  ["updates", "Updates"],
  ["quotes", "Quotations"],
  ["claude", "Claude"],
  ["handover", "Hand-over"],
];

const work: [string, string, string][] = [
  ["Find a property worth a look", "Properties → Scout a new property (it lands in Prospect)", "“Add this hotel to LA28 as a prospect: [link]”"],
  ["Contact it, wait to hear back", "Drag it to Reached out", "On the board, by hand"],
  ["Visit it", "Property → Site visits → + New site visit report", "Paste your notes and video links; Claude posts the report"],
  ["Explore an area", "The event's Reports tab → + New report: the area, who went, what you saw, files and links", "—"],
  ["Photos and videos", "Property → Media: drop them in, or pick from the Dropbox folder", "—"],
  ["Meet a provider or landlord", "The event's Providers tab → their page → Updates (shown on each of its properties too)", "“Post a call summary on the provider [name]…”"],
  ["Share news or an insight", "Property → Updates, tagging @Name or @LA", "“Post an update on [property] and tag @LA”"],
  ["Get rates, negotiate", "Property → Quotations → + Add quotation", "Attach the hotel's PDF: Claude adds the quotation"],
  ["A serious candidate", "Drag it to Shortlisted", "On the board, by hand"],
  ["Not for us", "Drag it to Ruled out (kept, so nobody scouts it again)", "On the board, by hand"],
  ["Agreed, ready to contract", "Hand over to the back office (section 9)", "—"],
];

const groups: [string, string, string][] = [
  ["Contracted", "text-[#0a7a47]", "Rooms contracted, or about to be. A contract puts it here on its own."],
  ["Shortlisted", "text-[#a16207]", "A serious candidate, worth taking to a client."],
  ["Reached out", "text-[#2a4f9c]", "We have contacted them and are waiting to hear back."],
  ["Prospect", "text-brand-700", "On the long list. Nobody has spoken to them yet."],
  ["Ruled out", "text-ink-500", "Not for us on this event. Kept so nobody scouts it again; folded by default."],
];

const scouting: [string, string][] = [
  ["Look first.", "On the board, Add an existing property… finds it if it is already in OS. Pick it and click Add."],
  ["Not there? Click Scout a new property.", "A form opens over the board, in tabs."],
  ["Property tab.", "Name, type, stars, the address (searched on Google Maps), the pin on the map, website, phone, total rooms. Check the pin sits on the right building, and drag it if not."],
  ["A look-alike warning?", "OS spots a similar name, the same address, or a place within 150 m. Open it: it is usually the same place. Tick It is a different property only if it really is."],
  ["Room categories, or unit types.", "Each type with its units, sleeps and beds. Rates come later, from the quotations."],
  ["Contacts and the rest.", "Whoever you dealt with, with phone and email. Amenities, Details, Services and Notes as far as you know; everything can be added later on the property's page."],
  ["Save and add to LA28.", "It lands in Prospect. Save and scout another empties the form for the next one."],
  ["Move it along.", "Reached out when you contact them, Shortlisted once it is a serious candidate."],
];

const verdicts: ["STRONG" | "NEEDS_WORK" | "NOT_READY" | "NO_GO", string][] = [
  ["STRONG", "Ready for guests as it is, or with small touches."],
  ["NEEDS_WORK", "Usable once specific fixes are made or items are added."],
  ["NOT_READY", "Couldn't be judged, or far from ready: still occupied, under works."],
  ["NO_GO", "We won't use it."],
];

const photos: [string, string][] = [
  ["Dropbox first.", "Put the property's photos in its Dropbox folder, with a subfolder per room type."],
  ["Open the Media tab.", "Paste the Photos folder link and the Video (YouTube) link."],
  ["Pick the best.", "Drag photos and videos from your computer onto Photos & videos for clients, or click Upload from computer. Or Choose from Dropbox and tick them there. Up to 60; videos count too."],
  ["Caption and order.", "Give each a caption and its room type. The first is the cover: drag a photo to move it, or use Make cover."],
  ["Choose for a client's eyes.", "These are what clients see on a rate card."],
  ["Factsheets for guests.", "At the top of the Media tab — or under Marketing in the menu — + New factsheet: choose the client it is for, or none for a general one, or start from a copy of another. Change its words, click the photos you want where, tick the places for Getting around, and watch it on the right. Save, then copy the link for guests — or open it and Download PDF. Never a rate."],
];

const quotes: [string, string][] = [
  ["Property → Quotations → + Add quotation.", "Or share the hotel's PDF with Claude: it reads it, shows what it will add, and adds it on your yes."],
  ["Name it and date it.", "The group or scenario, the date received, valid until, and who it is for: a client, or a general enquiry."],
  ["A line per room type and period.", "The dates, the rooms and the rate per night."],
  ["The terms.", "Payments, cancellation cut-offs, what the rate includes, and taxes."],
  ["Attach the offer.", "Upload the hotel's PDF, or paste its link."],
];

const connect: [string, string][] = [
  ["Open Claude's settings", "In claude.ai or the app: Settings → Connectors → Add custom connector."],
  ["Add WeLodge OS", "Name it WeLodge OS, with the address https://os.welodge.net/api/mcp."],
  ["Connect and allow", "Click Connect, sign in with your We Lodge Google account, then Allow."],
  ["Check it in OS", "My profile → Claude lists your connection, with Disconnect."],
];

const asks: [string, string][] = [
  ["Write up a visit", "“Post a site visit report on OS for LA28: today Alex and I saw Babak's three apartments. Notes and video links below.”"],
  ["Scout a property", "“Add this hotel to LA28 as a prospect: [website or address].”"],
  ["Record a hotel's offer", "Attach the PDF: “Add this quotation to the Hotel Carmel for LA28.”"],
  ["Share news", "“Post a meeting feedback update on the Moxie: the landlord can add 4 units from 1 July, rate to follow. Tag @LA.”"],
  ["Set a landlord", "“Make Babak the provider of these three apartments.”"],
  ["Look something up", "“Which LA28 properties near Santa Monica have quotations?” · “What did we hear from the Moxie this week?”"],
  ["Make a task", "“Create a task for me to chase the Hotel Carmel for rates by Friday.”"],
];

const scoutPrompt = `Please add these properties to the LA28 board on WeLodge OS as Prospects.
For each one, search OS first so nothing is added twice. If one is already there, tell me.
Use the address and details I give; leave out anything I don't. Don't invent anything.
Show me the list before you add them.

[paste the names, addresses, links and anything you know: rooms, type, contact]`;

const handover = [
  "Before handing over, the property has its room types and units, a site visit report, the latest quotation with the terms you negotiated, the contracting contact, and photos on the Media tab.",
  "Move it to Shortlisted and post an update saying the terms are agreed and what is still open, tagging the back office.",
  "The back office registers the contract. The property then moves to Contracted on its own, and its rooms appear on the stock sheet.",
  "Keep posting updates after that: what you hear on the ground still matters to sales and operations.",
];

function Section({ id, number, title, icon, children }: { id: string; number: number; title: string; icon: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 space-y-4">
      <div className="flex items-center gap-3">
        <span className="bg-brand-50 text-brand-700 flex h-10 w-10 items-center justify-center rounded-xl">
          <Icon path={icon} className="h-5 w-5" />
        </span>
        <h2 className="text-ink-900 text-xl font-semibold md:text-2xl">
          <span className="text-ink-500 mr-2 font-light">{number}.</span>
          {title}
        </h2>
      </div>
      <div className="text-ink-700 space-y-4 text-[14px] leading-relaxed font-light md:text-[15px]">{children}</div>
    </section>
  );
}

function Icon({ path, className }: { path: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={path} />
    </svg>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white p-5">
      <p className="text-ink-900 font-semibold">{title}</p>
      <p className="text-ink-700 mt-1 text-[13px] font-light">{children}</p>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white p-5">
      <span className="bg-brand-500 flex h-8 w-8 items-center justify-center rounded-full text-[14px] font-semibold text-white">{n}</span>
      <p className="text-ink-900 mt-3 font-semibold">{title}</p>
      <p className="text-ink-700 mt-1 text-[13px] font-light">{children}</p>
    </div>
  );
}

function Steps({ items }: { items: [string, string][] }) {
  return (
    <ol className="space-y-3">
      {items.map(([title, text], i) => (
        <li key={title} className="flex gap-4 rounded-xl bg-white p-4">
          <span className="bg-brand-500 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-white">{i + 1}</span>
          <span>
            <span className="text-ink-900 font-semibold">{title}</span> <span className="text-ink-700 font-light">{text}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="border-ink-200/60 overflow-x-auto rounded-xl border">
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="text-ink-500 border-ink-200/60 border-b bg-white text-[10px] tracking-wider uppercase">
            {head.map((cell) => (
              <th key={cell} className="px-4 py-2.5 font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-ink-200/40 divide-y bg-white">
          {rows.map((row) => (
            <tr key={row[0]}>
              {row.map((cell, i) => (
                <td key={i} className={`px-4 py-3 align-top ${i === 0 ? "text-ink-900 font-medium" : ""}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Rule({ ok = false, children }: { ok?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 rounded-xl bg-white p-3.5">
      <span className={`mt-0.5 shrink-0 text-[12px] font-semibold tracking-wider uppercase ${ok ? "text-[#0a7a47]" : "text-[#e0234e]"}`}>{ok ? "Do" : "Don't"}</span>
      <span>{children}</span>
    </li>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-brand-400 rounded-r-xl border-l-4 bg-white px-4 py-3 text-[13px]">
      <strong className="text-ink-900 font-medium">Good to know: </strong>
      {children}
    </p>
  );
}
