import Link from "next/link";
import { redirect } from "next/navigation";

import { CopyPrompt } from "~/app/_components/copy-prompt";
import { auth } from "~/server/auth";

export const metadata = { title: "Meeting feedback with Claude" };

/**
 * How to write meeting feedback (doc §2.6, §2.11; the owner, 2026-12-14: "a guideline on writing
 * meetings feedback … two sections, acquisition side and sales side … they must use Claude and the
 * OS connector"). Claude posts it as Meeting feedback on the right page; below the steps and the two
 * prompts, what a good feedback holds on each side.
 */
export default async function MeetingFeedbackGuidePage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");

  return (
    <div className="mx-auto max-w-5xl space-y-10 pb-16">
      {/* Hero */}
      <div className="brand-gradient relative overflow-hidden rounded-2xl px-6 py-12 text-white shadow-sm md:px-12 md:py-16">
        <div className="pointer-events-none absolute -top-16 -right-16 h-64 w-64 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -right-4 -bottom-24 h-48 w-48 rounded-full bg-white/10" />
        <p className="text-[12px] font-medium tracking-[0.18em] text-white/70 uppercase">Guide · Meetings</p>
        <h1 className="mt-3 max-w-2xl text-3xl leading-tight font-semibold md:text-5xl">Meeting done? Feedback posted the same day.</h1>
        <p className="mt-4 max-w-2xl text-[15px] font-light text-white/85 md:text-[17px]">
          After every meeting with a hotel, landlord, provider, contractor or client, give Claude your notes. Claude writes the meeting feedback and posts it on the
          right page in OS, so the whole team knows what was said and what happens next.
        </p>
        <p className="mt-6 text-[13px] font-light text-white/70">A five-minute read. Keep it open for your first few meetings.</p>
      </div>

      {/* Where it goes */}
      <Section number={1} title="Where the feedback ends up" icon="M3 12l9-9 9 9M5 10v10h14V10">
        <p>Claude posts it as <strong className="text-ink-900 font-medium">Meeting feedback</strong> in the Updates of the page the meeting was about:</p>
        <div className="border-ink-200/60 overflow-hidden rounded-xl border">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="text-ink-500 border-ink-200/60 border-b bg-white text-[10px] tracking-wider uppercase">
                <th className="px-4 py-2.5 font-medium">Meeting with</th>
                <th className="px-4 py-2.5 font-medium">Posted on</th>
              </tr>
            </thead>
            <tbody className="divide-ink-200/40 divide-y bg-white">
              {places.map(([who, where]) => (
                <tr key={who}>
                  <td className="text-ink-900 px-4 py-3">{who}</td>
                  <td className="px-4 py-3">{where}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Note>Meeting feedback goes to the LA team tag automatically, in their bell and by email. No need to tell them.</Note>
      </Section>

      {/* Before you start */}
      <Section number={2} title="Before you start" icon="M13 10V3L4 14h7v7l9-11h-7Z">
        <div className="grid gap-3 md:grid-cols-3">
          <Step n={1} title="Connect OS to Claude">
            Do this once. In Claude, open Settings › Connectors and check that <strong className="font-medium">We Lodge OS</strong> is connected and signed in with
            your We Lodge account.
          </Step>
          <Step n={2} title="Start a new chat">
            One chat per meeting. A new chat always has the newest OS tools.
          </Step>
          <Step n={3} title="Have your notes ready">
            Typed, voice-to-text, a photo of handwritten notes, a meeting transcript, or the presentation or rate sheet they gave you.
          </Step>
        </div>
      </Section>

      {/* Step by step */}
      <Section number={3} title="Step by step" icon="M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01">
        <ol className="space-y-3">
          {steps.map(([title, text], i) => (
            <li key={title} className="flex gap-4 rounded-xl bg-white p-4">
              <span className="bg-brand-500 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-white">{i + 1}</span>
              <span>
                <span className="text-ink-900 font-semibold">{title}</span> <span className="text-ink-700 font-light">{text}</span>
              </span>
            </li>
          ))}
        </ol>
        <Note>Claude never posts without your yes. The feedback is recorded in OS under your name, &ldquo;via Claude&rdquo;. Tasks it makes from the meeting say which meeting they came from.</Note>
      </Section>

      {/* Prompts */}
      <Section number={4} title="The prompts to copy" icon="M8 16H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2m-6 12h8a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2Z">
        <p>Pick the one for your side, copy it into a new Claude chat, replace the parts in [brackets], and paste your notes at the bottom.</p>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2">
            <p className="text-ink-900 font-semibold">Acquisition side: hotels, landlords, providers, contractors</p>
            <CopyPrompt text={acquisitionPrompt} />
          </div>
          <div className="space-y-2">
            <p className="text-ink-900 font-semibold">Sales side: clients</p>
            <CopyPrompt text={salesPrompt} />
          </div>
        </div>
      </Section>

      {/* The basics */}
      <Section number={5} title="The basics for every meeting" icon="M9 12l2 2 4-4M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z">
        <p>
          Write for a colleague who was not there and has to act on it tomorrow. Facts and numbers first, opinion clearly marked as yours. Every feedback has four
          headings: <strong className="text-ink-900 font-medium">Who was there</strong>, <strong className="text-ink-900 font-medium">What was discussed</strong>,{" "}
          <strong className="text-ink-900 font-medium">What was agreed</strong> and <strong className="text-ink-900 font-medium">Next steps</strong>. Claude asks you for
          anything important missing from your notes.
        </p>
        <ul className="space-y-2.5">
          {basics.map(([title, text]) => (
            <Rule key={title} ok>
              <strong className="text-ink-900 font-medium">{title}</strong> {text}
            </Rule>
          ))}
          <Rule>
            <strong className="text-ink-900 font-medium">Paste a full transcript as the feedback,</strong> write in shorthand only you understand, or put buying rates and
            margins on a client&apos;s page. If Claude writes something that wasn&apos;t said, tell it to take it out before you confirm.
          </Rule>
        </ul>
        <p>Keep it short: a good feedback is usually 10 to 20 lines.</p>
      </Section>

      <SideSection
        number={6}
        title="Acquisition side — hotels, landlords, providers and contractors"
        question="What can we buy, on what terms, and what happens next?"
        headings={acquisitionHeadings}
        example={acquisitionExample}
      />

      <SideSection
        number={7}
        title="Sales side — clients"
        question="What does the client need, how likely are they to buy from us, and what do we send them next?"
        headings={salesHeadings}
        example={salesExample}
        warning="On a client's page, never mention what we pay a hotel, our margin or other clients' names."
      />

      {/* Checklist */}
      <Section number={8} title="Checklist before you say “yes, post it”" icon="M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01">
        <ul className="grid gap-2 sm:grid-cols-2">
          {checklist.map((item) => (
            <li key={item} className="flex gap-3 rounded-xl bg-white p-3.5">
              <span className="border-brand-400 mt-0.5 h-4 w-4 shrink-0 rounded border-2" aria-hidden />
              <span>{item}</span>
            </li>
          ))}
        </ul>
        <p>
          To correct a feedback later, ask Claude, or press <strong className="text-ink-900 font-medium">Edit</strong> on it in OS. Claude can&apos;t delete anything.
        </p>
      </Section>

      {/* Close */}
      <div className="brand-gradient rounded-2xl px-6 py-10 text-center text-white md:px-12">
        <p className="text-2xl font-semibold">Notes in, check, confirm. That&apos;s the feedback.</p>
        <p className="mx-auto mt-3 max-w-xl text-[14px] font-light text-white/85">Stuck, or Claude can&apos;t see OS? Message your manager on chat, with a screenshot.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <a href="https://claude.ai/new" target="_blank" rel="noreferrer" className="text-brand-700 rounded-lg bg-white px-5 py-2.5 text-[14px] font-medium shadow-sm hover:bg-white/90">
            Open Claude
          </a>
          <Link href="/guide" className="rounded-lg border border-white/50 px-5 py-2.5 text-[14px] font-medium text-white hover:bg-white/10">
            All guides
          </Link>
        </div>
      </div>
    </div>
  );
}

const places: [string, string][] = [
  ["A hotel or one apartment", "The property"],
  ["A chain, management company or landlord with several properties", "The provider (it shows on each of its properties too)"],
  ["A transport, furniture, cleaning or other supplier", "The contractor"],
  ["A client, about one event's rooms", "The sales request"],
  ["A client, in general", "The client"],
];

const steps: [string, string][] = [
  ["Open a new Claude chat", "and paste in or attach your notes, transcript or the documents you were given."],
  ["Paste the prompt for your side", "with who you met, the date and which event. The prompts below do this."],
  ["Claude looks things up first.", "It finds the property, provider, contractor, client or sales request in OS, and asks you if it isn't sure which one."],
  ["Claude shows you the feedback before posting,", "under the four headings. Check the numbers, dates and names. Correct anything in plain words: “the deposit is 30%, not 20%”."],
  ["Say “yes, post it”.", "Claude posts it as Meeting feedback and gives you the link. Ask it to make tasks for our next steps too."],
  ["Open the link and check it in OS.", "It sits in the page's Updates, labelled Meeting with its date."],
];

const acquisitionPrompt = `Please post meeting feedback on WeLodge OS.

Side: acquisition
Event: [LA28]
Date of meeting: [date]
Who we met: [property, provider or contractor], [their names and roles]
From We Lodge: [names]

Write it under the four headings: Who was there, What was discussed, What was agreed, Next steps.
Cover: rooms or units and room types, dates, rates with currency and what they include, minimum stay and release dates, deposit, payment and cancellation terms, the contract, anything new about the property, competition for the same rooms, and my impression.
Agreed = only what both sides said yes to. Every next step with who and by when.
Keep my words and numbers. Don't invent anything; ask me if something important is missing.
Post it on the property, the provider (if it was about several of its properties) or the contractor.
Show me the feedback before you post it, then offer to make tasks for our next steps.

My notes:
[paste here]`;

const salesPrompt = `Please post meeting feedback on WeLodge OS.

Side: sales
Event: [LA28]
Date of meeting: [date]
Who we met: [client], [their names and roles]
From We Lodge: [names]

Write it under the four headings: Who was there, What was discussed, What was agreed, Next steps.
Cover: number of people and rooms, room types, arrival and departure dates and how sure they are, where they need to be, budget and what it must include, standards, extras (transfers, meeting rooms), when and how they decide, competition, and my impression.
Agreed = only what both sides said yes to. Every next step with who and by when.
Keep my words and numbers. Don't invent anything; ask me if something important is missing.
Never mention our buying rates, margins or other clients.
Post it on the client's sales request for this event (or on the client if it wasn't about one event).
Show me the feedback before you post it, then offer to make tasks for our next steps and tell me if the request's stage should change.

My notes:
[paste here]`;

const basics: [string, string][] = [
  ["Same day.", "Details fade fast; numbers and dates get mixed up within a day or two."],
  ["Who was there:", "names and job titles on their side, and who from We Lodge. Ask Claude to tag colleagues with @ so they are notified."],
  ["Numbers exactly as said:", "rooms, nights, dates, rates with currency, deposit percentages, deadlines. Write “they said” when it is not yet confirmed in writing."],
  ["Separate discussed from agreed.", "“Discussed” is what came up; “agreed” is only what both sides said yes to. If nothing was agreed, write “Nothing agreed yet”."],
  ["Next steps with an owner and a date:", "who does what by when, on our side and theirs. A next step for us should also become a task — Claude offers to make them."],
  ["Your read of it:", "mood, how keen they are, any risk or red flag — under What was discussed, starting with “My impression:”."],
  ["Attach what you got:", "presentations, rate sheets or photos go into the property's or client's files, with a link in the feedback."],
];

type Heading = { heading: string; points: [string | null, string][] };

const acquisitionHeadings: Heading[] = [
  {
    heading: "Who was there",
    points: [
      [null, "Their names and roles (GM, director of sales, revenue manager, owner, agent) and who decides on price and contract."],
      [null, "Who from We Lodge."],
    ],
  },
  {
    heading: "What was discussed",
    points: [
      ["Inventory:", "how many rooms or units, which room types, which dates, and whether that is firm or “could be”."],
      ["Rates:", "per room type and period, currency, taxes and fees included or not, breakfast, parking."],
      ["Minimum stay and release:", "minimum nights, release or attrition dates, cut-off for names."],
      ["Payment and cancellation:", "deposit %, payment schedule, cancellation terms, guarantees they ask for."],
      ["Contract:", "their template or ours, who signs, legal entity."],
      ["Property facts we did not have:", "renovations, closed floors, construction nearby, competing groups in house."],
      ["Competition:", "other agencies, federations or broadcasters asking for the same rooms."],
      ["My impression:", "how flexible they seem, risks, and how they compare with similar properties."],
    ],
  },
  { heading: "What was agreed", points: [[null, "Only firm points: rooms held, rates confirmed, an option and its expiry date, a quote to be sent."]] },
  {
    heading: "Next steps",
    points: [
      ["Ours:", "send a draft contract, a rooming plan, a site visit."],
      ["Theirs:", "send the quotation, confirm availability, get owner approval — each with a date."],
    ],
  },
];

const salesHeadings: Heading[] = [
  {
    heading: "Who was there",
    points: [
      [null, "Their names and roles, and who decides and who signs (travel manager, procurement, finance)."],
      [null, "Who from We Lodge."],
    ],
  },
  {
    heading: "What was discussed",
    points: [
      ["Their need:", "event, number of people and rooms, room types (single or twin, accessible rooms), arrival and departure dates, and how sure those numbers are."],
      ["Location:", "venues they must be near, the area they prefer, transport needs."],
      ["Budget:", "a rate per night or a total, and what it must include (breakfast, taxes, parking)."],
      ["Standards:", "hotel category, apartments acceptable or not, safety or accreditation requirements."],
      ["Extras:", "transfers, meeting rooms, catering or other services we could offer."],
      ["Timing:", "when they decide, budget approval steps, deadlines on their side."],
      ["Competition:", "other agencies or direct offers from hotels they are looking at."],
      ["My impression:", "how likely they are to buy, price-sensitive or not, any risk."],
    ],
  },
  { heading: "What was agreed", points: [[null, "Firm points only: a proposal to be sent, rooms to block and until when, rates accepted, a contract to draft."]] },
  {
    heading: "Next steps",
    points: [
      ["Ours:", "send the proposal, block rooms, arrange a site visit."],
      ["Theirs:", "confirm numbers, internal approval — each with a date."],
      [null, "Move the sales request to its new stage if the meeting changed it (for example Specify → Proposal sent)."],
    ],
  },
];

const acquisitionExample = `Who was there
Their director of sales and revenue manager; two of us from acquisitions.

What was discussed
They can give 60 rooms (40 kings, 20 doubles) for 10–30 July 2028.
Rates quoted: USD 420 king, USD 450 double, per night, taxes extra, no breakfast.
Minimum stay 5 nights; release 60 days before arrival.
30% deposit on signing, 70% 90 days before arrival; non-refundable after that.
A federation is asking for the same dates.
My impression: keen to sign early, flexible on the deposit, not on the release date.

What was agreed
They hold the 60 rooms as an option until 15 January.

Next steps
They send the written quotation by Friday.
We send our contract draft by 10 January (task created).`;

const salesExample = `Who was there
Their head of travel and a procurement manager; our account manager and I.

What was discussed
About 120 people, 80 rooms (60 single, 20 twin), arriving 12 July, leaving 1 August 2028.
Must be within 20 minutes of the main venue; apartments fine for staff, not for athletes.
Budget around USD 350 per room per night, breakfast included.
They decide by end of February; finance has to approve above USD 500k.
They also have an offer from another agency.
My impression: serious, price matters more than location.

What was agreed
We send a proposal with two hotel options by 20 January.

Next steps
We block 80 rooms for them until 31 January (done).
They confirm final numbers by 15 February.`;

const checklist = [
  "Posted on the right page (property, provider, contractor, sales request or client)",
  "Names and roles on both sides; colleagues tagged with @",
  "Every number has its unit, currency and dates",
  "Discussed and agreed kept apart",
  "Each next step has an owner and a date, and our own are tasks",
  "My impression added",
  "Files saved and linked",
  "On a client's page: no buying rates, margins or other clients",
];

/** One side's feedback: what goes under each heading, and a whole example. */
function SideSection({
  number,
  title,
  question,
  headings,
  example,
  warning,
}: {
  number: number;
  title: string;
  question: string;
  headings: Heading[];
  example: string;
  warning?: string;
}) {
  return (
    <Section number={number} title={title} icon="M17 20h5v-2a4 4 0 0 0-5-3.9M9 20H4v-2a4 4 0 0 1 5-3.9m8-6.1a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z">
      <p>
        The feedback answers one question: <strong className="text-ink-900 font-medium">{question}</strong>
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          {headings.map((one) => (
            <div key={one.heading} className="rounded-xl bg-white p-4">
              <p className="text-ink-900 font-semibold">{one.heading}</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[13px]">
                {one.points.map(([lead, text]) => (
                  <li key={text}>
                    {lead && <strong className="text-ink-900 font-medium">{lead} </strong>}
                    {text}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="rounded-xl bg-white p-4">
          <p className="text-ink-500 text-[10px] font-medium tracking-wider uppercase">Example</p>
          <pre className="text-ink-900 mt-2 font-sans text-[13px] leading-relaxed whitespace-pre-wrap">{example}</pre>
        </div>
      </div>
      {warning && <Note>{warning}</Note>}
    </Section>
  );
}

function Section({ number, title, icon, children }: { number: number; title: string; icon: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4">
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

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white p-5">
      <span className="bg-brand-500 flex h-8 w-8 items-center justify-center rounded-full text-[14px] font-semibold text-white">{n}</span>
      <p className="text-ink-900 mt-3 font-semibold">{title}</p>
      <p className="text-ink-700 mt-1 text-[13px] font-light">{children}</p>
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
