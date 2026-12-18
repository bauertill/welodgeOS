# We Lodge OS — Product Scope: Inventory Management

**Status:** Phases 1–2 built and deployed; places of interest (§3.7) and the Google map built
but not yet live; travel times (§3.8) and client map links (§5.5) specified · **Date:**
2026-09-24 ·
**Audience:** product + engineering

See §12 for exactly what is implemented today. This document and the code move
together — if they disagree, that is a defect in one of them.

This document defines the **core business logic** of the We Lodge inventory tool. It is
deliberately implementation-free: no API shapes, no screens, no framework decisions. It
describes the entities, the states, the rules that must always hold, and the questions the
system has to be able to answer.

---

## 1. The business in one paragraph

We Lodge buys accommodation from suppliers (hotels, apartment operators) and sells it to
B2B clients (federations, broadcasters, sponsors, event teams). We are a **market maker in
room-nights**. The commercial risk is positional: we can be *short* (sold to a client
before securing it from a supplier) or *long* (bought stock nobody has taken). Ideally we
sit on stock for as little time as possible. Everything in this tool exists to make the
current position visible, per room, per night.

Three delivery phases:

| Phase | Question it answers |
| --- | --- |
| **1. Scouting** | What could we contract? |
| **2. Acquisition & Sales** | What do we hold, what have we promised, and where are we exposed? |
| **3. Operations** | Will the rooming lists we received actually work against what we hold? |

---

## 2. Foundational decisions

These were settled up front because everything else follows from them.

### 2.1 The atomic unit is a **room-night on a room slot**

The system's unit of record is a single **room-night**: one *room slot* on one *calendar
date*. A **room slot** is an internal, stable identity — `property + room category + slot
number` (`Hotel Carmel / King Room / #5`). It is *not* the hotel's real room number; it is
our own numbering, allocated 1..N within a category, so that supply and demand can be
matched to the same countable thing.

The legacy add-on already reached this conclusion: it keys everything on
`roomId = supplier::category::roomNumber`, and its internal model is literally a
`RoomNight { roomId, night, buy?, sale? }`. The hotel's real room number lives separately —
it appears as *Actual unit number* on the operations sheet, and only matters at
rooming-list time.

Everything the user sees — `Hotel Carmel, King Room, #5, 11-Jul → 05-Aug, blocked` — is
**derived at read time**, never stored as a range: a run of contiguous nights on one slot
sharing the same state simply looks identical, cell after cell. See §5.4.

**Why:** partial changes are the norm, not the exception. A client drops three nights, a
supplier confirms half the range, a team arrives a week late. On a night grain these are
edits; on a range grain they are row splits, which is exactly the operation that makes the
current spreadsheet fragile.

**Night convention (invariant):** a stay from check-in `10-Jul` to check-out `31-Jul`
occupies the nights `10-Jul … 30-Jul` — **21 nights**. A night is identified by the date it
*begins*. Check-out day is never a night. All dates are local calendar dates at the
property; no timestamps, no time zones.

### 2.2 Supply and demand are **two independent axes**

Every room-night carries two states at once:

- an **acquisition state** — our relationship with the supplier;
- a **sales state** — our relationship with the client.

They move independently. The "ideal flow" (`Requested → In Progress → Option → Blocked →
Sold → Bought`) is a **diagonal walk across a 2-D grid**, not a single status field.

**Why:** the single most commercially important situation — *sold to the client while still
only an option (or worse, still in negotiation) with the supplier* — is unrepresentable in
a one-field model. The existing icon legend already encodes the grid; this makes it
first-class and alertable.

### 2.3 Inventory hangs off an **Event**

`Event → Property → Category → Slot → Room-night`. A property is scouted once and can be
reused across events; its *inventory* always belongs to exactly one event.

**An event's team** (2026-10-03), set in its settings under *Team* and shown on its page:
its **project lead**, and its **accommodation managers** — one or more. The accommodation
managers are given each new sales request's sourcing task, and the project lead is told
of it (§4.11). Changes to the team are in the event's log.

**An event's currency** (Ami, 2026-11-18: the Women's World Cup 2027 is quoted in Brazilian
reais). Chosen when the event is created, and changeable under *Edit event*: USD, EUR, CHF,
GBP or **BRL**; existing events start as USD. It is where amounts on the event *start*, never
a rule: a new quotation opens in it (unless the hotel's rates on the event are already in
another currency), a room type's buying rate not yet set starts in it, and a new rate card
with no rates to go by takes it. Any one quotation, rate or card can still be in another
currency. A change is in the event's log.


**An event's tabs** (reordered 2026-10-13): **Properties**, Inventory, Deadlines, Position,
and **Event details** last. **Opening an event** — from the Events menu, the events list or
the dashboard — starts on **Properties**, unless the person chose another start tab. The
system notices, in each browser, when someone opens an event and goes straight to the same
other tab three times running, and asks in a bar above the tabs: "You usually go straight
to Inventory. Open events on Inventory from now on?" — *Yes* saves it as their start tab
(on their profile, so on any computer), *No, thanks* is not asked again for that tab.
*Pick up where you left off* still returns to the tab last worked in. *Event details* shows the event — name, dates and nights, city,
country, status — with *Edit*; its **team** — the project lead and the accommodation
managers — with *Change the team*; its **places of interest**, with *Change places of
interest*; and its Log, the latest change shown. Each change opens **in a popup** over the
tab. Opening an event still lands on its Properties tab.
### 2.4 Deadlines alert, they never auto-change state

An expired option or block is **flagged**, never silently downgraded or released. The
system does not know what the supplier believes; a human decides to extend, convert or
release. Expiry drives urgency and dashboards, not mutations.

### 2.5 Who can get in, and where the system runs

**Sign-in is for the We Lodge team, and for the outsiders it lets in.** A person reaches We Lodge
OS by signing in with their `@welodge.net` Google account, or with a sign-in link emailed to their
`@welodge.net` address; there is no password. Adding somebody to the Workspace is what grants a
team member access.

**People from outside We Lodge are let in one by one** (the owner 2026-12-03, for Eric, who works
with the LA team without a We Lodge address). On the Team page, *People from outside We Lodge*
lists the addresses allowed in; anyone on the team adds one with *Let them sign in*, and a note
of who they are. Unless the tick box beside it is cleared, they are emailed **"Welcome to We Lodge
OS"** at once (the owner 2026-12-03), from the colleague who added them, replies going to that
colleague: a *Sign in* button that opens the sign-in page with their address already filled in,
then four steps — sign in with *Email me a sign-in link*, complete your profile (name, job title,
phone), read the Welcome guide, and, if they like, connect Claude. The list shows when it was sent;
*Send welcome again* sends it once more. **Copy sign-in link** (the owner 2026-12-03: for when their
sign-in emails do not arrive) copies a one-time link to send them by text or WhatsApp: it opens a
page with a *Sign in* button — so a chat app's preview cannot use it up — works once and for 24
hours, still only while they are on the list, and is in the history. That person then signs in with *Email me a sign-in link*. Any other address is
refused at the door: no sign-in link is emailed to it, and a Google account outside the list is
turned back with "That email address cannot sign in". *Take off* removes an address: they cannot
sign in again, they are signed out at once, and their Claude connection stops working; what they
did stays in their name. Before the list existed, any address could have used the emailed link,
so anyone outside welodge.net who had already signed in was put on the list when it was made,
to be reviewed there. Every addition and removal is in the history.

**New colleagues are added the same way, for their welcome** (the owner 2026-12-08: "send a welcome
email from OS even to @welodge accounts… allow me to add people"). The card is called **Add
people** and its button **Add them**. A `@welodge.net` address can be added too — not to let it in,
since it can sign in anyway, but so it gets the same "Welcome to We Lodge OS" email and the list
shows when it went. It is marked *We Lodge* on the list. Their email differs in two places: step 1
offers *Continue with Google* with their We Lodge account as well as the emailed link, and the line
asking outsiders to keep what is in OS to themselves is left out. *Take off* on a `@welodge.net`
address only tidies the list — they can still sign in, and are not signed out; stopping a
colleague stays *Remove from the team* on their card. A colleague who was removed from the team
cannot be added here: they are brought back under *Removed from the team*.

**Admins** (the owner, 2026-12-07: "give me, Ami and Volki admin access. We should be able to
delete and add team members"). Only an admin adds someone — from outside or a new colleague — sends their welcome or
sign-in link, or takes them off; everyone else sees the list with *Only an admin can add someone
or take them off*. On the Team page each colleague's card shows **Admin** for admins, and to an
admin also **Make admin** / **Not an admin** and **Remove from team**. Removing someone — a
@welodge.net colleague included — signs them out at once, stops them signing in again, stops
their Claude connection, takes them out of the team tags, the team page and every picker, and
sends them no more emails; their tasks, updates and history stay in their name. They are listed
under **Removed from the team**, where an admin can **Bring back** them. Nobody can remove
themselves or take away their own admin, so there is always an admin left. The first admins:
Brandon, Ami and Volki. Every change is in the history.

**Someone who is not signed in sees only the sign-in screen.** Any address on the site —
the front page included — sends them there, and it shows the We Lodge logo, a *Continue
with Google* button and nothing else: no menu, no description of what the system does or
holds. A stranger who finds the address learns only that something here needs a We Lodge
account.

Two consequences worth stating plainly, because neither is obvious from a screen:

- **Everyone who signs in sees everything.** There are no roles yet. A rep can read and
  change any event, any property and any client, not only their own. This is a known gap,
  not a decision (§9, open question 5). The one exception is chat (§2.7): a conversation
  is visible only to the colleagues in it.
- **A first sign-in creates the account silently.** Anyone in the Workspace — or on the list of
  outsiders — who visits the site becomes a user of it, with full access, the moment they sign in.
  An outsider on the list sees exactly what the team sees.

**One exception: client map links (§5.5).** A client who has been sent a link can open that
one page without signing in. It shows a chosen shortlist and nothing else; it cannot be
used to reach any other part of the system, and a rep can switch it off at any time.

The system is a website, not something anyone installs. It runs at
**https://os.welodge.net**, hosted on Vercel, with its database (PostgreSQL, hosted by
Neon in Frankfurt) owned by the We Lodge Vercel team. It answered at `welodge-os.vercel.app` until
2026-09-24; that address now redirects to this one, so older links and bookmarks still
arrive.

**Its server runs in Frankfurt too, next to the database** (2026-12-17, after the team found the
system slow). It had run in Washington, so every one of the many questions a page asks the
database crossed the Atlantic and back: on staging the LA28 stock sheet took 4.7–8.2 s to
answer from Washington and 1.2–1.7 s from Frankfurt, the event page 1.8–2.7 s against 0.4–0.5 s.

**Every change passes through staging first.** A second copy of the system runs at
**https://staging.welodge.net**, built from the `staging` branch, with its own database.
A change is pushed to `staging`, checked there, and only then merged into `master`, which
is what reaches the live site. Staging exists so that a change — and above all a change
to the database's structure — is tried on real data before the team depends on it.

- **Staging's database is a copy of the live one**, taken with Neon's branching. That is
  deliberate: a database change rehearsed on invented demo data proves little. It follows
  that staging holds real client and supplier data, and is treated with the same care —
  the demo reset (`pnpm run db:seed`) is never run against it.
- **Staging is reset to the live data every night at midnight UTC** (01:00 in London
  and 02:00 in Berlin during summer time; 00:00 and 01:00 in winter). Whatever was entered
  on staging that day is gone the next morning, and nothing on staging ever flows back to
  the live system: staging is for trying things, not for keeping them. Straight after the
  reset, the database changes that are on staging but not yet live are applied again — so
  every night also rehearses the next release's database change on that day's real data.
  The same reset can be run by hand at any time (`docs/todos.md` §1 says how).
- **Signing in works the same way on both**: the same Google Workspace accounts, but a
  separate session — being signed in to one does not sign you in to the other.
- **Every change is built automatically before it deploys** (GitHub Actions): the code is
  type-checked and built against an empty database, which also proves every migration
  applies from scratch. A change that fails this cannot be merged into `master`.

Sign-in by an emailed link is switched on (an email sender is configured). It answers only
addresses that may sign in: a `@welodge.net` one, or one on the Team page's list.

**The dashboard is hidden for now** (the owner 2026-12-03: "it's something we need to work on and
it's in the way — we will come back to it"). It is out of the menu, and opening the site — or the
logo — goes to **Events**. The page itself still answers at `/dashboard` for when it is reworked.

**Events is the front page** (the owner 2026-12-03: "welcome to We Lodge OS — what event are you
on"). A welcome — *Hi Brandon, which event are you working on?* — then each event as a card: the
active ones first and full width, the rest two to a row by date. Each card shows its own little
map: the real coastline and roads (Google, styled in We Lodge purple, no labels, not movable — the
card is a link), with every property on its board as a white dot and every venue as a yellow ring
(the owner 2026-12-03, after dots alone on plain purple read as "what's this?"; an event with
almost no places shows a quiet target instead) — how far off it is (*Starts in 19 months*, *On now*), its place and dates, and its
properties, shortlisted, sales requests and room-nights. The card opens the event; *Edit* and
*Inventory* sit under it, with *Delete* (the owner 2026-12-03): after a confirmation, an event
that holds no business is deleted — its properties board, places, periods and layers with it; the
properties themselves, visit reports, tasks and artifacts stay. One holding room-nights, contracts,
sales requests, rate cards, payment records, rooming lists, inspections or contractors is refused,
saying what it holds, with the advice to set it to Closed instead. *New event* sits at the foot of
the page. The long list of venues under
each name is gone.

### 2.6 Updates — a running history per property and client

Called **Updates** on screen (it was *Feedback* from 2026-10-01 to 2026-10-06, at the owner's
request each time); a single post is an update.

A property or a client keeps a running, append-only feed of free-text posts — a meeting
note, a call summary, feedback from the field — the same way `LedgerEntry` keeps a
permanent record of every inventory change (§4.7). Unlike a room-night, an update is never
about a commercial position, so it sits outside all three phases and applies to a property
or a client regardless of what phase work is happening on it.

**A sales request has its own feed too** (the owner, 2026-11-10: "a place where our team can
write updates as the request goes — maybe they had a meeting or some general feedback", as
monday's Updates tab on a deal). On the request's page, an **Updates** card under *The
request in detail*: the same box, *+ Meeting feedback* and *+ Call summary*, mentions and
editing as on a client. **Each update on a request shows on its client's feed as well**,
marked *on the LA28 Olympic Games request* and linking to it, so the client's page tells the
whole story across its requests; an update written on the client stays on the client only.
Deleting a request — one made by mistake (§4.11) — takes its updates with it. Claude's
connector can post on a request too (§2.10).

A post can mention a colleague with `@Name`, which highlights their name inline. This is a
visual tag only: nothing is sent to them, and nothing is stored beyond the post's own text
— there is no notification, and no record of who was mentioned separate from the words
themselves. That is a deliberate, minimal first version; if the team wants a mentioned
colleague to actually be notified, that is a distinct piece of work (an email or in-app
notification path does not exist yet, per §2.5).

**Its author can edit an update; nobody can delete one.** An *Edit* link sits beside each of
your own posts, and only your own — a colleague's cannot be changed by anyone else. An
edited post says so underneath, with when: "Edited today at 14:05", or "Edited 25 Sept at
09:12". It keeps its original date in the feed and its place in the order; editing does not
bump it to the top.

This relaxes what was originally a rule that a post could never change, the same as the
ledger. What that rule protected is kept: every earlier wording of a post is stored when it
is replaced, so nothing that was said is lost, and the "Edited" note means a reader always
knows the text is not what was first posted. The earlier wordings are not shown anywhere yet
— there is no "see previous versions" — but they are there if they are ever needed.

**Every update shows, readable as it stands** (2026-11-17; from 2026-10-06 to then each was
folded to one line behind *Read more*, which the team found hard to read). Newest first, each
update is a small card: the writer's initials and name, its kind, the day it was written (and
the day a meeting or call took place), then **its text in full**, line breaks kept and
mentions highlighted. Only a long one — more than five lines, or a long paragraph — is cut to
its first few lines, fading out, with **Read more** to open it and *Show less* to fold it
again. A meeting or call summary shows each heading with its answer beneath. *Edit* sits on
the writer's own updates. Ten show at first; *Show 10 older* adds more. This holds on a
property's page, a client's and a sales request's.

**Replies** (the team, 2026-11-17). Under every update, **Reply** opens a box beneath it
(@mentions work as in an update); *Post reply* puts the reply under that update, oldest
first, slightly indented, with the writer and the day — so a question and its answer stay
together. The button says how many replies there are (*Reply · 2 replies*). A reply is
answered by replying to the update again, not to the reply. Its writer can edit it, as an
update. **Whoever wrote the update, whoever replied before, and anyone @mentioned in the reply
is told** (§2.9), with a link to the page. Replies live on the same property, client or sales
request as the update they answer, and show wherever it shows.

**Kinds of update, each with its template** (2026-10-06), as the team had them on
monday.com, **all in the one feed**, newest first. The box is a **note**, as before; beneath it,
**+ Meeting feedback**, **+ Call summary** and, on a property only, **+ Site inspection
feedback** each open their template **in a popup**: the day it took place (today unless
changed) and a box per heading, each with an example, @mentions working in all of them.
Closing it with something written asks first. Posted, it lands in the feed with the rest:

| Kind | Headings |
| --- | --- |
| Meeting feedback | Who was there · What was discussed · What was agreed · Next steps |
| Call summary | Who we spoke to · Summary · Next steps |
| Site inspection feedback | Who visited · First impression · Rooms · Common areas and amenities · Location and surroundings · Fit for our clients · Photos and video · Next steps |
| *Couldn't help* | Written by the system, never chosen — when a hotel contact task closes because the hotel cannot help (§4.11) |

*These headings are a first draft; the team's monday.com templates replace them when the
owner sends them.* Headings left empty are left out. A posted template is kept as the
update's text, each answer under its heading, so it is edited like any update; in the feed
it carries its kind as a coloured label and "Meeting on 3 Oct", with the headings in bold.

**Meeting feedback is written with Claude** (the owner, 2026-12-14: "a guideline on writing
meetings feedback … acquisition side and sales side … they must use Claude and the OS connector"). The
guide *Meeting feedback with Claude* at /guide/meeting-feedback, on the Guides page, walks the team
through it: notes into a new Claude chat with the prompt for their side, Claude finds the property,
provider, contractor, client or sales request in OS, shows the feedback under the four headings, and
posts it as Meeting feedback only on a yes — then offers tasks for our next steps. Below the steps,
the full guideline, heading by heading with a whole example for each side and a checklist before
posting — what a good feedback holds: on the **acquisition side** (what can we buy, on what terms, what next —
inventory, rates, terms, contract, new facts about the property, competition) and on the **sales
side** (what the client needs, how likely they are to buy, what we send next — need, location,
budget, standards, extras, timing and competition), with the rules both share: the same day, numbers
as said, agreed kept apart from discussed, every next step with an owner and a date, the writer's
impression, and never our buying rates, margins or other clients on a client's page. Claude is told
the same: its instructions and its posting tool name the four headings, so its feedback reads like
one written in the form.

**Not built yet: emails in the feed.** The plan is for the emails exchanged with a
property's or a client's contacts to appear in the same feed, as on monday.com. It needs the
Gmail link (Gmail API with read access, set up by Till — `docs/todos.md`), which is not in
place yet.

#### The Updates board (2026-11-17)

The team, 2026-11-17: when there is an update the whole team should see, or someone wants to look
back at what was said, there should be one place for it — as on monday.com, where an update was
posted at the provider level or against one property depending on how widely it applied.
**Updates** is an item in the left-hand menu, beside Tasks. (Providers beyond accommodation —
housekeeping, furniture rental — keep being handled in Excel; the board does not give them pages.)

- **Four tabs: Client · Accommodation · Other providers · For the team.** *Client* holds the
  updates on clients and their requests; *Accommodation* those on properties and on **hotel
  chains**; *Other providers* those about a provider kept only **by name** (*Housekeeping
  Burbank*), with names used before offered as you type, and those written on a
  **contractor's** page (§3.11, 2026-11-19); *For the team* those about nothing in
  particular.
- **One update, shown everywhere it belongs.** An update is the same one on the board and on the
  page of what it is about: written on Ocean Luxury Lodge's page it is on the board, and written on
  the board about Ocean Luxury Lodge it is on the property's Updates tab. Each update shows what it
  is about as links — the property, the chain, the client, the request — so a click opens its full
  history there.
- **About several things at once.** On the board an update can be about a property, a chain, a
  client and another provider together — any of them, or none (then it is *For the team*) — and
  shows on each tab and page that applies; the box says where it will show before posting.
- **Hotel chains.** An update on a chain (a provider, §3.9) shows on the chain's page and on each
  of its properties' Updates, marked *via [chain]*; the chain's page shows its own and its
  properties' updates.
- **Filters** on each tab, from records already in the system: the client; the property or the
  chain (a chain takes in its properties' updates); the provider name; and words in the text or its
  replies, on every tab. Kept until reset only when **Remember filters** is ticked on the page (the owner, 2026-12-04: "for the most part this thing is annoying"); otherwise the page opens with its filters clear.
- **What is new.** The menu item and each tab show a red count of updates written by others since
  you last opened that tab (the first time, the last week's); those updates are marked **New**
  while you read them.
- **Who wrote it and who is told.** Every update shows its writer. When posting — on the board or on
  any page's Updates — **Notify** picks colleagues to tell: they are told in the bell and **emailed**,
  as when @mentioned (§2.9).
- **Files.** *Add a file* uploads one into the site's file store (§2.8, *Documents on records*)
  — or a link can be pasted instead; the update shows the file's name, opened with a click.
- Replies, editing one's own, and the update kinds (call summary, meeting feedback…) work as on any
  page's Updates.

### 2.7 The team — profiles and internal chat

Like Feedback, this sits outside the three phases: it is about the people at We Lodge, not
about room-nights. It is reached by hovering over (or clicking) **We Lodge AG** at the foot
of the sidebar, which opens a small menu — *My profile*, *Team* and *Messages*. On a phone,
where there is no sidebar, a *Team* link in the header leads to the same place. A count of
unread messages shows beside the company name, so it is visible without opening the menu.

**On a phone** (the owner, 2026-12-14: "the mobile version of OS does not have the right menu
so we can't access anything other than the events"), the sidebar is hidden for room, so **☰**
at the top left of the header opens it as a drawer: the whole menu — Events, Tasks, Updates,
Marketing, Sales, Finances and, for those who have it, the President's Briefing — opening the
same panels as on a laptop, with *We Lodge AG*, the status and *Sign out* at its foot. It
closes on going to a page, on ×, or on tapping beside it. The header itself keeps ☰, the logo,
*Team* and the bell.

**The profile.** Each person completes their own, and only their own: their name, a job
title, and any number of phone numbers. Every number is marked **Mobile**, **WhatsApp** or
**Mobile & WhatsApp** — the third exists because one number is usually both, and making
someone enter it twice would be busywork. The numbers keep the order the person gave, so
the first is the one to try first. The email shown is the Google account the person signs
in with (§2.5). It cannot be changed from the profile, because it is not a contact detail
the person chose but the identity that lets them in; changing it would lock them out.

**Team tags** (the owner, 2026-11-19: "team tags, for example @LA … then it sends a
notification to everybody instead of having to tag each individual person"). At the top of
the Team page: each tag is a short name and the colleagues in it, made, changed or deleted by
**anyone signed in** (no admin step, as everywhere else on the team pages). Typing @ in an
update, a reply, a task's details or a comment offers the team tags first (*LA · team · 5
people*), then colleagues; **@LA tells every member exactly as if each had been @mentioned by
name** — in the bell, and by email to those who get mention emails (§2.9) — the writer
excepted. A name is unique and can never be a colleague's name, so a mention means one thing.
Membership is read when the post is written: someone added to @LA later is not told about
older posts, and deleting a tag leaves the words in posts that used it.

**The team directory** lists everyone who has ever signed in, with their title, email and
numbers, and a *Message* button that opens a private conversation with that person.

**Finding a colleague from Messages.** The list of conversations has a search box above it.
Typing narrows the conversations to those whose name, or whose members' names, match, and
lists underneath — under *Start a conversation* — any colleague who matches by name, email
or job title and whom you have not messaged privately yet. Choosing one opens a private
conversation with them. Enter opens the first result. Before you have any conversations at
all, the list shows every colleague, so there is always somewhere to start.

**Who is around.** Everyone's picture carries a coloured dot, in the directory, in the list
of conversations and at the top of an open conversation, with the words beside it where
there is room:

| Dot | Means |
| --- | --- |
| Green | **Active** — using the system in the last couple of minutes |
| Empty circle | **Away** — has not clicked, typed or moved the mouse in the system for about five minutes, does not have it open, or has set themselves as away |
| Red with a bar | **Do not disturb** — set by hand |

Active and Away are **automatic**, judged from activity rather than from whether a tab is
merely open: a tab left in the background all afternoon does not keep someone green.
Nothing about this is stored as a status — the system records when a person last used it,
and works out Active or Away whenever someone looks.

The status button at the top of every page shows your own, and offers three choices, as
Google Chat does:

- **Automatic** — Active or Away, from your activity, as above.
- **Do not disturb** — the message chime is silent for you; messages still arrive and
  still count as unread.
- **Set as away** — you show as Away even while you are using the system.

Each lasts until you choose another. Nobody else is told anything when a status changes; it
is only visible on the dot. *At lunch* and *Done for the day* are not on this menu: they
are ready-made statuses in your own words (below), which is where a time limit belongs.
They were briefly dot statuses of their own; anyone who had one set when that changed kept
it, carried across as the matching own-words status with the same end time.

**A status in your own words.** Separately from the dot, a person can say what they are
doing — *Add a status* in the same menu. It has an emoji, chosen from a short list, and up
to 64 characters of text, and it shows beside their name in the directory, in the list of
conversations and at the top of a conversation with them. A few common ones can be picked
in one click, each with the time it usually lasts: *At lunch* (an hour), *Be right back*
(30 minutes), *In a meeting* (an hour), *Commuting* (an hour), *On a site visit* (today),
*Out sick* (today), *On holiday* (this week) and *Done for the day* (today). Whichever it is, the person chooses when it stops showing: after
30 minutes, an hour or four hours, at the end of today, at the end of this week (Sunday),
at a date and time of their choosing, or never. "Today" and "this week" end at midnight
where the person is. It can be cleared by hand at any time. The two are independent: you
can be *Do not disturb* with no status, or *Active* while *At lunch*.

**Chat.** There are two kinds of conversation:

- **Private** — between exactly two colleagues. A pair only ever has one: pressing
  *Message* on someone you have already talked to reopens that conversation rather than
  starting another. It cannot be left, and nobody can be added to it — for a third person,
  start a group.
- **Group** — named, with any number of members. Anyone in a group can add colleagues to
  it; a newcomer sees the whole history, including what was said before they joined. Anyone
  can leave a group, and then no longer sees it.

A message is text, a GIF, or both. Like an update (§2.6), **its sender can edit the text,
and nobody can delete a message.** On your own messages an *Edit* link appears when you point at the message — and
always on a touch screen, which cannot point. The message is changed where it stands, in
its place in the conversation, and shows *Edited* beside its time; pointing at that says
when. Every earlier wording is kept, but not shown anywhere yet. An edit is not a new
message: nobody is told, it plays no chime and makes nothing unread. You can only edit a
message in a conversation you are still in. A
message counts as unread for a member until they have had the conversation open on screen;
your own messages are never unread to you.

**Reacting, replying, emoji and GIFs.** Pointing at a message — or always, on a touch
screen — shows a small bar beside it, as Google Chat does:

- **Three quick reactions**: the three you react with most, or 👍 ❤️ 😂 until you have
  favourites of your own. One click reacts; the reaction shows under the message with how
  many gave it, and pointing at it says who. Clicking a reaction you gave takes it back;
  clicking one somebody else gave adds yours. Anyone in the conversation can react to any
  message in it, their own included. A reaction is not a message: it plays no chime and
  makes nothing unread.
- **More reactions** opens the full emoji picker: a search, the ones you use most, every
  emoji by category, skin tones, and **We Lodge emoji** — the team's own.
- **Reply** quotes the message: the box says *Replying to …* until the reply is sent (or ✕
  is clicked), and the reply shows the quoted message above it — whose, and its first
  lines. Clicking the quote scrolls to the original and marks it for a moment. A reply can
  only answer a message in the same conversation.

**The team's own emoji.** *+ Add a We Lodge emoji*, at the foot of the picker, takes a
picture and a short name — two to 32 letters, numbers, dashes or underscores, like
*welodge* or *la28*. The picture is shrunk to a small square in the browser before it is
saved, so it is a few kilobytes and is kept in the database itself; no file storage is
needed. Names are unique. Everyone can then react with it. They are for reactions only:
a message is words, so the emoji button beside the box puts ordinary emoji into the text
but not the team's own. They cannot be removed yet.

**Emoji in a message.** The ☺︎ button beside the box opens the same picker, and puts the
chosen emoji where the cursor is.

**GIFs.** The *GIF* button beside the box opens GIFs from GIPHY: trending ones, a few quick
searches (*thank you*, *wow*, *oops*…) and a search box. Clicking one sends it at once — as
a reply, if one is being written. Only the link is stored; the picture is shown from
GIPHY, and only GIPHY's own addresses are accepted, never one typed in. GIFs are limited
to GIPHY's *PG-13* rating. The search runs on our server, so the GIPHY key is never sent to
anyone's browser; without a key the GIF button says so (`docs/todos.md`). The conversation
list shows a GIF as *GIF*.

**What chat is deliberately not, yet** — each of these is a separate piece of work, not an
oversight:

- **It is not instant.** There is no live connection to the server: an open conversation
  checks for new messages every few seconds, and the unread count every ten. A message
  can therefore take a few seconds to appear on the other side.
- **No notification leaves the system.** Nobody is emailed or pushed anything. Inside it,
  there are two signals: the unread count, and a short chime whenever that count goes up
  while the system is open in a browser tab. The chime does not play for a message in the
  conversation you are looking at, nor when the system is closed. Browsers only allow a
  page to make sound after you have clicked or typed on it, so a tab that has just been
  opened stays silent until then. It is also silent while you are on Do not disturb.
  The sound can be switched off from the Team menu; that
  choice is remembered per browser, not per person. With the system open in two tabs, the
  chime plays in both.
- **No files.** Sharing a file needs somewhere to store it (for example Vercel Blob, which
  has to be switched on in the Vercel account). It was held back until that is set up.
- **No calling.** Neither calling from inside the system nor tap-to-call buttons on the
  numbers. Agreed to come later.

**Chat is the one exception to "everyone sees everything"** (§2.5). A conversation is
visible only to its members; nobody else can open it from the system, whatever they know
about it. It is not private from whoever runs the database, which is where the messages are
stored.

---

### 2.8 Tasks — the team's shared board

Like Feedback and the team pages, this sits outside the three phases: it is the work the
team asks of each other. **Tasks** in the menu opens **one board that everyone sees**.

**A task has:**

| Field | Meaning |
| --- | --- |
| Task | What it is, in a line — *Get photos and a video of Hotel Carmel*. Required |
| Details | Anything the person doing it needs to know |
| To complete | The team member or members who do it, from a dropdown of the team to search and tick (2026-10-11). Can be left empty for now |
| Requested by | Who asked for it — whoever adds it, unless someone else is chosen. A task Claude adds through the connector shows **"Added by Claude"** — with the meeting it came from, *Added by Claude — from LA28 sales call, 15 Dec 2026*, when there was one (2026-12-17) — and has no requester, so the person talking to Claude is not told each time it moves (the owner, 2026-12-07); tasks Claude added before were changed the same way |
| Deadline | Optional, a calendar day. Shown in red as *Overdue* once passed and not done |
| Starts | Optional, a calendar day (the owner, 2026-12-07: "hide a task until a date"). Until that day the task is **kept off the Tasks board and My work**; a tick, *Show n starting later*, shows them, marked *Starts 3 Jan*. Its deadline reminders and the 14:00 email still count it. Empty: it shows at once |
| Status | *Backlog* (noted for later), *To do*, *In progress*, *Done*. A new task is *To do* unless chosen otherwise |
| Priority | High, Medium, Low, or none |
| Type | Set by the system on the tasks it makes — *Sourcing*, *Hotel contact*, *Get media* — each with its own steps on the task. **Not chosen on the form** (the owner's call, 2026-10-11): a task added by hand has none, and editing a task keeps the type it has. The board can still be filtered by type |
| About | Optional: an event, a property, a client and a sales request — each a link. Choosing a sales request also fills in its client and event when they were left empty |
| Comments | A running thread under the task, with `@Name` mentions as in Feedback (§2.6). The author can edit their own comment, which then says *Edited* |

**Two views of the same board**, switched at the top and remembered in the browser:

- **Kanban** — four columns, Backlog, To do, In progress and Done. Dragging a card to
  another column moves the task there, at the spot it is dropped. **Cards can be put in
  order** (the owner, 2026-11-25): dragged up or down their column, a line shows where the
  card will land. The order is the team's, kept for everyone; a card hidden by someone's
  filters stays just after the card it followed, so reordering "My tasks" never jumbles
  anyone else's. A new task, or one moved to another column some other way (its status
  changed in the task), sits at the top of its column until placed. *Done* is not put in
  order — it keeps the most recently finished first. **Cards are kept small** (2026-10-11), as the board
  will hold many: the title on at most two lines, the event left off its end ("Contact The
  Georgian for Beyond Limits"); who completes it and its priority beside it; one line under
  it with any outcome, the type, the deadline and the number of comments. What it is about
  — event, property, client — shows on hovering, and in full once opened. A column shows
  its first 15 cards and *Show n more*; *Done* shows its 5 most recently finished, the rest
  under *Show n more*, and holds what was finished in the last 30 days.
- **Reassigning in one click** (2026-10-11): the people on a card, and *To complete* on a
  task's page (*Change*), open a list of the team — search it, click a name to put them on
  or take them off. It saves at once, without opening the task, and whoever is newly put
  on is told (§2.9).
- **List** — every task in a table: status, priority, type, who completes it, who asked,
  deadline, soonest deadline first. It can also be filtered by status, and shows every
  finished task.

**Filters**, on both views: *My tasks* (the ones you complete), search, who completes it,
who asked, priority, type, event and client.

**Your private board** (2026-11-23, the owner: "can we have a private task board as well.
Something that only we see" — each person's own). At the top of Tasks, **Team board** and
**🔒 My private board** switch between the two, remembered in the browser.

- A **private task** is seen by **the person who added it and nobody else** — not the team,
  not an admin. It never shows on the team board, on anyone else's *My work*, a sales
  request's or contractor's tasks, its history or its files; opened by its link by someone
  else, it says the task no longer exists. Claude, working for that person, sees it as they
  do.
- It is added on the private board (*+ New task* there), or with **🔒 Private — only I see
  it** ticked on the new-task form anywhere. **Its maker completes it**: nobody else can be
  put on it, nobody is told about it, and an `@mention` in it tells no one. It has no type.
  Deadline, priority, status, comments, files and what it is about work as on any task, and
  its maker gets the usual due and overdue reminders.
- Private tasks show 🔒 beside their title; the person's own *My work* and the pages it is
  about include them, for them alone.
- **Move to the team board**, on the task, makes it a normal task everyone sees — for good:
  a team task cannot be made private (someone may already have seen it).

**On the board, a task opens in a popup** (2026-10-03) — the same as its own page below,
with *Open as a page* for a link to keep or share; closed with ×, Escape or a click beside
it. *+ New task* opens the full form in a popup too, and so does **+ Add task** at the
foot of each Kanban column — the task then starts in that column — and at the top of the
List (into *To do*). With *My tasks* on, the new task is already yours to complete. Notifications and *My work*
still link to the task's own page.

**A task's own page** (laid out 2026-10-03): on the left, for a sourcing task, *Where to
source* first (§4.11), then the comments; on the right, its **details** — on a sourcing
task, **what the client asked**, read from the sales request so it is always the latest:
each line large ("20 × Single room") with its dates and nights beneath, then the budget,
the places as labels and the client's words; on another task, what to do — then who
completes it, who asked, deadline, priority, type and what it is about (an event, a property, a
client, a sales request, and — from 2026-11-19 — a contractor, §3.11); and under them its
**status as steps** — *Backlog → To do → In progress → Done*, passed ones ticked, each a
click away, with the next move as one button (*Move to To do*, *Start it*, *Mark done*;
*Reopen* once done). Below, its *Log* — every change, who made it
and when; only the latest shows, with *Show all* for the rest. It can be edited or deleted.

**Deleting a task** (2026-10-07): *Delete task* at the foot of its details, and on the board —
*Delete* on a Kanban card (it shows when the pointer is on the card) and at the end of each
row of the List. It always asks first; the task's comments go with it, and it cannot be
undone. Anyone can delete any task, as anyone can edit one; its files are deleted with it.

**My work** is at the top of *My profile*: the open tasks you complete, and the open tasks
you asked of others, each with a link to the board. **My work is worked on where it is**
(the owner, 2026-12-01): its tasks are grouped *In progress*, *To do*, then *Backlog*; each
row's status is changed from the row itself (*Done* takes it off the list), and a row is
dragged by its ⋮⋮ handle into order within its group. That order is the same as the status's
column on the task board — one order, not one per person — so moving a task up in My work
moves it up on the board too, with everyone else's tasks keeping their places.

**Tagging someone in the details** (the owner, 2026-11-18): the task's *Details* take
@mentions as comments do — typing @ offers the team — and whoever is tagged is told (in the
app, and by email for those who get mention emails, §2.9): when the task is added, or when a
change to the details first names them; someone also just given the task hears once, as
given it. The details show the tag as "@Name".

**Files on a task** (the owner, 2026-11-18). *New task* has **Files — optional** at the foot:
files attached or dropped there go up as soon as the task is added (if one fails, the task is
still added and opens, saying which to add again). A task's page has a **Files** box above its
comments: *Upload a file* — or drop one or several onto it — up to **100 MB** each, any kind.
Each is listed with its size, who put it there and when; clicking it opens it (a PDF or a
picture in the browser, anything else downloads); × removes it, after asking, and **deletes the
file**. Adding and removing are in the task's history. Deleting the task deletes its files.
The files are **real uploads**, not links: kept in the site's own **private file store**
(Vercel Blob, the project's *welodge-files* store, chosen by the owner over Drive links;
free to 1 GB, then charged by use). Uploaded straight from the browser to the store, and opened
only through the site by someone signed in — the store's own address does not open them. The
live site, staging and the team's computers share the one store, so a file put on a task on
staging is a real file too; the nightly copy of live onto staging copies the records, not the
files, which stay where they are.

**Links on a task** (the owner, 2026-11-25: "would also be super helpful to have space for a google
sheet or doc link"). The box is **Files and links**: under the files, *Paste a Google Sheet, Doc or
any link*, an optional name, **Add link** (a link typed without https:// gets it). Each is listed
with what it is, read from its address — 📊 *Google Sheet*, 📄 *Google Doc*, 📽️ *Google Slides*,
📝 *Google Form*, 📁 *Google Drive folder*, 📎 *Google Drive file*, else 🔗 its site — named so
when no name was given, who added it and when; clicking opens it in a new tab; × takes it off,
after asking. Adding and removing are in the task's history; deleting the task deletes its links.

**Documents on records** (the owner, 2026-11-23: "I want to set up Vercel Blob for file
storage"). The same store now holds the documents that used to be pasted as Google Drive links:
**a hotel's quotation** (§3.10), **a signed contract** — client or hotel, wherever it is asked
for: adding or editing a contract, *Add the signed PDF*, *✓ Client signed* on an offer, *✓ The
hotel signed* on an acquire task, a contract added from the stock sheet (§7.1) — **a payment's
invoice and proof of payment**, and **the file on an update** (§2.6). Each of those fields has
**📎 Upload file** (or drop the file on it), up to 100 MB, beside the box for a link: a pasted
link (Drive, Dropbox…) still works, and the links already there stay as they are. Once
uploaded, the field shows the file's name, which opens it for anyone signed in; × takes it off
the record (the file itself stays in the store). Claude (the connector) cannot upload a file;
it still takes a link.

Not built yet: each type's own workflow; tasks shown on the property, client and
sales-request pages they are about. Who is told what about tasks is §2.9.

### 2.9 Notifications — the bell, and email

**What people are told, about tasks** (the owner's choice, 2026-10-03). Nobody is told
about what they did themselves.

| When | Who is told |
| --- | --- |
| A task is given to someone — on adding it, or later | The people newly put on it |
| Someone is `@mentioned` in a task's comment | Each person mentioned |
| A task is commented on | Whoever asked for it and whoever completes it, apart from those mentioned (told above) |
| A task moves to another status | Whoever asked for it and whoever completes it |
| A task is due tomorrow | Whoever completes it — or, with nobody on it, whoever asked. Once |
| A task becomes overdue | The same people. Once |
| A client answers a rate card from its link (§4.11) | The request's account manager and whoever made the card — **emailed** since 2026-11-27 |
| A client sends their needs or their contracting details from their link (§4.11) | The request's account manager — **emailed** since 2026-11-27 |
| A hotel sends its own form — its details or the guest information (§3.9, §6.8) | Whoever looks after the property on the event — **emailed** since 2026-11-27 |
| Someone is `@mentioned` in an update or a reply (§2.6, 2026-11-17) | Each person mentioned — **emailed** |
| A team tag (`@LA`, §2.7) is written in any of the above | Each of its members, as if mentioned by name — **emailed** |
| Meeting feedback, a call summary or site inspection feedback is posted (§2.6, the owner 2026-12-07), or a site visit report (§3.12) | Every member of the **LA** team tag, apart from whoever wrote it — **emailed**. A plain note tells nobody; an edit tells nobody again |
| Someone replies to an update (§2.6) | Whoever wrote the update and whoever replied before, apart from those mentioned |
| A contract's payment is due, or a cancellation deadline comes — 1 month, 1 week and on the day unless changed on the contract (§7.1, 2026-11-20) | The contract's account manager — **emailed** |
| Friday 8:00, their own time — payments overdue on their contracts (§7.1, 2026-11-20) | Each account manager with any — **one email** |
| An option deadline or a client's deadline on the stock sheet is 1 month, 1 week or 1 day away (§4.6, 2026-12-04) | The deadline's owner — **emailed**. One email per property, room type, client and date, not per night |

**The bell** in the header shows how many are unread and the latest thirty, newest first;
opening one marks it read and goes to the task; *Mark all read* clears the count. **Read or unread without opening it** (the owner, 2026-11-27): an unread one has *Mark as read* in its corner, and the dot beside each marks it read — or, on one already read, unread again, to come back to it. It checks
for new ones every half minute.

**By email: only mentions** (the owner, 2026-11-17: "I don't want to overwhelm the team with
an email every time — when they're tagged or mentioned, yes") — **and, since 2026-11-20,
contract deadline reminders and the Friday overdue payments** to the account manager (§7.1) — **and, since 2026-12-04, the stock sheet's option and client deadlines** to their owner (§4.6) — **and, since 2026-11-24, a client's rooming list submitted** to whoever looks after the property (§6.9). **And, since 2026-11-27, whatever a client — or a hotel — does from their link** (the owner: "whenever a client does anything we should get notified"): needs sent, contracting details sent, a rate card answered, a rooming list submitted, a hotel's own form sent — each emailed at once to the people the bell tells. Being `@mentioned` — in a task
or its comments, an update or a reply — sends an email **at once**, linking to the page.
Everything else (a task given to you, comments, replies, status changes, deadlines) is in the bell — **and in the 8:00 morning email**. On *My profile* each person chooses
**Email me when I'm mentioned** (everyone, to start with) or **No email**.

**The morning email at 8:00 their own time** (the owner, 2026-11-17; changed 2026-12-07: "for
everyone at 8am their local time… not just the things they missed but also all the tasks that
were assigned to them, make it one email. New tasks should be at the top"). Each morning at 8:00
— in each person's own time zone, as their browser reports it (before their browser has said,
Swiss time) — **one email**, in three parts:
1. **New tasks for you** — given to them since the last email, new or handed over later, not done yet.
2. **Unread in your bell** since the last email (a deadline reminder already emailed is not repeated; a new task listed above is not listed twice), a comment's words set off under it.
3. **Your open tasks** — everything else they complete that is not done, soonest deadline first; **the first twelve**, then *N more on your board →* (2026-12-11).

**And, for Ami, Brandon, Megan and Volki only, the payments due within a week or overdue** (the
team, 2026-12-15: "include those items in the daily summary"; the owner, same day: "only show those
to Ami, Brandon, Megan, Volki"), after the new tasks: every payment not yet paid
whose date is within 7 days or past, across every event and whoever manages the contract — the
longest overdue first, each with *Overdue · since 3 Dec* (red), *Due today* (amber) or its date,
*We pay* or *Client pays us*, the event, and the amount; the first twelve, then *N more on
Finances › Payments →*. A fifth tile counts them (theirs only; everyone else keeps four). One of the
four with no tasks and nothing unread still gets the email on a day there are such payments. The Friday email of overdue payments to each
contract's account manager (§7.1) carries on as before.

**And, for Ami, Megan, Brandon and Alex, the stock sheet's critical items and warnings on every open
event** (the owner, 2026-12-16: "When we manage multiple events, we should be notified for critical
and warning items"; "Keep that for Ami, Megan, Brandon, Alex" — a tick on their accounts, set by
the migration, apart from the payments group), at the top of the email: what each event's stock sheet counts under *Look out for* at
**warning, urgent and critical** (§4.4; *watch* is left out), across every event that is not
closed. Nights of the same hotel, room type, client and state at the same level are one item, as
on the sheet: the hotel and room type and the client, a *Critical* (red; urgent too) or *Warning*
(amber) label, the event, the first night and check-out day, why in the sheet's own words (*Sold to
Paramount — exercise the option — The option deadline is in 2 days*), and how many rooms and
room-nights. Critical first; the first twelve, then *N more on the events' stock sheets →*. Each
opens that event's stock sheet. A tile, *Stock alerts*, counts them (beside the payments tile for those who get both), red when any is critical
or urgent; the subject says *N critical on the stock sheet* (or *N stock warnings*). One of them
with no tasks still gets the email on a day there are such items. It is worked out each morning from
the room-nights, like the sheet, so it says what the sheet says that day.

**How it looks** (2026-12-11, the owner: "It must be more visually appealing"): in We Lodge's look —
the logo, the day's date, a white card on a soft lilac ground with a purple band on top — *Good
morning, Brandon* and a line saying how many tasks are overdue; **four tiles**: new, unread,
overdue, open tasks, and payments due (the fifth, since 2026-12-15, for the four who see them, §7.1); each part with a coloured dot and its count; each task's name in navy with
**small coloured labels** — *Overdue · since 3 Dec* in red, *Due today* in amber, *Due 14 Dec* in
grey, *In progress* in violet, *High priority* in red, the event in navy — and who asked (or *Added
by Claude*) in small grey type; an **Open my tasks** button at the foot. **Every email the system sends has the same frame** (the
owner, same day: "They should all look similar please"): a mention, the overdue payments, the
sign-in link, *Welcome to We Lodge OS*, the guests' check-in and room-page emails (with *Open your
room's page* as the button), and the rooming list sent to a hotel — the sender's own words as
typed, their name at the foot. The logo is a picture from the live site; a mail program that blocks
pictures shows "We Lodge" in its place. A task that starts on a later day (§2.8) is left out until then. Nothing is sent when
every part is empty, and never twice in a day. A tick on *My profile*, *A daily email at
8:00*, turns it off (on for everyone — switched on again for the whole team 2026-12-09, after it had
been left off since 2026-11-17). **Each person chooses its hour** beside the tick, *Send it at*, in
their own time (2026-12-09, the owner: Ami's at 14:00 Tokyo time, as her 14:00 tasks email was); 8:00
unless they choose. The separate 14:00 tasks email of the same morning
(2026-12-07, for Ami) was folded into it the same day. The Friday email of overdue payments
(§7.1) moved to 8:00 with it.

**The scheduled run.** Every hour the system sends the morning emails due at that hour.
Once a day, at 06:00 UTC, it also writes the *due tomorrow* and *overdue* notifications into
the bell (before the summaries of that hour) and catches up the connected Gmail. Run twice, it
sends and writes nothing twice.

**Emails are sent through Resend**, from **notifications@os.welodge.net** (the domain
verified in Resend, 2026-10-21). **On the live site emails are on since 2026-11-17, for mentions only** (they were off from
going live on 2026-10-23 until then). Staging and a computer still email the test addresses below. **Off the live site — staging,
or a computer — only these are ever emailed** (the owner, 2026-10-13): brandon@, ami@,
till@ and volki@welodge.net, and britz.brandon@gmail.com, their subjects starting *[Test]*. Staging runs on a
copy of the live data, every real address included, so anyone else is skipped there (the
email goes to the server log). The live site is told apart by Vercel itself, not by a
setting someone could forget. Until Resend is set up (Till, `docs/todos.md`), nothing is
emailed and the bell works on its own.

### 2.10 Claude — the WeLodge OS connector (2026-11-10)

**Anyone in the team can connect Claude to WeLodge OS and have it work on the site for them**
— look things up, and make everyday changes in their name (the owner's choices, 2026-11-10:
for claude.ai and the Claude app; read and safe changes; the whole team). It is an MCP
server, the standard way Claude connects to an app, at **`https://os.welodge.net/api/mcp`**.

**Connecting** — *My profile → Claude* says how: in Claude, *Settings → Connectors → Add
custom connector*, the name *WeLodge OS* and that address; *Connect* sends you to WeLodge's
own sign-in (if not signed in) and then to a page — **"Allow Claude to work in WeLodge OS as
you?"** — saying what it can and cannot do. *Allow* connects it; *Cancel* does not. Nothing is
granted before Allow. (Standard OAuth 2.1 with PKCE and dynamic client registration — what
claude.ai expects of any connector; the site publishes where to sign in at
`/.well-known/oauth-authorization-server`.)

**An empty answer is said in words** — "None found." — since a list with nothing in it once
reached Claude as no reply at all, which it reported as a broken tool (contracts for an event
with none, 2026-11-26).

**Claude acts as you, under the site's own rules.** Each of its tools calls the same action
the site's pages call, as the person who connected it: it sees what they see, and anything
the site refuses — a request marked Contracted without a contract, say — it is refused too,
with the same reason. **Every change it makes is in the history as made by that person, "—
via Claude"**, so a change made through Claude is told from one made by hand.

**Where it came from** (the owner, 2026-12-17: "it shows my name when i add tasks from Claude… ideally
it could say which meeting the task came from"). A task Claude adds from a meeting, a call or an
email — and a link it puts on one — carries that meeting's name and day: the history line reads
"— via Claude, from “LA28 sales call, 15 Dec 2026”", the task says **Added by Claude — from LA28
sales call, 15 Dec 2026**, and the activity page shows it in place of the person's name (§2.15).

| Claude can look up | Claude can change |
| --- | --- |
| Events; the team; clients (search, and one in full with its requests) | Register a sales request, for an existing client or a new one |
| Sales requests (filtered by event, account manager, a word, follow-ups due), and one in full | A request's details, follow-up and next step, event, contact, and account manager (hand it over) |
| An event's properties board, and a property in full | A request's stage, and what it is waiting on (Mark as…) |
| An event's stock-sheet position (bought, option, sold, blocked, short, warnings) | Add a contact to a client, a property (its manager, sales, reservations, the landlord) or a provider (a chain's head office, a landlord) — the same person again (same email, else same name) has their details filled in, not added twice; nobody is removed (the owner, 2026-12-08) |
| Tasks on the board; a request's or client's emails | Post an update on a sales request, client or property; create a task, move it, comment on it; **change one or many at once** — title, details, deadline, start day, priority, who completes it, what it is about (the owner, 2026-12-07); put a link (a Google Sheet, Doc, any page) in the Links section of one task or many at once — on creating them, or after (the owner, 2026-11-26: the same sheet on 29 tasks) |
| Properties (search by name, city, address); a hotel's quotations for an event; an event's map points (venues, stations, airports, other) | Add a property (with room types and contacts), put it on an event's board, add a room type. **Rename, merge or remove a room type** (the owner, 2026-12-18): *update_room_type* renames it or changes its sleeps, beds, bedrooms, bathrooms, size or notes; *merge_room_types* folds one type into another at the same property when they are really the same — its rooms join the other's after its own (#1–#2 of *Dbl* become #4–#5 of a three-room *Double*), with everything on them (bought, option, sold, blocked, guests, inspections), and its quotations, offers, rate-card lines, photos and operations details move across; refused between rooms and parking, or where the two have different rates or contract statuses agreed for the same event (settled on the Contracting tab first); where both have the same, the kept type keeps whatever either had filled in; *remove_room_type* removes one added by mistake, only while nothing is on it — no room bought, on option, in negotiation, blocked, sold or requested, no quotation, offer or rate-card line — otherwise refused, saying what is on it. Claude shows what it will do and waits for a yes; room types are the one thing it can remove. A property Claude adds is **placed on the map from its address**, as the form does: the full address first, else only the town's centre, and Claude says which, so the pin can be dragged to the right place (2026-12-17: twenty-one properties added to Alpes 2030 by Claude had no position and showed on no map). Claude can also **put a property on the map or move it** — from coordinates, an address or its saved address — and **add a point to an event's map**: a venue, train station (with its lines), airport or other place, from coordinates or an address, on its kind's layer (§3.7); a name already on the map is refused |
| Contracts (by event, property, client, contractor or request), and one in full | Record a hotel's quotation; register a contract with its payments and cancellation deadlines; fill in or correct a contract, add a payment or a deadline |
| Providers (chains, landlords), and one with its contacts and properties; site visit reports on a property or provider, and one in full | Add a provider, set a property's provider; post a site visit report (§3.12) on the properties visited, or correct one |
| An event's contractors (§3.11), and one in full | Add a contractor to an event's Contractors tab — with contacts, contracting details and the properties it serves (a name already on the event is refused); fill it in or correct it (contacts are only added, never removed); record a property it serves; record its quote (a total, or line by line — vehicles, services); keep a link on it; post an update or create a task about it |
| An event's reports (§3.13), in full | Post a report on an event's Reports tab — title, day, area, who went, the report, its links — or correct one (files attached in the chat are added on the site) |
| Artifacts (§4.13), and one's page to change it | Save a page as an artifact, or a new page for one; turn its client link on or off |
| A client's rooming list at an event, with its issues and changes since the last version (§6.9) | Check a client's rooming list file against it, then update it and save it as the next version |

**From a PDF** (the owner, 2026-11-20: "I will upload a PDF and it should read it and add the
data onto OS" — for the whole team). In Claude, with the WeLodge OS connector on, the person
drops in a **hotel's quotation** (their proposal to us), a **signed contract** or a property's
fact sheet and says what it is. Claude reads it, finds the event, property, client or contract
it belongs to — searching first, so nothing is added twice — **lists what it will add and waits
for the person to confirm**, then adds it and gives the link. A figure or date the PDF does not
give is left out and said; terms that do not fit a field go in words into the terms or notes.
A quotation's room types are matched by name, and one the property lacks is added with the
quoted rooms; the property is put on the event's board if it is not yet. A contract's account
manager is the person, unless another is named — they get its deadline reminders (§7.1). The
PDF itself is not stored by Claude: paste its Google Drive link and Claude puts it on the
contract or quotation.

**Rooms and offers** (the owner, 2026-12-01: "MCP should be able to do this", on Claude
reporting it could neither block Moxie's apartments nor make a formal offer). Claude can now see
which room types an event has and how many are free for a stay (*room_availability*), **request or
block rooms** for a sales request's client until a date (*block_rooms* — the rooms picked as *Add
rooms* picks them, through the same rules, ledger and undo), and **make or change an offer**
(*offer_context*, *make_offer*, *change_offer* — rooms by period, parking and other charges,
payments, cancellation, inclusions, conditions, how long it holds), exactly as the offer popup
does: its rooms requested, not blocked — first come, first served (2026-12-18). Before either it shows the
person what it will do and waits for their yes, and never invents a rate, a date or a term.

**With the hotel** (the owner, 2026-12-10, on Ami's "Claude is telling me that it doesn't have
access to add to the inventory on the provider side"). Claude can now record rooms — and parking
spaces — **bought, on option or in negotiation** with the hotel (*supplier_rooms*): a room type,
how many, the stay, the price per night we pay (in the event's currency unless said), until when
an option holds, and the hotel's signed contract when there is one. The rooms are picked as the
site would: those the move is allowed on every night, the ones already sold or blocked for a
client first (so a short position is covered), then those on option. It runs as a **preview**
first — which rooms, how many client nights it covers — shown to the person, and only after their
yes for real, through the same rules, ledger and undo as the stock sheet. Asked for more rooms
than can be bought on every night, it refuses and says how many can. Deleting stays the site's.

**Selling rooms** (the owner, 2026-12-04: "we can sell rooms from the MCP, we might upload a
contract that has sold rooms and the system should be able to do that"). Claude can now see what
a sales request holds, by room type and state (*request_rooms*), and **sell rooms to its client**
(*sell_rooms*), exactly as the request's own buttons do: rooms the client has **blocked or
requested** of a room type are sold as *Sell* sells them (all of that room type in that state),
or **free rooms** are sold for a stay, picked as *Add rooms* picks them — a room not bought yet
can be sold, and shows short on the stock sheet (§5). Each sale can carry the **client contract**
it is sold under, the rate per night (or rates by period), the currency and the client's
reference; same rules, ledger and undo as on the site. With a **signed client contract** dropped
in, Claude registers the contract on the client's request (*create_contract*), checks what the
request already holds, and sells the contract's rooms under it — the held ones first, then free
ones — after showing the whole plan room type by room type and getting the person's yes. **Buying
rooms, releasing a block and cancelling a sale stay on the site**, as does moving the request to
*Contracted*.

**Rooming lists** (the owner, 2026-12-02: "can the MCP please upload and update rooming lists,
also identify issues and changes if it's a new version"). The person drops a client's rooming
list into Claude — their Excel, a CSV, a PDF, an email — and names the client. Claude reads it
stay by stay and **checks it against the client's list in OS** without changing anything
(*check_rooming_list*, the same check as *Read the client's Excel*, §6.9): what it would add,
what it would change and how (dates, room, sharing, arrival), what is already right, what cannot
be placed and why (not booked, outside the booking, no room left, too many for the room, no
name), who is on the list but not in the file, and problems in the file itself (the same person
twice on overlapping dates). It shows the person this and waits for their yes, then **updates
the list** (*update_rooming_list*) — each stay by the same rules as typing it in; guests missing
from the file are taken out only when the person says the file is the whole list — and **saves
it as the client's next version** (V2, V3…), so the account managers are told as on any saved
version, and says **what changed since the last version**. *get_rooming_list* shows a client's
list at any time with its issues: nights nobody is named for, extension requests, too many
guests for a room, the same guest in two rooms at once, missing passport or other details the
list asks for, and which version each property was last sent. Sending the list to the hotel
stays on the site.

**The call log through Claude** (the owner, 2026-12-11: "team will type in claude, i had this chat or
got this call"). Claude logs a call, chat or message about a problem — or a guest's additional
request — on Operations (§6.14): it finds the room and guests (*call_log_context*), adds the entry
(*log_call*, with when it came, who and how, and a status and note when already sorted), lists what
is open (*list_call_log*) and adds follow-ups to its history (*update_call_log*).

**It cannot** delete anything, buy or sell rooms, take or extend options, mark an agreement sent or
signed, or mark a request Contracted on registering its contract — those stay on the site, by
hand. Widening that is a decision for the owner, tool by tool.

**Keys.** Allowing gives Claude a key good for an hour, which it renews by itself with a second
key good for 60 days of disuse; each renewal replaces both, and the old ones stop working.
Only fingerprints of keys are kept, never the keys. **My profile → Claude** lists each live
connection — since when, last used — with **Disconnect**, which stops it at once. Someone who
leaves We Lodge and is removed from the team is disconnected with their account.

### 2.11 The guide — how the sales team works the system (2026-11-10)

**The sales team learns the system from a guide inside it**, so that many people can start
with few questions (the owner, 2026-11-10: "a wall of text won't work … it should be
searchable, if someone is stuck they can refer to it"). It is **Guide** in the team menu (the company name at the foot of the sidebar, with My profile, Team and Messages), for anyone signed in. `/guide` lists the guides to choose from — for now only
the **Sales guide**, at `/guide/sales` (the owner, 2026-11-10: the sales guide is the first
of several) — and *How this works* on the Sales requests page goes straight to it.

- **What it holds**: twelve sections in the order a request is worked — before your first
  request, the words we use, clients, registering a request, the request page, getting the
  details, rate cards, the offer, the agreement and signing, addenda, day to day, Claude —
  each with its point in one sentence, numbered steps, *Good to know* notes and screenshots of
  the real screens, which enlarge on a click. Above them, **Your first day** (three things to do on My profile
  once, ticked off — remembered in that browser only) and **the journey of a request**, stage
  by stage, each linking to its section.
- **It never mentions staging** (the owner, 2026-11-10): the team works on the live site
  only; staging is for testing changes to the system, not for the team to practise on.
- **Welcome to We Lodge OS** (the owner, 2026-11-19: "the team can start shifting over all
  of their work onto OS … monday.com should be view only, and all updates and reports need to
  be filled out on OS"), at `/guide/welcome` and first on the Guides page: one page for the
  whole team, for the owner to send as a link. It says what OS is; that **monday.com is view
  only from Friday 20 November 2026** and every update, report and task is made in OS — after
  **a full import from monday.com** (every client and contact, and all the LA28 work), so it
  should all be found in OS; the daily habit (the
  bell, my tasks, the Updates feed); how people are told (an email at once only when
  `@mentioned`, everything else in the bell and the 8:00 morning email, §2.9); where things
  live, menu by menu (contractors on each event's Contractors tab); team tags; five house rules;
  the onboarding call (no presenter named — it is for a large team); and that
  this is the first launch — notifications and more still being worked through — so problems
  and ideas go to the owner by chat message with a screenshot until a bug-reporting system
  exists. Who to ask: the owner.
- **I'm stuck**: the questions people ask most — the link that cannot be made, the request
  that will not move on, the offer that ran out — each answered in two sentences and pointing
  to its section.
- **Search** (or press /) looks through every section, step, note and answer as you type and
  shows the matches with the words marked.
- **The screenshots are of demo data** (a made-up client, *Swiss Ski Federation*, and a demo
  team), taken on a laptop, never of real clients.
- **The words are kept with the system** (`src/lib/guide.ts`): a change to how a request is
  worked changes the guide in the same change, as for this document. Who to tell when
  something in it is wrong: the owner.
- **The operations guide** (the owner, 2026-11-30: "the extensive guide for operations … can we
  have points we can jump to, or do you suggest one guide per section?"), at `/guide/operations`
  and on the Guides page. **One guide, not one per view** — the views are one flow, from the
  rooming lists to the check-out report, and one guide keeps one search and one *I'm stuck* — **with
  points to jump to**: the contents down the side on a laptop, **Jump to** at the top on a phone (it
  is read on site), quick links in the banner, and each section at its own address. **Each view of
  an event's Operations tab has *How this works*** opening its own section. Seventeen sections: the
  Operations tab, the words we use (where a room stands, how serious a defect is), the calendar,
  rooming lists at a glance, Pre-Inspections and planning, hotels without inspections, checklists,
  doing an inspection on a phone, suggesting an item, defects from found to fixed, reports,
  Apartment Guidelines, check-in, what the guests see (problems and the 24 hours), check-out, the
  check-out report, and room status on the stock sheet; **the life of a stay** above them (weeks
  before → the day before → arrival → stay → departure, each linking to its section), and fifteen
  *I'm stuck* answers. No screenshots yet: they are to be taken of demo data. Its words are in
  `src/lib/guide-operations.ts` and **change with §6.9–6.12 in the same change**.

### 2.12 Boards open on a click anywhere on the row (2026-11-27)

The owner: "it's much faster to just click on the row instead of getting the name exactly."
On the boards — clients and people, a event's properties, contracts, payments and cancellation
deadlines, rate cards, site visits, events and the other lists in the same table style — a
click **anywhere on a row** opens what its name opens: the page, or the popup where the name
opens one (a client's quick view, a rate card). Clicking the name still works. A click on
anything of the row's own — another link, a button, a tick box, a menu like the account
manager — does that instead; selecting text opens nothing; Cmd/Ctrl-click opens a link in a new
tab. The pointer shows the row can be clicked. The sales requests, tasks and contractors lists
already worked this way.

## 3. Phase 1 — Scouting

A scouting list is the long list of properties that *could* be contracted for an event.
It is research, not inventory: nothing here implies a commercial position.


### 2.13 Back goes where you came from (2026-11-30)

The owner: "can this be a standard across the site? If I'm on a page which leads me somewhere
else, I should be able to click the back button and go back to where I was." Every page's
**← back link**, top left above its title, now **names the page you came from and returns to it**
— *← LA28 Olympic Games · Rooming lists*, *← Tasks*, *← Hotel Carmel* — as it was, with its tab and
where it was scrolled. A page opened from a link, an email or a new tab, with nothing before it,
shows its usual link to where it belongs instead (a property to its event, a request to Sales
requests). The pages are remembered per browser tab, only while it is open; a page is named by
its title, with the view's name beside it where the title alone does not say (an event's tabs).
The *← Back* buttons on inspections and reports (§6.10) do the same.

### 2.14 Marketing (2026-12-07)

The owner: "a marketing section on the left side bar. Here we should be able to find our videos
& factsheets, we should also be able to create a factsheet from here … We will have different
factsheets for different clients. The same property but different pics maybe, or different
Getting Around." **Marketing** in the menu opens a panel, as Events, Sales and Finances do (the
owner, 2026-12-07: "can it rather have a panel like this with the 2 options"), with two pages:

- **Factsheets** — **one row per property**, the property's name in bold (the owner, 2026-12-07:
  "the property name as the bold, … a dropdown from here with the different clients, or the
  general"), last changed first. Beside it, **a dropdown of its factsheets** — *General* first, then
  each client's — picks which one the row is about: the event whose places it lists, whether its
  link is made, and *Copy link*, *Open*, *Edit*, *Switch the link off* and *Delete* (after a yes;
  its link stops working). A property with one factsheet shows which it is instead of a dropdown. A search box narrows it by property, client or name. **+ New factsheet** asks for the
  **property** (type to find it), the **client** it is for (none: a general one) and a **name**
  for the team (empty: *For <client>* or *General*); if the property has factsheets already, it
  can **start as a copy** of one of them. Then the editor opens.
- **Videos** — every video on a property's Media tab (uploaded or from Dropbox) and each
  property's YouTube video, newest first, with the property (a link to it), *Open* and
  *Copy link* (the owner, 2026-12-07). Uploaded ones play in the page. A search box narrows them by property or city.
  Videos are added and removed on the property's Media tab, not here.

### 2.15 Activity — who does what (2026-12-08)

The owner (2026-12-08): "an activity tracker, a way to see who does what. For management" —
"only show to Volki, Brandon and Ami". **Who sees it:** admins only — today exactly those
three. The page is *Team › Activity — who does what*; the button shows only to admins, and
anyone else opening the address gets "not found". Making someone an admin also shows them
this page (and taking it away hides it).

**What it counts** is what OS already records, nothing new: every line of the history
(§4.9 — properties, sales requests, clients, contracts, tasks, events, contractors, the
team) and every room-night change on the stock sheets (§4.7). Opening or reading a page is
not recorded and not counted; neither are chat messages or emails.

- **Today / 7 days / 30 days / 90 days** at the top.
- **Who did what** — one row per team member: changes made, in which areas (*Properties,
  Sales, Rooms, Tasks, Events, Team*), room-nights moved, how many were made through Claude,
  a small bar per day, and when they last changed anything at all. The busiest first; people
  with nothing in the days chosen still show, with 0. Clicking a person shows only theirs below.
- **Every change** — newest first, by day: the time, who, the area, what it was about (named
  and linked — the property, the client's request, the task…), what the history says, and
  ▸ details with the before → after. Filter by person, by area, or search a word. *Everyone in
  the team* leaves out what was done by no one in the team — a client answering a rate card,
  an import — which has its own choice, *Clients and OS*. *Show older* goes further back.
- **The time in the person's own time zone** (the owner, 2026-12-17: "show the activity as it was
  completed in the local timezone. Also show the timezone"): each change shows the clock where the
  person who made it is, with the place and the zone under it — *16:21 · Johannesburg · GMT+2*,
  *09:05 · Los Angeles · PST* — and the date too when that is not the same day as yours; hovering
  shows the time in your own zone. The zone is the one their browser last reported when they used
  OS (the same one their morning email goes by), so a change made while travelling shows in the
  zone they were last seen in. Someone with no zone known — a client, an import — shows in yours.
  The day headings and *last active* stay in your time.
- **Done through Claude** (the owner, 2026-12-17): the *who* is **Claude**, with the meeting, call or
  email it came from underneath when there was one (§2.10) — not the name of whoever was talking to
  Claude, which shows on hover; choosing that person still lists them, and *Through Claude* still
  counts them.
- **Private tasks** (§2.8) stay private: someone else's private task is neither listed nor
  counted.

**Everything done in OS is in it** (the owner, 2026-12-14: "I want this to be super accurate and
track everything we are doing in OS"). A check of every action in OS found some that wrote no
history line; each now does:

- **Inspections and defects** (§6.10), on the property: an inspection started or reopened,
  photos added or removed, a defect found, changed (how serious, before → after), removed, given
  a task, fixed or checked; at check-in and check-out, the key handed over or returned and the
  office's call on each check-out difference. The standard checklist chosen.
- **Guests' room links** made, or made fresh so the old ones stop working.
- **Photos** of a property: their order, the cover, a caption or room type changed.
- **The map**: a point added or changed (with what changed); **property groups** on the board
  added, renamed, recoloured, moved or removed, and a property put in another group.
- **Rate cards**: the client's link stopped; and the client liking or un-liking a property on it
  (under *Clients and OS*).
- **Tasks**: every comment and comment edit (its words, cut short), and a new task type.
- **Updates** (§2.6): a note, meeting feedback or report written, replied to or edited — on
  what it is about, or under *Team* for the team's own.
- **Agreements**: our framework agreement or the US hotels' agreement changed for everyone;
  and **what changed**, not only that it did — when a client's or a hotel's agreement is
  changed again, the details list the paragraphs *taken out* and *put in*.
- **The team**: someone changing their own profile (name, role, phones), or disconnecting Claude.
- **Invoices**: an invoice's PDF fetched again from AbaNinja (§7.2).

**Still not in it, on purpose:** opening or reading anything; each tap on an inspection's
checklist (the inspection's start, its defects and its end are); chat messages, read marks and
someone's own status; and looking things up (an address, a Google place) while filling a form.
**Work done outside OS** — an agreement amended in Word or DocuSign and emailed — is not seen
by OS at all: to have it in the history, change the wording in OS (or *Upload their redlines*)
and *Mark as sent*.

### 2.16 President's Briefing (2026-12-09)

**The whole company on one page, for the President** (the owner, 2026-12-09: "one section for
all legal and compliance, for our president to get an overview … all agreements, which status
they are in, all the client information and bookings for each client, our standings in terms of
sales vs acquisitions").

- **Who sees it:** only **Volki, Raphael and Brandon** — a mark on each of them, set when it was
  built. It is last in their menu (the owner, 2026-12-14) as *President's Briefing*; for anyone else it is not in the menu,
  and its address shows nothing. There is no screen yet to give it to someone else: that is a
  change to the system.
- **It changes nothing** — except the risk register on *Risks*, below. Every figure is worked out on opening, from the same room-nights,
  contracts, offers and payments the rest of the system shows (§5, §7) — *Refresh* reads them
  again, *Print* prints the open tab.
- **Overview** — the money across every event: contracted revenue, committed cost, the margin
  on sold rooms, what rooms **bought and not yet sold** (nor blocked) cost us — the idle cost of §7 (the owner, 2026-12-14, of rooms bought at Courtyard by Marriott and nobody on them: "what about Courtyard by Marriott?"); received from clients and still due; paid
  to suppliers and still to pay — **all in US dollars at the day's exchange rate** (the owner,
  2026-12-09: "should be all in USD, let's use the exchange rate of the day"; the rate's date is
  said above them; a currency with no rate that day is shown as it is, never guessed).
  Agreements signed and awaiting signature, clients contracted, how much needs attention. The
  sales pipeline — requests per stage and their value (the value set on the request; else, a deal registered straight from its signed contract, its contracts' totals — the owner, 2026-12-14: "why does SRG and ZDF show – at the value?"); a click on a stage lists its requests:
  client, event, value, owner, last change. The position per event, and the **money by event**
  in US dollars. An event with no rooms on the stock sheet shows dashes.
  Accepted services we sell (§4.15) count in the revenue, cost and margin, per event and per
  client, with no list of their own (the owner, 2026-12-10).
- **Agreements** — every **client agreement**, newest first, with its status: *Draft* (made,
  not sent), *Sent — awaiting signature*, *Offer expired, not signed* (its holding date passed),
  *Signed*, *Trusted — signed copy to come* (§4.11 trust guarantee), *Withdrawn*, and *Signed
  contract on file* for a client contract registered without an offer in the system (from a
  signed PDF). With the dates it was sent, holds until and was signed, its value, the link to
  the signed copy, and who owns it. Below, every **hotel, landlord and contractor agreement**:
  signed when, its value, the signed copy, and what is still missing (total, payment terms,
  cancellation terms, the signed PDF — §7.1).
- **Clients & bookings** — each client with a sales request: account manager, number of
  requests, what is **contracted**, what is **in the pipeline** (the value of requests not yet
  contracted or lost), **received** and **outstanding** from their contracts' payment terms, and
  whether the **company details** an agreement needs are there (company name, registered
  address, registration number, a signatory), and the **margin** — what the rooms sold under
  their contracts sold for, less what those rooms cost us, in US dollars at the day's rate (red
  when we lose money). A click opens their bookings: event, stage, value, contract and whether
  its signed copy is on file, the contract's margin, room-nights sold under that contract and
  blocked, owner.
  *Past first interest only* is on by default; a search finds a client, event or account manager.
- **Sales vs acquisitions** — per event: room-nights **bought**, **on option**, **sold**,
  **blocked**, **short** (a client's but not bought — rooms we owe), **long** (bought, not sold —
  rooms we carry) and how much of what we bought is sold; then the money per event in US
  dollars: revenue, cost, margin on sold rooms, margin still in the pipeline, bought and not yet sold, and still to buy for rooms sold — the cost at risk of §7 (§5, §7).
- **Needs attention** — overdue payments, either side; cancellation deadlines passed or in the
  next 60 days and not marked handled; hotel options and client blocks lapsed or lapsing within
  30 days; events with rooms sold but not bought; offers expired without a signature; trusted
  agreements whose signed copy is not back; contracts with something missing; clients in
  negotiation or contracted whose company details are incomplete. Each line opens the record to
  act on. The count shows on the tab.
- **Money in several currencies:** the business figures, the money by event and the margins are
  in US dollars at the day's rate; a client's contracted, pipeline, received and outstanding
  amounts stay in their contracts' own currencies.
- **Risks** (the president, 2026-12-17: "a risk analysis dashboard … mapping out all potential
  risks … COVID … a big hotel breaks their agreement … clients don't pay … natural disasters …
  if we lose a customer, or a whole hotel … if an event is cancelled what is the effect"). Four
  parts, top to bottom:
  - **Risk map** — every open risk on a 5×5 grid: how likely (1 rare … 5 almost certain) against
    how bad (1 minor … 5 severe). The score is the two multiplied: 1–4 low, 5–9 medium, 10–14
    high, 15–25 critical, with a count of each beside the map. *Before controls* shows the risk as
    it is; *after controls* uses the second pair of scores, what is left once the controls work
    (the same as before where that pair is not scored). Each risk has a number, kept on both
    maps; a click opens it.
  - **Risk register** — every risk, highest first: area (event, health & safety, suppliers,
    clients, money, legal & compliance, operations, reputation), both scores, owner and status
    (*Open*, *Watching*, *Closed*; a closed risk stays listed, greyed, and leaves the map). A
    click opens it in a popup to read in full and change: what could happen, the scores, the
    owner, the controls (what we do about it) and the legal side. **Twenty starting risks** come
    with the system, each with its controls and legal note: pandemic (COVID, Tokyo 2020), event
    cancelled, event postponed or moved (Tokyo 2020, Qatar 2022 moved to winter), a hotel not
    honouring its agreement, hotels pulling out or repricing over local costs (the 2025 Los
    Angeles hotel wage), a hotel going bankrupt or being sold, a client not paying, a client
    cancelling beyond what the hotel lets us cut, rooms bought and not sold, natural disasters
    (the January 2025 Los Angeles wildfires), new housing and short-let rules (Qatar's state
    accommodation agency; Santa Monica and Los Angeles short-let rules), terrorism and unrest,
    visas and travel, currency, paying hotels before clients pay us, too much with one hotel or
    client, a guest-data leak, payment fraud, a supplier's conduct, and key people. Their
    wording lives in the code; once changed, the board's own copy is kept and shown instead. *Take
    off the register* hides a starting risk (*Taken off the register* lists them, with *Put
    back*); *Add a risk* adds one of their own, which can be deleted. Who changed a risk last and
    when is kept on it. **Changes do not go into the team's activity**, as the rest of the
    system's do: the register is for those let into the briefing only.
  - Findings from reading our own agreements go in as **the board's own risks** in the register,
    not into the system's code: client and supplier terms stay in the database, where only those
    let into the briefing see them.
  - **The money if it happens**, in US dollars at the day's rate, from the same contracts,
    payments and room-nights as the rest of the briefing:
    - *If we lose a client* — each client with a contract or sold rooms, biggest first: their
      share of all sales (a quarter or more is marked), contracted, paid so far, still owed,
      what their rooms cost us, the margin we lose, and **our loss**: what their rooms cost us,
      less what we resell, less what they already paid (never below nothing). A slider sets how
      much of their rooms we manage to resell at cost — none, to begin with.
    - *If we lose a hotel* — each property with rooms bought, per event: whose guests are in it,
      room-nights sold of those bought, paid to them so far (an agreement covering several
      properties shared between them by what their rooms cost), the extra to rehouse the guests
      sold there, **our loss if rehoused** (what we paid them, taken as lost, plus that extra),
      and the client money at stake if we cannot rehouse (what those rooms sold for). A slider
      sets how much more rehousing costs than we paid — 50% to begin with, up to 300%.
    - *If an event is cancelled* — each event with contracts: committed to hotels (the
      agreements' totals, or the bought rooms' cost where that is more), paid out, contracted
      with clients, received, the next hotel cancellation date not yet handled, and two
      outcomes: **everyone keeps what's paid** (client money received less money paid out) and
      the worst, **hotels hold us, clients are let off** (we owe everything committed and give
      clients their money back). The best — force majeure working on both sides — loses only
      our own costs and is said in words.
  - **The legal side** — what Qatar 2022 and COVID taught about accommodation and event
    contracts, which law decides (Swiss, California, Brazilian, Qatari) and what it says, and the
    controls the board can ask for (back-to-back terms, pandemic and government-action wording,
    clients paying before we pay hotels, insurance, sanctions checks, guest data, local rules).
    Drawn from public sources on 17 Dec 2026 to discuss with our lawyers: not legal advice.

### 3.1 Property

**The same property twice is refused, as far as it can be told.** While a property is
scouted — on the scouting form — it is compared with every property
already in the system, and anything that looks like it is shown, with why: **a very
similar name** (the same distinctive words, so *Residence Inn Burbank Downtown* and
*Residence Inn by Marriott Los Angeles Burbank/Downtown* match, while words every chain
uses, like *Inn* or *Marriott*, are not enough on their own), **the same street address**,
or **within 150 m on the map**. Each can be opened, or added to the event instead in one
click — or it says it is on the event already. Saving it anyway takes ticking *It is a
different property*; without that the system refuses it, on the server too. An exactly
equal name is always refused.

**Scouting a property is the whole form, in tabs** (2026-11-17, from the team's feedback;
it replaces the quick screen of 2026-10-03). *Scout a new property* on an event opens it as a
**pop-up over the Properties tab**, so the list stays where it was; reached without an event,
it is a page of its own. Every field is there every time, but grouped into **tabs** rather than
one long page to scroll: *Property* (name, type, stars, address — searched on Google Maps where
that is switched on — city, country, the position on the map, website, phone, total rooms),
*Contacts* (second since 2026-12-01, the owner's request), *Room categories* (or *Unit types*),
*Amenities*, *Details*, *Services*, *Contracting* and *Notes*. A tab shows how many room categories, amenities or contacts it holds.
Anything typed is kept while clicking between tabs, and **saving works from any tab** — nothing
has to be visited first; *Next* steps through them in order for whoever wants to. If something
stops the save (no name, a name already in the library, a look-alike not yet confirmed as
different, a latitude without a longitude), the form opens the tab where the problem is and
marks it in red. *Save and add to [event]* saves and closes; *Save and scout another* saves and
empties the form for the next one, keeping the type; closing with something typed asks first.
Editing a property (*Edit* on its page) uses the same tabbed form. Most of these parts can
also be filled in later on the property's page, each editing in place (§3.9).

Common to every type:

| Field | Notes |
| --- | --- |
| `name` | |
| `type` | `HOTEL` \| `APARTMENT` \| `APARTHOTEL` |
| `address`, `city`, `country` | The address box searches **Google Maps** as it is typed — a hotel's name or an address. Picking a suggestion fills in the address, city, country and coordinates from Google, and the name, website and phone where they are still empty (the name only when Google calls the place somewhere to stay). Anything not found is typed or pasted and kept as written; *Find coordinates from address* still looks the coordinates up (OpenStreetMap). The search needs Google's *Places API (New)* allowed on the server's Google key; until it is, the box says so and works as a plain one |
| `latitude`, `longitude` | Optional. Present ⇒ pin on the map view. |
| `distanceToVenue` | Derived: straight-line distance to the event's **nearest venue** (§3.7), when both have coordinates. |
| `stars` | Hotels and aparthotels; optional. Not asked of a plain apartment. |
| `amenities` | Many-to-many against a controlled vocabulary (§3.4). |
| `contacts` | Name, role, email, phone. Zero or more. Typed in, or — with *+ Choose an existing contact* — picked from every contact already on a property or provider, searched by name, email or hotel, its provider's first; picking adds a copy the property can change (the team, 2026-12-15). |
| `notes` | Free text. |
| `scoutedBy`, `scoutedAt` | |

Note what is *not* here: **scouting status is not a property attribute**. The same hotel can
be shortlisted for one event and rejected for another, so status lives on the scouting entry
(§3.5), not on the property.

**A property's name is unique, globally** — not just within one event's scouting list.
Properties are shared across events (§3.5), so the same hotel scouted for two Games must be
the *same* record, added to both scouting lists, rather than two records that split its
contacts, amenities and history. `name` is compared case-insensitively with surrounding
whitespace trimmed — "Hotel Carmel", "hotel carmel" and " Hotel Carmel " all name one place —
so a rep cannot accidentally re-create a property that already exists under slightly
different capitalisation. The scouting form checks this as the name is typed and blocks
saving on a match; the same check runs again on the server, since the form's check alone
cannot be trusted.

**Deleting a property** is separate from removing a scouting entry (§3.5): it takes the
property out of the shared library for good, so it is refused while the property is still on
any event's scouting list, or carries booked inventory. Take it off every list first — the
property page states this rather than silently doing nothing.

**Map:** the list is the source of truth; the map is a *view* over whatever has
coordinates (§3.8). Import from Google My Maps (KML/CSV) is the expected ingestion path for the
first load. A property with no coordinates is valid and simply absent from the map.

**Google My Maps is imported, not connected.** Google offers no way for another system to
read a My Map as it changes, so there is no live link between the two. The existing map is
imported once; from then on We Lodge OS is where properties are kept, and the My Map is
retired rather than maintained alongside it. Two maps edited in parallel would drift, and
nobody could say which was right.

**Finding coordinates:** the scouting form can look an address up on OpenStreetMap rather
than making a rep hunt down latitude/longitude by hand. It is a convenience, not a source of
truth — a rep can always override what comes back, and a miss just means entering the
numbers manually, the same as today. Coordinates copied out of Google Maps (right-click a
spot, click the numbers) can be pasted in.

This lookup stays on OpenStreetMap even though the map itself moves to Google (§3.8).
Google's terms do not allow coordinates from its address lookup to be kept permanently. The
coordinates we store are our own record of where a place is, so they come from a source
that lets us keep them.

### 3.2 Hotel specifics

A hotel has one or more **room categories**:

| Field | Notes |
| --- | --- |
| `name` | "King Room", "Twin", "1 Bedroom" |
| `roomCount` | Total rooms in that category at the property |
| `capacity` | Standard occupancy (pax) |
| `bedConfiguration` | e.g. 1×King, 2×Twin — drives Operations checks (§6.4) |
| `indicativePriceMinCents`, `indicativePriceMaxCents` + `currency` | **No longer entered** (2026-10-06). It was a price *range* per night at scouting time; what was entered is kept, and still read where nothing better exists (see *Event rate* below, and §5.2), but the forms no longer ask for it |

`Property.totalRooms` = Σ `roomCount` across categories, and must be recorded even where
categories are not yet broken out.

### 3.3 Apartment specifics

An apartment is modelled as a category whose units are whole flats:

| Field | Notes |
| --- | --- |
| `bedrooms` | Required |
| `bathrooms` | Required; allow halves (`1.5`) |
| `unitCount` | How many identical units |
| `capacity` | Sleeps N |
| `indicativePriceMinCents`, `indicativePriceMaxCents` + `currency` | No longer entered, as §3.2 |

**Simplification:** an apartment unit behaves exactly like a hotel room slot — an
indivisible, sellable, occupiable thing. Bedrooms/bathrooms are attributes of the unit, not
sub-inventory. We never sell a bedroom inside an apartment separately. *(If we ever do,
this decision has to be revisited; it is the one place where the model would need a level.)*

**Aparthotel** is a third type for self-contained, apartment-style units that are still
star-rated and run like a hotel — the common real-world case of a serviced apartment
building with reception and housekeeping. Its categories use these same
bedrooms/bathrooms fields, not a hotel's `bedConfiguration`; the only thing it takes from
the hotel side is `stars` (§3.1).

**More types** (2026-11-11 and, from the team, 2026-11-17): motel, hostel, bed & breakfast,
guest house and resort / lodge behave as hotels; furnished apartment, unfurnished apartment,
individual home and student housing as apartments; extended stay as an aparthotel. The old
plain **Apartment** is kept only for apartments not yet sorted into furnished or unfurnished,
shown as *Apartment (to sort)*.

### 3.4 Amenities

A single controlled list shared by every property type (`WiFi`, `Breakfast included`,
`Parking`, `Air conditioning`, `Gym`, `Pool`, `Kitchen`, `Washing machine`, `Lift`,
`Accessible`, `Pets allowed`, `24h reception`, `Airport shuttle`, …). Free-text amenities
are rejected; the list is admin-editable so it stays a filter rather than a tag soup.

The list is not yet editable in the app — it is defined in `prisma/seed.ts` and loaded
into a database with `pnpm run db:seed:amenities`, which writes the vocabulary and nothing
else. A database without it cannot tag a property at all, so it is part of setting one up
rather than an optional extra.

### 3.5 The scouting list

A **scouting entry** puts one property on one event's list. It is the event-specific view of
a property that otherwise exists once, globally:

| Field | Notes |
| --- | --- |
| `event`, `property` | Unique together — a property appears at most once per event |
| `status` | The **group**, set by hand: `PROSPECT` · `CONTACTED` (*Reached out*) · `SHORTLISTED` · `CONTRACTED` · `REJECTED` (*Ruled out*) — §3.9 |
| `detail` | The **status** beneath the group, when it is something only a person knows: *Rate TBC*, *No availability*, *Official hotel*, *Under construction*. Empty means the board shows what the system works out — the quote statuses are only ever worked out (§3.9) |
| `notes` | Event-specific: what this hotel said about *this* event |
| `addedBy`, `createdAt` | |

Group meanings, which the interface states rather than assumes:

| Group | Meaning |
| --- | --- |
| **Contracted** | Rooms contracted, or about to be. A supplier contract or a contracted room type puts it here on its own. |
| **Shortlisted** | A serious candidate — worth taking to a client. |
| **Reached out** | We have reached out and are waiting to hear back. |
| **Prospect** | On the long list. Nobody has spoken to them yet. |
| **Ruled out** | Not for us on this event — kept so we do not scout it again. Left out of the stock sheet, rate cards and a request's room suggestions. |

**Contracted is a group the team can choose again** (the team, 2026-11-17: "how is a property
moved from pending rate to contracted?"). What the rooms themselves are contracted for still
lives per room category (below) — a hotel is routinely mid-contract on some categories and
not others — and one contracted category, or a supplier contract, keeps the property in
*Contracted* whatever its group says. *Organising committee* (2026-11-11) is no longer a group:
those properties became **Ruled out**, with **Official hotel** as their status.

**Per-category contract status.** A `CategoryContract` row records one room category's own
supplier-contract status on one event's list — blank, then *In negotiation* → *In
contracting* → *Contracted* — independent of its property's pursuit status and of every
other category at the same property. **A room category starts blank**: nothing started
with the hotel on it yet, shown as an empty choice and not mentioned in the property's
summary line (the owner's call, 2026-10-02 — it used to start as *In negotiation*). A
category with no row yet reads as blank: adding a property to a list never has to
pre-create one of these per category. Rows that had become *In negotiation* only because a
rate was saved, with no one ever choosing it, were set back to blank. The property's own screen
shows a rolled-up summary — one line per category, e.g. "ROH · 30 rooms · Contracted" —
rather than a single word for the whole property.

Removing an entry takes the property off that event's list only. The property stays in the
library for other events — which is the point of scouting once.

### 3.6 Scouting → inventory

**How the work runs** (as the owner described it, 2026-10-02). It can start from either
side, but usually: a place of interest is defined — the venue, or a point a client asked
for — and the hotels and apartments near it are researched and added to the event's
**Properties** list (§3.5), by hand or found automatically. They are contacted to see
whether they want to work with us, and those that do get a follow-up with more about We
Lodge. Then the information is gathered: the room categories, their availability and
details (bed configuration and the rest), the amenities, the payment and cancellation terms
for this request, the rates — for the event period and for pre and post periods, which can
each differ — what the rate includes, and any extra costs in words (cleaning fee, city
tax…). That builds up the database of properties; the quotations each hotel sends are
recorded against it (§3.10).

**There is no step that brings rooms into inventory.** Every room of every room category of
a property on the event's Properties list is on the Inventory tab's stock sheet from the
moment the category is there with its number of rooms — numbered #1 to that count, blank
until something is recorded on it. Rooms of a property marked *Rejected* are left off; a
category with no number of rooms has no rows. **Empty hotels are hidden by default** (2026-10-11): a hotel on the list whose rooms are
all empty in the dates shown, or with no room categories yet, is left off the sheet until
**Show empty** is on — its label counts the hotels and, in the hotels that do show, the
room types whose rooms are all empty, hidden too ("Show empty (4 hotels · 1 room type)";
Ami's feedback, 2026-10-25). Shown,
a hotel with no room categories says *No room categories yet — add them on its page*, and
one whose rooms are all empty lists them. The hotels with rooms on the sheet come first,
then those whose rooms are all empty, then those with no rooms yet, by name within each.
Whether a room category is marked
*Contracted* (§3.5) is information for the team; it no longer decides what can be put on
the sheet.

A room's night comes into being the first time something happens on it — bought, an option
taken, blocked, sold or requested — as part of that change, in one step, and its "What
changed" entry is the record. A blank cell and a night with nothing on it mean the same, so
nothing is ever added or removed on its own. (Until 2026-10-02 a category had first to be
marked *Contracted* and then **brought into inventory** for a range of rooms and dates, and
untouched nights could be **removed from inventory**; both steps are gone. Entries they
wrote stay in the ledger and can still be undone where nothing has happened since.)

**Empty rooms are hidden until asked for.** With up to a hundred properties on an event,
most of them never contracted, the stock sheet shows only the rooms with something on them
in the dates shown — a supplier or client side, or a client asking. *Show empty rooms (n)*
shows the rest, and *Hide empty rooms* hides them again. Choosing one property in the
property filter shows all of its rooms, empty or not, to work on it.

### 3.7 Places of interest

A **place of interest** is somewhere guests will need to get to: the venue, the airport
they fly into, the station their trains leave from. The point of recording them is to judge
properties by how well connected they are, and to tell a client the same thing (§5.5).

Places of interest **belong to one event**. The same airport used by two events in one city is
entered twice. That was a deliberate choice for simplicity: there is no shared library of
places the way there is for properties (§3.5), so each event keeps its own list.

**Where they are managed.** Places of interest are part of setting the event up, so they are
added, edited and removed in the **event's settings** (its Edit page), beside its name, dates
and city — not on the Properties tab, which only measures to them. Since 2026-10-11 they are
shown on the event's first tab, **Event details** (below), with *Change places of interest*
opening them **in a popup** — the Properties tab no longer carries a line about them. **As a
rule, changing or adding something opens in a popup over the page rather than another page**
(the owner's, 2026-10-11). They still
appear as pins on the Properties tab's map.

**Map layers** (2026-10-13), as in Google My Maps. An event's places sit in **layers** — the
sports venues, the nation houses, the universities — each with a name, a colour and a switch,
**Measure distances to these places — and let clients choose them as "close to"**. Only the
places on such layers are measured to (the Properties tab's distances, a sourcing task's
default places, a rate card's "from the nearest venue") and offered to a client under *close
to*; with none, every place is. **They are run on the map itself** (the owner's call,
2026-10-13), from its **Layers** panel (below) — not on the Event details tab: *+ New layer*;
on a layer's **⋯**, its name, colour and distance switch, *Remove* (the layer with its places,
after asking) and **+ Add a place** — a name, then its address searched or *Pick it on the
map* and a click on the spot, a red "＋ New place here" pin showing where it goes before it is
saved; and **Import from Google My Maps**: in My Maps, *Export
to KML/KMZ* with *Export as KML instead of KMZ* ticked (and *Keep data up to date with network
link KML* not), then upload it; each My Maps layer becomes one
of ours (or adds to ours of the same name), with its colour, each point a place with its
description as notes; lines and shapes are counted and left out, and a place whose name the
event already has is skipped. When places were first put into layers, each went into one of
its kind — *Venues* (measured to, as before), *Train stations*, *Airports*, *Other places*
(not measured until switched on). A place's form has its **Map layer**. **The map is there
on a new event too** (2026-11-05): with no properties yet, *Map* still shows the map and its
Layers panel — the venues and points come first, before any property — where it used to say
"Nothing on this list yet" and hide them; *List* still says so. A My Maps export of
places with an address but no position (a layer built from a spreadsheet) has those places
skipped: they need a position first.

**Points only on the map, or on the properties board** (the owner, 2026-11-24: "Sometimes we just
want things to be seen on the map without creating a property in the system… There should be an
option to add it to the sheet however"). *Import from Google My Maps* now takes **the map's link
pasted in** (the map shared so anyone with the link can view — Google gives its KML), or a KML file
as before. Every point comes in **on the map only**, in its My Maps layer — research hotels and
apartments too — and **nothing is added to the properties board**. A point with no position of
its own takes the one in its *WKT* column, or, with only an *Address*, is placed by it (through
OpenStreetMap, about a second each, at most 120 at a time); one with neither is left out and
counted. A point named as a property already on the event's board (*5\* Hotel Carmel* is Hotel
Carmel — stars in front are ignored) is left out, as the property has its pin. Its address is kept,
and its description — without the empty *Name:* lines a spreadsheet layer leaves — becomes its
notes. **A point's panel** shows its layer, address and notes, and **＋ Add to properties board**:
its name (the stars in front read off into its stars), Hotel / Apartments / Aparthotel (apartments
guessed from the layer or notes) and stars, then *Add* — the property is made on the event's board
with a hotel contact task, as *＋ Add to the map* makes one, its notes saying which layer it came
from and what the point said; the point leaves its layer, the property now having its own pin.
**＋ Add to the map** asks the same question in words: **Add to properties board** or **Only show
on the map**.

**Nothing twice** (the owner, 2026-11-24: "does it compare what is already there to avoid
duplicating?"). Before an import, every point is checked against **the points already on the
event's map**, **the properties on its board** and **every property in our library** — the same
when the names are the same (stars in front, capitals and punctuation aside: *Hotel Amarano
Burbank Hollywood* is *Hotel Amarano Burbank-Hollywood*), when one name's main words — three at
least, so a town alone ("Long Beach") is not enough — are all in the other's within 5 km (*similar
name*: *Courtyard Culver City* in *Courtyard by Marriott Culver City Los Angeles*), or when it
stands on the same spot: a property within 40 m, 75 m sharing a main word, 300 m sharing two;
another point within 40 m sharing a main word. A name match anywhere wins over a near one. **Words
found in many of the names around** — in three or more of the map's points, our properties and the
import's own — are left out of the main words (a town, *Santa Monica*, *Pasadena*; a chain), so two
places alike only by their town are not taken as one (from the first live import, 2026-11-24:
*Avalon Santa Monica on Main* had matched *Bayside Hotel Santa Monica*); with them left out, two
main words in common are enough for a similar name. **A name used again in one layer for another
spot** — Moxie's *4 Bed, 4 Bath, Unfurnished* listings — is numbered on reading (*… · 2*), so each
is kept, as two points of one name cannot be. The
import shows *12 look like what we have — 10 ticked to leave out*, and *See them* lists each:
the point and its layer → what it matched, where (on the map and its layer, a property on the
board, or in our properties but not on this board) and how (same name, similar name, so many
metres away). Points matching the map or the board are ticked to leave out; ones matching a
property not on this board come in as points — untick or tick any. Points placed by their address
during the import are then compared with the board by their spot too. **On a point's panel**, *＋
Add to properties board* first looks for the property it may be: *This looks like The Tangerine,
already in our properties (same name)* with **Put The Tangerine on the board** — that property
added to the event's board with a hotel contact task, the point removed — or, when it is on the
board already, **Remove this point**; *It is a different one* goes on to make a new property.

**Moving a property on the map** (the owner, 2026-12-17: "I should be able to click and drag a
property to move it on the map"). A property's panel on the map has **✥ Move on the map**: its
pin can then be dragged, or a click on the map puts it there, as often as needed; **Save
position** keeps it and *Cancel* puts it back. It is the property's own position, so it moves on
every event's map and in every distance measured from it; the address stays as written. On the
property's own page the location's pin can be dragged too, as before.

**Venues and other places move the same way** (the owner, 2026-12-17: "allow us to move venues,
just like we do with properties"). A venue's, station's, airport's or any map point's panel has
**✥ Move on the map** too, and its right-click menu *Show details* and *✥ Move on the map*: drag
or click, then **Save position**. A place belongs to its event, so it moves on that event's map;
every property's distance and travel time to it follow. The event's history says it was moved.

**A link straight to the map** (the owner, 2026-12-17: the team keeps a bookmark straight to
its Google map, "could we do something similar"). Every event's map has its own address,
**os.welodge.net/events/…/map**, which opens the event's Properties tab already on *Map*. On the
map, **🔗 Copy link to this map** copies it, to save as a bookmark or send to the team; the
browser's own address also changes to the map's while it is open, so bookmarking the page works
too. Signed out, the link goes through signing in and then to the map.

**The map stays where it is put** (the owner, 2026-12-17: "every so often the map zooms you
out, it's quite annoying"). It frames every point when it opens, and again only when what is
being looked at changes — searching around a place, places found nearby, an address searched.
The board refreshing, a filter changed or a pin moved no longer zooms it back out.

**Right-click on the map** (the owner, 2026-12-17). On a property's pin (and, the same day, on a venue or other place, without *Open the property*) it opens a menu: *Show
details* (its panel), **✥ Move on the map** (as above, straight into moving it) and *Open the
property →*. Anywhere else on an event's map it offers **＋ Add to the map here** — the add form
opened with its pin already on that spot. A click elsewhere or Escape closes the menu.

**Moving points between layers** (the owner, 2026-11-24: "I need to move things between
layers"). On a point's panel, **Layer** is a dropdown of the map's layers — choosing another moves
it there at once — with *+ A new layer…* to name one and move it into it. Several at once: a
layer's **⋯ › Move points…** lists its points with ticks, a box to find them by part of a name
(*ESA Suites*), *All found* to tick every one shown, and **To** another layer or *+ A new layer…*;
*Move 8 points*. A new layer gets the next colour; the move is in the event's history.

**A layer under Hotels or Apartments** (the owner, 2026-11-25: "please merge hotels (research)
with Hotels and same for apartments"). A layer's ⋯ has **Show under**: *a layer of its own*,
*Hotels* or *Apartments*. One shown under Hotels is **part of our Hotels line** — one item (the owner, 2026-11-25: "just
make it one item"), its count the board's and the layer's together (pointing at it says how
many of each), its ⋯ opening that layer to change or take out from under — and is ticked on and
off with it; the same for Apartments. The panel lists **Contracted, Hotels and Apartments first**, then the map's layers and Google public transport (the owner, 2026-11-25).

**Resorts** (the owner, 2026-12-17, for Alpes 2030: "add a property type called Resorts"). The
type once called *Resort / lodge* is now **Resort**. On the map resorts are **a layer of their
own**, *Resorts* (🏔️), between Hotels and Apartments, ticked on and off like them; it is listed
only on a map that has resorts. A contracted resort is under *Contracted*, like every
contracted property. Elsewhere a resort still counts as a hotel (rooms, not apartments' units).

**Research hotels by their stars** (the owner, 2026-11-25: "categorise them, 2* 3* etc. and then
remove the star rating in the beginning of the name"). A point keeps a hotel's **stars**: read off
"3\* …" in front of its name on import, the name kept without them; the points already on the map
were done so on going live (two whose plain name another point already had keep the stars in
their name, which the map does not show). A point with stars is drawn in **its stars' colour, as
our hotels are** — five black, four blue, three green, two or fewer yellow — named "3★ Hotel
Carmel" on pointing at it, its panel *3★ hotel · on the map only*; *Add to properties board*
starts with its stars, and a property taken off the board and kept as a point keeps its stars. Its points stay points, map-only, not properties; each can still be put on the board
from its pin. LA28's *Hotels (research)* and *Apartments (research)* were set so on going live.

**The map is taller** (the owner, 2026-11-25): most of the screen's height (78%), never less than
before; the Layers panel and a pin's panel grow with it.

**Removing from the map** (the owner, 2026-11-24: "we should also be able to remove properties").
A point's panel has **Remove from the map** (after asking); a layer's **⋯ › Move or remove points…**
has **Remove ticked from the map** for several at once. A **property's** panel on the event's map
has **Take off this event's board…**: **Take off, keep it on the map** as a point on a layer chosen
(a layer named for accommodation or hotels offered first; the point named with its stars in front,
its notes saying it was on the board), or **Take off the board and the map**. Either way the
property stays in our properties for other events, and its tasks and anything booked stay as they
are — as *Remove* on the list. Every removal is in the history.

**Searching the map** (the owner, 2026-11-23). Beside *＋ Add to the map* at the top of the map
is a search box: **an address or a property on the map**. What is typed is matched first against
**our own** — the event's properties and the places on its layers, listed *On our map* — then
against Google Maps. Picking one of ours takes the map to it and opens its panel (its layer is
ticked on if it was off); picking an address takes the map there and pins it ("📍 Crypto.com
Arena *＋ Add here*") — a click on that pin starts adding something there, the address kept.

**Adding anything from the map** (2026-10-13): **＋ Add to the map** at the top of the map, then
a click on the spot, a **search for its address or name** (the pin goes to what is picked), or
**📍 Use where I am** from a phone in front of it; a red "＋ New here" pin shows the spot. An
address already picked in the research bar's *Find hotels not on our list near* is taken as the spot at once, with
no second click; picking another there moves the pin (the owner, 2026-11-23). While adding,
**clicking anywhere else on the map moves the pin** — a wrong spot is fixed by clicking again —
and searching another address in the panel moves it too. A clicked spot has its address looked
up; a searched one keeps the address picked. Beside the map, it is **a property** or **a
place**. **A place** — a nation house, a fan zone, a meeting point, a metro station — has a
name, the layer it goes on (or *+ A new layer…* named there and then), its address and a note,
and *Add to the map* puts it there. (Metro stations fetched from Google or OpenStreetMap were
tried and dropped the same day — added by hand instead.) **A property**, for what is seen on
the ground — under development, not on Google — has its name (a working one will do),
Hotel / Apartments / Aparthotel, stars for a hotel, *Under development*, the address — looked
up from the spot, to change if need be — and a note. **Add to properties board** does what
adding a found place does: the property, on the event's board, with a hotel contact task;
its notes say it was spotted on the ground and added from the map, with what was noted.

On the **Properties tab's map**, the **Layers** panel ticks each layer on or off (measured
ones starred), with **Our
properties** and **Google public transport** (every metro, rail and bus line with its
stations — off to start), and *Show all* / *Hide all* — there in full screen too (the map's
own full-screen button, top right, takes the panel with it); the choice is remembered per event in
the browser. **Each layer opens to its points** (the owner, 2026-12-01, as on Google My Maps):
the ▸ before it lists every point in it by name — our properties under Contracted, Hotels and
Apartments, with any layer shown under those — with a box to find one in a long list; a click on
a name takes the map there and opens its panel, ticking its layer on if it was off. **Places show as small round icons in their layer's colour** (2026-10-13; names on
the map overwhelmed it) — the name appears on pointing at one, its details on clicking. The
icon is the place's **sport**, read from its name or notes, the first sport mentioned (a squash
centre a racket 🎾, Dodger Stadium ⚾, the Coliseum's ceremonies 🎆); with none, its kind
(📺 IBC or broadcast, ✈️ airport, 🚉 station, 🏘️ village, 🎓 university, 🏠 nation house,
🏟️ stadium or arena). Venues are **deep red** to start. **Our properties** show as small rounded
squares (2026-10-13): a 🛏️ bed for a hotel or aparthotel, coloured by its stars — five black,
four blue, three green, two or fewer yellow, grey when the stars are not known — and a 🏠 house
in purple for an apartment; name and stars on pointing, the panel on clicking (its status
there, no longer in its colour). **The properties are three layers** (the owner, 2026-11-19; split 2026-11-23): **Contracted** — the
properties contracted on the event, hotels and apartments together, their squares edged in
green — then **Hotels** and **Apartments**, every other property on the list by its kind
(aparthotels and extended-stay count as hotels, as on their pins);
each ticked on or off, with its count. All follow the list's search and filters, as the map
always has.

| Field | Notes |
| --- | --- |
| `event` | The event this place matters to. |
| `name` | "Stade de France", "Paris CDG", "Gare de Lyon". |
| `category` | `VENUE` \| `TRAIN_STATION` \| `AIRPORT` \| `OTHER` |
| `lines` | Train stations only: the lines serving it, as free text ("RER A, RER D, M1, M14"). |
| `address` | Optional. |
| `latitude`, `longitude` | **Required.** A place of interest that cannot be located is of no use. |
| `notes` | Free text. |

**An event can have several venues.** This replaces the single venue an event used to carry.
Multi-venue events such as a Games or a tour are the norm rather than the exception. Any
existing event venue becomes a place of interest of category `VENUE`, with nothing lost, and
the event itself no longer holds a venue of its own — it is one entry in this list like any
other.

**The IBC is a venue**, named "IBC", not a kind of place of its own. It had its own kind at
first; the business put it right — the IBC is the name of a place, like the stadium's — and
any place recorded that way became a venue, name and position unchanged. As a venue it
counts for "distance to the nearest venue". Other one-off places — a training site, a
hospitality venue, an office — are `OTHER`.

**Distance to venue** on the scouting list (§3.1) is measured to the *nearest* venue, and
says which one it is. It is a straight line, worked out on the spot from coordinates and
free to calculate. It is meant for sorting a long list quickly, not for telling a client how
long a journey takes. Real travel times are in §3.8.

### 3.8 The map and travel times

**The map is Google Maps.** It shows every property on the event's scouting list that has
coordinates, coloured by scouting status as before, together with the event's places of
interest, each marked by its category. The list is still the source of truth (§3.1); the
map only displays it.

The reason for moving from OpenStreetMap to Google is **travel times by public transport**.
Google is the only provider with timetables for every city we work in. Its terms require its
travel times to be shown on a Google map, so the map had to move with them.

**Travel times** from a property to a place of interest are given for three ways of
getting there:

| Mode | What it means |
| --- | --- |
| **Bike** | Google's cycling route. |
| **Car** | Google's driving route, **without live traffic**: a typical journey, not a rush-hour one. |
| **Public transport** | Google's public transport route: trains, metro, trams, buses and the walking between them. |

**Bike can be switched off per event** (the owner, 2026-12-17: "remove by Bike on the Alpes 2030
map"): *Travel times by bike on the map*, on the event's Edit, ticked unless said otherwise.
Unticked, the property panels show only car and public transport, and Google is not asked for
the cycling routes. **Alpes 2030 has it off**; every other event keeps it.

**To which places** (the team, 2026-12-15: "this list is simply too long" — every point of an
imported map was listed, and Google answered none of them): the places distances are measured
to (§3.7) — those on a layer marked measured, or venues on no layer — plus airports and
stations on no layer, **the nearest 10 by straight line**, listed by drive time, closest first.
A line under them says how many other places are on the map.

Rules, each deliberate:

- **Travel times are never stored.** They are fetched from Google when someone looks and
  shown right away, as "nothing derived is stored" requires. It is also what Google's terms
  require, since they forbid keeping its travel times. They therefore never go stale, but
  each look costs a small amount (see `docs/todos.md`).
- **They are fetched one property at a time**, when that property is opened, not for every
  property on the map at once. Opening one hotel costs a handful of lookups; showing a whole
  shortlist against every place of interest at once would cost hundreds, most of them never
  read.
- **"Typical, no set time."** No rep chooses a departure time. Driving and cycling have no
  timetable, so no time is needed. Public transport does: Google always calculates it for a
  specific departure, and asked for "now" at 11 pm it answers with a night timetable. The
  system therefore always asks for **the next weekday at 10:00, local time** — an ordinary
  daytime journey. It cannot ask for the event dates themselves: transport operators only
  publish timetables a few weeks ahead, and events are usually months away.
- **Google can have no answer.** Some cities have no public transport data, and some pairs
  have no cycling route. The time is then shown as *not available*, never as zero and never
  as a guess.

**Opening a pin opens a panel beside the map**, rather than a bubble on top of it. For a
property it carries what a rep is asked on the phone: what it is, its star rating and
scouting status, **how many rooms are still available** — the conservative figure of §5.3,
per room category, over the window we hold it for — and the travel times above. A property
we have not contracted says so ("not contracted yet — nothing held") rather than reporting
zero, because "we have none left" and "we have not secured any" are different answers. For
a place of interest the panel is just the place: what kind it is, and a station's lines.
**Every pin's panel gives its address** under its name (the owner, 2026-12-01): its own address
where one is recorded, else the street address at its point on the map, looked up and marked
"from the map" — places imported from Google My Maps often come without one. A click on the
address opens that spot in Google Maps.

**Departure time, honestly.** Google needs a time zone to know when "10:00 on a weekday"
is, and we hold none for a property — only its coordinates. Rather than buy that from
another Google service, the offset is estimated from longitude, 15° to the hour. That is
wrong by an hour or so wherever political time zones disagree with the sun, which does not
matter for "mid-morning", and is far better than treating every property as if it sat in
Greenwich — which would ask Los Angeles for a 3am timetable.

**How the map itself looks is not in the code.** Google ignores styling passed by the page
when a map ID is set; the map's own appearance — whether motorway shields, business pins
and the like are drawn at all — is set in the Google Cloud console against that map ID.
Decluttering the map so our own pins stand out is a change made there, not here.

### 3.9 The accommodation overview — the Properties tab

> **Built.** This section is the agreed structure for replacing the team's Monday.com
> "Accommodation Overview" board with the event's Properties tab, and all of it now exists
> — groups, providers, property details and contracting details, per-event terms, the side
> panel, room category rates and taxes, and the Google lookups. The Monday import is still
> to be decided (§12).

**Parking spaces** (Ami, 2026-12-10: "How should we add parking to quotation, inventory or
contract? We don't necessarily link to rooms … but definitely we need it in the RL or in the
contract"). A room type is either **rooms** or **parking spaces** (*What it is* on the room type,
the property's page; Claude's *add_room_type* takes `kind: PARKING`). Room types already named
*parking* became parking spaces when this was built. Parking is quoted, bought and sold exactly as
rooms are — on a hotel's quotation (*3 spaces × 40 nights*, *space-nights*), on the stock sheet
(selected, bought, blocked and sold like rooms), and by Claude — so the sheet shows how many
spaces we bought and how many are sold to whom. But a parking space is **never a room**: on the
sheet it is said in spaces (*5 parking spaces*, *1 space available*), it comes after the hotel's
room types, and it is left out of the hotel's *rooms available* and *Select all rooms*; it is not
on any rooming list, the Operations overview or inspections, and nobody is named in it. Money
and the Position tab count it like any room type: it is bought and sold for real, on its own line.
Parking sold to a client is tied to no room — the guests are often known only later; the
rooming list checks it against the cars (§6.9). Parking offered on an offer is still its own
charge line (§4.11), outside the stock; selling it from the parking stock is done on the sheet.
**Meeting rooms** the same (Ami, 2026-12-11: "keep meeting room or parking info separately … as
we don't need the guest info for those"): *What it is* has a third choice, **Meeting room / event
space** (`MEETING_ROOM`; room types named *meeting room* became one when this was built). It is
quoted, bought and sold like rooms and never counted as rooms; on the rooming lists it is a line
under the property or client — *Meeting room, no guests to name: Leme, 18 Jun – 15 Jul 2027 (27
days)* — never a room to name, nor on the Operations overview or inspections.

**Room categories on the tab.** Opening a property's row shows its room categories as a
table: the name, then its # of units, contract status and rooms still available, then
Monday's other columns. **Edit** on a row opens a full-width row of labelled fields beneath it — not boxes
squeezed into the table's columns, where an amount or its currency could be cut off — for
the whole room category, in two parts. First the category itself, which is the property's
and the same on every event: name, # of units, size, bed configuration (bedrooms and
bathrooms for an apartment) and notes. Then this event's terms: the **buying rate** — what
we pay the hotel per night, as contracted — with its currency, what the rate includes
(cleaning among it, with how often), TOT, other applicable tax and applicable period. A TOT
that is not a percentage, a rate or unit count that is not a number, or fewer units than
the inventory already numbered, is refused with the reason, and then nothing is saved.
Adding or removing a room category is done on the property.

Below a property's room categories, **View history** opens the record of changes to this
property on this event — status, terms, rates — and **Hide history** closes it; it is not
shown open, since it only ever grows.

**Fill from room categories.** In the side panel, this button drafts *Applicable period* and
*Rates include* from the room categories — one line per category ("King Room: 10 Jul – 31
Jul 2028"), or a single line when every category says the same — and asks before
replacing anything already written. The rep edits the draft and saves it.

**Getting around.** The side panel lists the travel times to the event's places of interest
by bike, car and public transport (§3.8), then **Nearby**: the three closest restaurants and
the closest convenience store within 5 km, closest first, each with its drive time. Nothing
is stored. Without a Google key, or with one that does not have Google's Places service
switched on, the panel says which, instead of showing nothing.

**Editing a property where it stands.** On the property's own page, every card — *Where it
is*, *Contacts* (right beneath it), *Amenities*, *More about the property*, *Contracting
details* — has an
**Edit** button in its corner that turns it into a small form of just that card's fields,
saved on their own; the full Edit page still changes everything at once. *Room categories*
has **Add room category** and an Edit on each row, for the name, rooms, sleeps, beds (or
bedrooms and bathrooms), size and notes, and Remove — no price: its rate is the event rate, read from the quotations
(§3.9). The rules are the
full form's: a room category with inventory booked against it cannot be removed, and its
room count cannot drop below the highest room number already in use; a number that is not a
number is refused with the reason.

**Checking a location on a map.** Wherever coordinates are entered — a place of interest,
a property's form, the *Where it is* card — a small Google map shows a pin on them as soon
as both are there, following as they are typed or looked up from the address, so a wrong
spot is plain before it is saved. Dragging the pin corrects the coordinates.

**The video on the Properties tab.** A property's video is sent to clients often, so the
row shows **Video ↗** under the name, with *copy link* to put the link on the clipboard to
paste into an email (a column of its own until 2026-11-17).

**Opening a property.** On the Properties tab, a property's name opens its full page, and
the page's back link returns to this event's tab. Beside the name, **Quick view** opens a
side panel instead, without leaving the tab, **in sections** (the team, 2026-11-17):
- **Room breakdown** (first) — each room type with its rooms, sleeps, beds (or bedrooms and
  bathrooms), size, where its contract stands on this event, the buying rate agreed, and the
  **lowest rate quoted** for it in any quotation not declined (*Not quoted* otherwise); above,
  the rooms across the types and the property's own total when it differs.
- **Quotations** — every quotation received for this event, each showing **who it was for**
  (*For [client]*, or *General enquiry*), received and valid-until dates, and its lines by
  **period, room type, rooms** and rate per night — what matters most when several quotes are
  held at once (different dates, room counts, room types, a buyout). The total, room-nights,
  payment and cancellation terms, what the rates include, taxes and notes open on **Terms,
  taxes and total**. Editing, accepting and declining stay on the property's page, a link away.
- **Agreed terms** — the terms agreed for this event, editable and saved on this event only.
- **Contracting & contacts** — the contracting details that apply (the property's own, or its
  provider's, said so), its contacts and its provider's.
- **About** — getting around, and the rest of what is known about it, with a link to edit
  the property or open its full page.

On the property's own Quotations tab, each quotation's one-line summary now also names its room
types and says *General enquiry* when it was not for a client. Editing the property from the
panel brings the rep back to the event's Properties tab when they save, not to the
property's own page; and a link says "Opening…" the moment it is clicked, so a page that
takes a moment to load never looks as though the click did nothing. The row itself shows the
provider under the name, the area above the town — without the country, since an event is
always in one country — and the type with its stars (§3.9, *The columns*).

**What it replaces.** On Monday each event is a board: properties sorted into colour-coded
groups, each property a row with some fifty columns — much of it what contracting a hotel
needs — and each property opening into its room categories, with their own rates, taxes and
counts. The Properties tab becomes that board, but built on what the system already knows,
so a hotel's details are entered once and reused on every event, and the stock sheet
(§5.4), the map (§3.8) and availability (§5.3) read the same facts.

#### Groups and statuses — where each property stands (2026-11-17)

The team, 2026-11-17: the group headings and the status column used different words — a
property in *Pending quote* read "Reached out", properties in *Contracted* read "Shortlisted".
So the board now has **one set of words for the groups, set by hand**, and a **status beneath
them for the detail**. (Before, the groups were worked out on their own from tasks, quotes and
contracts — the *stages* of 2026-10-11 — and the status was a separate list.)

**The groups**, top to bottom: **Contracted · Shortlisted · Reached out · Prospect · Ruled out**
(§3.5). Each shows how many properties it holds and what it means; *Ruled out* is folded by
default, and an empty group still shows, to drop properties into.

**Moving between groups**: **drag** a row onto another group, or **tick** several (or a whole
group with the box in its heading) and choose **Move to** a group in the bar that appears.
Each move is in the property's history. Two things still move a property on their own:
emailing a hotel's request from its contact task puts a *Prospect* into **Reached out** (§4.11),
and a **supplier contract or a contracted room type** shows it in **Contracted** — such a
property cannot be dragged out, and the board says why.

**The status** — the *Status* column — shows what the system works out, marked **auto**. The
**quote statuses are always worked out, never chosen** (the owner, 2026-11-17: "this status
must be automatically done"):

| Status (auto) | When |
| --- | --- |
| **Contracted** | It has a supplier contract or a contracted room type on this event — ahead of every quote status, so a property contracted directly, with no quotation in OS, says so too (the owner, 2026-12-15) |
| **Quote received** | It has a quotation for this event that is not declined (§3.10) |
| **Quote expired** | Every such quotation is past its *valid until*, and none was accepted |
| **Quote requested** | Its contact task is in progress, or it is in *Reached out* with no quote yet |
| **To be contacted** | A hotel contact task (§4.11) is open on it and not started |
| **No availability** / **Couldn't help** | Its last contact task closed for that reason (§4.11) |

What only a person knows is chosen from the same list: **Rate TBC**, **No availability**,
**Official hotel**, **Under construction**. It shows instead of the worked-out one and stays
until changed; choosing the first line (the *auto* one) goes back to what the system works out.

**The columns** (the team, 2026-11-17, to keep rows compact): **Property** (its name with
*Quick view*, the provider, the video, its quotations and rooms contracted), **Status**, **Last
update** (the latest of an update written on the property, a quotation received, or a change
on this event's entry), **Location**, **Type** (with the stars), **Rooms** and **To venue**.
**Rooms** is the property's **total room count** — the basis for judging capacity — and only
when no total is known the sum of its registered room types. The account manager, amenities
and video columns are gone (the video is a small link under the name).

**Rates from the quotation** (the team, 2026-11-17: "when a property's status is set to
Contracted, and the contract follows a quote already on record, could those rates feed through
to the inventory automatically?"). When a **room type is marked Contracted** — or the
**property is moved into Contracted** — the quotation on record gives its rates: the quotation
**accepted**, or else the **only one not declined** that quotes that room type. Where nothing is
set yet, it fills:
- the room type's **buying rate** on this event, with what the rate includes, the TOT, other
  taxes and the period — the rate of the line with the most room-nights, every line's period
  and rate written in *Applicable period* when there are several;
- the **price of the nights already bought** on the stock sheet for that room type within the
  quoted periods, each at its own line's rate — through the stock sheet's *Change the buy
  price*, so each change is in the ledger and can be undone (§4.7).

Nothing already priced is overwritten, and **nothing is bought**: buying stays a decision
(*Accept and make the contract* on the quotation, §3.10, or on the stock sheet). When several
quotations cover a room type and none is accepted, nothing is guessed: the board says so and
asks for one to be accepted. What came through is said on the board and in the property's
history.

**Filters**: the **type** filter takes several types at once (*Every type* when none is
ticked), beside *Every provider* and *With quotations*. To narrow down to the options worth
comparing (the team, 2026-11-17) there are also:
- **Search** — free text (the owner, 2026-11-17): every word typed must be found in the
  property's name, its chain, area, town or address, capitals and accents ignored.
- **Area** — the areas (or towns) of the properties on this list.
- **Room type** — only the few types a client asks for (§4.11): *Single, Double, Twin, Triple,
  Suite* for hotel rooms, *Studio, 1–4 bedrooms* for apartments (the owner, 2026-11-17 — every
  hotel's own room names offered at once were far too many). Each hotel's room categories are read
  into these from their name, beds and bedrooms: a *suite* is a Suite, two beds (*Double Queen*,
  *Twin*, *2 Queen*) a Twin, *King*, *Queen*, *Double* or *Run of house* a Double, *Studio* a
  Studio, an apartment by its bedrooms. One that cannot be told (a bare room number) matches none.
  A property shows when any of its room categories is of the type chosen.
- **Up to … a night** — properties with a night at or under that price: a buying rate agreed, or
  a rate in a quotation not declined, in its own currency. With a room type chosen, only that
  room type's rates count.

They work together, on the list and the map; the count says *4 of 10 properties*, and **Reset
filters** clears them all. Every filter **stays as set until reset**, per event, in the browser
(as on the Clients list, §4.10) — only when **Remember filters** is ticked on the page (the owner, 2026-12-04: "for the most part this thing is annoying"); otherwise the page opens with its filters clear. The **Rooms** column also shows the lowest rate quoted or agreed,
*from US$ 300*.

**Finding hotels from the map** (2026-10-11). Research for an event's early days, so it is kept
behind a button (the owner, 2026-11-23: "the map for the most part will be used to add properties
and venues"): **🔎 Research: find hotels not on our list nearby** above the map opens the bar,
and its × closes it again, clearing the search. The bar: **Find
hotels not on our list near** one of the event's places of interest (its first venue by
default) — or **a custom address**, found with the same Google Maps address box as a
property's, and pinned on the map once chosen ("📍 Santa Monica Pier", 2026-10-13) until
*Clear search ×*. The place is **searched for by name** (its layer shown beside it) and the
address box sits **next to it**, whichever was set last being searched around; a place
chosen by hand shows **alone on the map**, zoomed to, the others hidden until *Clear search ×*
or the place is cleared (2026-10-13) — **within 5, 10 or 20 km**, and *Search*. The event's places of interest
are named on the map as dark labels, venues with a star ("★ IBC"), as on a sourcing task. Google Maps (Places API) is searched for
hotels, serviced apartments and aparthotels around it; those already in our system (the same
name or address, or the very same spot) are left out, and so are holiday lets listed through
booking sites (Airbnb, Booking.com, Vrbo, Expedia, bluepillow and the like) — somebody's
flat, not a place we contract. What is left shows as hollow purple dots on the map — a click
opens its card — and as a list beneath, nearest first: name, kind, Google's rating, its
distance, its website and a link to it on Google Maps. **Add to properties board** creates
the property from what Google knows, puts it on this event and makes a **hotel contact task**
for it (§4.11) — a general one, with no client's request behind it — so it lands under *To
be contacted*; its phone and email are then looked up on their own. Should Google not answer,
OpenStreetMap is used instead, and the list says so.

**The tab, tidied** (2026-10-11): the board is grouped by stage only — the team's own groups
(below) are no longer shown or chosen, and their Group column is gone; the groups already
made are kept, unused. The *Must have* amenity filter is gone too. Above the list there are
only List · Map, status, type and *With quotations*.

#### Groups (no longer shown since 2026-10-11 — kept for the record)

- **Groups belong to an event.** Each event has its own, created, named, recoloured,
  reordered and deleted by the team as they like — "We Lodge Accommodation – Contracted",
  "Proposal received", "Apartments", "LA28 official hotels", "Not relevant / no
  availability". A group has a name and a colour from a fixed palette of about ten, chosen
  so every one reads clearly on the page.
- **A property sits in one group per event**, and may sit in a different group on another
  event. A property on the event's list with no group sits under *No group* at the bottom.
  Deleting a group moves its properties there; nothing is taken off the list.
- **Groups are independent of status.** A group is how the team chooses to sort its work;
  the status (§3.5) is a fact about the pursuit. A "Proposal received" group can hold
  properties of any status, as on Monday.
- **Each group's header** gives its name, in its colour, and how many properties it holds
  — "38 properties". Nothing else: a count of room categories and bars for the mix of
  statuses and types were tried and dropped as noise. Account managers are shown on each
  property's row. Groups can be collapsed.

#### The property row

Each property is a row; its name is pinned on the left and the rest scrolls sideways. Short
fields are edited in the row itself; the long ones — terms, contracting details — open the
property's full record in a side panel with the fields in sections. Which columns the table
shows by default is a presentation choice, not stored data: account manager, area, status,
type, rating, total rooms, applicable period, and the contract status of its room
categories. **A property has no rate of its own**: Monday's *Daily Rate* column is dropped,
because a rate only means something for a room category — the rates are on the room
categories below.

Fields fall into three kinds, and where each one lives is the substance of this design:

**1. About the property itself — entered once, the same on every event.** Most exist
already (§3.1); new ones are marked *new*.

| Monday column | Here | Notes |
| --- | --- | --- |
| Property | Name | |
| Property Type | Type | Hotel, apartment, aparthotel (§3.1) |
| Area | Area — *new* | The neighbourhood, e.g. "Santa Monica". City stays separate |
| City, Location | City, address and map position | Position is what the map and travel times use |
| Rating | Stars | |
| Total # of Rooms | Stated total | The sum of the room categories wins when there are any (§3.1) |
| Year it was built | Year built — *new* | |
| General Phone, General Email | Phone, general email — *email new* | |
| Website | Website | |
| Video | Video link — *new* | A link, not an upload |
| CI time, CO time | Check-in time, check-out time — *new* | The property's standard times |
| Breakfast, Cleaning, Laundry, Gym | Four short text fields — *new* | Free text, so "Included", "USD 25 pp" or "No" all fit |
| Other Amenities | Amenities | The controlled list (§3.4) |
| Contact Person, Email Address, Mobile | Contacts | Already several per property (§3.1), with name, role, email and phone |
| Public transport | Public transport — *new* | Free text, entered by hand |
| Provider | Provider — *new* | The chain or group the property belongs to; see below |

**Contracting details** — the legal entity a contract is signed with, entered once per
property: **trade name, VAT number, registration number, US bank details (bank name, account
holder name, account number, routing number), IBAN, BIC, name of signatory, designation (job
title) of signatory**, and the **email address for contracts** — where a contract is sent for
signature, which need not be the general email or any contact's. All *new*. The US bank details
were added on 2026-12-03 (the owner: "USA banking details, not IBAN and BIC since that's European
banking"), for properties, providers and contractors alike; IBAN and BIC stay for European
companies. Because everyone who signs in sees everything (§2.5), **bank details are visible to
every colleague**. That was put to the business and accepted for now; if it changes, it is
part of deciding on roles (§9, question 5).

**The provider fills in its contracting details, by link** (the owner, 2026-12-03: "on the
providers, we need to be able to make a link that we can send to the provider with their
contracting details, same as we have it on the clients side"). Under *Details* on a provider's
page, **Email it to the provider** makes a private link, if there is none yet, and opens an email
from your own mailbox — to its email for contracts, else its first contact with an email — with
the link and a short request; *Copy link*, *See what they see*, *Switch off* and *Just make the
link* (or *Make a new link*, replacing the old one) work as for the hotel's form below. The
provider opens it (`/provider-details/…`) without signing in and sees only its name and a form
filled with what we have: **company details** (trade name, VAT number, registration number),
**bank details** — US: bank name, account holder name, account number, routing number (ABA); not
IBAN or BIC, which are European (the owner, 2026-12-03) — and **who signs** (name, designation, email address for contracts).
*Send to We Lodge* writes them onto the provider — so they apply to each of its properties that
has none of its own — records what changed in its history, and tells whoever made the link in the
bell (and by email, as for a client acting from their link). It can correct and send again; the
page says when it last sent them.

**The hotel fills in its own details, by link** (2026-10-06 for its contracting details;
since 2026-10-08 its property details instead — everything but rates and contracting
details). A section of a property's page, **The
hotel's own form** — and the hotel contact task's *Contact details* card — has **Email it to
the hotel**: it makes a private link, if there is none yet, and opens an email from your own
mailbox, addressed to the email for contracts, else the general email, else the first
contact with an email, with the link and a short request in it; *Copy link*, *Open* and
*Switch off* sit beside it, and *Just make the link* (or *Make a new link*, which replaces the
old one) makes it without the email. The hotel opens the link (`/property-details/…`) without
signing in and sees a form for its property alone, filled with whatever we already have:

- **The property** — address, city, country, neighbourhood, phone, general email, website,
  check-in and check-out times, year built;
- **Room categories** (or unit types) — name, rooms, sleeps, beds (or bedrooms and
  bathrooms), size, notes; it can change those we have and add new ones, **never remove
  one** (it is asked to tell us instead), and cannot take a category below the rooms already
  in our inventory;
- **Amenities**, ticked from our list; **services** — breakfast, cleaning, laundry, gym,
  public transport; **who we talk to** — name, role, email, phone.

**No rates, no terms for an event and no contracting details** — rates and terms are agreed
separately, by quotation, and the contracting details are taken down by the team on the
property's page (the owner's call, 2026-10-08). What it
sends replaces what it covers on the property and is recorded in the property's Log as *sent
by the hotel, through its form*, field by field and room category by room category; whoever
made the link is told (§2.9), and the hotel contact task's checklist ticks what came in. It
can be corrected and sent again while the link is on; the section says when it was sent.
Switching the link off makes it open nothing; what was sent stays. A link sent before
2026-10-08 (`/contracting/hotel/…`) opens the new form. *See what the hotel sees* opens the
hotel's page for a look; the team fills the same form in from the hotel contact task
(§4.11).

**Providers — the chain or group.** A **provider** is the hotel chain or group a property
belongs to — Marriott, Accor, a local apartment operator. It is its own record, entered once:
**one provider has many properties, and a property has at most one provider** (an independent
hotel has none). The property's name stays the property's own ("Hotel Carmel Santa Monica");
the provider is shown beside it and can be filtered and grouped by, so the team can see at a
glance every hotel it is talking to within one group. Now and then a chain signs one contract, or
has one contact, for several of its hotels. So a provider can carry **its own contacts and
contracting details** — the same fields as a property's — entered once:

- A property with no contracting details of its own **uses its provider's**, and says so
  ("From Marriott International"). Anything entered on the property itself always wins, so
  a hotel that signs its own contract is never overridden by its group.
- A property's contacts are listed with its **provider's contacts after them**, each marked
  as the provider's, so the right person is there whichever of the two deals with us.

Most properties will have their own details and leave the provider's empty; the fallback is
for the exception, not the rule.

**Providers have a section of their own** (the owner, 2026-12-01: "when a property has a
provider, we should have a space where the information relating to that provider can be found…
we should be able to add a provider there and then see all our providers and their
information"; before, a provider was reached only through an event). **Providers belong to
events** (the owner, 2026-12-02: "providers are associated with an event"): each event's
**Providers** tab, second after Properties (moved 2026-12-02), opens straight on the table of
**every provider** (2026-12-11, the owner: "show all providers on the providers board even those not
associated with a property"), **in one list by name** — not split (same day: "they are this event
just no properties yet. Please just include them in the whole list dont split"): each with its
properties on this event (*—* while it has none yet), how many contacts and site visits; searched by
its name or a property's, with **+ Add provider** (shown at once). It
is not in the left-hand menu (taken out 2026-12-02). Every provider, across events, is also at
/providers.

**A provider's page** (laid out again 2026-12-02, the owner: "meeting notes, updates, these
should be at the top, maybe the contact card on the right and the properties below it"): on
the left, **Meeting notes and updates** first — what the provider tells us that is not about
one property: a meeting (*+ Meeting feedback*), a call, general feedback — then its emails.
Site visit reports are not listed there (the owner, 2026-12-02: "remove site visits"): they are
on each property's Site visits tab. On the right, its **Contacts**, then its **Properties**, each with the events it is
on and its status there, then its **Details**: website, notes and the contracting details that
are filled. *Edit* on Contacts or Details opens the provider's form in a popup — name, website,
notes, contracting details, contacts — where it is also deleted. Its back link returns to the
event it was opened from, or the Providers tab of its properties' event. On a property's page,
**Provider** is the first section of the Details panel after the notes, always open: the
provider's name (to its page), website, notes, contacts and its other properties — or *None
yet*; **Edit** there chooses the provider or adds a new one. On the Properties tab, **Every
provider** filters an event's list down to one chain's hotels, and a provider is still opened
from its name on a property's row or in the side panel.

**2. Agreed for this event — per event, never overwriting another event's.** These live
on the property's entry in the event's list (§3.5), beside its status:

| Monday column | Here | Notes |
| --- | --- | --- |
| Account Manager | Account manager — *new* | A colleague; the rep who owns this hotel on this event |
| Status | Status (§3.5) | Kept as it is: Prospect, Contacted, Shortlisted, Rejected. Contracted is per room category |
| Applicable Period | Applicable period — *new* | A text box, see below |
| Rates Include | Rates include — *new* | A text box, see below |
| Deposit | Deposit — *new* | Free text |
| Block Expiration Date | Block expiry — *new* | A date: when the hotel's hold on our rooms runs out. Distinct from a client's block on a night (§4.2) |
| Cancellation Terms, Payment Terms | Two text fields — *new* | |
| — | Extra costs — *new*, 2026-10-03 | Free text: what comes on top of the rate — resort fee, parking, city tax. Asked for by the hotel contact task (§4.11) |
| Deadline for RL | Rooming list deadline — *new* | A date, ahead of Phase 3 (§6) |
| Minimum stay | Minimum stay — *new* | A number of nights, e.g. 3 |
| Comments | Notes on the entry (§3.5) | Already event-specific |
| Group | Group — *new* | See above |

**Applicable period and rates include are contracting text.** They say, in the words that go
to the lawyers, when the rates apply and what they include, for the property as a whole on
this event. So they are free-text boxes a rep writes and owns — not worked out, and not
overwritten when a room category changes. A **Fill from room categories** button drafts them
from the categories below (each category's applicable period and what its rate includes,
one line per category), and the rep edits from there. That the same facts also sit on the
room categories is deliberate: the categories are the working figures, this is the wording
of the contract.

**3. Worked out, never typed.** *Distance from the IBC* and *Distance to stadium by car*
are travel times to the event's places of interest (§3.7, §3.8), which the system already
fetches from Google. *Distance to dining options by car* and *Closest convenience store by
car* are found by Google too: when a property is opened, the nearest restaurants and the
nearest convenience store are looked up around it, with the drive time to each — *new*.
Like travel times, none of it is stored (Google's terms require that, and it means the
figures cannot go stale), and all of it is shown in the property's side panel. The table
shows the straight-line distance to the nearest venue instead, because asking Google about
290 hotels every time the tab opens would be slow, and cost money on every visit. Each
property opened costs a few lookups, as travel times already do.

#### Room categories

**Their order** is set on the property's *Room categories* tab with **↑ and ↓** beside each
(the owner, 2026-12-18: "move room categories up and down within the property"); the property
page, the stock sheet, rate cards, quotations and rooming lists follow it.

Each property opens into its **room categories** — Monday's *subitems*, called room
categories here as everywhere else in the system (§3.2). Columns, in Monday's order after the name:

| Column | Kind | Here |
| --- | --- | --- |
| # of units | the property's | The number of rooms of the type (§3.2) — shown straight after the name |
| Buying rate | per event | What we pay the hotel per night, as contracted for this event: amount and currency (never a float, §4.5) — *new*. Monday calls it *Rate per night* |
| Rate include | per event | A dropdown of items to tick — Breakfast, Wi-Fi, Taxes, Parking, Cleaning — and a line for anything else, e.g. "TOT & TMD". Ticking **Cleaning** asks how often: *Daily*, *Weekly*, or *Other*, said in words ("Every 3 days"); it is refused until one is chosen, and unticked means cleaning is not included. Read back as one line: "Breakfast, Wi-Fi, Weekly cleaning, TOT & TMD" — *new* |
| TOT | per event | *Transient Occupancy Tax* — the US city hotel tax on the room rate — as a percentage, e.g. 15.00% — *new*. Spelled out on hover and when editing |
| Other applicable tax | per event | Free text, e.g. "TMD: 6.25 USD (ADR 200–…)" — *new* |
| Applicable period | per event | Free text — *new* |
| Size | the property's | Free text, e.g. "28 m²" — *new* |
| Bed configuration | the property's | §3.2 |

The # of units, contract status and rooms available come right after the name, in that
order. A category's **notes**
(free text, the property's) are not a column — they are read and changed under **Edit**, and
on the property's own page.

The per-event ones live with the category's contract status for that event (§3.5), so an
LA28 rate never overwrites an EXPO 2030 rate for the same room type. **The event rate** (2026-10-06) replaced the indicative price range on the property's page.
For each room category and each event the property is on, it is what a night costs us
during **the event's period — its dates on the event's setup page** — read, never typed:
the buying rate agreed for the event when there is one (*Agreed*); otherwise the rates of
the event's quotations (§3.10) whose periods fall in those dates (*Quoted*, with the
quotation's name), accepted quotations before those only received, declined ones never.
Several periods at different rates show as a range ("US$ 295 – US$ 325"); quoted periods
that leave some of the event's nights uncovered say *part of the event*. With nothing
agreed or quoted it says *No quote for the event dates*. What the column means — with the
event's name and dates — is an ⓘ on its heading, not a line on the page. The indicative range is no longer
entered (§3.2); on the Properties tab a rate always means the buying rate, as before.

#### What is deliberately not in the first version

- **Tags.** Monday's *Tags* column is not carried over: the team does not use it.

- **Importing the Monday board** (2026-11-12/13 — review built, import to run on the owner's
  go). LA28 only. Each monday item becomes a property (once, the same on every event) with an
  entry on the LA28 board; its subitems become room categories — a room type listed once per
  period ("ROH – Between Olympics & Paralympics") becomes one category, each period's rate a
  line of a quotation *From monday — LA28 rates*. A **Rates Received** hotel with only
  monday's *Daily Rate* gets a quotation *From monday — Daily Rate* on a *Run of house*
  category, over its applicable period (else the LA28 dates, flagged); a Daily Rate on a hotel
  that has not quoted is a price seen, kept in the LA28 notes, not a quote. monday's status
  sets the entry's: blank / Initial Research → Prospect; To contact → a contact task; In
  Progress / Rates Requested / Follow up → Reached out; Rates Received → Reached out with its
  quotation; Not relevant / No availability → Rejected; OC Contracted → Ruled out, status *Official hotel*;
  Contracted → Contracted — so the board's stage then follows as for any property. monday's
  groups become the LA28 board's groups; the team's **updates** come across, with replies, on
  the property's Updates, under the author where they have a login ("Louis Smith (on monday):
  …" where not); *Proposed Rates* and unmatched amenities go into the notes; stars only;
  property types folded as agreed (Apartment Complex, Furnished, Luxury → Apartment; Budget
  Hotel → Hotel; Others → Other). Properties without a map position are placed by Google and
  flagged. The same hotel twice on monday is joined only when the names say so (or the
  same words on the same spot); look-alikes and shared addresses are flagged, not joined. A
  hotel the team already added keeps its room types, quotes and contracts; monday only fills
  blanks and adds updates and contacts. Each property and update remembers its monday item,
  so a second run adds nothing.
- **Choosing which columns show.** The first version has a fixed set of default columns;
  the rest are in the side panel.
- **Monday's other views** (Map, Kanban). The map already exists (§3.8).

### 3.10 Quotations

What a hotel **offered** for an event is kept apart from what the hotel **is**. A hotel
often sends several offers for the same event — different periods, a different number
of rooms, a different group — so each quotation is a scenario of its own, and a
property can hold any number of them. They live on the **property's page**, on its
*Quotations* tab, the first one, which is coloured so it stands apart. Each quotation is
one tinted line — its name, status, period, room-nights, rooms and total — and opens to
its lines, terms and actions; a lone quotation starts open. A property on several events
shows each event's quotations under that event's name, the event it was opened from
first. They are not shown under the property's row on the Properties tab, where many of
them would make the board too long; the row says how many there are and links straight
to the tab.

**Grouped by what they are for** (the owner, 2026-12-08: "it's quite complicated to see what
each option is for", "we can't tell the difference with the quotes, the dates are different or
the room type is different", and of "General enquiry": "it would be helpful to see who is
interested in this or who it is associated to"). Quotations for the same room types over
overlapping dates sit together under the **room type's name**; dates apart (a pre-event period,
say) make a group of their own. In each group the accepted one, else the newest, leads; the
others fold under *Show the earlier version(s)* and are marked **Earlier version**. Each line now
starts with what tells it apart — **dates · rooms · room-nights** — then where it stands
(**Open until …**, **Expired …** in red, **Accepted**, **Declined**) and whom it was asked for
(**Asked for {client}**, or **Asked for the event**); the hotel's own name for it follows in
quotes, with the day it came. A version says what it **changed from the one before**: dates,
rooms, rates, total (with the old total), payment or cancellation terms — or that nothing did.
Beside each room type's name, **Clients on it** names every client on those rooms at the event
and how far they have got: sold, blocked, signed, offered, requested, or on a rate card.

**By the night or by the day** (the owner, 2026-11-27: "we sell sometimes meeting spaces and
rooms per day"). Each line's rate is **Per night ▾** or **Per day ▾**. A day line runs from its
**first day** to its **last day**, both counted — a meeting room 18 Jun to 25 Jul 2027 is 38 days,
where as nights it would be 37 — and the form shows the count beside the dates. The quote then
says *1 room × 38 days*, *38 room-days*, *Per day* (or, mixing both, each line's own unit), and a
tax by the amount is added per day alike. Accepted and bought, a day line takes each of its days
on the stock sheet, its last day too; Claude's *add_quotation* takes `per: "DAY"` the same way.
Offers to clients are still by the night. **Blocking or selling a day room through Claude**
(2026-12-09: a meeting room quoted 18 Jun–25 Jul, 38 days, was blocked 18 Jun–24 Jul, a day
short — 553 blocked against 554 on option): *block_rooms* and *sell_rooms* take `per: "DAY"`
too, the last day then included; left out, a room type whose quotations are all by the day is
taken as by the day, and Claude is told so. On the site, the stock sheet's dates are always nights
(check-out day not held), as before.

**Payments and cancellation cut-offs, line by line** (2026-10-12), so they can be followed
on a deadline board later. **Payments**: each *On signature* or *On a date*, and its
percentage of the total; one line to start, *+ Add a payment* for more, and the form says
what they add up to (green at 100%). **Cancellation cut-offs**: each a kind — *Cancellation
fee* (the share charged from the date), *Attrition* (the share that may be reduced, free,
until the date), *Release* (the share that may be handed back until the date), **Rooms may
be cancelled** or **In words** — its date and its percentage; *+ Add a cut-off* for more. A line
left empty is ignored. **Rooms may be cancelled** (the team, 2026-11-18, for the FDFA and BBC
offers): a **number of rooms**, with a room type if it is only some (suggested from the rooms on
the quote or offer, typed freely — "family rooms"), that may be cancelled **until** the date,
**free** when the percentage is left empty or for that **cancellation fee** — read in an
agreement as "Two (2) family rooms may be cancelled free of charge up to and including 1
September 2027" and "Two (2) family rooms may be cancelled with a 30% (Thirty per centum)
cancellation fee up to and including 1 December 2027". **In words** is a term as written, with a
date only if it has one — "After that, no cancellations are allowed", "Olympics cancelled: We
Lodge keeps a 15% fee" — and stands as its own line of the agreement's Cancellation Policy, in
order. Every line can also take words after it. When the offer or quotation becomes a contract
(§7.1), each dated line becomes one of its cut-offs (a number of rooms shown under *Applies to*,
"2 rooms", with its room type), and a line in words with no date goes into the contract's notes,
as it has no date to remind anyone of. The
quote shows them as "30% on signature · 70% on 1 Dec 2027" and "100% charged from 1 May
2028 · attrition 10% until 1 Mar 2028". The old free-text boxes stay underneath as *Other
payment / cancellation terms, in words*, so quotes typed before keep what they say. **Accept
and make the contract** carries the lines over as the contract's own payments (one on
signature falling due the day it is made) and cancellation deadlines (§7.1).

**A quote before the room categories** (2026-10-11). A hotel often quotes before its rooms
are on the property, so a quotation can be started anyway: each line's *Room category* has
*+ New room category…* (and, with none yet, the form opens on it) — a name, how many rooms
it has and how many it sleeps — which adds the category to the property at once, its beds,
size and the rest to fill in later on the property's page, and puts it on the line.

**For which sales request** (2026-10-11). A quotation can be for one client's request —
the hotel quoted for that group — found at the top of the form by typing the client's
name (the event's open requests are searched, however many), or left general; a new one starts with the request the property's open hotel contact task is
about, else *None — a general quote for the event*. A quotation tied to a request says
*For {client}*, is written on the request's history, and moves the property on that
request's sourcing task (§4.11). It is also listed in **Quotes received** (2026-10-12), a card on the
request's sourcing task and on the request's page: each hotel, the quotation's name, its
period, rooms, lowest rate a night, total and status. Clicking one opens it in full in a
popup over the page — its lines, payments, cut-offs and terms, with *Edit*, *Accept and make
the contract* and *Decline* right there, and *Open the hotel's page →* for the rest. General quotes for the event are not listed there.

**The property's page** is laid out so that it fits on a screen rather than being a long
stack of cards:

- Under the name, the events the property is on, each with its status, as links.
- On the left, one card of tabs (in this order since 2026-10-06): **Updates** (§2.6),
  **Room categories** (or *Unit types*, with their event rates), **Media** (2026-10-11,
  below), **Quotations**, **Contracts** (§7.1) and **Log**. The address remembers the tab,
  so a link can open one. The Updates box is one line until something is typed into it.
- **Media** (2026-10-11) — what clients see of the property on a rate card (§4.11).
  Photos live in the team's Dropbox, videos on YouTube; since 2026-12-01 the photos and
  videos for clients can also be uploaded straight into OS (below).
  - **Video**: the YouTube link (the same *Video* field as before), played on the tab.
  - **Photos folder**: the Dropbox link to the property's folder, with its room-category
    subfolders — *Open in Dropbox*.
  - **Photos & videos for clients**: the best few, picked from that folder — up to 60. **Videos
    count too** (2026-10-13; often all there is): picked from Dropbox or pasted the same way,
    told by their file name (.mp4, .mov…), shown with their first frame and a ▶, and on a
    rate card playing full size when opened — the cover too, if a video is first. **Choose
    from Dropbox** opens Dropbox's own picker, to tick photos across the folder and its
    subfolders (We Lodge's Dropbox app, set up 2026-10-13); **Paste photo links** also
    takes Dropbox *Copy link* links, one per line. A folder's link is
    refused there, and a photo already in is not added twice. Each photo has a caption
    and a room category (or *Whole property*), so it shows beside that room on a rate
    card; the first is the **Cover**, *Make cover* and ← → change the order; *Remove*
    takes it off here and off any rate card showing it, never out of Dropbox. Photos are
    shown web-sized, however large the file.
  - **Uploaded from the computer** (the owner, 2026-12-01: "allow for dragging and dropping
    photos, they can be stored in Vercel"): photos and videos dropped anywhere on *Photos &
    videos for clients*, or chosen with **Upload from computer** — several at once, up to
    100 MB each, other kinds of file refused by name. They go into the site's private file
    store (§2.8), under the property, and join the end of the list like a picked photo, with
    caption, room category and order. Clients and guests see them without signing in, by
    an address that only a photo still on the property answers; a video plays in parts, so
    phones can play it. *Remove* on an uploaded one deletes it from the store as well — it
    has no other copy. Uploads are counted in the 60.
  - **Dragging a photo** onto another moves it there (2026-12-01); *Make cover* and ← →
    still work.
  - **Factsheets for guests** (the owner, 2026-12-04: "a nice pdf or preferably link that
    we share with the guests … no rates"; then, the same day: "you design it … we should
    be able to edit the factsheet, change text, swap photos"). **A property can have
    several** (the owner, 2026-12-07: "different factsheets for different clients. The same
    property but different pics maybe, or different Getting Around"): each has a name for
    the team, a client it is for or none (*general*), and its own words, photos, places
    and link — the client is never shown on it. The box at the top of the tab lists the
    property's factsheets, as Marketing does (§2.14), with **+ New factsheet**. The
    **editor** opens on a new one or on *Edit*: its name and client at the top, then the words and photos on the left, the factsheet
    as guests will see it on the right, changing as you type. *Save and make the link*
    gives a page anyone with the link can open — no sign-in, not indexed — at
    `os.welodge.net/factsheet/…`, which reads well on a phone and has **Download PDF**
    (the browser's print dialog, one landscape 16:9 page per part). Our own design, in
    We Lodge's colours: every text sits in its page, long lines are cut short rather than
    running over a photo. **Every photo is shown 16:9**, as photos are taken (the owner,
    2026-12-04: "most photos are 16:9 ratio so having the long image isn't ideal") — none is
    cropped tall. Its pages:
    1. **Cover** — the cover photo across the whole page, with a white card over its lower
       left: our logo, the city, the title, the line under it, a few words about it, stars,
       check-in and check-out;
    2. **Your stay** — three photos side by side across the top; under them the room types
       with their beds, bedrooms, bathrooms and sleeps (four at most, then "and N more"),
       and **What's included**, up to 12 lines;
    3. **A page per room type that has photos** — a band with its name, facts and a line
       about it, then its one or two photos with their captions under them (a floor plan's
       *First level*, say);
    4. **Getting around** — a photo with the last line and our logo under it; the places
       with the distance and minutes by car from Google, quickest first, asked each time the
       page opens and never stored; *Open in Google Maps*. **The places are ticked in the
       editor** (the owner, 2026-12-04: "can we tick places that we want to show"), up to
       six, from every place of the chosen event (a hotel from research is not one), nearest
       first; none ticked, the four nearest of those distances are measured to (§3.7). The
       list follows the event chosen in the editor at once; changing the event clears the
       ticks. **A search box above the list** (the owner, 2026-12-07: "can we search here")
       narrows it to the places whose name has every word typed; the ticked ones stay in
       view whatever is typed. The list shows four places at a time and scrolls; the
       editor's *Last line* box comes after it, at the end, where the line is printed
       (the owner, 2026-12-07).
    **What the team can change**, each kept on the property: the title, the line under it
    (OS's: the address, or for apartments their number and the address), *About it* (OS's:
    the words from its latest rate card, §4.11), *What's included* one per line (OS's: its
    amenities, then breakfast, cleaning, laundry, gym and public transport as written; *Back
    to the property's amenities* undoes it), the last line (OS's: *We look forward to
    welcoming you.*), the cover photo, the three photos beside *Your stay*, the photo beside
    *Getting around*, and per room type: shown or not, a line about it, its two photos.
    Photos are picked by clicking among the Media tab's photos (videos are left out — they
    do not print). **A box left empty keeps OS's own words and follows the property**; a
    photo taken off the Media tab drops out of the factsheet by itself. Without changes,
    the first photo is the cover, the next untagged ones go beside *Your stay*, and photos
    tagged with a room type go on its page. **Never on it:** a rate, a contact, our notes,
    a client, the guest Wi-Fi or house information (that is the client's property
    information page, §6.8). The team also chooses **which event's places** it lists (the
    event the property was opened from, else its latest). The link stays the same when the
    factsheet is edited, so one already sent keeps working; *Switch the link off* stops it
    at once (the changes are kept); making it again gives a new link. The factsheet each
    property had before 2026-12-07 became its *General* one, with the same link.
- On the right, one **Details** panel instead of a card per subject: Notes, Where it is,
  Contacts, Amenities, More about the property and Contracting details, each a section
  that folds shut. The last two start shut, saying how many of their fields are filled.
  Fields that are empty are left out of the panel; *Edit* on a section shows them all.

A quotation has:

| Field | Meaning |
| --- | --- |
| Name | The group or scenario it is for — *Austria House staff*, *Main block, option B*. Required |
| Received on, valid until | When the hotel sent it, and until when the offer stands. Both optional |
| Rooms | How many rooms the quotation is for, as the hotel put it |
| Currency | One per quotation, starting as the event's (§2.3). In anything but US dollars, the total, each rate and each line's total also show **≈ in USD at today's rate** (§4.5) — on the quotation, in the quick view and as the form is typed |
| Lines | **Periods × room types**: each line is rooms of one of the hotel's own room categories, for one period (check-in to check-out), at one rate per room per night, optionally with how many people per room. A pre or post period, or a second room type, is another line. At least one line |
| Payment terms, cancellation terms | As the hotel worded them, in plain text — not yet the structured payments and cut-offs of a contract (§7.1) |
| Rates include | The same choice as a room category's rate (§3.9): Breakfast, Wi-Fi, Taxes, Parking and Cleaning — which then asks how often: daily, weekly or other — plus anything else in words |
| Taxes and fees | **A line per tax or fee** (Ami, 2026-11-18), as many as the hotel adds: what it is, picked from a list — *Occupancy tax (TOT)*, *City tax*, *VAT*, *Sales tax*, *ISS — municipal service tax*, *Service charge*, *Tourism tax*, *Tourism district fee (TMD / TBID)*, *Resort fee*, or *Other* with its name ("Taxa de turismo") — an optional detail, and either a **% of the rate** or a **fixed amount per room per night** in the quotation's currency. This replaced the one TOT % and one fixed tax per night (2026-11-11): each quotation's TOT became an *Occupancy tax (TOT)* line and its fixed tax an *Other — Tax per room per night* line, so totals did not change. Anything the list cannot say goes in words beside it, and is not added |
| Taxes, worked out | **Rates are taken as before tax and the taxes are added on top** (the owner, 2026-11-11, Hotel Carmel's agreement) — **unless *Taxes* is ticked under *Rates include***: then nothing is added, the tax lines are not asked for, and the quotation says *Taxes and fees: Included in the rates*. Each line's tax per room per night is each percentage of its rate, rounded to the cent, plus each fixed amount — every percentage of the rate itself, never compounded on another tax: R$ 1,000 with ISS 5%, service charge 10% and R$ 7.50 tourism tax is R$ 157.50; $245 at 15% + $2.30 is $39.05 — times its room-nights. The quotation shows *rooms + taxes = total*, as the form is typed and once saved. **Opened, a quotation is kept short** (Ami, 2026-11-25: "too many words… subtotal rate per night is important… not sure if it's added to the per night rate"): one table — room type, dates with *rooms × nights*, *Rate*, the amount added on top (headed *+ 12%*), **All-in / night** in bold and highlighted (rate plus what is on top, with ≈ US$), and the line's total with its room-nights — and one line under it saying what is added on top and that the all-in price and totals include it. Then four short rows only — *Payments*, *Cancellation* (the cut-offs, without their remarks), *Rate includes*, *Added on top* (or *Taxes: Included in the rate*); the hotel's payment and cancellation terms in full, other taxes and the notes fold under *▸ Full terms and notes*. The property's quick view of quotations shows the all-in price per night too, with *rate + on top* under it. What is on top is **named for what it is** (the owner, 2026-11-25: "we included the 12% International Bank Transfer charge, but here it's labeled as tax"): one line alone by its own name (*+ R$ 13,117.44 International Bank Transfer*, *International Bank Transfer per night*), several as *taxes*, *fees* or *taxes and fees* — TOT, city, VAT, sales, ISS, tourism and an *Other* named as a tax count as taxes; service charge, resort and district fees and any other line as fees; Hotel Carmel's comes to $508,137.00 + $80,822.85 = $588,959.85. A contract made from the quotation carries the taxes, and lists them in its notes. A room type's rate taken from the quotation (§3.9) keeps one TOT figure — the percentages added together — and the fixed amounts in words |
| Payments | Shares of the **rooms' total**, due on signature or on a date; a payment can also take **all of the taxes** (*+ all taxes*) — Hotel Carmel's last payment is "30% + tax 100%" |
| Link | The quotation itself — uploaded (§2.8), or a link |
| Notes | Anything else |

**A new quotation starts from the hotel** (the owner, 2026-11-06: "it should recognise that I
have added room categories and quantities already … sometimes the quote would be different
but that's the exception"). Its lines open filled in: one per room category with a number of
rooms — that number, the event's dates, its people per room, and its buying rate on this event
where one is set (§3.9) — with the quotation's rooms (their sum), currency, what the rates
include and the TOT and other taxes taken from those rates. A line says it started from the
hotel's room categories; what the hotel quoted differently is changed, and lines it did not
quote are removed. The room category's *applicable period* is words, not dates, so the lines
start on the event's dates. It happens once, when the form opens on a new quotation — never on
one being changed, nor over anything already typed.

**Totals are worked out, never stored**: each line comes to nights × rooms × rate, and
the quotation to the sum of its lines, with its room-nights and its overall period. The
form shows the total while it is typed.

A quotation is **Received**, **Accepted** or **Declined**. Declining one keeps it, greyed,
and it can be put back to received. **Accept and make the contract** marks it accepted and
creates the hotel's supplier contract, listed on the property's *Contracts* tab (§7.1): for this hotel
and event, named after the hotel and the quotation, worth the quotation's total, in its
currency, with its link, owned by the property's account manager, and with the quoted
payment and cancellation terms, what the rates include and the taxes copied into the
contract's notes. Those terms still have to
be entered as payments and cut-offs on the contract, which flags itself incomplete until
they are. Once a quotation has its contract, it links to it and can no longer be declined
or removed from the board.

**Accepted is bought** (the owner, 2026-11-05: "adding the rooms and accepting the quote
should automatically add them to the inventory"). *Accept and make the contract* also
**buys the quotation's rooms on the event's stock sheet**, under the new contract: each line's
rooms of its room type, for its stay, at its rate — the rooms this contract already has the
night before or on the last morning first, so periods carry on in the same rooms, then the
lowest-numbered rooms not yet bought for the whole stay — through the inventory's own rules, written to *What changed* with the
reason "Quotation accepted: …" and undone there like any change (§4.7). The stay may run
outside the event's own dates (a pre or post period). **All or nothing**: a line for more
rooms than its room type has, or than are free to buy, stops it — no contract, nothing
bought — and says to raise the room type's number of rooms or check what is bought.
A quotation already tied to a contract has **Buy its rooms on the stock sheet**, for one
accepted before this, or one moved onto a contract made by hand (§7.1, deleting a
contract); doing it again buys nothing more. Until 2026-11-05 accepting bought nothing, and
the rooms were bought on the stock sheet by hand.

**A quote updates the room types, once approved** (the owner, 2026-11-11: room types are
often loaded short, or without the full picture, before the quote comes in — Hotel Carmel's
*Suite Queen with 2 Bedrooms* had 2 rooms on the system and the quote was for 6). Where a
quotation asks for more rooms of a room type than the hotel has on the system — lines of
one room type that overlap add up, lines for different periods do not: the busiest night
counts — the quotation says so, room type by room type (*has 2, the quote asks for 6*), with
**Update the room types to match the quote**. *Accept and make the contract* and *Buy its
rooms* ask the same in their confirmation and update them first, in the same step. Room
types are only ever raised, never lowered, and the change is recorded in the property's
history. A room type the hotel quoted but that is not on the system at all is still added
from the quotation's line (*+ New room category…*).

A quotation commits nothing: it creates no room-nights and changes no inventory. Rooms are
bought on the stock sheet (§4), under the contract.

The Properties tab's **With quotations** button shows only the properties that have at
least one quotation, on the list and on the map. A property's row says how many it has,
and whether one is accepted. Adding, changing, accepting, declining and removing a
quotation are recorded in the property's history for the event.

On the property's page, the **Log** — the record of every change to the property —
is a tab of its own, out of the way: it is kept for the record and rarely read. The same record is called *Log* on a client's page and on an event's edit page.

Decided with the owner: statuses on the Properties tab stay as they are (Prospect,
Contacted, Shortlisted, Rejected); a quotation has its own three. A quotation can only use
room categories the hotel already has, so a hotel's room categories are added first.

Not built yet, in the order agreed: finding nearby hotels from a venue automatically
(Google Places); laying a sales request over the quoted hotels to see which fit; reading a
hotel's general details from its official website; onboarding and operational forms sent
to hotels by link; telling a property's accommodation manager when a sales request moves.

#### Event periods

**Some events are priced in parts** (the owner, 2026-11-11): LA28 is the Olympics, the
days between the Games and the Paralympics, and a hotel quotes each at its own rate — the
Courtyard Culver City at $315 for the Olympics, $229 between and $270 for the Paralympics.
Most events are one stretch and need nothing; **with no periods, the event's own dates are
its one period** and nothing below shows.

- **Where they are set**: *Periods* on the event's Edit page. Each has a **name** (Olympics),
  its **first night** and its **check-out day**, like a stay. Periods of one event **never
  overlap**; **gaps between them are allowed** (the owner) — nights outside every period
  are simply not in one. Changing them is recorded in the event's history; rates already
  recorded on rooms or quotations are not touched.
- **Stock sheet**: a coloured bar over each period's nights in the date row, and a chip per
  period above the sheet that shows exactly that period's nights.
- **Rates by period** (§4.8): where a stay can be priced in parts — on the stock sheet and in
  a sales request's *Add rooms* — *Split by the event's periods* cuts the stay where the
  periods begin and end, naming each part (*Olympics*, *Between Games*; nights outside them
  read *Before …*, *Between … and …*, *After …*). A price given for the whole stay is kept on
  each part as a starting point.
- **Dates in one click**: each line of a quotation, and of a sales request's details —
  including the needs form a client fills in through their link — offers the periods as
  chips; choosing one fills in the line's check-in and check-out, which can still be typed.
- **Not yet**: a rate card does not show a column per period — a line has one price. Until
  it does, a room type is listed once per period (*King — Olympics*, *King — Paralympics*).


---

### 3.11 Contractors

> **Built** (2026-11-19). The owner: "we are also using other contractors like furniture
> companies, cleaning companies etc, we should have a space for this" — and, the same day:
> "they form part of an event and don't cross from event to event. It should be a tab in the
> event."

A **contractor** is a company working on an event besides the hotels: furniture rental,
cleaning, linen and laundry, maintenance, transport, security, catering, or *Other* with what
it does in words. **It belongs to one event** and lives on that event's **Contractors** tab,
which lists them and makes new ones; there is no Contractors menu item and no list across
events (the first version, global like a client, lasted a morning with none made). The same
company working on two events is two contractors, one on each; its name is unique within an
event. Older links to a contractor open it on its event.

Each contractor's page holds — laid out like a provider's page (the owner, 2026-12-14: "like
property or client page so that we can see the recent email exchanges or updates meeting summary
or leave comments"): **meeting notes and updates first, then emails**, quotes, contracts and
payments, tasks, and files and links on the left; its **contacts, the properties it serves and its
details on the right**, with *Edit* opening the full form in a popup:

- **Its details** — name, what it does (and more about it in words), email, phone, website,
  notes; its **contacts** (name, role, email, phone); and its **contracting details** (the
  same fields as a hotel's, §3.9: trade name, VAT and registration numbers, US bank details, IBAN, BIC,
  signatory, contract email), visible to every colleague.
- **Properties it serves** — chosen from its event's properties — each with what it does there ("Furnishes the 12 apartments"); each
  property's page has a *Contractors* tab listing them back.
- **Quotes** (the owner, 2026-11-26: "on the contractors tab we should be able to upload a
  file, add a quote etc"): *+ Add quote* asks what it is for, the amount and currency (any of
  the site's currencies, with ≈ US$ shown), when it was received and how long it is valid,
  the quote's file (uploaded or a link) and notes. **A quote can be line by line** (Claude,
  asked for a transport quote, 2026-11-26): *+ Add a line* for each item — how many, what it
  is ("Sprinter van, 16 seats"), what one is ("per vehicle per day") and its price; the total
  is then their sum, shown on the quote with each line, and the amount box gives way to it.
  Each is *Received*, *Accepted* or
  *Declined*. **Accept and make the contract** turns it into the contractor's supplier
  contract — named "<quote> — <contractor>", with the quote's amount, currency, file and
  notes, the person as account manager, and the payment instructions of the contractor's
  last contract, its lines written into the contract's notes — and opens it, for its payments and terms; the quote then links to it and
  can no longer be changed or removed. *Decline* (and *Back to received*), *Edit* and
  *Remove* until then.
- **Files and links**: upload a file (into the site's private store, up to 100 MB) or paste
  a Google Sheet, Doc, Drive folder or any link, with an optional name; each shows what it is,
  who added it and when, and × takes it off. Recorded in its history.
- **Contracts and payments** for its event, with *+ New contract*; a contract can only name a
  contractor of the contract's own event. A
  contractor's contract is a **supplier contract** (§7.1) with the contractor in the hotel's
  place — the new-contract form asks *With: a hotel · a contractor · a client* — so its
  payments appear under Finances › Payments *To suppliers*, its cancellation deadlines with the
  suppliers', and a contract in another currency locks its rate at signing like any other (§7).
  It carries no room-nights.
- **Tasks** about it (a task's *About* can now name a contractor, §2.8 — the picker shows the
  chosen event's contractors, and choosing one fills in its event), with *+ Add task*.
- **Meeting notes and updates** (§2.6) — a note, *Meeting feedback* or *Call summary*, each with
  replies underneath for comments — shown on the board's *Other providers* tab too.
- **Emails** (§4.10's Gmail emails), newest first: every email in the team's connected mailboxes
  with its contacts, its general email or its contracts email, with a choice of one contact. A
  contractor's addresses are brought in as a client's are: a contact added later has their last
  month brought in at the next sync.
- Its history.

A contractor is **deleted** only while it has no contract (those are kept); its contacts,
properties and updates go with it, and its tasks stay, about nothing.

### 3.12 Site visit reports

> **Built** (2026-11-26). The owner, sending Alex and Eric's "Babak Apartment Visits" (written
> with Claude): "I would like it to happen in OS on the properties page… ideally to match this
> look." Babak's three apartments are three properties, with Babak as their provider.

A **site visit report** is one visit — a date, who went, who showed them round, the event, the
provider or landlord if there is one, and an opening summary — to **one or several places**.
Each place is a property (each apartment its own property) with:

- a **verdict**: *Strong option* (lime), *Needs work* (orange), *Not ready* (red) or *Not for
  us* (grey) — and, if wanted, the badge in the visitor's own words ("Stronger option out of
  the 3");
- a line or two that sums it up, and more in words when a walk-through was not possible;
- **at a glance** facts — Building, Sleeps, Bathrooms, Floors, Kitchen, Laundry, Outdoor,
  Entry, Condition to start with; any can be left empty, renamed, or more added;
- **room by room**: each area and what was seen;
- **issues and needs**: a short bold title, what is wrong, and the video and time it shows in;
- its **videos** (name and link — Dropbox, Drive…).

**Links, not directions** (the owner, 2026-12-03: "add the dropbox link here instead of telling us
where to find it"). Where the videos are kept is given as the folder's link, never as a path in
words; a link in the summary, a place's notes or an issue opens from the report, shown as
*Dropbox folder ↗* (or *Google Drive ↗*, *YouTube ↗*, else the site's name). Claude is told to do so
and to ask for the link when it was not given.

**The @LA team is tagged automatically** (the owner, 2026-11-26: "have it auto tag, @LA
group"): when a report is posted — on the site or by Claude — every member of the **LA** team
tag is told as if @mentioned: in the bell and by email at once, with the places and their
verdicts and a link to the report. A correction to a report tells nobody again. With no LA tag,
or nobody in it, nobody is told.

**The guide** (the owner, 2026-11-26: "a guide on how to use Claude to write the site
inspection feedback… nicely designed under the guide section"): *Site visit reports with Claude*
at /guide/site-visits, on the Guides page, walks a visitor through uploading the videos, the prompt to
copy into a new Claude chat, checking what Claude shows and confirming, and the verdicts (§2.11). The
*Accommodation team guide* at /guide/accommodation (the owner, 2026-12-01, onboarding the Los
Angeles team) sets reports beside the rest of the work on the ground: the board, scouting,
photos, updates, quotations, Claude and the hand-over to the back office.

**Where it shows.** Each property visited has a **Site visits** tab (after Updates) listing its
reports, newest first, with that property's verdict and summary; *Open the report* shows it
full size **in Alex's layout** — the status table of every place, the *At a glance* side by
side (lined up by the facts' names), then each place's card — with **Print or save as PDF**,
*Edit* and *Delete*. The provider's page lists the reports on its properties too. On the
event's **properties board**, a property's latest verdict shows as a small badge beside its
name, opening the report.

**Writing one.** *+ New site visit report* on the Site visits tab opens the form (the property,
its provider and event filled in); *+ Add another place visited* for a visit to several. Or
**through Claude** (§2.10): give it the notes, the write-up or the PDF and say to post it on
OS — it finds or adds the properties (each apartment its own, under its landlord as
provider), shows what it will post, and on a yes saves the report. A report is changed by
saving it again, whole. Every report written, changed or deleted is in the history, and on
each property it covers.

*The earlier* + Site inspection feedback *template in the Updates feed (§2.6) stays, for a
quick note; the report is the full record.* A "✨ Write it with Claude" button inside OS waits
for an Anthropic key on the live site.

### 3.13 Reports

> **Built** (2026-12-07). The owner: "we need to have a space where we store reports. Sometimes
> we go explore areas and have feedback reports. This is on the Event, can we make a space for
> this please."

An event's **Reports** tab (between Operations and Event details) holds the team's **feedback
reports** — mostly from exploring an area: the neighbourhoods, transport, food, safety, how
far things are. Unlike a site visit report (§3.12) it is not about particular properties, so it
belongs to the event, not to a property.

A report has a **title**, the **day** it was explored, the **area** in words ("Santa Monica,
Venice Beach"), **who went** in words (left empty, its author is shown), the **report** itself
as free text — a web address in it opens as a link, a Dropbox one as *Dropbox folder ↗* — and
any number of **files and links**: a file uploaded (up to 100 MB, kept in the site's private
file store, §2.8, opened by someone signed in) or a link pasted (Dropbox, Google Drive…).

**The event's other reports show here too** (the owner, 2026-12-07: "We should also house sites
inspection and meeting reports here, for easy access. Keep them on the property page but show
them here as well"). Written where they always were, they are listed here as well, read-only:

- **site visit reports** (§3.12) written for the event, or of a property on its board — opened
  in a popup in their own layout, with a link to the full page to change or print one;
- **meeting feedback, call summaries and site inspection feedback** (§2.6) on a property on its
  board, a provider of one, one of its contractors or one of its sales requests — opened in a
  popup, with a link to the page it was written on, to change or reply there. Plain notes are
  left out.
One list, in the order they were put on OS, the last one first — not by the day they are about (the owner 2026-12-08); each with a
One list, the latest day first (the day of the meeting or visit where it has one), each with a
badge saying what it is and its first lines; the area reports with their files. Buttons above
filter it — *All*, *Area reports*, *Site visits*, *Meetings & calls*, *Site inspection
feedback*, each with its count — and a search box finds a report by any word in it. A click opens it in full in a popup, with
*Edit*. **+ New report** opens the form in a popup; *Delete* is inside *Edit*, with a confirm.
Anyone signed in can add, change and delete a report; each of those is in the event's Log.

**Through Claude** (§2.10, the owner 2026-12-07: "update the MCP to allow the team to write
reports and publish here"): give it the notes, a write-up or a PDF and say which event — it
writes the report up (title, day, area, who went, the report in paragraphs, Dropbox or Drive
links as its files), shows it, and on a yes posts it, "— via Claude" in the Log, and gives
the link that opens it. It can read an event's reports and correct one. A file attached in the
chat cannot be uploaded through Claude — add it on the site with *Edit*.

### 3.14 Documents on a property

> **Built** (2026-12-10). Asked by the team: "can you add a field in OS where we can upload files
> to a property? Specifically, there isn't a means to add old proposals of ours, or documents
> that a property may share regarding either proposals or property info."

Each property page has a **Documents** tab, beside Quotations and Contracts, for the papers
that are not a quotation (§3.10) or a contract (§7) but are worth keeping with the property.

- **Adding.** *+ Add documents* opens a popup. Choose files or drop them in (several at once,
  up to 100 MB each), or paste a link to one kept elsewhere (Google Drive, Dropbox) with a
  name. Each document gets:
  - **what it is**: one of the four kinds below;
  - **the event**, if it belongs to one, chosen from the events the property is on;
  - **a note**, if you want one. For example: "sent for the 2024 edition, declined on price".

  When the property is on only one event, that event is chosen already.
- **What a document can be.** Documents are listed under four headings, newest first:

  | Heading | What goes there |
  | --- | --- |
  | Our proposals | Proposals we sent the property |
  | Their proposals & offers | Proposals or offers the property sent us |
  | Property information | Fact sheets, floor plans, brochures, policies |
  | Other | Anything else worth keeping |
- **Each row** shows the name (click to open it), the event, the note, and who added it and
  when.
  - *Edit* changes the name, the kind, the event or the note. The file itself is not replaced:
    to replace it, add the new file and remove the old one.
  - *×* removes the document. An uploaded file is then deleted from the file store. A pasted
    link only leaves the list.
- **Where the files are kept.** Uploaded files go into the site's private file store, the same
  one as a quotation's or a contract's file (§2.8). They open only for someone signed in.
- **History.** Adding, changing and removing a document are recorded in the property's Log.
- **Not built.** Claude does not yet read a document. A proposal or offer saved here is not
  turned into a quotation: a hotel's prices still go in as a quotation (§3.10).

### 3.15 Partners — city, tourism and other offices (2026-12-17)

The owner (2026-12-17): "I am engaging with City and tourism officials in Los Angeles. Where do
those contacts live in OS. They are not properties or providers or clients" — the example, an email
with the City of Santa Monica's tourism bureau about a temporary housing regulations exemption for
the Olympics — and: "it should be linked to the event please. Make a partners tab".

**Where.** Each event has a **Partners** tab, after Contractors. A partner belongs to that event, as a
contractor does (§3.11): the same office on another event is added there again.

**A partner** is an office or organisation we work with but neither buy from nor sell to: a city, a
tourism office, permits and licensing, police and safety, an organising committee, government, a
venue, a community or business group, or other. *+ New partner* asks its name (unique on the event),
its kind, what it is to us in a few words, and the person we speak to; its page opens next.

**Its page**, laid out as a contractor's:

- **What we are working on** — each topic ("Temporary housing exemption for the Games") with where it
  stands — *To start, In discussion, Agreed, Stalled, Closed* — and notes in words; added and changed
  in a popup. A closed one stays, faded.
- **Meeting notes and updates** (§2.6) — notes, meeting feedback, call summaries, replies. They show
  on the Updates board under *Other providers* too.
- **Emails** — those with its people and its general email in the connected mailboxes, as on a
  contractor's page.
- **Tasks** (§2.8) — a task can be about a partner (*No partner* in the task form, filtered to the
  event); its next steps with a date go here.
- **People** and **Details** on the right — name, role, email, phone of each person; kind, what it is
  to us, website, notes — edited in a popup. Every change is in its history (§2.15), people added and
  taken off by name.

**The tab** lists the event's partners — name and what they are to us, kind, people, what is open
with them (closed topics left out) and open tasks — with a search over names, people and topics and a
filter by kind.

**Through Claude.** *list_partners*, *get_partner*, *create_partner*, *add_partner_contact* and
*save_partner_topic*; *post_update* and *create_task* / *update_task* take a *partnerId*. Writing to or
meeting an official, Claude files the email's gist or the meeting on the partner, keeps the topic and
where it stands, and makes the next steps tasks — "from" the email or meeting (§2.10).

**Not built:** files on a partner (a link goes in a note or a task); a partner shared across events;
tying a topic to the properties it affects.

## 4. Phase 2 — Acquisition & Sales

### 4.1 The acquisition axis (supply)

```mermaid
stateDiagram-v2
    [*] --> NONE
    NONE --> IN_PROGRESS: start negotiation
    NONE --> BOUGHT: purchased directly, no negotiation
    NONE --> OPTION: option secured straight away (expiry required)
    IN_PROGRESS --> OPTION: option secured (expiry required)
    IN_PROGRESS --> BOUGHT: purchased directly
    IN_PROGRESS --> NONE: abandoned
    OPTION --> BOUGHT: option exercised
    OPTION --> IN_PROGRESS: option lapsed, still talking
    OPTION --> NONE: option released
    BOUGHT --> RELEASED: returned to supplier
    RELEASED --> IN_PROGRESS: talking again
    RELEASED --> BOUGHT: bought back
```

An **option can be taken straight away** on nights where nothing has started, without first
marking them *In progress* (Ami's feedback, 2026-10-26 — taking a whole hotel on option, a
buyout, was two steps). Its expiry is still required.

A released night can be **bought back** straight away — the hotel takes us back on — or
returned to *In progress* if the talks start again (the owner's decision, 2026-10-02).
Buying it back needs its price like any purchase, and the release stays in the ledger.

| State | Meaning |
| --- | --- |
| `NONE` | Known inventory, no supplier relationship on this night |
| `IN_PROGRESS` | Actively negotiating — yet to be acquired |
| `OPTION` | We hold the right to purchase until `optionExpiry` |
| `BOUGHT` | Acquired under an agreement — this is We Lodge stock |
| `RELEASED` | Previously bought, handed back (kept for audit, counts as not held) |

Required attributes: `supplierRef`, `optionExpiry` (mandatory in `OPTION`),
`buyPriceCents`, `currency`, `owner` (the We Lodge rep), `notes`.

**A night cannot be marked bought without its price.** *Buy* is refused until the price per
night is given — or, left empty, only where every night selected already carries one — so
what we owe the supplier is always known, and a payments view can rely on it. (From Ami's
review, 2026-09-30.)

### 4.2 The sales axis (demand)

```mermaid
stateDiagram-v2
    [*] --> NONE
    NONE --> REQUESTED: client expresses interest
    REQUESTED --> BLOCKED: client blocks (expiry required)
    REQUESTED --> SOLD: client commits directly
    REQUESTED --> NONE: request withdrawn
    BLOCKED --> SOLD: client signs
    BLOCKED --> REQUESTED: block lapsed, still interested
    BLOCKED --> NONE: block released
    SOLD --> CANCELLED: sale cancelled
```

| State | Meaning |
| --- | --- |
| `NONE` | No client interest on this night |
| `REQUESTED` | A client would like these room-nights — **soft, non-exclusive** |
| `BLOCKED` | The client holds the right to purchase until `blockExpiry` — **exclusive** |
| `SOLD` | The client has bought these room-nights — **exclusive** |
| `CANCELLED` | Previously sold, cancelled (kept for audit, counts as not sold) |

Required attributes: `client`, `clientRef`, `blockExpiry` (mandatory in `BLOCKED`, and
shown everywhere as the client's **deadline**), `sellPriceCents`, `currency`, `owner`, `notes`.

**A block or a sale needs the agreed price.** *Block* and *Sell* are refused until the price
per night to the client is given — or, left empty, only where every night already carries
that same client's price, as when a block becomes a sale. This holds on the stock sheet and
on a sales request alike (§4.11). A request (soft) does not need one. (From Ami's review,
2026-09-30.)

**A block or a sale is always on a sales request** (the owner, 2026-11-24: "if a client has rooms
sold there HAS to be a sales request. Remember everything starts from the sales request"). On the
stock sheet *Block* and *Sell* need the client's request for the event — any not lost, contracted
included; the only one is chosen by itself — and are refused without one, unless every night is
already on one of that client's requests (a block becoming a sale). A client with no request at the
event is told to make one first.

**A block has one deadline: the client's deadline.** It is the date the client must decide
by, the block's own date (`blockExpiry`) — required when blocking, the one the deadline
warnings, the deadline dashboard and the coherence check with our option all run on, and
moved by *Extend the block*. Everywhere it is shown it is called the **deadline**: the
stock sheet's panel and hover card, the sales request, the history and the warnings (*"The
deadline is today (30 Sep)"*, *"The deadline passed on 13 Sep"*). `SOLD` means the client
has signed; there is no decision left to chase.

> **Change, 2026-10-01.** There used to be a second, optional date beside it — `dueDate`,
> "payment or decision deadline" — asked for on the same form. Two dates for one deadline
> was confusing, so it is no longer asked for. A value recorded before stays on the night,
> shown as **Payment due** wherever there is one, and still counts as a deadline while the
> night is blocked; it is simply never set again. (Resolves what was §9's open question on
> which deadline the due date was.)

Only `NONE`, `BLOCKED`, `SOLD` and `CANCELLED` are ever *stored* on a room-night: those are
the hard hold, and a night has at most one. `REQUESTED` is never stored there — a request
is a soft claim and lives in its own record, of which a night may have many (§4.3). It
appears in the list above because it is a value the *displayed* state can take.

A client is a global record, not a per-event one: the same federation comes back for the
next Games, and "what have we sold this buyer, ever" is worth being able to answer.

> **Change from the sheet.** Today a block may carry no expiry — the stock sheet renders it
> as *"blocked indefinitely"*. An indefinite block is inventory frozen for free and, worse,
> invisible to every deadline report. `blockExpiry` becomes mandatory; a genuinely
> open-ended block must be recorded as an explicit and reportable exception.

### 4.3 Exclusivity and contention — an important rule

- A room-night has **at most one hard hold**: exactly one client may be `BLOCKED` or
  `SOLD` on it. Attempting a second is a hard error.
- A room-night may carry **many soft requests**: `REQUESTED` is a *set* of client claims,
  not a state that locks the slot.

**Why:** two clients routinely want the same hotel before either commits. A single-valued
sales field forces us to either lose that information or fake a hold we do not have.
Modelling requests as a set makes **contention** — "three clients want 40 King Rooms at
Hotel Carmel on 12-Jul and we hold 30" — a directly measurable number, which is what
drives the acquisition push.

The *displayed* sales state of a room-night is the hard hold if one exists, otherwise
`REQUESTED` if any request touches it, otherwise `NONE`.

### 4.4 The position grid

The pair `(acquisition, sales)` yields the position — this is the stock sheet's icon
legend, made computable:

| acq ↓ / sale → | NONE | REQUESTED | BLOCKED | SOLD |
| --- | --- | --- | --- | --- |
| **IN_PROGRESS** | ⚙️ in progress | ⚙️ in progress | ⚠️ blocked by client, in progress with supplier | 🚀 **red** — sold, urgent supplier action |
| **OPTION** | 🕐 option held | 🕐 option held | 🚀 amber — client holds, we only hold an option | 🚀 amber — sold, option not yet exercised |
| **BOUGHT** | 🏠 We Lodge stock | 🏠 We Lodge stock | 🏠 stock, client blocking | ✅ bought and sold — all good |
| **NONE** | — free | ❗ demand with no supply line | ⚠️ hard hold, no supply | 🚨 **critical** — sold, nothing started |

**Severity** is a derived integer, used for sorting, colour and alerting:

| Severity | Condition |
| --- | --- |
| 4 · critical | `SOLD` and acquisition is `NONE`; or `SOLD` + `OPTION` where the option expires within the urgency window (§4.6) |
| 3 · urgent | `SOLD` + `IN_PROGRESS` |
| 2 · warning | `BLOCKED` + (`IN_PROGRESS` \| `NONE`); or `SOLD` + `OPTION` outside the urgency window |
| 1 · watch | `BOUGHT` with no hard hold (idle stock); any expiry inside the reminder window |
| 0 · clear | `BOUGHT` + `SOLD`; or `NONE`/`NONE` |

**Cells the severity table does not name.** The grid has sixteen cells; the table above
covers nine conditions. The rest were settled while building, reading the grid's own colours
as the intent:

| Position | Severity | Why |
| --- | --- | --- |
| `BOUGHT` + `BLOCKED` | 0 · clear | A block *is* a hard hold, so this is not idle stock |
| `BOUGHT` + `REQUESTED` | 1 · watch | A request holds nothing, so this is still idle stock — but somebody is asking, which is the cue to convert it |
| `OPTION` + `BLOCKED` | 2 · warning | The grid renders it amber, the same as `SOLD` + `OPTION` outside the urgency window |
| `OPTION`/`IN_PROGRESS`/`NONE` + `REQUESTED` | 1 · watch | Demand with no hold on either side. Worth seeing, not yet a problem |
| `OPTION` + `NONE`, `IN_PROGRESS` + `NONE` | 0 · clear | Normal progress with nobody waiting |

**How a deadline escalates.** §4.6 says the urgency window escalates severity without saying
to what. Concretely, and applied on top of the grid — a deadline can only make a position
worse, never better:

- inside the reminder window ⇒ at least **1**;
- inside the urgency window, **or already expired** ⇒ at least **2**;
- the grid's own rule still applies over that, so `SOLD` + `OPTION` inside the urgency
  window is **4** rather than 2.

**Priced below cost** (the owner, 2026-12-09: "I registered the buying rate higher than the
selling rate but nothing happened"). A night the client holds — sold, blocked or requested —
whose selling price is lower than our buying price, in the same currency, is at least **2 ·
warning** and says so: *Below cost: we pay US$ 1,725.00 a night, the client US$ 450.00 —
US$ 1,275.00 a night less*, on the stock sheet's cell, in the panel's *Recorded now*, and in the
position's warnings. While a price is being typed in the panel, the same sentence shows under it
before saving. It never stops the save — a loss can be deliberate. Across two currencies it is
not judged here (that takes the day's rate); the Position tab's margin shows it.

**Only binding deadlines are read.** An option expiry stops mattering the moment the night
is bought, and a block expiry the moment the block is lifted. A stale date on a state that
has moved on never colours a row or reaches the deadline dashboard.

This grid is the legacy `getStockTextFromRoomNight` / `getStockColorFromRoomNight` pair
turned into data instead of two parallel `if` ladders. Two behaviours worth keeping from the
old renderer: every cell names the **client** and the **binding deadline** ("Blocked by
CNOSF until 12-Jul; we hold an option until 09-Jul"), because that is what a rep needs in
order to act; and `REQUESTED` renders distinctly (🙋) rather than being folded into "nothing
is happening here".

### 4.5 Invariants

These must hold at all times; violating one is a blocked operation or a flagged record,
never a silent write.

1. **Single hard hold.** At most one `BLOCKED`-or-`SOLD` client per room-night.
2. **Slot uniqueness.** `(property, category, slotNumber, date)` is unique. One room-night
   record, one truth.
3. **Slot bound.** Slot numbers within a category may not exceed the category's
   `roomCount` unless the category's count is explicitly raised. **Lowering the count
   removes the rooms above it if they are empty** (Ami's feedback, 2026-10-25): a room is
   in use only if, on any night, it is in progress, on option or bought with the hotel,
   blocked or sold to a client, or requested — anything else (nothing started, released,
   a cancelled sale) is just a row on the sheet and goes, its nights with it; the ledger's
   entries stay. A room in use stops it, named with what holds it ("#4 (bought, sold)").
   The same goes for removing a whole room type. The count can be changed on the property's
   page or **on the stock sheet** — each room type's row shows its number of rooms ("5 rooms")
   with *Change* beside it (Ami, 2026-10-26).
   Releasing nights that were never bought says so and points there. **Select all** — *Select all 8 rooms* on a hotel's row, *Select all* on a room
   type's — selects every room, empty ones included, for the dates shown and opens the panel,
   so a buyout (an option on, or the purchase of, a whole hotel or room type) is two clicks
   rather than a drag across every row (Ami, 2026-10-26).
4. **Expiry required.** `OPTION` without `optionExpiry`, or `BLOCKED` without
   `blockExpiry`, is invalid.
5. **Deadline coherence.** `optionExpiry ≥ blockExpiry` on the same night. If a client's
   block outlives our option to supply it, we are promising something we may not be able
   to deliver — flag at severity ≥ 2.
6. **Exposure is legal but never invisible.** Selling before buying is allowed — it is the
   business — but every such night appears on the exposure report with a value attached.
7. **Dates are closed-open.** `checkIn < checkOut`; nights are `[checkIn, checkOut)`.
8. **State changes are append-only.** Every transition writes a ledger entry (§4.7).
9. **Currency consistency.** Buy and sell on the same night may differ in currency, but
   aggregation always states its currency; no implicit conversion. **The ≈ USD beside an
   amount in another currency** (2026-11-18) is a guide only: today's European Central Bank
   reference rate, fetched from frankfurter.dev (only currency codes are sent) and refreshed
   every six hours; the rate and its date show on hover. Nothing is converted or stored at
   it, and when the rate cannot be fetched the ≈ USD simply does not show. **One exception,
   a night's margin** (the owner, 2026-11-19: on the Women's World Cup "we buy in BRL and sell
   in USD"): where a night is bought in one currency and sold in another, its buying price is
   turned into the selling currency at the rate **locked when its contract was signed**
   (today's until then), so the margin is in what the client pays (§7). The money totals on the event's report also show their whole in ≈ USD beneath.

### 4.6 Deadlines

Two clocks per night, and **both are called deadlines** wherever they are shown: the
**option deadline** (`optionExpiry`, supplier side — when our option with the hotel runs
out) and the client's **deadline** (`blockExpiry`, client side, §4.2). A payment date
recorded before 2026-10-01 (`dueDate`) still counts while the night is blocked, as
*Payment due*, but is no longer asked for. (2026-10-01: "call it deadlines throughout".)

How worrying a deadline is follows two windows:

- **Reminder window** — 7 days out: the night becomes *Watch* (severity 1).
- **Urgency window** — 48 hours, today included: it becomes *Warning* (severity 2), and says
  so in words: *"The deadline is today (30 Sep)"*.
- **Passed** — the state is unchanged and the night stays a *Warning*, flagged *"The
  deadline passed on 13 Sep"*, in the user's face until someone extends, converts or
  releases it.

**What the levels mean**, said on every level badge when pointed at and on the Deadlines
page: *Watch* is worth knowing with nothing to do yet — a deadline 3 to 7 days away, our own
stock unsold, a client asking about rooms we hold; *Warning* needs action soon — a deadline
within 2 days or passed, or a client blocking or sold nights we have not secured; *Urgent*
is act now — sold while still negotiating with the hotel; *Critical* is act today — sold
with nothing secured, or a sale resting on an option about to run out.

The **Deadlines page** (an event's *Deadlines* tab) is a first-class screen: every deadline
**within the next month**, and every one already passed, soonest first, grouped by property
and client, with the value at stake. The summary at its top counts them as **Already
passed**, **This week** and **This month** — the pace the work is planned at (2026-10-01; it
used to be *within 48 hours* and *this week*). Looking a month ahead changes only what is
listed, not how worrying each one is: that is still the two windows above.

**One word: deadline** (the owner, "Deadlines reworked"). The hotel's date is *our option
deadline*; the date a client's block runs to is *the client's deadline* — the old *Block
runs to* is gone. A *due date* recorded on a night before contracts existed shows as
*Payment due (recorded earlier)*; payments now live on the contract (§7.1). *Watch* and
*Warning* are explained on the page: Watch is worth knowing with nothing to do yet (3 to 7
days away); Warning needs action soon (within 2 days or passed).

**Each deadline has an owner, and the owner is emailed** a month, a week and a day before it
(the owner, "Deadlines reworked": "Owner → who gets an email — 30d, 7d, 24h before"; built
2026-12-04). The Deadlines page shows the owner in its own column:

- an **option deadline** belongs to the rep named on those nights for the hotel; with nobody
  named, whoever looks after the property on the event (its account manager, §3.9);
- a **client's deadline** (and a payment due recorded earlier) belongs to the rep named on
  those nights for the client; with nobody named, the sales request's account managers,
  else the client's account manager;
- failing all of that, the event's accommodation managers — marked *standing in* — so no
  deadline goes unwatched.

The emails go out with the daily run at 06:00 UTC, **one per row of the Deadlines page** —
property, room type, client and date — never one per night, and each once: a deadline moved
to another date is reminded about afresh, and one added late (five days out, say) gets the
nearest reminder once, not the ones it missed. Nothing is emailed once a deadline has
passed; it stays on the page, flagged, until someone acts. They are in the bell too. The
days are fixed for everyone (contracts' payment and cancellation reminders keep their own,
changeable per contract, §7.1).

**Calendar reminders (carried over).** The add-on's most-used feature is a scheduled job
that writes option expiries into a shared Google Calendar. Keep it, with its aggregation
rule intact: **one all-day event per supplier per expiry date**, whose body carries the
number of rooms, the number of room-nights and the responsible rep — not one event per row.
Events are keyed `supplier::date` and reconciled on each run, so re-running never
duplicates them, and expiries already in the past are skipped.

Sales-side (block) reminders exist in the legacy code but are commented out — a direct
consequence of blocks being allowed to have no expiry. With `blockExpiry` now mandatory
(§4.2), block reminders ship on the same mechanism, keyed `supplier::date::client`.

**Not built.** The calendar sync itself needs Google credentials and a scheduled job, and
neither exists in this system yet. The deadline dashboard is built and carries the same
aggregation — one row per property per client per expiry date, with rooms, room-nights and
the value at stake — so nothing is invisible in the meantime; it just does not reach anyone's
calendar. The windows are 7 days and 48 hours as specified, but as constants in the code:
there is no screen for changing them yet.

### 4.7 Ledger and ownership

Every room-night change appends an immutable entry: `timestamp`, `actor` (the We Lodge
rep), `axis`, `from`, `to`, `affected nights`, `reason/note` — and **what it did to the
details**, field by field and value by value, with how many room-nights each: *"Sell price:
US$ 450.00 → €500.00 (6 room-nights)"*, *"Client notes: — → "Late arrival" (9 room-nights)"*.
So where a sold period is overwritten with different prices, "What changed" says exactly
which prices were replaced by which. Entries written before this was recorded say only
what they always said. This gives the "We Lodge Rep"
and "Inserted Date" columns of the spreadsheet a real home, and makes "who promised this
and when" answerable.

Every room-night also has an `owner` per axis — the rep accountable for chasing the
supplier and the rep accountable for the client.

**Undo.** Every entry also carries a snapshot of each affected night's fields exactly as
they were beforehand — not just the state label `from`/`to` already describe, but the
actual price, reference, owner, expiry and notes — which is what makes undoing a real fix
rather than a guess. Undoing an entry restores every affected night to that snapshot (or
deletes it, if the entry brought the night into being) and writes a further ledger entry
recording the undo — nothing is ever erased, only added to. It is refused, not
guessed around, the moment anything else still in force has touched the same night since:
the entry that brought rooms into inventory can no longer be undone once a sale has happened
against them, for instance. The fix at that point is to unwind the later action by hand, or
to undo it first — after which the earlier entry can be undone too: a change that has itself
been undone, and the record an undo writes, no longer stand in the way. So undoing the latest
change and then the one before it works, step by step. An entry can be undone only once, and
shows as *Undone* in "What changed" afterwards. An undo itself cannot be undone, so this can
never chain indefinitely.

### 4.8 Bulk operations are the primary interaction

Because the grain is a night, **no meaningful action is single-record**. The core mutation
is: *apply a state transition to a rectangle* — a set of slots × a date range — with the
state's required attributes, atomically. It either applies wholly or fails wholly, with a
per-night explanation of any invariant that blocked it.

Required bulk actions: acquire/option/buy, request/block/sell, extend a deadline, release,
re-price, reassign owner, shift dates (§6.5), and split/merge a hold across slots.

All of these are built except **shift dates**, which belongs with the Phase 3 simulation it
references, and **split/merge a hold**, which waits on open question 3 — whether a hold is
an object in its own right. Splitting a hold is nonetheless already possible through the
same primitive: release the client's hold on some rooms and sell on others, in two
operations. What is missing is doing it as one act with one ledger entry.

**A detail left empty keeps what each night has.** Applying a change to a stretch of nights
touches only what the change is about and what is filled in: selling nights again with just
a note leaves their prices, references and managers as they were, even where they differ
from night to night. A detail is removed only when it is cleared on purpose — emptied in a
box that showed it. One exception keeps the record honest: when a night passes to a
**different client** (a cancelled sale taken by someone else), the previous client's
reference, price, deadline, manager and notes do not carry over to the new one.

**A price showing in the box is always applied** (Ami, 2026-12-10: extending a block of parking
at 18 a night was refused for having no price, though 18 was in the box). The box starts with the
price the selected nights share; when the dates are then stretched past them in the panel, the
added nights take that price too. Nights that already have it are unchanged by it.

**Different rates for different dates.** A stay often has a pre rate, the event rate and a
post rate. Wherever a change takes a price per night — buying, an option, negotiating,
requesting, blocking, selling, re-pricing — *Different rates for different dates* turns
the one price into **periods**, each with its own dates and price: *Split* cuts a period
in two, and moving where one ends moves where the next begins. Together they must run from
check-in to check-out with no gap and no overlap, and each needs its price — otherwise it is
refused, with the reason under the price, and nothing changes. The change is then applied
period by period, each with its price, as **one step, all or nothing**, writing one ledger
entry per period. The stay is still drawn as one booking on the sheet: a block only splits
where the client, the status or a warning changes, never the price. The same is offered in
a sales request's *+ Add rooms* (§4.11). (2026-10-01.)

**Updating a detail without disturbing the rest.** *Update supplier details* and *Update
client details* change only what is filled in — a note, a price, a reference, a manager —
across the whole selection, and never the status. The client side only applies to nights a
client holds. Filling in nothing is refused, since there would be nothing to change. (From
Ami's review, 2026-09-30: adding a note to a long sold stay used to mean re-entering it
and overwriting prices that varied by date.)

A refusal names the rooms, not each night separately: twenty-one identical lines for one
room is a wall rather than an explanation, so consecutive nights failing for the same reason
collapse into one line naming the range.

There are two ways in, and one mutation behind both: the stock sheet, where the rectangle is
selected by hand, and a sales request (§4.11), where the rep says a room category, a
number of rooms and a stay and the system picks the rooms. Neither has a rule the other
lacks.

**A block tells the supplier: the blocking task** (the owner, 2026-11-23: "When we block a
room for a client on the inventory sheet this should create a blocking task for the
supplier"). Blocking rooms for a client on the stock sheet makes a *Blocking* task —
*Block <hotel> for <client> — <event>* — saying which rooms, which nights and the client's
deadline, and asking for the hotel to hold them. One per hotel, client and event while it is
open: blocking more rooms there for the same client adds them to it as a comment rather than
making another. It goes to **the hotel's account manager on the event** (set on the hotel's
Contracting tab for that event — the owner, 2026-12-17: "assigned to the appropriate account
manager"), else whoever has those rooms with the hotel (their acquisition rep), else whoever
handled the hotel's contact task for the event, else the event's accommodation managers, else
the person who blocked; they are notified. Amending a block already in place — a note, a price,
a reference — makes no task, since the hotel has nothing new to hold. **Since 2026-12-17 it is
made however the rooms are blocked**: on the stock sheet, from a sales request (rooms added as
blocked, or requested rooms turned into a block), by an offer that blocks rooms, or by Claude.
Extending a block makes none.

#### Moving a booking to another room (2026-11-27)

The owner, on Ocean Luxury Lofts and Suites: "we sold them 201, 202, 203 and 204, but the hotel
has changed it to 202–205 — we should be able to update this easily and it should change in
inventory." Select one room's nights on the stock sheet; the panel offers **Move this booking to
another room…**: choose any other room at the same property — those not free on every one of
the nights are shown but cannot be chosen — and **Move**. Everything on those nights goes with
it: bought or not and under which contract, held or sold and to whom, prices, notes, the sales
request, and the rooming list's guests staying in those nights. They are the same nights, now
in the other room, so their history stays with them; the move is one entry in the stock sheet's
history (not undoable — move it back the same way) and in the property's history. **Nothing is
overwritten**: if the room moved to has anything bought, held, requested or sold, or guests, on
any of the nights, nothing moves and it says from which night. A swap of two booked rooms is two
moves through a free room.

**Building numbers on the stock sheet** (2026-11-27). A room whose building number is known
(entered on the rooming list, §6.9) shows it as its row's name — *202 #1* — with our own room
number beside it in grey; rooms without one stay *#1*, *#2*. **One room type per kind of room,
not per apartment**: Ocean Luxury Lofts and Suites had been set up with each apartment as its
own room type (201 … 306). On the owner's instruction (2026-11-27) it is now **Standard
Apartment**, 10 rooms numbered 201–205 and 301–305 by the building, plus **Two-room apartment**
(306); the apartments' sizes are kept in the room type's notes. The client's booking in 201 is now
in 205, as the hotel changed it, its offer reads four Standard Apartments per period, and the
four apartments 202–205 are bought under the hotel's contract at $315 a night (232 room-nights).

### 4.9 The general audit trail

The ledger (§4.7) only ever describes a room-night. Everything else that changes — a
scouting status, a room category's contract status, a property, client or event edit —
appends its own entry to a separate, general audit trail: `timestamp`, `actor`, which kind
of thing changed and which one, a one-line summary, and — for an edit — one line per field
that actually changed, old value to new. Like the ledger, it is append-only: nothing is
ever edited or deleted once written, including by the thing it describes being deleted
itself (removing a property or a scouting entry does not take its history down with it).

**On screen it is always folded** (the owner, 2026-10-14): at the foot of a sales request,
task, client, event or contract — page or popup — a single quiet line, **▸ History (16)**,
opens it on a click. Every page made from now on shows its history the same way.

Two things this deliberately does not do, both because they are more than today needs:

- **No field-level diff of nested structures.** A property's room categories or contacts
  changing is recorded as "Room categories updated" / "Contacts updated", not a diff of
  every field of every category. The room-night ledger already gives a full account of
  everything that happens to a category's actual inventory; this is enough to know *that*
  the shape changed, without re-deriving a categories-only diff engine.
- **No undo.** Unlike the room-night ledger (§4.7), nothing here can be restored — this is
  a record of what happened, not a mechanism for reversing it. A mistaken property edit or
  status change is fixed by editing it again, by hand.

Where it shows up: a property's own page, a client's own page, and an event's edit page
each show their own history; a scouting entry's row on the Properties tab shows both its
own status history and the status history of every one of its category contracts, merged
into one list, since both are edited in the same place.

### 4.10 Clients and their contacts — the sales CRM

> **Partly built.** Clients with their details and contacts, and search by company or by
> person, exist. **The Gmail link below is built and switched on** (2026-11-10, §12). Clients' contracting
> details are built (2026-11-12). **monday.com's clients and people were imported on the live site on
> 2026-11-12** (see *Bringing in monday.com's clients* below).

This replaces the team's monday.com CRM. **A client and a company are the same thing.**
There is one list: a broadcaster we are still courting and a federation that has bought
three hundred room-nights are both clients. A lead becomes a customer by being sold to,
not by being moved to another list, so its contacts, its history and its bookings stay on
one page throughout.

**A client** has a name, a short name for the stock sheet, a **category** — *Broadcaster*,
*Federation / NOC*, *Sponsor*, *Event organiser*, *Agency*, *Corporate*, *Technical supplier*
(overlay, broadcast-tech and other companies working at the event), *Media* (press that is
not a broadcaster), *Other* or *Private person* — an
**account manager** (the colleague who looks after it), its general phone, general email
and website, and notes. Each is changed with **Edit** on the client's *About the client*
card, and each change is recorded in the client's history.

**A contact** is a person at a client: name, title, email, mobile, phone, **type** — *Lead*,
*Qualified lead*, *Customer*, *Partner* or *Other*, which is where that person stands with
us — **priority** (*High*, *Medium*, *Low*), their own account manager, and comments. A
client has any number; they are added, changed and removed in the *Contacts* table on the
client's page, and the history says which was added, changed or removed and what changed.
A person belongs to one client: someone who moves company is removed from one and added to
the other.

**Contacts are added with the client** (Megan and the owner, 2026-12-02: "when I add a company as a
client, there's no option to immediately add a contact"). *+ Add client* on Sales › Clients has a
*Contacts* section under the company — name, title, email, mobile and phone, and *+ Another
contact* for more — all optional and saved with the company in one go, each with the company's
account manager. A row with details but no name is refused, saying so. Type, priority and comments
are set on the client's page afterwards. (The new-client popup on a sales request already takes the
person asking.)

**Where it lives.** **Sales** in the menu opens a panel, as *Events* does, with two pages:
**Requests** — the sales requests (§4.11), with how many are open — and **Clients**, the
clients and the people there. When follow-ups are due or overdue, the panel says how many
at the top, and it has a way to register a new sales request.

**Searching.** The Clients page searches as you type, in two views:

- **Companies** finds a client by its own name, short name, general email or website —
  *or by anyone who works there*: searching "Michelle" finds Network Ten Paramount, with
  "Michelle Marchingo, Production Manager" written under its name, so it is plain why it
  matched.
- **People** lists everyone at every client, found by name, email, title or number, or by
  their company's name, each with the company they are at.

Both lists are in alphabetical order as people read it — *adidas* among the A's, not after Z, and
*Österreich* with the O's. The list shows **50 at a time**, a page each, with *Previous* / *Next* and page numbers
above and below the list, and how many there are in all ("51–100 of 1,424 clients"); a new search starts again at
page 1. (Before 2026-11-12 the list stopped at the first 300 without saying so, which hid most of the
clients imported from monday.com.)

**Filters, sorting and handing a client over (2026-11-12).** Above the list, **Every category** and
**Every account manager** (or *Nobody yet*) narrow it — and, with the search and the tab, they
**stay as set until *Reset filters***, in each person's browser (the team, 2026-11-12) — only when **Remember filters** is ticked on the page (the owner, 2026-12-04: "for the most part this thing is annoying"); otherwise the page opens with its filters clear (the tab is always kept); on the People tab the category is the
company's and the account manager the person's own. **Clicking a column heading sorts by it** — a
second click turns the order round; blanks always go last, and ties are in name order. The
**account manager** is changed straight from the list, as on the sales board: click the name (or
*+ Assign*) and pick a colleague; the client's history records it.

**Quick view (2026-11-12).** Clicking a client's name in the list — or a person or their company on
the People tab — opens a quick view over the page instead of leaving it: the client's category and
account manager, its **open sales requests** (each with its stage, a click opens the request) and its
**contacts** with title, email and numbers. **View full page** opens the client's own page;
Cmd/Ctrl-click on a name still opens the full page in a new tab. Long client names are cut short
with "…" so the category sits close; the whole name shows on hover.

Beside each client, the list shows its category, account manager and number of contacts,
the **room-nights sold** — nights the client has bought from us; nights they have only
blocked, and cancelled ones, are not counted — and the **sales requests open** (still open:
not signed, not lost; the owner, 2026-11-12 — it used to count the stock sheet's soft room
requests). The client's own page shows the same two figures.

The category, type and priority lists are a first draft taken from the monday board; they
are expected to change once the team has used them.

#### Contracting details (2026-11-12)

The owner: "clients need to have contracting details on OS." A client's page has a
**Contracting details** card — the legal entity a contract is signed with: **trade name**,
**company address**, **VAT number**, **registration number**, **name and designation of
signatory 1 and signatory 2**, and — since 2026-12-04 (the owner: "clients have different needs
of where we send invoices") — **where to send invoices**: an email address, a portal to upload
to, a PO number to quote. These are the same details, in the same words, as the company
part of a sales request's contracting details (§4.11), and the two are tied together:

- **A request starts from the client's.** When a request has no contracting details of its
  own yet, its contracting link and its rate card show the client's, already filled in, so a
  returning client only checks them.
- **What the client sends is kept on the client.** When a client sends their details — through
  the contracting link or from a rate card — they land on the request as before *and* replace
  the client's, so the next request and contract start from the latest. The client's history
  records what changed.
- A colleague can add or change them with **Add**/**Edit** on the card; each change is in the
  client's history.

The request keeps its own copy: a contract is drawn up from what the client confirmed for
*that* request, even if the client's details change later. Our terms (property, payment
schedule, cancellation) stay on the request only.

**The people they name become the client's contacts** (the owner, 2026-11-27: "when a client
sends any contact details, like who to contact, this needs to be added to the database"). Each
*contact person* the client sends — name, job title, email — and each signatory (job title
"Secretary General — signatory") is added to the client's **Contacts**, with the request's
account manager and the comment *From their contracting details, through the link* (or *from
the rate card*). Someone already there — the same email, or without an email the same name —
is not added twice: only an empty job title or email is filled in. The client's history and the
account managers' email say who was added.

#### Bringing in monday.com's clients (2026-11-12)

monday kept **people, not companies**: its *Contacts* board (about 2,000 people) has no
"works at" column, whereas here a client comes first and its people hang on it. So the import
works each person's company out backwards, from three clues:

1. **The deal they are linked to** on monday's *Sales Requests* boards — the deal's name is the
   client ("New Zealand Olympic Committee"). Someone linked to deals of several different clients
   (an agency, say) is placed by email instead, so they do not glue those clients together.
2. **Their work email's domain** — everyone @tv2.dk is at the same company. When no deal names
   the company, its name is guessed from the domain and flagged for a proper name.
3. **Neither** — a personal mailbox (Gmail, Hotmail…) or no email and no deal: listed for a
   colleague to place by hand.

People who share a deal or a domain end up at the same company. A company that is already in
WeLodge OS — same name or short name, or a contact there with the same email domain — gets the
people added to it rather than a copy; a person whose email is already here is skipped.

The owner's decisions (2026-11-12):

- **Vendors and suppliers are left out** for now — monday's *Vendor* and *Supplier* types.
- **monday's categories** become: Federation, NOC, Olympics, Football Association → *Federation /
  NOC*; Broadcaster → *Broadcaster*; Sponsor → *Sponsor*; Press/Other Media → *Media*; Technical
  Supplier → *Technical supplier*; Travel Agency and Sports Marketing → *Agency*; EXPO, America's
  Cup and Other → *Other*. In monday the category is on each person; here it is on the company,
  so the company takes its people's most common one, and a company whose people disagree is flagged.
- **Tags are dropped.**
- **Proper names and missing categories were suggested** for the companies monday had no deal for
  (about 1,340, named only by an email domain — "dfb.de" becomes *Deutscher Fußball-Bund (DFB)*),
  each with a confidence; the owner accepted the names. Where monday's category was plainly wrong —
  a federation labelled *Broadcaster*, a dairy labelled *Federation* — it was corrected (37
  companies); the review says "corrected (monday said …)".
- **Account managers:** monday's *Volki* and *Volkhard Bauer* are one person. Anyone without a
  WeLodge OS login is left blank, as is monday's "admin".
- Type: *Customer* and *Qualified lead* carry over; priority, title, email, mobile, phone and
  comments carry over as they are. The account manager carries over where that colleague has a
  WeLodge OS login, and is left blank where not.
- The same person twice (same email) becomes one person, the newest kept and gaps filled from the other.
- **Contracting details** typed on a client's monday deal (trade name, VAT and registration
  numbers, address, signatories) go onto the client.

**What the import does.** It only adds. A new company becomes a client with its category,
account manager and any contracting details; a client already here keeps everything the team has
typed and only has blanks filled in. Each person is added under their company, unless they are here
already (the same monday contact, or the same email). The client's history says *Added — imported
from monday.com* and lists the people imported. People nobody could place, and vendors and
suppliers, are not imported. Running it twice adds nothing the second time.

**First a review, then the import.** A dry run reads monday and the database and changes nothing.
It writes a review: every company it would create or add to and where the name came from, who goes
under each, who could not be placed, who was left out, and which duplicates were merged. The team
checks and corrects it; only then, on the owner's go, is it imported — locally, then on staging,
then live. Each person remembers the monday contact they came from, so a second run never adds
them twice.

#### Emails from Gmail (2026-11-10)

In monday, a client's page and each deal showed every email the team had sent to or received
from its people, linked from each person's Gmail and "Can view: Everyone". WeLodge OS does the
same (the owner's choices, 2026-11-10: on the sales request and the client; the last month at
first; everyone sees them):

- **Each colleague connects their own Gmail**, once, with *Connect Gmail* on **My profile →
  Gmail**, and can disconnect at any time. Google asks them to allow **read-only** access;
  nothing is ever sent, deleted or changed in anyone's mailbox. Nobody's mailbox is read
  without them connecting it. Google's key to it is kept encrypted.
- **Until they do, a card asks them on every page** (the owner, 2026-11-10: on My profile alone
  it was lost): *Connect your Gmail*, in the bottom-right corner, with **Connect Gmail** and
  **Not now**, which puts it away for a day in that browser. Not on My profile itself, and not
  while Gmail is not switched on for the system.
- **Only emails with a known contact are brought in.** The system asks Gmail only for messages
  from, to or copying the email address of one of our clients' contacts — nothing else in a
  mailbox is read, let alone kept. **The first time**, a mailbox's last month is brought in;
  after that, what is new since its last sync. **A contact added later** has their last month
  brought in at the next sync, so an email with a new person appears once they are added as a
  contact. The same email in two colleagues' mailboxes is kept once and says it was found in
  both.
- **What is kept of an email**: who sent it to whom and who was copied, when, the subject, and
  its text — as plain text, never shown as a web page — with the names of any attachments (the
  files themselves stay in Gmail: *Open in Gmail* opens it there, for the mailbox's owner).
- **Who can see them: everyone who signs in**, read-only, like everything else in the system
  (§2.5) — monday's *Can view: Everyone* (the owner, 2026-11-10, answering the open question
  of keeping one's emails private: no *Only me*).
- **Where**: newest first, each opening to its full text — on **each sales request, its
  *Emails* tab** (every email with that client's contacts), and on **the client's page**, with
  a choice of one contact for just that person's emails. Which client an email belongs to is
  worked out from its addresses each time, never stored — so it shows wherever its people are
  contacts.
- **When emails come in**: opening a request's or client's emails brings the team's mailboxes
  up to date — each at most every ten minutes; *Sync now* does it at once; and every morning's
  run catches up all of them. My profile shows when a mailbox was last synced, how many of its
  emails are in, and why the last sync failed, if it did. **Disconnecting** stops a mailbox being
  read; the emails already brought in stay, as the team's record.
- **Properties and providers too** (the owner, 2026-12-01: "we want to see emails shared with
  properties and providers like on the sales side"). The contacts of properties and providers,
  a property's general and contracts email and a provider's contracts email are brought in the
  same way — a colleague's own address never, as that would be their whole mailbox. A property's
  page has an **Emails** tab, second after Updates: every email with its contacts, its general
  and contracts email and its provider's contacts, with a choice of one contact (the provider's
  marked with its name). A provider's page has **Emails** under its updates: every email with
  its contacts and its properties'. A contact added later has their last month brought in at
  the next sync, as for a client.
- **Contractors too** (2026-12-14): their contacts', general and contracts emails are brought in
  the same way and shown on the contractor's page (§3.11).
- **One mailbox further back, with its attachments** (the owner, 2026-12-15: "Louis email — make
  it one year back please. And include attachments"). Each person has their own span, a month
  unless set otherwise, and whether their attachments are kept. **Louis's** mailbox is read a
  year back, and its emails' attachments are put in the site's private file store (§2.8). On
  the email they're links that open the file for anyone signed in, like other stored files.
  Pictures set in an email's body under 100 KB (logos, signatures) and files over Gmail's 25 MB
  limit are not kept. An email Louis already had is given its files at the next sync, once.
  The same email in a colleague's mailbox shows the same files. Others' attachments stay in
  Gmail, and their names are still listed. My profile tells the person their span and whether
  attachments are kept. Set in the data, by a migration (2026-12-15), not on a page.
- **Claude** (§2.10) can read a request's, a client's, a property's or a provider's emails too.
- **Writing emails from the system** (monday's *New email*) is not part of this. Replies are
  written in Gmail as today, and appear here once sent.

**Switched on 2026-11-10** by the owner in Google Cloud (the project of the WeLodge sign-in):
the Gmail service enabled, read-only mail access allowed on the Workspace-only (Internal)
consent screen, and the return addresses for the live site, staging and a laptop added. The
owner's mailbox connected on staging the same day.

### 4.11 Sales requests — from first interest to signed

> **Built.** Registering a request, its stages, follow-ups and contracting details, the
> list, each request's page, the link for a client to fill in their own contracting
> details, and the rooms behind a request. The import from monday.com's *Sales Requests*
> board (206 deals) is built — *Importing from monday.com*, below; what has been run on the
> live site is said in §12.

**A sales request is a client's interest in accommodation, followed from the first enquiry
to its end.** It replaces monday's *Sales Requests* board, which calls one a *deal*. It is
registered the moment a client shares initial interest — before we know whether we can
help — so that every enquiry is followed through: to completion, to a released block, or
to the client never coming back. The list is how the team sees what is open, who to
follow up with, and for whom we still need to find units.

It is the commercial conversation, not the rooms. A room-night's own *Requested* (§4.2) is
a soft claim on one particular night; a sales request is the whole enquiry those nights
come to belong to.

**Selling from the request: its rooms are the inventory.** A request's page has a **Rooms**
card, and it is where the rooms for that request are requested, blocked and sold — in the
event's inventory itself, not in a copy of it. There is no separate step of going to the
stock sheet and doing it again. **The card shows only once the request has rooms** — blocked
by an offer, sold on signing, or a client's loose holds to tie (the owner, 2026-11-10: the
empty card was noise); until then the way to rooms is *Make an offer →*, and rooms can still
be held by hand on the stock sheet for the request.

- **+ Add rooms** takes a room category of the event, how many rooms, check-in and
  check-out, and what to do: *Request* (a soft claim that locks nothing, §4.3), *Block*
  (with the client's deadline, which is required, §4.2) or *Sell*, with the price per night
  to the client and the client's reference if there is one. Before anything is done it
  says how many of that category's rooms are free for every night of the stay, how many of
  those we have bought, and — if fewer are bought than asked for — that blocking or selling
  them sells ahead of what we hold and makes us short (§4.4).
- **The system picks the rooms**: ones free for the whole stay — in inventory every night,
  and held by no other client — first the rooms this client already has the night before
  check-in or on check-out night, so a stay booked in periods carries on in the same rooms
  and reads as one booking on the stock sheet (the owner 2026-11-30: FDFA's third period
  landed one room over and looked like 11 rooms instead of 10); then bought ones, then the
  lowest room numbers. The
  message afterwards names them (*"Blocked 4 rooms (#1, #2, #3, #4) — 32 room-nights"*). A
  room this client already holds **or has already requested** on any of those nights is not
  picked again — so an offer's lines, requested one after the other, each get their own rooms
  (fixed 2026-12-07: Paramount's seven lines, 16 rooms at peak, were all requested onto rooms
  #1–#6, and blocking them blocked only 228 of the 516 room-nights). If not enough
  are free, nothing is done, and it says how many are.
- **Each row of the card** is one room category in one state — requested, blocked, sold or
  cancelled — with how many rooms and room-nights, the stay from first check-in to last
  check-out, the price per night, and what the rooms come to in all. The row moves the
  rooms on: a request is **blocked**, **sold** or **withdrawn**; a block is **sold**,
  **extended** or **released**; a sale is **cancelled**. A sale keeps the block's price,
  reference and account manager unless a new price is given. A request that becomes a
  block or a sale is withdrawn as a request at the same time, so a night is not both.
- **After a block or a sale**, the card offers to move the request on — *Mark the request
  Blocked*, *Mark the request Signed* — with one click. It never does so itself: the stage
  is still the rep's call (above).
- **Every one of these goes through the inventory's own rules** (§4.3–§4.5): one hard hold
  per night, the moves the sales axis allows, a block needing its date. It is written to
  the event's ledger like any change on the stock sheet (§4.7), undone there the same way
  — an undo puts the rooms back on the request they were on — and recorded in the
  request's own history as well.

**Nights know their request.** A blocked or sold room-night, and a client's request on a
night, carry which of the client's sales requests they belong to — always one of that
client's own, for that event; anything else is refused. So a client with two requests for
one event — a second phase, say — sees each one's own rooms. On the stock sheet, requesting,
blocking or selling for a client asks which of their open requests for the event it is for,
and picks it when there is only one; it can be left as none. Releasing a block unties it
from the request; a cancelled sale stays on it, as the client stays on the night (§4.2).
Where a client has holds or requests on the event that belong to no request — made on the
stock sheet before this, or left as none — the card says how many and offers to **tie them
to this request**; that is written to the ledger too. Nothing about the rooms is stored on
the request, so it cannot disagree with the stock sheet. (The list of requests showed each
one's nights sold and blocked until 2026-11-10, when the owner took that column — and *Days
open* — off the list to clean it up; a request's rooms are on its own page.)

**Where a request stands** — its *stage* (the owner's set, 2026-10-11, replacing Rate card
sent, Blocked, Signed, Released and No reply):

| Stage | Means |
| --- | --- |
| *Initial interest* | The client has asked; we are finding out exactly what they need. Monday: *Discovery* |
| *Specify* | The details are in; we are sourcing properties and preparing a rate card. Reached on its own when the details are given |
| *Proposal sent* | The client has a rate card and we are waiting for their answer. Reached on its own when a rate card's link is made — and, from *Initial interest* or *Specify*, only once one has been |
| *Negotiation* | The client is interested and terms are being agreed — rooms may be held for them |
| *Contracted* | Closed: the client has signed — and their contract is registered against the request (below) |
| *Lost/Declined* | Closed, with the reason: **Declined** (went elsewhere or dropped the plan), **No reply** (never came back to us) or **Released** (let their block go) |

When the stages changed, every request was carried over: *Initial interest* with its
details in → *Specify*; *Rate card sent* → *Proposal sent*; *Blocked* → *Negotiation*;
*Signed* → *Contracted*; *Lost*, *No reply* and *Released* → *Lost/Declined*, the old stage
kept as its reason (*Lost* as *Declined*).

**A request's page is a header and tabs** (the owner, 2026-11-10: the long page of cards was
clunky — like a monday item instead). **The header**: the client, event and contact; the
stage (below) with its buttons; and the facts most looked at — the **account manager**,
changed right there, the follow-up with its next step, the value, and the contact with their
email. **The tabs**, in the order a request is worked:

| Tab | What is on it |
| --- | --- |
| Overview | What they asked for and the request in detail (with *Email the client*); on the side, **Next** — one pointer from where it stands (get the details; make an offer; see their answer; the offer is out), with the button to go there — the follow-up, the details, and *Delete* |
| Updates | The request's Updates (§2.6), how many in the tab's name |
| Offer & contract | The offer or *Make an offer →*, the client's rate card answer, the client's contract, rate cards sent and the rooms — "n new" in the tab's name while an answer is unread |
| Contracting details | The company details for the lawyers, the client's link to fill them in, *Summary for the lawyers* |
| Tasks & quotes | The sourcing and hotel tasks, and hotels' quotes for the request |
| History | Everything that changed on it |

The tab is kept in the page's address (…/sales/…#updates), so a link or a reload opens the
same one. Nothing was taken off the page; it was rearranged.

**On a request's page the stage is a progress bar** (2026-10-03): *Initial interest →
Specify → Proposal sent → Negotiation → Contracted*, the steps passed ticked and the current
one marked, each a click away. The next move is a button — *Mark specify*, then *Mark
proposal sent*, then *Mark negotiation* or *Mark contracted*, then *Mark contracted*. **Mark
as…** (2026-10-30, Megan's testing; it was *Close as…*) offers two kinds of thing:

- **What an open request is waiting on** — **Contract sent** (the agreement or addendum is
  with the client; we are waiting for the signed copy), **Waiting for approval** (the
  client is getting it approved on their side) or **Pending** (on hold, waiting on
  something else). It shows beside the stage — on the request, in the list and on the
  client's page — with the day it was marked, and can be cleared. **It never moves the
  stage**: a rep marking *Contract sent* on a request still at *Specify* leaves it at
  *Specify*. It is cleared when the request closes. It is the rep's marker, separate from
  the offer's own *Agreement sent* (§ The agreement), which is still marked on the
  agreement.
- **Lost/Declined, and why** — as before.

A request closed that way shows as such — "No reply — closed on 3 Oct" — with *Reopen*,
which takes it back to *Proposal sent* if one was sent, else *Specify* if its details are
in, else *Initial interest*. A contracted one shows every step done.

The stage is changed by hand, with one click, in any direction — except that *Proposal
sent* is reached from *Initial interest* or *Specify* only once a rate card has been sent:
the button says so otherwise. Moving to *Proposal sent* dates the proposal today, unless a
date is already there. Moving to a closing stage records the day it closed; reopening clears
that. Two moves are made for us: **giving the request's details** takes it from *Initial
interest* to *Specify*, and **making a rate card's link** takes it from *Initial interest*
or *Specify* to *Proposal sent* (the rate card below). Nothing else moves a request on its
own — a block that has passed its date is not released by the system (§2.4). After blocking
rooms the request offers *Negotiation*, after selling them *Contracted*.

**Contracted needs the client's contract.** A request can be marked *Contracted* only once a client
contract (§7.1) is registered against it — the client's, for the request's event — so
there is always a contract whose payments and cancellation deadlines are followed. Clicking
*Contracted*, or *Mark the request Contracted* after a sale, marks it at once when there is one.
When there is not, it asks for one instead:

- **Sign under a contract already registered** — any of the client's contracts for the
  event not yet tied to a request; choosing one ties it to this request and marks it
  signed.
- **Register the contract** — opens the new-contract form for this client and event, worth
  the request's value, and saving it marks the request signed in the same step. Its payment
  and cancellation terms are added next, on the contract.

A request with no event cannot be signed until its event is chosen, as a contract is for an
event. Requests marked signed before this rule (2026-10-02) keep their stage; their
*Contract* card says, in red, that no contract is registered, with a link to register it.

**From enquiry to sales request** (the owner's description, 2026-10-03). A request runs the
whole way: a client's first, vague interest ("about this many rooms, near this place, for
these dates"); the sales manager getting the details, by a call or by email; properties
proposed; and, at contracting, the client's legal details sent to our lawyers to draw up
the contract.

- **An enquiry** is registered with just the client, what they asked for in their own
  words, an account manager, and a date to follow up. Registering it opens its page; from
  the click until that page is there, the button reads *Opening the request…* and cannot be
  pressed again, and the page shows *Opening the request…* while it loads (2026-10-30: the
  page took long enough to appear that a new request looked as if nothing had happened). On that date the account manager is
  reminded (§2.9) — once for each date set — until the request closes.
- **Getting the details.** On the request, **Email the client** opens the account manager's
  own email with a message already written — to the contact's address when there is one —
  with their **link to book a call** (each person keeps theirs on *My profile*: a Google
  Calendar appointment page, Calendly or similar) and/or a **form to tell us their needs**:
  a private link, like the contracting one, which the client opens without signing in.
  They check it and send it from their own mailbox. The link can also be made on its own,
  copied, or switched off.
- **The details** are fields of their own: **the units and periods, as lines** — each
  line a number of **units**, a type chosen from **hotel rooms** (single, double, twin,
  triple, suite) or **apartments** (studio, 1 to 4 bedrooms) — or *something else*, in
  words — and an arrival and departure, picked on a small calendar that opens on **the
  event's month** (a later line's on where the line before ends; a departure's on its
  arrival) rather than on today's — the dates themselves start empty, so nothing is
  assumed. Its header has **a month and a year to pick from** beside the arrows (the owner,
  2026-10-18), so a date years ahead is two clicks; with no event on the request it opens
  on today's month. **A unit is one hotel room or one whole
  apartment**: a 3-bedroom apartment is 1 unit, and the form says so beside the word
  (2026-10-03; "rooms" misled). How many people each was asked at first and dropped the
  same day as unclear; *+ Add another period or room type* adds a line, starting where
  the last one ended, so a pre period or a second room type is simply another line (the
  owner's call, 2026-10-03) — the **budget** (an amount and currency, per room per night, per person per
  night, or in total — the currency starts as the event's country's: dollars for Los
  Angeles, francs for Switzerland, euros where it is not known), **close to** (the event's
  places of interest, chosen from a dropdown that searches as you type, the chosen shown as
  tags with × to take one off — the owner, 2026-10-15, as forty venues as buttons was a
  wall; and **places of the client's own** — their office, a team
  hotel — found by typing the address, or by clicking the spot on a map, each kept with
  its position so it can be measured from), and the **client's comments**. Requests that had one number of rooms and
  one arrival and departure kept them as their first line. They are
  filled in by us after a call (*Fill in after a call*), or by the client on their needs
  form — which lands on the request, says so, and tells the account manager.
- **Several locations on one request** (the owner, 2026-11-24: a client often needs rooms
  in more than one place — "15 rooms at UCLA, 20 beds near Sailing, 10 near Rowing"). The
  details are grouped by **location**: each has its own **close to** places, its own
  **units and periods**, and with more than one, a **name** ("UCLA", "Rowing") and **notes
  for this location** ("all in one building", "they have a van to the venue").
  *+ Add another location* adds one; *Remove* takes one off (asked first when it has
  anything in it). A request with one location looks as before, with *Close to* above the
  units. The **budget, preferences and client's comments stay one per request**, and **all
  locations are contracted under one agreement** (the owner, 2026-11-24) — the offer,
  contract and rooming list see the request's units all together, as before. The request's
  page shows each location under its name (📍 UCLA · location 1 of 3) with its units,
  places and notes; the client's needs form has the same boxes. A location with no name is
  called by its places ("Near Long Beach Arena"), or "Location 2". Requests from before
  locations became one location holding all their details.
- **The sourcing task.** When a request for one of our events becomes a sales request, a
  task goes on the task board on its own (§2.8): *Source accommodation for [client] —
  [event]*, of type *Sourcing*, given to the **event's accommodation managers** and asked by
  its **project lead** (both set in the event's settings, *Team*), tied to the event, the
  client and the request, with the units and periods, budget, places to be close to and
  the client's comments written into it as they were then — the request itself always has
  the latest. The accommodation managers are told they have a task, and the project lead
  that a new sales request has come in (§2.9); with no accommodation manager set, the task
  waits unassigned and the project lead is told to give it to someone. **One task per
  location** (2026-11-24): a request with three locations makes three sourcing tasks,
  *Source accommodation for [client] — [event] · [location]*, each with only that
  location's units, places and notes (plus the shared budget, preferences and comments), and
  a line naming the other locations — "each has its own sourcing task; all go under one
  agreement". Its *Where to source* map and nearby properties are measured from that
  location's places only, and a *Get rate* or *Hotel contact* task made from it carries the
  location, so the email to the hotel lists only that location's units. The project lead is
  told once, when the request first comes in. Sending the details again makes no second task;
  a location added later gets its own task then; a location removed leaves its task on the
  board, no longer tied to a location, for the team to close. A request whose event is only
  chosen later gets its tasks then. A request not for one of our events gets none. **The request's
  page links to it** (2026-10-07): a *Tasks* card at the top of its right-hand column shows
  the sourcing task — its status, who has it, *Open the sourcing task* — and under it the
  hotel contact tasks that came out of it, each a link with its status.
- **Where to source**, on the sourcing task: a map with the places the client wants to be
  close to (or, if they chose none, the event's own, said so), and **the properties we
  already have** around them — within 15 km, or on the event already — as pins and a list,
  each judged against the request in four plain checks, said in words: **how far** from
  the nearest of their places (within 8 km counts), **the kind** (hotel rooms, apartments,
  or an aparthotel for either), **the units** (all its room categories together, against
  the most units on any one line), and **the price** (its lowest event rate on the request's
  event — agreed or quoted, §3.9 — or, for a property scouted before the event rate, its old
  indicative price, said so; against a
  budget per room per night in the same currency). *Fits* when every check passes; *Not
  enough known* when none fails but some could not be made (no price, no unit count); *Fits
  in part* when one fails; *Does not fit* otherwise. Only the ones that *fit* are shown at
  first, on the map and in the list; those that *fit in part* wait behind their tab, with
  how many there are, and so do those **To be contacted** — on the event with their hotel
  contact task still open (below), shown there whatever they would be judged, with a link
  to the task; adding a place with *Add to properties board* opens that tab. Once the task
  is done the property is judged like any other. **A quotation for this request** (2026-10-11)
  takes it out of *To be contacted* at once, task open or not: it is judged on the
  quotation — the rooms quoted (as the hotel put it, else the most for any one stay) against
  the rooms wanted, its lowest rate against the budget — marked **Quoted**, linking to the
  quotation, and always shown, under *Fits* or *Fits in part*, however far. Its contact
  task, if still open, keeps its link. *Does not fit* is not shown at all (the owner's call, 2026-10-03).
  *Not enough known* — no check failed, but some could not be made, as for a hotel with no
  unit count or price yet — is shown under *Fits in part* (2026-10-12; it had been hidden,
  which made a hotel vanish once its contact task was gone), the missing checks in grey. **Far away**
  (2026-10-12) has a tab of its own: anything more than 10 km from the client's nearest
  place, however else it fits — a quoted hotel included — is there, never under *Fits* or
  *Fits in part*. Each can be opened, or added to the event in one click.
- **Properties not in the system**, under them (2026-10-03): places to stay within **5 km**
  of the client's places that are not among our properties — widened to 10 or 20 km with
  *Search within* — found on the map when the task is opened — hotels, and serviced apartments or aparthotels when apartments are asked for —
  as hollow purple dots on the map and a list, nearest first (the panel has no explanatory
  line above the map since 2026-10-11 — only a note when the places shown are the event's own,
  the client having chosen none). Pointing at a dot opens a card
  over it — the name, kind, rating and distance, its links and **Add to properties board**
  (a dot for one of ours shows its verdict, *Open* and *Add to* the event); the card stays
  while the pointer moves onto it, and closes when it leaves. In the list: the name, the kind, Google's
  guest rating and price level ($–$$$$), how far and from which place, the rooms when the
  map knows them, a link to it on the map and to its website. A place is left out when we
  already have one with the same name or address, or on the very same spot. The **Add to
  properties board** button creates the property from what the map knows (name, kind, address, city,
  country, coordinates, website, phone, stars, rooms) and puts it on the request's event,
  noted as found while sourcing for that client (a website from Google is kept without its
  tracking tags); it then shows among the properties we
  have, to be filled in on its page. The search uses **Google Maps** (Places API, New) —
  and, until that is switched on for our key (Till; today Google refuses), **OpenStreetMap**,
  whose list is patchier: the section says which. Flats without a website are left out of
  OpenStreetMap's, as homes rather than places we can contract. An answer is kept for six
  hours, so opening the task again does not search again (each Google search is paid).
  OpenStreetMap's free server is often busy: it is asked twice, and if it still turns the
  search away the section says so, with *Try again* — a failed search is never kept as
  "nothing found".
- **The hotel contact task** (2026-10-03). Adding a place with *Add to properties board*
  also puts a **Hotel contact** task on the board: *Contact {property} for {client} —
  {event}* (the client in the name since 2026-10-11, tasks made before renamed; one made
  from the event's map, with no request, is *Contact {property} — {event}*), to the
  person who added it — **only them** (the owner 2026-12-08: until then it went to all the
  event's accommodation managers; whoever added it can hand it on with *Change* on the task),
  asked by them, linked to the property, the event, the client and the sales request; anyone
  it is chosen for by hand from the event's map is told (§2.9). One open task per property and event. Its point is to reach
  out to the property and gather what we need. **Its page follows the work** (2026-10-10):
  on the right, beside its details, **what the client asked** — read from the sales request,
  as on the sourcing task — so whoever calls the hotel knows what for; on the left, three
  numbered steps:

  1. **Call the hotel** — its contact details, below; and first, prominent, **who to email
     the request to** (2026-10-11): "Ask them on the call: who should we email the request
     to?" — a name and an email, saved on the task and added to the hotel's contacts when
     new; once saved it reads *Email the request to Maria Lopez · maria@hotel.com*, with
     *Change*.
  2. **Email them the request** — after the call the hotel usually asks for it in writing.
     Folded to one line by default (2026-10-11): the step's heading with **Email the
     request**, and *Show the email ▾* to open it. Opened, the email is shown as it will go: a greeting (the first contact's first name, if
     known), the request for the event — each line's units, type, dates and nights (not
     where the client wants to be, since 2026-10-11) — asking for availability and rates,
     and "If you could please complete your property's information on this *link*, it will
     help us prepare.", closing "Thank you, and kind regards," — no name or company, which the
     sender's own email signature adds — the word *link* a hyperlink to the hotel's own details form (§3.9),
     made the first time it is needed. **The client's name and budget are never in it.**
     Since a word can be a hyperlink only in formatted text, **Email the request** copies the
     email as formatted text and opens your own mailbox addressed to the person the hotel
     named on the call (else the hotel's general email, else its first contact's, else its
     email for contracts), with the subject filled in — the email is then pasted into the
     message (⌘V), which the task says; *Copy the email* copies it the same way. Where
     formatting is not taken, the plain text carries the form's address after the word. Beneath, whether
     the hotel's form is out or came back, *See what the hotel sees* and *Switch the link off*.
  3. **Register their quote** (2026-10-11) — when the hotel replies with rooms and rates,
     *+ Register their quote* opens the quotation form (§3.10) in a popup over the task, so
     the task stays where it is, tied to the task's sales request to start. Saved, it is on
     the property's Quotations tab for the event like any other, listed here (name, for
     which client, period, room-nights, total), ticks *Rate* below and moves the property on
     the request's sourcing task. A hotel with no room categories yet can still be quoted:
     they are added from the quote's lines (§3.10). A new quote — from here or from the
     hotel's page — also moves the hotel's contact task, if not yet started, to **In progress**
     (2026-10-12), noted on its log, and tells whoever asked for it and whoever completes it.
  4. **What to find out** — the checklist below, with *Hotel details*, *Quotations* and the
     terms.

  A contact task made from the event's map has no request, so its email asks for
  availability for the event without listing rooms and dates.

  **When the hotel cannot help** (2026-10-11): *They can't help us*, right under the client's
  request in the task's details (above who completes it),
  asks why — **No availability** (full, or not enough rooms for these dates), **No groups**
  (no group bookings) or **Not interested** (does not want to work with us) — and for a
  note, then closes the task (Done) with that reason. The reason is the task's label: a
  red tag on its Kanban card and in the List, on the request's *Tasks* card, and a banner
  on the task. **It does not rule the hotel out**: it stays on the event and in every
  search; for this request only, the sourcing task shows it under its own tab, **Couldn't
  help**. **The property keeps the record**: an update is written to its Updates (§2.6) —
  *Couldn't help*, by whoever closed it, dated that day — saying why, for which client and
  event, with the units and dates asked for and the note, so the property's feed shows every
  request it could not take. Whoever asked for the task is told. Reopening the task clears
  the reason (the update stays, as history). Its page starts with the property's
  **contact details** — phone, email, website, address and the people there — always shown,
  with links to look it up on Google and Google Maps while something is missing. **A
  detail not known yet is a box to type it straight into** (2026-10-04) — saved on Enter or
  on leaving the box, an email checked first; once known it is shown as a link, and *Edit*
  changes it. People at the property are added with *+ Add a person at the property*, or
  under *Edit*. All of it is kept on the property, as if changed on its page. **They are also found on their own** (2026-10-04):
  as soon as a place is added with *Add to properties board*, and again with *Find
  automatically* on the task, its phone and website are asked of **Google Maps** (once
  Places API is switched on for our key — until then Google refuses and this step is
  skipped), then its phone and email are read from **its own website**: the details
  hotels publish for search engines, its phone and email links, and its contact page
  when the home page links to one. An email on the hotel's own domain, and a reservations
  or sales one, is preferred. Only what is empty is filled in — nothing the team typed is
  replaced — and what was found is recorded in the property's Log. Big chains' websites
  often turn such reading away; Google covers those once it is on. The task says what was
  found, or why nothing was (no website known, Google not on yet). Below them, **what to find out**, each item ticked
  on its own once the information is where it belongs — never ticked by hand:

  | To find out | Ticked when | Kept on |
  | --- | --- | --- |
  | Room categories and availability | It has categories, each with its number of units | The property (§3.2) |
  | Details per category | Every category has its beds (bedrooms, for apartments) | The property |
  | Amenities in general | At least one is recorded | The property |
  | Payment terms | Said in its terms for the event, or on a quotation | Terms for the event (§3.9), or the quotation |
  | Cancellation terms | The same | The same |
  | Rate | A quotation with rates, or a buying rate on a category | A quotation (§3.10) |
  | What is included in the rate | *Rates include* in its terms, or on a quotation or rate | The same |
  | Extra costs | *Extra costs* in its terms, or taxes on a quotation or rate | The same |

  **It can also be asked for by hand, from the event's map** (2026-10-06): clicking a
  property on the Properties tab's map opens its panel, which has **Contact task** — who
  contacts it (the event's first accommodation manager by default, else you; any colleague
  can be chosen) and a note for them — and **Create contact task** makes the same task, to
  that person, with the note as its first comment and in the notification they get. While
  one is open, the panel shows who has it and links to it instead.
  **Hotel details** opens, in a popup over the task, **the same form the hotel gets by its
  link** (§3.9) — the property, room categories, amenities, services and contacts — with the
  contracting details added for the team, filled with what we have; *Save the details*
  saves it all on the property at once, every change in its Log, so nobody leaves the task;
  *Quotations* opens the property's page at its quotations; *Terms for {event}* opens its
  terms panel right there. Its *Contact details* card also holds the hotel's own form (§3.9). When all eight are in, the task says so — it is still marked
  done by hand. Adding an existing property to the event from the sourcing task makes no
  hotel contact task (not asked for).
- **Once the details are in, the enquiry is a sales request** — the same request, its
  history kept. The list marks the ones still enquiries. Requests that had already moved
  past *Initial interest*, or had their rooms, period or budget written down, counted as
  sales requests when this came in (2026-10-03).
- **For the lawyers**, *Summary for the lawyers* on the request is one page to print or
  save as a PDF: the client and who signs (their contracting details, §below), what they
  asked for, the rooms blocked and sold for them with stays and prices, and our terms.

**Importing from monday.com** (2026-11-09). monday's *Sales Requests* board (the *Sales*
workspace, 206 deals) is brought in by a file of its deals, read from monday and chosen on
*Sales requests → Import from monday.com*. What the owner chose to bring in: **every deal in
monday's Initial Interest group** — 36: 28 for SOL28 (LA28), 5 for Belgrade, 2 for the Ryder
Cup, 1 for the Women's World Cup. **The three signed SOL28 deals (Swiss Olympic, FDFA, BBC)
are entered by hand**, not imported; the rest of the board — proposals, blocks, signed and
lost deals of past events — stays in monday.

- **monday's events are matched to ours** on the page — a first guess by name (SOL28 →
  LA28, Rydercup → Ryder Cup), changed with a dropdown; an event not yet in the system is
  created first. A deal whose event is left as none comes in without one.
- **A preview, before anything is written**: each deal with its client (*existing* — the
  same name or short name — or *new*), event, account manager (found by email, name or the
  start of an email: "Volki" is volki@…), and contacts (*on the client* already, by email or
  name, or *new*), and anything to look at — an event not chosen, a manager not found, a
  client that already has a request for that event. Each deal can be unticked.
- **Each deal is its own sales request** at *Initial interest* — two deals for the same
  client stay two requests (the owner: "leave them separate, it's like that for a reason").
  Its words go in the request's own fields — *What they asked for*, *Location and/or
  property*, *Rooms*, *Period*, *Budget*, *Rate includes* — shown under *More detail*; its
  first contact is the request's contact, and every contact is added to the client with
  title, email and phones. It is registered on the monday deal's date, and its history says
  "Imported from monday.com — deal …".
- **Importing twice adds nothing twice**: each request keeps which monday deal it came
  from, and the preview marks those *Already imported*.

**Handing a request over** (the owner, 2026-11-09: "sometimes we want to hand things over"):
in the list of sales requests, each row's *Manager* is the account manager's initials in a
circle — **VB** for Volki Bauer, the full name on pointing at it; a dashed **+** for nobody
(2026-11-10). A click opens the team to choose from — choosing someone else hands the request
to them at once, without opening it, or *Nobody yet*. On the request's own page it is a
dropdown in the header. It is
written to the request's history like any change of account manager. No one is told by the
system; the new account manager sees it in their list.

**Several account managers on one deal** (2026-11-27; the owner, 2026-12-14: "allow for multiple
account managers on a deal so all get notifications on the sales request"). Under the account
manager in the request's header, **+ Add another** adds a colleague; × takes one off. The main
one stays the one the deal's tasks (the contract, getting media, the hotels' extensions) are
given to; **every account manager on the deal is told, alike**, of:

- whatever the client does from their links — answering the rate card, sending their needs or
  contracting details, signing, their rooming list;
- the follow-up date coming (each reminded once);
- a change of the main account manager;
- an update, meeting feedback or report written on the deal, and replies to it (in the bell);
- the hotel signing for the deal's rooms, extra nights booked for the client;
- the deal's contract: a payment or cancellation deadline coming (with whoever manages the
  contract), and the client's deadlines on the stock sheet.

Each finds the deal under their own name in *Account manager* on the list.

**Deleting a request** — from its row in the list, or at the foot of its page — is for one
that went nowhere: an enquiry made by mistake, or twice. It asks first. One with rooms in
the event's inventory (requested, blocked, sold or cancelled for it) or a contract is
refused, with the reason: those are closed instead (*Lost*, *Released*…), so what happened
stays on record. Its sourcing task, and the hotel contact tasks that came out of it, are
deleted with it, unless already done (the confirmation says so; 2026-10-11 for the contact
tasks) — the hotels themselves stay on the properties board. Its other tasks, and done ones,
stay, no longer tied to it. The deletion is recorded on the client's history.

#### The rate card (2026-10-11)

What the sourcing leads to: **a rate card for the client** — the properties we offer, each
room category at the rate we sell it for.

- **Made from the sourcing task.** Each property under *Properties we already have nearby*
  has a tick box; **Create rate card (n)** makes a card from those ticked and opens it. A
  request can have several. On the sourcing task they sit in a **Rate cards** box on the
  right: a dropdown of the cards, newest first, and below it a glance at the chosen one — its
  properties, rooms and rates, whether the client has the link, how many answers — with
  *Open* for the popup. The request's page lists them too (*Rate cards*).
- **Edited in a popup**, for us: its name; a word to the client at the top, if wanted; and
  per property a **short description**, written by hand. *(A writing helper — Claude
  writing or polishing it from what we know of the property — was built 2026-10-11 and
  taken off the screen 2026-10-13 by the owner until the AI key is set up; the server part
  is kept, so bringing it back is putting the button back.)*
  Each room category shows **our cost per night** — its event rate (§3.9) when the card was
  made, in the card's currency (the request's budget currency, else the rates'; **changeable**
  beside the card's name — *Currency — the client's rates* (the owner, 2026-11-25: "we need to be
  able to change the currency on the sales rate… set the sales price as USD"): every rate on the
  card, the client's and our cost, converted at today's ECB rate, rounded to the cent, to be
  checked and typed over; asked first, after saving any changes, and refused once a client has
  answered the card — their answer was to the rates as they were) — and **what
  the client pays per night**, typed in; the margin beside it, red when below cost — **for
  the whole booking** first (the owner, 2026-10-18): on the rooms and nights the client asked
  for, the event's dates where a line has none, as far as the units available go ("US$
  24,900.00 for 20 units × 20 nights", or in room-nights when they asked for several stays),
  and under it the margin a night and as a share. A new card starts each room with a cost at
  that cost plus 15%, to be changed by hand. (A **markup** box with *Apply to all* sat at the
  top until 2026-11-17, when the owner had it taken off: client rates are set room by room.) A property can be taken off the card. A room left without a selling
  rate is not offered. **A room type we are not proposing is taken off with ×** (the owner,
  2026-11-11: "we don't always propose all rooms at one property"): it folds into *Not
  proposing: Queen · King — add back* under the table, is left off the client's copy, and
  *add back* returns it at its cost plus the card's starting 15%. On opening a card,
  a room type with no client price is folded away the same way, unless nothing at the property
  has a price yet. **The margin counts only the rooms proposed** (2026-11-11): the client's
  rooms are shared out over the room types on the card — each up to its units available, in
  proportion where together they offer more than was asked — so each line's margin is on its
  share, and a **Margin on the rooms proposed** line under each property adds them up, with the
  share on our cost. (Until then each line reckoned the margin as if the client took the whole
  booking in that one room type.) **Every room offered must say how many units are available and the
  minimum stay in nights** (2026-10-11): missing ones are outlined in red and the card
  cannot be saved, nor its link made, until they are given.
- **Room types are edited on the card, and the property follows** (the owner, 2026-11-17).
  Each room type's **name** and **sleeps** are boxes on the card; changing them changes the
  property's room type too, so the card and the property never disagree (earlier cards keep
  the name they had). **+ Add a room type** under a property's rooms adds one the property
  did not have — name, sleeps, the client's rate, units available, minimum stay — and saving
  adds it to the property's room types (its Room categories / Unit types), with the units
  available as its number of rooms, which can be corrected on the property afterwards. A new
  one not saved yet is marked *New — added to the property on save* and its × removes it.
  Every room type needs a name before the card can be saved. What changed is written on the
  property's history ("Room types changed from the rate card …"). The units available on an
  existing room type stay the card's own figure: they do not change the property's count.
- **A room can be offered with the rate to be confirmed** (the owner, 2026-11-17): *Rate TBC*
  under the client's price. Ticked, the room is on the card without a price — the client
  sees **Rate to be confirmed** where the rate would be, can still say they are interested
  ("2 rooms × 20 nights — the rate is to be confirmed by We Lodge"), and their total leaves
  it out and says so. Units available and the minimum stay are asked for as for any room
  offered when known, but not required for a rate TBC. There is no margin to show. A property
  whose status on the event's board is *Rate TBC* (§3.9) brings its rooms with no event rate
  onto a card already ticked *Rate TBC*. An offer made from such an answer starts that line at
  no rate, to be filled in.
- **A new card remembers what was written before** (the owner, 2026-11-17: "on new rate
  cards, the description and the sales rate must be remembered"). A property put on a new
  card — or added to one — starts with the short description from its latest card, and each
  room type with the client rate it had on the latest card **for the same event in the same
  currency** (a rate to be confirmed stays one). Only rooms with no such earlier rate start
  at our cost plus 15%. Units available and the minimum stay are asked afresh each time.
- **The distance beside each property is to the places chosen for the map** (2026-11-17):
  when the card's map shows chosen layers or places (below), "… km from …" — on the client's
  card and in our popup — is to the nearest of those; with none chosen, to the nearest of
  the event's measured places, as before.
- **More properties can be added to a card** (the owner, 2026-11-17): *Add a property*, under
  the properties, offers the event's properties not on the card yet (those on its properties
  board, ruled-out ones left out). Added, it comes in at the end exactly as on a new card —
  every room type at our cost (its event rate) plus the card's markup, its first six photos,
  and a Get media task if it has no photos or video — and changes not yet saved on the card
  are kept. The adding is written on the card's history straight away.
- **The order of the properties is ours to set** (the owner, 2026-11-17): *↑ Up* and
  *↓ Down* beside each property move it; the client's link, the preview and the printout show
  them in that order once saved.
- **What the client sees** — the preview, the printout (*Print or save as PDF*) and the
  client's link are one design: our logo, *Rate card*, the event, "Prepared for {client}" and
  the event's dates, the request ("20 × Single room · 10–31 Jul 2028 · 21 nights"), the word
  to the client, then each property — name and stars, kind and area, how far from the nearest
  venue, its description and its rooms — sleeps, units available, minimum stay — with the
  rate per night — and a line that rates are
  per room per night, in the currency, subject to availability. **Never our buying rates or
  margins**: the client's copy is made without them. Properties with no rate offered are
  left out of it.
- **Photos and video on the card** (2026-10-11). A new card starts with each property's
  first six photos (its Media tab, §3.10). In our popup each property shows all its
  photos for clients as thumbnails: those on this card numbered in the order the client
  sees them, click one to put it on or take it off. A property with none ticked on the
  card — say the card was made before its media came in — shows its first six instead
  (2026-10-13), so media added later reaches the client without anyone re-ticking. **A photo or
  video added to a property later joins every card it is already on**, at the end of that card's
  own pick (the owner, 2026-12-18: "I've added an image but it's not showing on the rate card" —
  until then it waited to be ticked on each card). Taking it off a card stays that card's choice.
- **Room types in the order you want** (the owner, 2026-12-18: "if I want the 7-bedroom at the
  top of this property, I want to be able to drag it, instead of retyping"): in our popup each
  room type offered at a property has a handle (⠿) to **drag it up or down**, and ↑ ↓ beside it;
  saved, the client's card shows them in that order. Only on this card — the property's own
  order is set on its Room categories tab.
- **No event dates at the top** (the owner, 2026-12-18): the card's heading is the event's name
  and *Prepared for* the client — the event's span in OS ("01 Nov 2027 – 30 Nov 2028") is our
  working window, not the client's stay, so it is not shown.
- **Unit type, per unit** (the owner, 2026-12-18): on the client's card, an apartment, house or
  other property let whole reads *Unit type* and *Per unit / night*; a hotel *Room type* and
  *Per room / night*.
- **Every property on a card must have media** (the owner's rule, 2026-10-11): clients have
  to see what it looks like. *Media* is a YouTube video, a Dropbox photos folder or a photo
  picked for clients (its Media tab, §3.10). A property with none can still be put on a
  card, but then:
  - **a Get media task is made** for it — for the request's account manager (or, with
    none, whoever made the card), asked by whoever made it, tied to the property, the event
    and the request, and they are told (§2.9). One open task per property, however many
    cards it is on. The task says what to get and has *Open its Media tab →*;
  - **the card cannot be shared**: in our popup the property shows in red, "No photos or
    video yet", with its task, and *Make a link for the client* stays off, naming the
    properties holding it back — **unless the property is ticked *Share without photos***
    (the owner, 2026-12-18: "we should be able to tick a property if we have no media on a rate
    card"): ticked and saved, it no longer holds the card back, and the client sees that property
    with no pictures. The tick is per card; the Get media task stays open;
  - **once the media is in** — a video or folder link saved, or a photo added — the task
    closes on its own ("Done — the property has its media now"), and the link can be made. The client
  sees the cover large with up to four more beside it ("+3 more"), each opening full size
  to page through with its room and caption; the YouTube video playing in the card —
  **in the photos' place at the top when there are none** (the owner, 2026-10-18: a YouTube
  video is the property's media; the Media tab counts it and shows it as the first tile, the
  cover when there are no photos, and the card's popup no longer warns that only the video
  is shown);
  *See all photos & videos (n)* opening every photo and video picked for clients over the
  card, videos playing there with their controls — **the client never leaves the card**
  (2026-10-13; it used to open the Dropbox folder in a new tab); and beside a room,
  "2 photos" of that room. The printout keeps the photos and gives the video's and folder's links instead.
- **On the map, for the client** (2026-10-13): under the card on the client's link, a map
  with the suggested properties as purple squares numbered as on the card (each property's
  name on the card carries its number), the event's venues as their sport icons (since 2026-11-17 only the places
  chosen for the card, below; Google's *Show the metro and public transport* was taken off
  the same day). **Getting there**: from one of the properties to a
  venue searched for by name — or one of the five nearest, offered as buttons — the distance
  as the crow flies and, from Google, the time **on foot, by car and by public transport**
  (an ordinary weekday morning), each with *Directions ↗* opening the route in Google Maps.
  Asked when the client asks, never stored; only through a live link. Not on the printout.
- **What the client's map shows is chosen per card** (the owner, 2026-11-17: the LA28 map
  showed every one of its 332 metro and bus stations, "distracting … ideally we just see the
  property and then any points of interest we decide"). By default the map shows **only the
  card's properties**. Under *On the client's map*, at the bottom of the card's popup with *End the client's link with "Request a proposal"*, the team ticks whole
  layers of the event's places (*All Venues (42)*) and adds single places by name (chips,
  × to take one off). Only those appear on the map and in *Getting there*, which is left
  out when nothing is chosen; a journey can only be asked to a place the map shows. Google's
  public transport layer is no longer offered (the owner, 2026-11-17: "remove this thing"). The
  "… km from" distance beside each property is to the nearest of the chosen places (above),
  or, with none chosen, to the event's measured places. (Until then the map showed the event's venues, or every place when no layer was
  marked as measured, which is why LA28 showed them all.)
- **The client's link** (`/rate-card/…`): made on the card, opened without signing in;
  *Copy link*, *Open*, *Switch off*. It shows what is saved.
- **The client's link is full width, the map beside the card** (the owner, 2026-11-17: "the
  rate card is in a narrow box"). On a wide screen the card takes three fifths and the map
  two, the map staying in view while the card scrolls; pressing a property's square on the
  map scrolls the card to it. On a phone, the map follows the card.
- **"I like it!" on each room** (the owner, 2026-11-17, replacing *I'm interested*): one
  press, nothing more asked — no name, no dates. It highlights the room for us: in the card's
  popup the room's row turns pink with *♥ The client likes this* and the property says
  *♥ The client likes a room here*; the sourcing task's glance at the card shows a ♥. Pressed
  again, it is taken back. On a general card, everyone with the link shares the same likes.
- **Rates include** (2026-11-17): per property, what its rates include ("Breakfast, Wi-Fi,
  Taxes"), shown to the client under its rooms as *Rates include: …*. A property added to a
  card starts with what the event's agreed terms on its room types say, else its accepted
  quote, else its latest quote not declined; on an older card, *Use what the quote says: …*
  fills it in one click. Left empty, the client sees nothing about it.
- **Payment & cancellation terms** (2026-11-17): the sales person chooses *The same for every
  property* — one payment and one cancellation text for the card, shown to the client after
  the properties — or *Each property its own*, written under each property and shown with it.
  Words, as the client reads them; the binding terms are the proposal's (the offer, below),
  set by the sales manager.
  **The hotels' terms beside them** (Ami, 2026-11-27: "a link where I can check cancellation
  terms and payment terms from the provider… without opening a separate tab"): *See the hotels'
  terms* by the heading — and *See this hotel's payment and cancellation terms* under each
  property, when each has its own — opens a popup over the card, read only and never shown to
  the client: for each property on the card, its supplier contracts on the event (payments,
  cancellation cut-offs, notes) and then its quotations not declined, accepted first (payments,
  cut-offs, the terms in words), each with the document and a link to open the contract or the
  hotel's quotations in a new tab. Escape or *Back to the card* closes it and leaves the card as
  it was, edits kept — Escape now closes only the popup on top.
- **Request a proposal, at the end of the card** (the owner, 2026-11-17). The client chooses
  the rooms they would like — property and room type from a list (liked rooms marked ♥) —
  with how many and their arrival and departure; **+ Add another period** adds another
  (starting from the same room), any can be removed; a free-text message to We Lodge; their
  name and email (and company on a general card); **Send to We Lodge →**. It starts filled
  in with their last request, else the rooms they liked. More rooms than are available, a
  stay under the minimum, or a departure before the arrival is marked red and cannot be
  sent; a message alone can be sent. A rate to be confirmed is chosen like any other room and
  left out of the total. It is a request, not a booking: "we come back to you with a proposal
  and its terms" — the team answers it with *Make an offer →* (below), whose payment and
  cancellation terms the sales manager sets. Each request is kept as sent and a later one does
  not rewrite it. *End the client's link with "Request a proposal"*, on the card, is on by
  default; off, the link is to look at only (and *I like it!*), and the server refuses an
  answer or company details sent to it. (Until 2026-11-17 each room had *I'm interested*,
  opening its periods beside the room, with a *Your answer* box under the map and a separate
  *My dates have changed* popup; those are gone — new dates go in the request or its message.)
- **Then their contracting details** (2026-10-14, the owner: "this is most important"):
  once the request is sent, a popup opens — *One more thing — your company details*, with
  "✓ Your request has been sent" at the top and the same form as the contracting link
  (below): the company, who signs, the contact persons. *Send my details*, or **I'll do this
  later** — the details are **asked for, not required**, so no request is lost to a missing
  VAT number. Until they are in, the card shows **Complete your contracting details** with
  *Add company details* at the top; details already given — by the link, or before — come
  filled in, to check. They land on the request exactly as the link's do, recorded as sent
  "from the rate card", and the account manager is told.
- **Making the link is sending the proposal** (2026-10-11): a request at *Initial interest*
  or *Specify* moves to **Proposal sent** the moment a rate card's link is made, on its
  history. A request further along is left where it is.
- **What we see of it**: the account manager and whoever made the card are told (§2.9); the
  answer is written on the request's history; the card in our popup lists **The client's
  answers**, newest first, a change of dates in orange; the request's *Rate cards* shows how
  many answers each card has. An answer reserves nothing — the rooms are still ours to
  confirm.
- **The answer leads the request's page** (2026-10-11): right under the stage, across the
  page, a box "{client} answered the rate card" — when, who, which card, *Open the rate
  card* — then what they are interested in, room by room and period by period (property,
  room, rooms, dates and nights, rate, what it comes to, a total), their notes, and a change
  of dates in orange. The latest answer shows; earlier ones fold under *Earlier answers*.
- **A new answer is flagged in red until it is read**: on the sales board, beside the
  client's name ("1 new answer"); on *Sales* in the menu, the number of requests with one
  (checked every half minute); on the request's *Rate cards* and the sourcing task's box; and
  *New* on the answer itself. Opening the request's page or the card — by anyone in the
  team — counts as reading it, and the red goes for everyone.

Not built yet: suggesting properties to the client before a rate card; a rate card's history
of versions.

**What a request holds:**

- **Who** — the client (an existing one, or a new one added on the spot, since enquiries
  often come from companies we have never dealt with: *+ A client we have not dealt with
  yet* opens a popup with the company in full — name, short name, category, general phone,
  email and website, account manager (the request's, unless changed), notes — and,
  optionally, the person asking — name, title, email, mobile, phone. Both are saved
  together and chosen on the request. A name we already have is caught, with *Choose them
  instead*), the contact who asked (one of the
  client's contacts, §4.10), the event (or none — not every enquiry is for one of our
  events) and the account manager, who is whoever registers it unless they choose someone
  else.
- **What they want with the rooms** (2026-10-12), asked on the client's needs form and in
  ours, so the hotels get as much as possible: **people per unit** on each line;
  **Breakfast** and **Parking** — Yes or No, or left unsaid (click again to clear) — and
  for parking, how many cars — each on a line of its own, its choices beside it. They show on the request and the sourcing task,
  are written on its history, and go into the email to a hotel under "Guest preferences".
  On the form the section is *Your preferences* (ours: *Their preferences*).
- **What they asked for**, in their words — however vague — and **the details** above,
  shown on the request's page in a tinted box so they stand out (2026-10-12): each line large
  ("20 × Single room") with its dates and nights beneath, then the budget, the places as
  tags and the client's own words.
  Requests registered before 2026-10-03 also kept their earlier free-text boxes (location,
  period, budget, pre and post, what the rate should include, extra services), shown under
  *More detail* where they have any.
- **The follow-up** — the date to get back to the client, and the next step in words ("Look
  for units near the Expo, then send a proposal").
- **Dates and value** — when the proposal was sent, until when the client is blocked, and
  what the request is worth if signed, with its currency (§4.5).
- **Contracting details** — what the lawyers need to draw up the contract: the client's
  trade name, company address, VAT number and registration number; the name and
  designation of up to two signatories; the contact persons for the contract; and the
  hotel or apartments and their address, the payment schedule, the cancellation policy,
  and any other services with their rates. They are the fields of the Word form sent to
  clients today (`client-contracting-details.docx`) and of monday's contracting columns.
  They are kept on the request, not the client: a company can contract through a
  different entity, or with different signatories, from one event to the next.

Every change is recorded in the request's history, and registering one is also recorded on
the client's.

**The Sales requests page** lists open requests grouped by stage — *Initial interest*, *Specify*,
*Proposal sent*, then *Negotiation* — each row showing the client and contact, the event, what
they need, the period, the follow-up date and next step, the account manager and how many
days the request has been open. **Each event has its own colour** (the owner, 2026-11-11):
a stripe down the row's left edge and the event's name as a coloured pill, so one event's
requests are seen together; an event keeps its colour when new ones are added. Within a stage, the most pressing follow-up comes first. **Clicking anywhere on a row opens the request** (the owner, 2026-11-18), not only the client's name — except the account manager picker and *Not interested*, which work as before; Cmd/Ctrl-click opens it in a new tab, and selecting text on a row does not open it. **An open row ends in *Not interested*** (the owner, 2026-11-20: "in most cases we don't want to delete a request"): after asking, it closes the request as *Lost/Declined — Not interested*, so it moves to Closed and stays on record, and *Reopen* on its page brings it back. *Delete* is no longer on the row — only at the foot of the request's own page, for one made by mistake or twice.
A follow-up due today or overdue shows in red, and a note above the list counts them, with
a way to show only those. The list can show closed requests instead, or all of them, and
be narrowed to one event, one account manager, or a search on client, contact or what they
need. **These stay as set until reset** (the team, 2026-11-12) — only when **Remember filters** is ticked on the page (the owner, 2026-12-04: "for the most part this thing is annoying"); otherwise the page opens with its filters clear: with it ticked, leaving the page and coming back
finds the same choices; *Reset filters* puts them back to open requests, every event, everyone.
They are kept in each person's own browser, so one colleague's filters never change another's. A client's own page lists that client's requests, with a way to register a new one. **Delete this client**, at the foot of
a client's page (the owner, 2026-10-18), removes one made by mistake, twice or for a test,
with its contacts and updates; it is refused, saying why, while the client has a sales
request (open or closed), a contract or rooms in the inventory. Tasks about it stay, no
longer tied to it, and its history is kept.

#### More than one account manager (2026-11-27)

The owner: "account manager on a client, we should be able to have more than one." Under a
request's stages, *Account manager* keeps its main one — chosen as before — and **+ Add
another** adds more, each a chip that comes off with ×; the heading then reads *Account
managers*. The others are told everything the client does from their links — needs,
contracting details, a rate card answered, a rooming list, a signature — as the main one is,
emailed (§2.9); the list's account manager filter finds a request under any of them, and the
list shows the main one's initials with *+1*, *+2*. Tasks, reminders and the other places that
name one account manager still go to the main one. Made the main one, a colleague is no longer
among the others; the change is in the request's history.

#### The client fills in their own contracting details

Today the client is sent a Word document, fills it in, and someone types its contents into
monday. Instead, **Make a link** on a request's *Contracting details* gives a **private
link** to send the client — no sign-in needed. It opens a page, in We Lodge's colours but
with none of our menus, that asks for what the Word form asks for: the company's trade
name, address, VAT number and registration number; who signs, and their designation (a
second signatory if needed); the contact persons, each with name, job title and email,
as many as they like; and, since 2026-12-04, **where we should send invoices** — an email
address, or the portal to upload to, and any PO number to quote.

What the client sends lands on the request at once, and the history records it as sent by
the client; the *Contracting details* card says when, so the account manager knows to check
it. The client can open the link again, see what they sent, correct it and send again. A
trade name is required; everything else may be left for later.

**The link shows nothing but that form**: not the request, not the rest of the contracting
details (which are our terms — the property, payment schedule, cancellation policy, other
services), not our notes, not our prices. The page is told nothing else about the request,
so none of it can leak through it. Anyone with the link can open it, so it is sent only to
the client. **Switch off** stops it working at once — the details already sent stay —
and **Make a new link** gives a fresh address, so an old one never comes back to life.

#### The offer (2026-10-14)

Once the client has answered a rate card, the next step is a **binding offer**: these rooms,
at these rates, on these terms, held for them until a date. It is the first part of the
offer-and-agreement stage the owner set out on 2026-10-14; the agreement document, the
follow-up and the signing come next and are not built yet (§12).

- **Apartments are offered by the unit** (the owner, 2026-12-18: "here we are proposing apartments,
  it shouldn't say room type, it should say apartments and then rooms should be units"): on the
  client's offer page, an offer of apartments or houses only reads *Apartment*, *Units*, *Per unit
  per night* and *unit-nights*; hotels only, as before, *Room type*, *Rooms*, *Per room per night*;
  both together, *Room / apartment*, *Rooms / units*, *Per room or unit per night*. Aparthotels and
  extended stays count as rooms. The page has no *Rooms and rates* / *Apartments and rates* title
  over the rates (the owner, 2026-12-18: "this title must go"). *Special conditions* run across the whole
  page, not half of it (the owner, 2026-12-18: "would look better if the lines ran longer"), and a
  link in the conditions or inclusions — *[Video tour](https://…)* or a bare address — is clickable
  (*Video tour ↗*), its address printed after it on paper.
- **Make an offer →** sits beside *Open the rate card* on the client's answer, and opens a
  popup **filled from that answer**: each room they chose as a line — room type, rooms,
  arrival, departure and our rate per night — with what it comes to and the total. Any of it
  can be changed, lines added or removed. A rate card line with no room type behind it asks
  for one: rooms can only be blocked in a room type.
- **Whether the agreement can be drawn up**: the popup opens with *✓ Contracting details are
  in — the company, signed by …* in green, or, in yellow, that the company or the signatory
  is still missing, and where it comes from (their rate card asks; the contracting link).
- **Options — the client chooses one property** (the owner, 2026-12-04: "in the offer we have 2
  separate properties, the offer must not add the 2 properties together, essentially they can
  choose between the 2"; and "each property can also have different includes, e.g. one has
  breakfast and one doesn't"). With rooms at more than one property, the popup offers **The
  client chooses one property**. Ticked, each property's rooms are an **option** — A, B…, in the
  order the lines first name them — with **its own total**, never added together; extra charges
  (parking) come with whichever is chosen, so they are in every option's total. **What the rate
  includes** is asked per option. The request's value is its dearest option. The offer card
  shows the options under their letters with their totals and inclusions; the client's link and
  PDF show one table per option — the property named once, in the option's title with its city, not
  in every row (2026-12-04) — *Option A total*, *Option B total*, "choose one", and each
  payment as a share *of the option chosen*. The rooms of every option are **requested** as on
  any offer. Once the client decides, **They chose: Option A / Option B** on the offer marks it:
  that property's lines stay, its inclusions become the offer's, the other options' room types
  go back (their requests withdrawn through the stock sheet's rules and ledger), the value
  becomes the chosen total, and the history says so — from then on it is an ordinary offer:
  agreement, *Block the rooms now*, *Client signed*, trust guarantee. **Until a choice is
  marked, none of those can be done** (the agreement would name both), and an offer whose
  agreement has gone cannot become one of options. Claude's *make_offer* and *change_offer*
  take the same options and per-option inclusions (§2.10).
- **Fixed lines with options — a base package plus a choice** (the owner, 2026-12-18: one
  offer with lines *included in every option* and lines the client chooses between — e.g.
  515 Landfair for everyone, plus either 3 Wilshire apartments (A) or 10773 Ashton (B)). With
  options on, each room line has **Included in every option**; ticked, its rooms are in every
  option's total and are not an option themselves. The rules: **at least two properties have to
  be options**, and **a property is either in every option or an option of its own, never both**
  (refused: *"X is both fixed and optional"*). Each **extra charge** is *in every option* or
  *only Option A* (B…). **Option total = the lines in every option + the charges for every
  option + the option's own lines + its own charges.** Each option can have a **name** (*Option A:
  Wilshire*; without one, *Option A*). **What the rate includes** is asked once for every
  option, then what each option adds; the client sees both together. The client's link and PDF
  show *Included in every option* (its table and amount) first, then the options **side by
  side** — each *this option + included*, **Total with included accommodation** — then each
  option's own table, and the **payments with one column per option** (each instalment's amount
  for A and for B). Every line's rooms are **requested** when the offer is made, as before. *They
  chose …* keeps the lines in every option and the chosen option's, lets the others' rooms go,
  removes the other options' own charges and makes the chosen one's ordinary charges; the offer
  is then an ordinary one. **Decisions taken (2026-12-18):** the agreement is still drawn up only
  after the choice and then names the lines in every option plus the chosen one — there is no
  "client to select one" agreement before it; the choice is recorded by what stays on the offer
  and the history line, not a separate field; and an offer that runs out unchosen is **flagged,
  never released on its own** (§4.11's rule — extend or withdraw it, which lets everything go).
  Claude's *make_offer* / *change_offer* take `fixed`, each charge's option and the names;
  *offer_context* returns them; *choose_option* marks the client's choice.
- **Photos and videos on the offer** (the owner, 2026-12-18: "we would also like to add the videos
  to the offers" — then "keep the media with the rates like the rate card, not at the bottom").
  Each property's photos (the cover and up to five more), its video playing on the page (a
  YouTube link) and *See all photos & videos* sit **with its rates**, between its name and its
  table: under *Included in every option* and in each option's section; on an offer without
  options at several properties, each property gets its own heading, photos and table with a
  subtotal, then *Other charges* and the *Total*; at one property, the photos above the table.
  Taken from the property's Media when the link is opened, so photos added later show too; a
  property with none just shows its rates. On paper the video is its link. Nothing to tick:
  every offer shows them.
- **Parking and other charges** (the owner, 2026-12-01: "with this booking we also have parking
  costs, some rooms have parking others not, this needs to be accounted for"). *+ Add parking or
  another charge* under the rooms adds a line of its own: **what** (*Parking*, *Production
  office*), **for whom** (*Rooms 1, 2 and 9*), **how many** (spaces), **from → until**, the
  **rate each** and whether it is charged **per night** (first night to the departure day, like a
  room) or **per day** (first and last day both counted — a meeting room), with what it comes to.
  Rooms with parking and rooms without are said by the lines themselves: one parking line per
  group of rooms with the same dates. These charges count in the offer's **total**, its
  **payments** and the request's value, are listed on the offer, on the client's shared offer page
  and in the agreement — Schedule 2 *Additional Charges*, each in a sentence, and rows under the
  rooms in Schedule 2.1 — and are in the **contract's total** when it is signed. They are not
  room-nights: nothing is requested, blocked or sold for them. Parking bought from the hotel is
  tracked as parking spaces (§3.9, 2026-12-10); a parking line here does not take spaces from it.
- **No cancellation allowed** (the owner, 2026-12-01: "on an offer, we should be able to tick a
  box that says no cancellation allowed"): a tick box above the cancellation cut-offs. Ticked, the
  cut-offs go; the offer reads *Cancellation: none allowed*, the client's offer page *No
  cancellation allowed*, and the agreement's Schedule 2 *"No cancellation is permitted. All
  payments made by the Client to We Lodge are non-refundable."* — which, by clause 8.2, takes
  precedence over clause 8's 90-day terms. A cut-off **in words** reads as its words alone, dated
  or not (*No cancellation allowed*, not *Other 0% until 01 Jan 2027 — …*).
- **How long it holds**: *The offer holds until* starts **seven days from today**, in the rate
  card's currency.
- **Its terms**: the payments due (a share on signature, or by a date) and the cancellation
  cut-offs, in the same editor as a hotel's quotation (§3.10); what the rate includes and any
  special conditions, one per line. They start as the **last offer made on the same event**,
  since an event's terms rarely change from one client to the next.
- **Making it requests the rooms — first come, first served; nothing blocks them unless asked**
  (the owner, 2026-12-18: "we dont want the rooms blocked in the system, we will make it a first
  come first serve. So we need to be able to make many offers for the same property"; from
  2026-11-20 until then, marking the agreement sent blocked them). Making the offer puts its rooms
  on **Requested** for the client — a soft hold, seen on the stock sheet, with the offered rate —
  through the same rules, ledger and undo as the stock sheet (§4.8), picking rooms the way *Add
  rooms* does (§4.11, Selling from the request). A request is not exclusive: **the same rooms can
  be offered to as many clients as we like**; only rooms blocked or sold to another client are not
  free. **All or nothing**: if a line's rooms are not free for every night, nothing is made and
  the popup says how many are. The request moves to **Negotiation** (from *Initial interest*,
  *Specify* or *Proposal sent*) and its value becomes the offer's total. **Mark as sent** on the
  client's agreement records the date and **blocks nothing**. **The first to sign gets the
  rooms**: when an offer is signed or vouched for, its requested rooms are sold; if another client
  signed for some of them first, the same number of other free rooms of the type are sold instead,
  and if not enough are free, **nothing changes** and it says which room type was sold first — edit
  the offer (another type, fewer rooms), then sign it. The client's link and PDF say so at the foot:
  *This offer is valid until …* and *The rooms are not reserved or blocked for you: they are subject
  to availability at the time the agreement is signed, on a first come, first served basis*.
  **Block the rooms now** (the owner, 2026-12-01: "a button somewhere that allows us to block it
  at the offer level if we like") sits beside *Extend the hold* on an open offer whose rooms are
  still only requested: after a yes, it blocks them for the client until the offer's date — then
  nobody else can be offered them, and the client's link says *The rooms are reserved for you
  until …* instead. It is not shown once they are blocked. An offer whose rooms were blocked
  before 2026-12-18 keeps them blocked. **Rooms let go on the stock sheet** (the owner, 2026-12-07): when a
  room type holds fewer room-nights for the client — blocked plus requested — than the offer's lines
  ask for, because someone released the block or withdrew the request on the sheet, the offer
  says so in red (*Open — Run of house no longer held for the client …*) instead of its usual
  line, and shows **Take the rooms again**: after a yes, what is left of that room type is let go
  and the offer's lines are taken afresh, each line on its own rooms — **blocked** until the offer's
  date when the offer's other room types are blocked, **requested** otherwise (then *Block the
  rooms now* follows). If any room is no longer free, nothing changes
  and it says why; edit the offer to fit what is free. An offer whose client is still choosing
  between properties is not checked.
- **Offers** on the request lists each one: rooms, total, who made it and when, its lines and
  terms, and where it stands — *Open — rooms held until …*; *Ran out on … — extend or
  withdraw*, in red; *Withdrawn — rooms released*. An open offer says whether its rooms are
  *requested, not blocked — first come, first served* or *blocked*, and the date it is valid until. **An offer that runs out is only flagged**
  (the owner, 2026-10-14): the rooms stay blocked until a person decides. **Extend the hold**
  moves the offer and its blocks to a new date (rooms still only requested have no date to
  move); **Withdraw** lets its rooms go for others — blocks released, requests withdrawn.
  Both act on the request's rooms of the offer's room types. **Edit the offer** (the
  owner, 2026-11-18) opens it in the same popup it was made in, filled with what it says: its
  rooms, dates, rates, currency, how long it holds, payments, cancellation terms, what the rate
  includes and special conditions. When the rooms, dates, rates or currency change, the
  request's rooms of the offer's room types are let go and the new ones taken the same way —
  requested, or blocked once the agreement has gone — **in one step** — if a room is no longer free, nothing changes and the old rooms stay held; a new
  hold date alone just moves the blocks. The request's value follows the new total, and the
  change is in its history. Only an open offer can be edited — a signed or vouched-for one is
  the contract. An agreement whose wording was changed by hand for the client is not rewritten:
  the form, and the history, say to check it still matches.
- **Choosing the rooms on an offer line** (the owner, 2026-11-18: "searching this whole list is
  stupid"): first **search the property** by typing its name, then pick one of **its** room types
  — chosen straight away when it has only one — instead of scrolling every room type of every
  hotel on the event. **A room type at a different rate per period** (the owner, 2026-11-18, as
  in a Schedule 2.1 — Ocean Luxury Lofts' Standard Apartment, 4 units, at $323.35, $555,
  $324.30 and $410 over four periods): a line is the property, the room type and the number of
  rooms once, with its **periods** beneath, each its own dates and rate per night, its nights
  and its subtotal. **+ Add a period at another rate** adds one starting on the last one's
  departure; changing the room type changes every period. **Each period has its own number of
  rooms** (the owner, 2026-11-27, from the Othon Palace cost analysis for the Women's World Cup:
  3 rooms 17 Jun–27 Jul, 2 rooms 20 Jun–9 Jul, 6 rooms 21 Jun–27 Jul… of one room type, periods
  that overlap): with one period the rooms sit beside the room type; with several, each period
  starts with its own *rooms*. **Duplicate for another
  room type** copies the periods and rates below for another room type at the same property. It
  is saved, blocked and written into the agreement as one line per period, as before; an offer
  opened again shows side by side lines of the same room type as one line with periods.
- **Sharing the offer with the client — before the contracting** (the owner, 2026-11-27: "a step
  that gives us the offer as a link or pdf that we can share with the client. Only after that
  will we go into the contracting"). An open offer's first button is **Share the offer with the
  client →**: it makes a link of its own (an unguessable code, as a rate card's) to a page with
  no sign-in — the We Lodge offer, prepared for the client (their company name) on the day, by
  whom: every line as property, room type, rooms, check-in, check-out, nights, rate per room per
  night and subtotal, with the total and the room-nights; the payments with what each comes to;
  the cancellation terms; what the rates include and special conditions; and *This offer holds
  until …* — once they are happy, the agreement follows. **Save as PDF or print** prints it
  landscape on one page. Never our buying rates. On the request the offer then shows *✓ Shared
  with the client* with the link to **copy**, **open — or save as PDF**, and **switch off**
  (the page then says it is no longer shared; *Make a new link* makes another); edits to the
  offer show on the same link, and it is in the request's history. Only once it is shared do
  *Draw up the agreement →*, *✓ Client signed* and *Trust guarantee* appear; an offer whose
  agreement was already marked sent carries on as before. A withdrawn offer's page is no longer
  shown.
- *+ Make another offer* makes one without an answer to start from — the client told us by
  phone, say.
- **Before there is any offer** (2026-10-30), an open request with no rate card answer has a
  card of its own under the stages — *The contract* (*The addendum*, for one) — saying what
  comes next — make the offer, which requests the rooms; draw up the agreement and mark it
  sent, which blocks them, and *Contract sent*; register it signed, which sells them — with **Make an offer →**. Until
  then the way to an offer was only through a rate card answer or the contract task, so a
  request without one — an addendum, typically — had no visible way to a sale.
- **Who signs for We Lodge** (the owner, 2026-12-09): **Raphael Angelo Dornier, President of
  the Board, always signs the client's agreement** — for every event, the United States' too
  ("Raphael is always the signatory … like on UK Athletics"). From 2026-10-14 until then,
  Volkhard Bauer, CEO, signed for an event in the United States. The hotels' agreement for the
  United States (We Lodge Corp.) still names Volkhard Bauer, CEO.
- **The offer leads the request's page** (the owner, 2026-10-14): once one is made it sits
  first under the stages, highlighted, headed **The contract** (the owner's word for it on the
  page, 2026-10-14); the client's answer steps back below it, without its
  highlight or its *Make an offer* button. Once the client's needs are in, *What they asked
  for* — their first enquiry — moves to the foot of the page as **Their first enquiry**.

#### Addenda — more rooms or a change under a signed agreement (2026-10-30)

A client who has signed often comes back: more rooms, other dates, a change to what was
agreed. That is an **addendum** to their agreement (Megan, testing on 2026-10-30, for FDFA,
whose agreement Ami had registered). **An addendum is a sales request that says which of the
client's contracts it adds to** — followed like any request, from the offer to the signed
copy, so its rooms, its offer, its stage and its history are its own, and the original
agreement is left as it was.

- **Starting one.** The client's page has a **Contracts** card — every contract the client
  has with us, signed or not, with what it is worth — and each has **+ Addendum**; so does
  each contract on a request's *Contract* card. It opens the new request form with the
  client and **Is it an addendum?** chosen. That question is on the form whenever the chosen
  client has a contract with us: *No — a new request of its own*, or *Addendum to …* each
  contract. An addendum takes its contract's event, which cannot then be changed: **an
  addendum is to one of the client's own contracts, for the same event** — anything else is
  refused. The form then asks *What they want to add or change*, and its button says
  *Register the addendum*.
- **A request registered before this**, or as an ordinary one by mistake, can still be made
  one: when the client already has a contract for the request's event, the request says so
  over its stages — *Is this an addendum to it?* — and choosing the contract makes it one.
  *Not an addendum* undoes it. Either is in the request's history (*Addendum to*).
- **On the request**, a dark banner first: *Addendum to [contract], signed [date]*, linking
  to the contract. The list and the client's page tag it **Addendum**; on the client's
  *Contracts* card each contract lists its addenda — *Addendum 1, 2…* in the order made, with
  their stage.
- **Selling it** is the ordinary way: *Make an offer →* (above) requests the rooms; the
  document is drawn up and marked sent, *Mark as… Contract sent* (nothing blocked — first come, first served); *✓ Client signed* sells the rooms.
  **The signed addendum is a contract of its own**, named *Addendum to [the original
  contract's name]*, with its own total, payments and cancellation cut-offs, tied to the
  addendum's request — so Finances follows what the addendum adds, and the original contract's
  terms do not change. *Decided here, to be confirmed by the owner*: the alternative —
  adding the addendum's rooms and payments onto the original contract — would make one
  contract's terms change after signing, which nothing else in the system does.
- **There is no addendum wording yet.** *Draw up the agreement →* on an addendum's offer
  opens the framework agreement, headed *Addendum* and with a warning above it that the wording
  is the full agreement's: change it for this client with *Edit the wording*, or write the
  addendum outside and use *Mark as sent*. An addendum template, like the framework, is for
  the owner to provide (§9).

#### The get rate task (2026-10-18)

On the sourcing task, a property near the client's places that **we have no rate from for
this request** — no quote for the event to compare — has **Get rate** (the owner,
2026-10-18), unless a contact task is already open for it. It makes a **Get rate task** —
*Get a rate from [hotel] for [client] — [event]* — for whoever handled that hotel's contact
task, else the event's accommodation managers, tied to the request, the hotel and the event
(and puts the hotel on the event if it was not). It says what to ask for: each line of the
request — units, room type, dates and nights, people per unit — and the client's budget, for
us only. Its page has what the hotel contact task has for reaching them: their phone and
email, *Email them the request*, *Register their quote*, and *They can't help us*. **It closes
on its own once their quote is registered**; the property then shows on the sourcing task as
quoted and is judged on that rate. While it is open the row says *Rate asked — task →*.

#### Sales › Rate cards (2026-11-17)

Rate cards have their own page under **Sales** (the owner, 2026-11-17: "rate cards need to
move … under the sales tab … create rate cards, see old rate cards"): *Sales › Rate cards*
lists every card, newest first — its name (opening its popup), who it is sent to (the client,
linking to their page, or *Any client*), the event, when and by whom it was made, how many
properties, whether the link is shared, and how many answers, the new ones in red; *its
request →* where it belongs to a sales request. A search (name, client, event, who made it)
and an event filter stay as set until *Reset filters* — only when **Remember filters** is ticked on the page (the owner, 2026-12-04: "for the most part this thing is annoying"); otherwise the page opens with its filters clear. **+ New rate card** asks for the event,
**who it is sent to** — a client, picked by name, or *Any client* — and the properties (the
event's, the *Contracted* ones ticked to start, searched by name, city or status), makes the
card and opens it. A card made from a sales request is for that request's client; on any
other card *Sent to* can be changed in its popup.

**A card sent to a client is remembered on their page**: the client's page has a *Rate cards*
box with that client's cards and its own *+ New rate card* (for them). When such a card is
answered from its link, the sales request it starts is that client's — the link does not ask
which company. The event's properties board no longer makes cards: it has *Rate cards for this
event →*, opening the page filtered to the event. (Cards made before 2026-11-17 for a sales
request are counted as its client's.)

#### A rate card for any client (2026-10-26)

Sometimes the properties are contracted first and a rate card is shared with clients before
any of them has asked (the owner, 2026-10-26). **+ Rate card for any client**, on the event's
properties board (since 2026-11-17: *+ New rate card* on Sales › Rate cards, *Sent to: Any client*), opens a popup of the event's properties — the *Contracted* ones ticked to
start, any other ticked or unticked, with **a search by name, city or status** and *Tick all
shown* / *Untick all* (the owner, 2026-10-26: there will be many; what is ticked stays ticked
when the search hides it) — and makes a card from them like any other: every room
type at our event rate plus the markup, the same popup to set the rates, units, minimum stay,
descriptions and media, and the same link. It belongs to the event, not to a client or a
request: its name says *for any client*, the client's copy has no "Prepared for", and the
board lists the event's such cards (with *shared*, how many answers, and the new ones in red)
to open again.

**Each client who answers starts their own sales request** (the owner's choice, 2026-10-26).
On such a card the send popup also asks for **their company**. When they send: their company
is found among our clients by name or short name, or added; a sales request for the event
starts at *Proposal sent* — they had our rates — for whoever made the card, with the rooms
they chose as its lines, the person who answered as its contact (added if new), and a
**Contract task**; the team is told. From there it is the ordinary flow: their contracting
details asked straight after, the offer, the agreement. **No client sees another's answer**:
the link shows no earlier answer, and contracting details go to the request their own answer
started. A second send from the same browser goes onto that same request, without asking for
the company again. On our side the card's answers show who answered for which company, each
with *Their sales request →*; the request's page shows the answer like any other.

#### The contract task (2026-10-14)

The owner's name for the client side of contracting: **when the client sends the rooms they
are interested in from a rate card, a Contract task goes to the request's account manager**
(or, with none, whoever made the card) — *Contract [client] — [event]* — listing what they
chose and the steps: check the contracting details are in, make the offer, draw up and send
the agreement, register it signed or ask Volki for the trust guarantee. One open contract
task per request: a later answer is added to it as a comment. Its page shows **1. Their
contracting details** (in, or what is missing) and **2. The offer** — *Make an offer →*,
then the offer itself with everything that can be done to it, the same as on the request.
It goes **In progress** once the offer is made and **Done** once the client has signed or
been vouched for.

#### The agreement (2026-10-14)

Each offer's agreement is drawn up from **the framework agreement** — We Lodge's own, from
the BBC agreement for SOL28, brought up to **the blank agreement of 2026-12-01** (the owner: "a new
blank agreement… to see if the system can get all that and fill it from what's inputted in the
event") — filled in for the client. *Draw up the agreement →* on an open
offer opens it as a document, as it will print.

- **What is filled in, and from where.** The client's company name and registered address,
  and who signs with their titles, from the request's contracting details; the currency, its
  definition and the account to pay into; the payment schedule — "An amount equal to 20%
  (Twenty per centum) … on or before the 15th of June 2027" — in clause 4.2 and Schedule 2;
  the event and its dates (Schedule 1); the hotels and their addresses, what the rate
  includes, the cancellation cut-offs, any special conditions and **"This offer is valid
  until …. The rooms are held for the Client until then."** (Schedule 2, the owner's wording,
  2026-10-14); and a table of every line — hotel, unit type, units, arrival, departure,
  nights, rate, total — with the total (Schedule 2.1). Everything else is fixed wording.
- **Our logo on the first page** (the owner, 2026-12-01: "add our logo on top of the first page of the
  agreement… in the word doc as well"): the We Lodge logo from the blank agreement, centred above
  the title — on the page, in its PDF and in the Word file; on every agreement we draw up, our
  agreements with hotels and addenda included.
- **A cover page** (the owner, 2026-12-01: "centre align this text… centre it on the page. Then move
  contents onto the second page and the definitions will start on the third page"): the logo, the
  title and the parties — everything before the contents — are centred on the first page, from
  its top, **well spaced** (2026-12-09, the owner: "can it have more spacing please", after our own
  agreements): a wide gap between the parties' lines, a line written straight under another (*WE
  LODGE AG* and its identification number) kept close to it, the long *herein represented by* lines
  narrower, and **the signatories' names in bold**; the contents have the second page to themselves, and clause 1 starts on the third. The same
  in the PDF and the Word file; on screen the cover is centred above a line. An agreement whose
  wording has no contents has no cover page.
- **The contents in one column** (the owner, 2026-12-08: "they should not be in 2 columns, they
  should look like this" — the framework agreement's own): *CONTENTS* centred, a *Clause No. ·
  Heading · Page No.* header, then one clause a line — its number, its heading in bold. In the
  Word file each clause is bookmarked and the contents give the **page it starts on**, a field Word
  fills in when the file opens (it asks to update the fields: yes). The page on screen, and so the
  PDF printed from it, has no page numbers — a browser cannot say which page a clause will land on.
- **The blank agreement's wording (2026-12-01)** replaced the earlier text where they differ: invoices
  (not rates) quoted in the currency (4.5); amounts **inclusive of VAT** and exclusive of any increase
  (5); the cancellation fee on termination up to 90 days counts only payments the hotels **cannot
  refund** (8.1.1), and after that We Lodge tries to **re-sell** the rooms and refunds what it recovers
  less the 15% fee and its costs (8.1.2); the client may end the agreement on 5 days' notice if the
  Event is postponed, moved, held without spectators or otherwise made impossible for the Bookings
  (10.3) — with the 15% fee then (10.5); a substitute hotel is **equivalent, in the same neighbourhood
  or at a similar distance to the Event venues** (10.4, 17.1); *We Lodge shall* rather than *use its
  best efforts* (13); the liability cap and exclusions do not cover gross negligence, wilful
  misconduct, death or injury (15); the client has **10 working days** to refuse a change (17.3).
  The blank's own leftovers from the House of Switzerland agreement ("the operation of the House of
  Switzerland", "Camera Obscura, Santa Monica") became the Event and its venues. Dropped with it: the
  line asking for a copy of each transfer to be emailed (7.2), and the client's duty to report a
  hotel approaching them directly (14.2).
- **Filled from the event** (2026-12-01): Schedule 1 reads *"The FIFA Women's World Cup in Brazil,
  2027, currently scheduled to take place from Thursday, the 24th of June 2027 until Sunday, the 25th
  of July 2027."* — the city, or the country when the city is *Many*/*Various*; the year left out when
  the name has it. A name that is a code of letters and digits takes no *The* (the owner, 2026-12-09):
  *"LA28 in Los Angeles, USA, 2028, …"*, not *"The LA28 …"*. **The Event venues** in 10.4 and 17.1 are the places marked *Venue* on the event's
  map (*the Event venues, Maracanã and Pier Mauá*), else *[missing: …]*. After dated cancellation
  cut-offs, Schedule 2 adds the blank's *"After this date, no cancellation is permitted, but … a
  handling fee of 15% applies."* A second signatory written *n/a*, *none* or *-* in the contracting
  details is nobody, not a person called "n/a".
- **Neutral wording for the client's signatories** (the owner, 2026-10-14): "herein
  represented by Jenny Hackett, Unit Manager, and Rachel Wright, Head of Production, both
  being duly authorised thereto by the Client" — no *his* or *her*, since the contracting
  details do not say. Our own signatory keeps the framework's wording.
- **A signature line for each of the client's signatories, one under the other** (the owner,
  2026-12-08: "We now have 2 signatories. We need to have 2 places for them to sign … we should
  have them underneath each other … The system should add this wording for the client like it
  does for Raphael"). Each reads as ours does: *"For and on behalf of Network Ten Pty Ltd by
  Stuart Thomas — in their capacity as Company Secretary of Network Ten Pty Ltd, being duly
  authorised hereto."*, with its own line and DATE. Where the wording was changed by hand and
  lacks a line for each signatory in the contracting details, the agreement page says so with
  **Put in their signature lines**: the client's lines give way to one per signatory, where the
  first was; a line of theirs that is not a "For and on behalf of" (an *"Executed by … in
  accordance with section 127(2) of the Corporations Act 2001 (Cth):"* clause) stays, as the
  words above their signatures, spaced like a signature. Our own line is not touched.
- **Only USD has a bank account** for now (the owner, 2026-10-14). An offer in another
  currency leaves the account as a gap to fill. Each event is to ask for the account its
  clients pay into (`docs/todos.md`).
- **Nothing missing goes unseen**: whatever is not known yet — the address, who signs, the
  payment schedule — is written *[missing: …]*, highlighted, and listed above the document.
  Fill it in on the request or the offer, or type it in.
- **Edit the wording for this client** opens the whole text in a popup; what is saved is
  this client's agreement only. From then on, changes to the offer or the contracting
  details are not filled in — the page says so, and *Back to the framework's wording, filled
  afresh* refills it.
- **A draft in PDF and in Word** (the owner, 2026-11-20: "we send the client a draft in PDF
  and Word, this allows them to make redline changes"). **Download Word**, beside *Print or
  save as PDF*, gives the same agreement as a Word file — named after the client and the
  event — for the client to mark their changes in with track changes. It says exactly what
  the page says, as it stands (with this client's edited wording, if any): the same clauses
  and numbering, *[missing: …]* highlighted in yellow, the contents, the signature blocks,
  and a wide schedule on a landscape page. It is made on the spot and not kept. The same button is on our agreement with a hotel.
- **Their redlines, read back** (the owner, 2026-11-20: "can we not just upload the redline
  and you pick up the changes?"). **Upload their redlines** takes the Word file they send
  back and lists, in a popup, **every change they made** — changed, added or struck out — each
  under its clause and shown as Word shows it (struck out in red, added in green), with any
  comment of theirs on it. Their **comments on text they did not change** are listed below,
  to answer. **Each change is ticked; untick the ones we do not accept**, then *Take N changes
  into the agreement*: they are written into this client's wording — as *Edit the wording*
  would — keeping the clause numbers, bold and the *[missing: …]* still open. Changes they
  made **without tracking** are found too, by comparing their file with the agreement as it
  stands. The file is read in the browser and not kept. If few of its paragraphs match this
  agreement — the wrong file, or a draft of an older wording — it says so. What it cannot
  carry: formatting they changed (fonts, bold they added), and a change to the contents list
  (it is drawn from the clauses). Answering their comments, and agreeing the final text with
  them, stays outside the system; the final goes by DocuSign as before.
- **Print or save as PDF**, then send it by DocuSign — outside the system — and **Mark as
  sent** with the day it went, which blocks the offer's rooms (above). The offer on the request then shows *Agreement sent …*.
  **Schedule 2.1 prints landscape** (the owner, 2026-11-09: the total broke over two lines):
  a schedule whose table has seven columns or more — the rooms, dates and rates — is printed
  on an A4 landscape page of its own, the rest of the document portrait; in it, words are
  never split and amounts, dates and counts stay on one line. On screen such a table scrolls
  sideways if the window is narrow. The same holds for our agreement with a hotel.
- **The framework wording, for every client** (its own page, linked from every agreement):
  the whole text, with what each {{field}} fills in and how lines are drawn (# a clause,
  ## a schedule, numbers at the start of a line). A change reaches every agreement drawn up
  from then on, not one already changed for its client; *Back to the original wording*
  restores the BBC-based text.


#### Signed — and securing the rooms from the hotels (2026-10-14)

- **✓ Client signed** on an open offer: the day it was signed and the signed agreement — uploaded,
  or a pasted link (§2.8). Or **Trust
  guarantee**: **only Volki** (the owner, 2026-10-14; greyed out for everyone else) can
  vouch that the client will sign, so the rooms are sold before the signed copy is back;
  who and when is recorded, and *Add the signed agreement* completes it later.
- **The signed PDF is read** (the owner, 2026-12-16, after an agreement corrected by hand was
  signed with terms the offer did not have: "build the one where it reads the PDF"). When the
  signed agreement is an uploaded PDF, Claude reads its payment and cancellation terms as soon
  as it is registered, and they are compared with the terms just copied from the offer. See
  *Checking a contract against its signed PDF*, §7.1.
- Either way, at once: **the client's contract is made from the offer** — its total,
  payments (one on signature falls due that day) and cancellation cut-offs, so Finances
  tracks them (§7.1); **the blocked rooms are sold** under it — and, when the offer charges
  **parking** as an extra, the parking spaces held for the client at the offer's hotels too
  (the owner, 2026-12-16: the Paramount contract had parking while the sheet still showed the
  spaces only blocked); the request moves to
  **Contracted**; the contract task is done; the account manager and whoever made the
  offer are told. A room type whose rooms are no longer blocked stops it, with nothing
  changed.
- **Each hotel gets an Acquire task** (one per hotel, the owner, 2026-10-14) — *Acquire
  [hotel] for [client] — [event]* — for **whoever handled that hotel's contact task**, else
  the event's accommodation managers, asked by the account manager, tied to the request,
  the hotel and the event. The sold rooms there go **In progress** with the hotel on the
  inventory (§4.1) — *Sold, still negotiating with the supplier*.
  **Not when we hold them already** (the owner, 2026-11-12: "we don't need to acquire that
  which we have"): if every room-night sold at a hotel is already *Bought* from it, no acquire
  task is made for that hotel; the request's history says so, and the account manager's
  notice names the hotels with nothing to acquire. If only some are bought, the task is made
  and is about the rest.
- **The acquire task** shows what was sold at the hotel and at what rate; **1. Their quote,
  and whose agreement** — each quote with *Contract on: their agreement / our agreement /
  not known yet* and *Make the hotel's contract from this quote* (its payments and
  cut-offs become the contract's, §7.1, and the contract is tied to the client's request);
  **2. The hotel's contract** — *✓ The hotel signed*, with the day and the signed contract (uploaded, or a link), which
  marks it signed, **buys the rooms** under it at the quote's rate per room type, and closes
  the task.
- **What to do, worked out live (the team, 2026-11-12).** The task's *What to do* no longer
  holds a fixed brief written when the task was made (it repeated the rooms and listed every
  step, so it stopped matching once work had moved on). It now says what the task is in one
  line — *Secure 8 rooms (154 room-nights) at [hotel] for [client], [dates]* — and the **one
  next step** from where things stand: get and register the hotel's quote → agree whose
  agreement → make the hotel's contract → draw up our agreement (US, our paper) → get it
  signed and press *The hotel signed* → *✓ Done — the hotel signed [contract] on [day]; the
  rooms are bought.* **Simpler and in red when nights are missing** (the owner, 2026-11-12):
  when some sold room-nights are not bought, the top of *What to do* is a red box — *Missing 2
  room-nights for Swiss Olympic* — with each room type, how many room-nights and which nights,
  and *The other 147 room-nights at [hotel] are bought*. When nothing is missing it is green:
  *✓ Nothing missing … this task can be marked done*. **Open in the stock sheet →** opens the
  event's stock sheet on that hotel and client, with the room type that has the missing nights
  opened and those nights in view (outlined in red there). After the hotel signs, room-nights still not bought are named underneath
  (*Still loose: 2 room-nights … check whether the signed contract covers them*). Anything a
  colleague writes with *Edit* shows below as **Notes**.
- **Our agreement with a hotel — US events only** (the owner, 2026-10-14: the agreement
  agreed with Aimbridge for the Fairfield Inn & Suites El Segundo, "exclusive for the US and
  LA project"). When a quote's contract is on *our agreement* and the event is in the United
  States, *Draw up our agreement →* sits beside the hotel's contract on the acquire task. It
  is filled like the client's: **We Lodge Corp.** (Delaware) and the hotel's company — from
  the hotel's contracting details: trade name, registration number, who signs and their
  title, the email contracts go to, its group for a copy of notices — the date it is drawn
  up, the event, the contract's **total** as the Remuneration and Total Guestroom Revenue,
  the **payment schedule** in dollars and per cent (the last with the taxes on top), the
  **cancellation fees** as date ranges ("Date of Agreement to July 15, 2027: $15,000.00
  (25%)", the last running to the arrival date), what the quote's rate includes, and the
  quote's rooms as Schedule 2.1; Volkhard Bauer, CEO, signs for us. What the system does not
  know — the company's state and type, the parking — is left highlighted to fill in, and the
  attrition policy and the rest of the Aimbridge terms are fixed wording to check for each
  hotel. Reviewed, changed for one hotel, printed, marked as sent and its wording changed for
  every hotel exactly as the client's agreement is. For an event outside the US it says our
  hotel agreement is not in the system for that yet. (Two words were made neutral where the
  draft had "his/her" and "her" for a company — "its".) **Clause 6.5, We Lodge's own
  insurance** (the owner, 2026-11-24): commercial general liability of US$1,000,000 per
  occurrence and US$2,000,000 aggregate through the Lease Period, the Provider as an additional
  insured (no separate property owner is named: the Provider owns the property), the certificate to the Provider 30 days before the Lease
  Period, and occupants told the Provider's insurance does not cover their belongings or
  personal liability. Agreements already drawn up keep their wording.
- **Whose agreement** is asked in the quoting phase too: the quotation has *The contract will
  be on*, and the hotel contact task's checklist has *Whose agreement the contract is on —
  theirs or ours*.
- **On the request**, under the signed offer: *Client — ✓ Signed …* (or the trust
  guarantee, waiting for the signed copy) with the signed copy and the contract in
  Finances; then each hotel — *Contract pending* with its acquire task and who has it, or
  *✓ Signed … — rooms bought* — and, once all have signed, **✓ All clear — the client and
  every hotel have signed**. The inventory says the same night by night: *Sold* with the
  hotel *In progress*, or *Bought and sold*.

---

### 4.12 Stagger Planner — phased arrivals for an apartment owner

> **Built** (2026-11-19). Shows an apartment owner — the first is Decron Properties, for OBS at
> LA28 — how our client's apartments arrive and leave in staggered waves rather than as one
> block, and the rent the owner earns. The team edits scenarios live; the owner gets a
> read-only link. It reproduces the reference page `docs/reference/stagger-planner-reference.html`
> (its sums, chart, settings, words and print layout), with scenarios kept in the system instead
> of one browser. **Updated 2026-11-20** to the revised reference: the
> day-by-day chart gone, the rental periods first, a shorter story and three figures, and a
> two-page print layout with *Save as PDF*. **Updated 2026-11-23**: studios, 1-beds and 2-beds
> again, as the reference now has them.

**Where.** *Sales › Stagger planner* (`/stagger`): every scenario, last edited first, with its
owner, event, number of apartments and who last edited it when; *Open*, *Duplicate*, *Rename*,
*Archive* (brought back from *Show archived*), *Copy link* and *Manage* for the share link;
*+ New scenario* (a name, the owner, the event) starts at the 50-unit scenario. One scenario is
there from the start: **Decron – OBS 50 units**.

**The editor** (`/stagger/<id>`) is the reference page: the settings panel beside the story,
the rental periods and the tables, and *Hide settings* to see it as the owner will (each person's own choice,
kept in their browser, never saved to the scenario). The scenario's name, owner and event are
edited in the bar above. **It saves as you go**, 600 ms after the last change, showing *Saving…*
and *Saved · when, by whom*. Each save names the version it was made from: **if a colleague
saved in between, nothing is overwritten** — the editor says *Someone else changed this
scenario – reload* and saves nothing more until reloaded. Turning the share link on or off does
not count as an edit.

**The owner's view** (`/stagger/view/<link>`): the same page in presenting mode, with no
settings, no OS menu and no editing; only *We Lodge × the owner* in the header; hidden from
search engines; light or dark as the owner's device is set (the editor stays light like the rest
of OS). It shows the scenario as last saved. The link is long and random; *New link* replaces it
(the old one stops at once), *Stop sharing* or archiving the scenario makes it a not-found page.
The link returns only the scenario's name, the owner and its plan.

**What the page shows**, top to bottom: the title *OBS in Decron apartments: phased in, phased
out*; the story — *We take 50 apartments for 6 months, with staggered arrivals and departures.
Move-ins run from Mar 1 to May 10, 2028 and hand-backs from Sep 1 to Nov 10, 2028* (built from
the waves; a range of months when the waves' stays differ; a single wave says all move in and
leave on one day); **three figures** — apartments (across how many waves), lease months, gross
rent to the owner (only with *Show rent figures*); **Rental periods**, one bar per wave
(*Wave 1*, *Wave 2*…) from move-in to hand-back over the Games band, with its legend; *Month by
month*; *Rent per apartment* (unit type, apartments and rent per month — no nightly column); and *How these figures are built* with the **Scenario** and
**Hand-back** notes only.

**Save as PDF / printing.** *Save as PDF* in the header (editor and owner's view) opens the
browser's print dialog, where *Save as PDF* is the destination; plain printing gives the same.
The printed layout is the reference's: two US Letter pages, light whatever the device, no
settings or buttons, *Prepared for <owner> by We Lodge, <today>. Confidential.* above the title,
the rental periods drawn at the page's width, and the rent table starting page 2. The tab's
title — and so the PDF's name — is *Decron Apartments OBS* (the owner's short name).

**What a scenario holds** — exactly the reference's settings: total apartments, first move-in,
number of waves, days between waves, months per stay, the waves themselves (move-in, apartments,
months), the unit mix (**studio, 1-bed and 2-bed**, as percentages), the owner's rent per type
(US$ a month, entered monthly or nightly) and *Show rent figures*. A scenario saved while there
were no 2-beds (20–23 Nov 2026) has no 2-bed share — taken as 0 — and the default 2-bed rate of
$5,500; nothing fails. (*Compare with a
single block* went with the day-by-day chart it switched; an old scenario's setting is kept but
does nothing.)
**Only the owner's rent** — never our margins, selling rates, client prices or costs.

**The sums** (one module, `src/lib/stagger-model.ts`, used by the editor, the owner's view and
the tests; unit-tested against the 50-unit scenario):

- Days are calendar days in UTC; a month later is clamped to the month's end (31 Jan + 1 month
  = 29 Feb 2028).
- Apartments are spread across waves, and across unit types, by largest remainder (50 over six
  waves = 9, 9, 8, 8, 8, 8).
- A wave leaves its months of stay after it arrives; an apartment is in-house for the nights
  from arrival up to, not including, departure (the month-by-month table's *In-house at month
  end*).
- **Blended rent** = Σ (apartments of a type × its monthly rent) ÷ all apartments; the nightly
  equivalent is the monthly ÷ 30.4 (365 ÷ 12). **Total rent** = Σ apartments × months × blended
  rent. In the month-by-month table each lease month is spread over the calendar months it
  covers, by day.
- **The settings' rules**: changing the number of waves, the gap, the first move-in rebuilds the
  waves evenly; changing the stay sets it on every wave; changing only the total keeps the wave
  dates and rescales the apartments in proportion.
- The rental periods mark the Games (14–30 July 2028).
- The 50-unit scenario (new scenarios and *Reset*): Studio 20% at $4,000, 1-bed 60% at $4,500
  and 2-bed 20% at $5,500 a month; waves of 9, 9, 8, 8, 8, 8 arriving 1, 15 and 29 Mar, 12 and 26
  Apr and 10 May 2028, handed back 1 Sep – 10 Nov; 10 studios, 30 1-beds and 10 2-beds; 300 lease
  months; $4,600 a month blended (≈ $151.23 a night); $1,380,000 rent. A migration moved *Decron –
  OBS 50 units* to these figures where it had not been edited since it was last set.

**Words.** Where the reference names Decron, the scenario's owner is used ("Decron" for
"Decron Properties"); "OBS" stays fixed — a scenario has no field for whose apartments they are.
The notes under *How these figures are built* keep the reference's *Scenario* and *Hand-back*
labels.


**An acquire task closes on its own once its rooms are bought** (the owner, 2026-11-27: "if
there is an acquire task, and the rooms have been bought and all is clear, it should
automatically move the task to completed — identify when things are done even if they are not
marked"). An open acquire task is done as soon as **every room-night sold to its client at its
hotel is bought** — whichever way they were bought: *The hotel signed* on the task, a quotation
accepted, *On the stock sheet* on the hotel's contract (§7.1), or the stock sheet by hand. It is
checked after every change on the stock sheet that buys or sells rooms at that hotel, and every
hour for all of them, so nothing has to be marked. The task's history says *Done on its own —
all 232 room-nights sold to the client at this hotel are bought*, and its green box says *This
task closes on its own* until it has. A task with nothing sold yet stays open; a task done by
hand is left as it is.

#### 4.12.1 Staggered lease — a second kind of scenario (2026-11-24)

The owner asked for a second kind of scenario beside the move-in waves: a **staggered lease**,
built from a client's real arrivals and departures at a recent event and shaped so the provider
gets apartments back at a steady weekly pace. Its reference page is
`docs/reference/staggered-lease-reference.html`; its starting reservation list is
`docs/reference/obs_reference_reservations_feb2026.csv` (check-in and check-out dates only — no
names or other personal data).

**Two kinds.** Every scenario now has a type: *Move-in waves* (the planner above — every
scenario made before this is one, unchanged) or *Staggered lease*. *+ New scenario* asks which;
the list says which each is. Copying keeps the type and, for a lease, its reservation list.

**What a lease scenario keeps**, in the database, for everyone (never in one browser): every
box of the reference's *Edit numbers* panel — provider, client and version label; apartments to
lease and the unit mix (type, count, monthly rent); the weekly hand-back cap; the move-in days
of the month (default the 1st and 15th); the hand-back weekday (default **Thursday** — the owner, 2026-11-24; the reference had Monday); the earliest
move-in and the latest hand-back; *No hand-backs before* (no limit, end of Games period 1 or 2);
the arrival flexibility per wave; the target event's two Games periods; the reference event's
opening, first and second closing — and its **reservation list**. The provider's name is also
the scenario's *Owner* on the list.

**Loading a reservation list.** *Load reservation list (CSV)* reads a file whose lines each
have a check-in and a check-out as YYYY-MM-DD; lines with no date (a heading, a blank) are
skipped. A line with one date, a date that does not exist or a check-out not after its check-in
is refused with its line number, and nothing is loaded; fewer than two stays is refused too. A
good file **replaces the scenario's list** for everyone. The panel says *Original list: 195
reservations* or *Your uploaded list: n reservations*; *Use original list* brings the reference
list back. *Reset everything* (asked first, as it changes the scenario for everyone, the
provider's link included) puts every number and the list back to the reference.

**How the figures are built** — exactly as the reference, every date a UTC day:
- **Arrivals**: each stay's target arrival = target opening + (its check-in − reference opening).
- **Departures**: a check-out on or before the reference's first closing + 14 days is placed the
  same distance from the target's first closing; a later one from the target's second closing.
- **Scaling**: the stays sorted by mapped arrival (then departure), and N of them taken, the
  i-th at position ⌊(i + ½) × n ÷ N⌋ of the n stays.
- **Lease start**: the latest move-in day of the month on or before the arrival; with none that
  month, the previous month's last move-in day; never before the earliest move-in.
- **Check-out**: raised to the *No hand-backs before* date when earlier, then capped at the
  latest hand-back, and always after the lease start.
- **Lease end**: the first hand-back weekday on or after the check-out. Apartments are taken in
  order of check-out, then arrival; when that day already has the weekly cap, the lease runs to
  the same weekday a week later, and again, until there is a free slot.
- **Rent**: blended = Σ (count × monthly rent) ÷ Σ count; a day's rent = blended ÷ 30.42; lease
  days = end − start (the end day is not charged). Each month's rent = days leased in it × a
  day's rent, **rounded per month**; gross rent is the sum of the rounded months, so the tables
  always add up.
- **Month by month**: moving in, handed back, and leased at month end (started on or before its
  last day, ending after it). **Week by week**: every hand-back weekday from the first to the last,
  weeks with none included, with a meter of the cap's slots used. **Rental periods**: one bar per
  group of apartments with the same start and end, thicker for more, over the two Games periods.
- **Changing the total** rescales the unit mix by largest remainder; **changing a count**
  changes the total.
- **Warnings** in the panel and above the page in the editor: unit counts that do not add up to
  the total (rent still uses the mix's blended rate); hand-backs pushed past the latest date by
  the cap — counted, as the reference, when a lease ends more than six days after it, since a
  check-out capped at that date still runs to the next hand-back weekday; any lease under 30
  nights; totals that do not reconcile; no reservation list.
- With the reference's Monday hand-backs, the reference scenario gives 60 apartments (10 Studio $2,400, 40 1-bed $2,700, 10 2-bed
  $3,200; $2,733.33 blended), 8 move-in waves from Mar 1 to Jun 15, 2028 in 32 bars, hand-backs
  of 2, 8, 8, 2, 1, 8, 8, 8, 8, 3, 1, 3 on the Mondays Jul 31 – Oct 16, monthly rent Mar–Oct of
  $43,848 / $105,847 / $154,997 / $160,478 / $166,947 / $128,310 / $57,686 / $5,032, 301.2 lease
  months, $823,145 gross, and an average lease of 5.02 months (1.74 to 7.53). Tests hold these.

**The pages.** The editor is the reference page under the usual bar (name, *Staggered lease*,
event, saved status, *Share link*), with *Edit numbers* opening the panel from the side
(Escape or × closes it); it saves 600 ms after the last change and, like the waves planner,
refuses to overwrite a colleague's newer save and asks to reload. The **provider's link**
(`/stagger/view/…`, the same share link as the waves planner) shows the same page read-only — no
panel, no OS around it, not indexed — following the device into dark mode. *Save as PDF* opens
the browser's print dialog with the reference's print layout on US Letter. A migration made
*Decron – OBS staggered lease, 60 units* from the reference defaults and the CSV.

**The rental periods' bands** are labelled *Olympics* and *Paralympics* (the owner, 2026-11-24 — a departure from the brief's "Games periods" rule, for the chart labels only; the legend, panel and notes still say Games periods).

**No daily rate on the page** (the owner, 2026-11-24): the notes say rent is charged *pro rata* at the blended monthly rate, and the month table that part-months are charged *pro rata* — the day rate is still how the figures are worked out, but it is not shown.

**Proposed terms** (the owner, 2026-11-24): one tenant, one contact; **rent in four payments — 10% on signature, 40% on the move-in day, 40% during the stay and 10% at check-out** (not the reference's rent in advance with a deposit per apartment); damage and liability cover; professional cleaning — *each apartment is professionally cleaned during the stay and on check-out, ready for the next tenant*. The reference's *Flexible arrivals, fixed hand-backs* and *Proven on large international projects* points are removed, and with them the panel's *Arrival flexibility per wave* box (a saved value is kept but not shown).

**Why this shape works** no longer says *None come back before the end of the first Games period* (the owner, 2026-11-24).

**No section headings for these** (the owner, 2026-11-24): the *Why this shape works for you* and *Proposed terms* headings (and the *For discussion* pill) are gone; the three reasons and the four terms run on as one list of seven headlines, each a bold heading with its words beneath — the terms no longer numbered — in the order (the owner, 2026-11-24): *Rent in four payments*, *Rent for the months that are used*, *A steady flow, never a flood*, *Everything back while people are looking*, *One tenant, one contact*, *Professional cleaning*, and *Damage and liability cover\** last, just above the notes its asterisk points to.

**The insurance term** (the owner, 2026-11-24): *Damage and liability cover* carries an asterisk, and the notes end with the full term — We Lodge's commercial general liability insurance of US$1,000,000 per occurrence and US$2,000,000 general aggregate through the Lease Period, the Provider as additional insured, the certificate 30 days before the Lease Period, and occupants told the Provider's insurance does not cover their belongings or personal liability.

**The figures at the top** (the owner, 2026-11-24, dropped the reference's average-lease figure): the weekly cap (in lime), the apartments and their move-in waves, and the gross rent over the lease months.

**Rules kept**: only the provider's rent is shown or sent — never our margins, sell rates,
client prices or costs; "We Lodge" in two words; "Games periods" and "a recent event", never an
event's protected name; all amounts in USD. The reference's default client label *OBS* is kept,
as in the waves planner.

### 4.13 Artifacts — pages made with Claude, shared by a link (2026-11-24)

**The team has Claude make a page and shows it to a client from os.welodge.net** (the owner,
2026-11-24: "sometimes it's a random presentation … or a staggered comparison like we have done
now with Decron. Most of the times we would want a client-facing version with a link from
os.welodge.net"). **Sales › Artifacts** keeps them.

**Made by Claude.** In Claude, with the WeLodge OS connector on (§2.10), someone asks for the
page — *"Make a one-page comparison of the three hotels for Belgium NOC and save it to OS"*.
Claude builds it as one self-contained HTML page in We Lodge's look (Lato, the brand purple,
violet, navy and a little lime; "We Lodge" in two words; readable on a phone; prints cleanly)
and saves it: **save_artifact** makes a new artifact, or with its id replaces the page of one
(**get_artifact** reads it first). It answers with the link in OS. **share_artifact** turns the
client link on and gives it — only when the person says so; Claude is told never to put our
buying rates, margins, costs or other clients on a page for a client or a provider.
**list_artifacts** finds them. Every change is in the history "— via Claude".

**One look for every offer** (the owner, 2026-12-10: "the offer looks so different from our room
offers … moving forward we need to keep a standard look for offers"). Every offer or proposal a
client sees looks like the room offer's page (§4.11): a white page with *Offer · what it is*, the
event, *Prepared for [client] on [date]* and the We Lodge logo at the top right; a section per item,
group or option, each a table with a purple header and a light-purple total row; options the client
chooses between announced with *n options — choose one* and never added together; *Included*,
*Conditions* and the like as short lists side by side; and a closing box with how long it holds and
what happens next. An offer of services (transfers, a meeting room, catering) is never made as an
artifact: Claude makes it on the client's sales request, on the Services tab (§4.15), whose
proposal is the page sent (the owner, 2026-12-10: "it should have been created in the services tab
on the sales request"). Rooms are offered as offers (§4.11). Only an offer that fits neither is an
artifact, and Claude starts it from a template (**offer_page_template**), changing the content,
never the look. Other pages (presentations,
comparisons) keep We Lodge's general look above. The services proposal (§4.15) uses the same look.
On a phone (2026-12-10), an offer's tables keep only the first column and the subtotal; the rest —
rooms, dates, nights, rate, or quantity, unit and price each — is written under the first cell, so
nothing has to be scrolled sideways. Printed or on a computer, the full table shows.

**Made elsewhere.** *+ New artifact* takes an HTML file (in Claude, an artifact downloaded as
HTML) or pasted HTML, with a title (taken from the page's own when left blank), who it is for,
the event and a line on what it is. *Replace the page* on an artifact uploads a new one.

**An artifact's page in OS** shows the page itself, with *Edit details*, *Replace the page*,
*Open full page*, whether it is shared, and *Client link*. **Every replaced page is kept** under
*Earlier versions (n)*: *View* shows it (marked "not what the client sees") and *Put this
version back* makes it current again, keeping the one it replaces. The list shows title, what it
is, who it is for, the event, when and by whom it last changed, and the client link (*Copy
link*, *Manage*), with search and *Show archived*; *Archive* stops its link, *Restore* brings it
back.

**The client's link** is `os.welodge.net/p/<token>` — unguessable, made when first turned on,
read-only, not indexed by search engines, and it always shows the current page. *Stop sharing*
turns it off, *New link* replaces it (the old one stops at once); off or archived, the link
says it is no longer shared.

**Walled off.** A page is written by Claude or a colleague, so it is always served in the
browser's sandbox, with an origin of its own: its own scripts, fonts and libraries work, links
open and *Print* works, but it cannot read anyone's sign-in, call OS as the viewer, or see any
other page of OS — on the client's link and inside OS alike. It also means a page cannot keep
anything in the viewer's browser (its storage is refused), so an interactive page starts fresh
each time. A page is at most 4 MB (the most one request can carry); pictures go in as links.

### 4.14 The cost analysis — what a booking comes to, version by version (2026-12-08)

**Why** (the owner, 2026-12-08): the team works from a *cost analysis* (CA) — the value and the
detail of a booking at a glance — and keeps a new version each time the booking changes: the main
agreement, then an addendum, then the additionals invoiced at the end. Rooms are added and changed
on the fly, during the event most of all, and **nothing may be missed** when the client is
invoiced. The team's spreadsheets (Austria Pavilion at Expo 2025, FDFA at the Winter Games '26,
BBC at Hotel Carmel) were the model.

**It is worked out, never typed.** A sales request's **Cost analysis** tab (after *Offer &
contract*) builds it from the room-nights sold, as everything derived is (§2): BBC's comes to
US$429,640 over 1,012 room-nights, as its spreadsheet did.

- **One section per agreement**: *Main agreement*, then *Addendum 1, 2…* in the order made (an
  addendum is its own contract, §4.11). Each is a Schedule 2.1 table — property (and city), room
  type, rooms, check-in, check-out, nights, rate per night, subtotal — built from the nights sold
  under that contract: a room's nights in a row at one rate are one stay, and stays of the same
  room type, dates and rate are one line with its number of rooms (*26 Queen Rooms, 8–31 Jul,
  $420*). A room type at several rates, as FDFA's, is a line per period. The offer's other charges
  (parking) follow as rows, then any services written into that agreement (§4.15, 2026-12-10).
  Other accepted services we sell are a section of their own, *Additional services*. Under the table its total and room-nights; taxes and the total with
  taxes when the contract has taxes on top; then the contract's payments, each *Paid* (with its
  date) or *Outstanding*.
- **When the rooms no longer match what was signed** — one cancelled, one added under the same
  contract — the section says so to the team: *Signed at $X — the rooms sold under it now come to
  $Y (±$Z)*; the payments are still worked out from the signed total (§7.1).
- **Not under an agreement yet**: rooms held for the client under the booking's requests —
  blocked, requested, or sold without a contract — come last, in amber, each line saying which, so
  a booking made on the fly shows until it is under an agreement. On the live data this at once
  showed ARD&ZDF's 560 room-nights sold with no contract linked, and BBC's request carrying a
  second, empty contract for the same agreement.
- **A grand total** when there is more than one section, per currency — two currencies are never
  added together.
- **An addendum's request shows the same cost analysis** — the whole booking, from its main
  agreement — and its versions are kept with the main agreement's request.

**Versions** (the owner: "see what it was and what it was changed to"). **Save as version n**,
with an optional note of why (*Addendum 1 signed*), keeps the cost analysis as it stands, by
whom and when — typically when it is sent to the client. A saved version is the record of what
was sent, so it is stored as it was, not worked out again. The tab then says either *The same as
version n* or, in amber, **Changed since version n — save a new version before you send it**, with
each change in a sentence: rooms added (*+ 2 rooms King, Hotel Carmel, 19–26 Jan at $268 a
night*), cancelled, fewer or more (*5 rooms → 4 rooms*), the same rooms moved to other dates or
another rate, charges added or gone, a section added, and each total *before → after*. **Versions**
lists every one, newest first, with its total and what it changed from the one before; *▸ Show
it* opens it as it was. Saving is in the request's history.

**Sharing** (the owner: "we can share it as a link, we usually actually send as a pdf"). A saved
version's **Share with the client — link or PDF** makes a link of its own (unguessable, as the
offer's) and copies it: a page with no sign-in headed *Cost analysis*, the client, the event,
*Version n*, the date and who prepared it, then the sections and grand total; **Save as PDF or
print** prints it landscape. Never our buying rates; the note to the team about a changed total is
not on it, and rooms not under an agreement read *To be confirmed in an agreement*. **Copy link**,
**Open — or save as PDF** and **Switch off** follow; sharing and switching off are in the history.
Only a saved version is shared, so what the client has does not change under them.

**Still to come** (the plan agreed 2026-12-08, one stage at a time): an **Additionals** tab in
Operations — extras such as cleaning, towels or an extra night, each with what it costs us and
what the client pays, *To invoice → Invoiced → Paid* or *Waived*, the rooming list's extra nights
feeding it, the team choosing per request between the additionals (invoiced at the end) and an
addendum (contracted and paid now) — which then joins the cost analysis as its own section; the
same cost analysis on a property for what we buy (visible to the whole team); and an end-of-event
*To invoice* summary per client.

### 4.15 Services besides the rooms — transfers, meeting rooms, catering (2026-12-10)

> **Built** (2026-12-10). The owner: "sometimes they require additional services, and we may
> contract those services with a third party. In some instances, we make an offer for the client
> where we add a markup to it, and then we pay the supplier. Or … we arrange these services for
> the client, and the client pays the supplier directly." Ami asked how to offer services from
> contractors, and things that are not guest rooms: a meeting room, a parking lot, catering.

Each sales request has a **Services** tab, between Cost analysis and Contracting details.

**A service** is one thing arranged for the client. It has:
- **What it is**, for example *Airport transfers GIG ⇄ hotel* or *Meeting room, day of arrival*.
- **Who the client pays**, one of two:
  - **We sell it.** The client pays us, at our price. We pay the supplier.
  - **Client pays the supplier.** We arrange it, and the client pays the supplier directly at the
    supplier's price. There is no margin, and We Lodge does not invoice it.
- **The supplier**, one of three:
  - one of the event's **contractors** (§3.11);
  - one of the event's **properties**, for a hotel's meeting room, parking or catering;
  - **someone else**, named in words.
- **Lines.** Each line has a quantity, what it is and a unit (*per trip*, *per day*, *per night*,
  *per person*, *per hour*, *once*, or any other). It also has two prices for one unit: what the
  supplier charges (**We pay**) and what the client pays (**Client price**). When the client pays
  the supplier, there is only the supplier's price.
- **Two currencies when needed**: the client's (what they pay) and the supplier's (their quote's),
  for example a quote in BRL sold in USD. See *Two currencies* below.
- **Text for the client** (when, for whom, what is included), shown on the proposal.
- **Our notes**, never shown to the client.

**The usual flow** (the owner, 2026-12-10): the supplier's quote is recorded on the event first,
on the contractor's page (§3.11). The client's service is then made from it on their sales request,
with our markup. One quote can price services for several clients.

**Pricing from a contractor's quote.** When the supplier is a contractor, *Start from their quote*
copies that quote's lines and prices into the service, and its currency as the supplier's. A quote
with no lines comes in as one line *once*, at its amount. A **markup** in percent sets every client
price from the supplier price (converted at the rate first, when the currencies differ): 367.50 at
15% gives 422.63. Each client price can still be changed by hand. The service
remembers the quote it came from.

**On the tab**, each service shows:
- its lines with both prices and each line's markup (red when negative);
- the client's total;
- for a service we sell, what we pay and our margin, in money and percent.

**Two currencies** (the owner, 2026-12-10: "it would be nice to see the amount in each currency and
know the exact margin we make when we make an offer"). When the supplier quotes in another currency
than the client pays in, the service has both: *Client's currency* and *Supplier's currency*, with
the **exchange rate** between them (*1 BRL = 0.18 USD*). The rate starts at the day's European
Central Bank rate (§4.5) and can be changed to the rate we will pay at. It is kept with the service,
so the margin stays what it was worked out at and does not move with the market.
- Each line shows what we pay in the supplier's currency, and under it the same in the client's.
- The service shows the supplier's total in their currency (and in the client's), the client's
  total, and our margin in the client's currency, in money and percent, with the rate used.
- The client's proposal, the agreement and the cost analysis show only the client's currency.
- In the President's Briefing the cost counts in the supplier's currency and the margin in the
  client's, both then in US dollars.
- A service the client pays to the supplier directly has one currency: the supplier's.

Accepted services we sell are added up at the top, per currency, with their margin. Amounts in
different currencies are never added together.

**Options the client chooses between** (the owner, 2026-12-10). Sometimes the client chooses one
of several: Group B travels by car **or** by van. Each option is its own service, and they share a
name in *One of several options*, for example *Group B*. Then:
- on the tab they sit together under *Group B — 2 options, the client chooses one*, each titled
  *Option 1 —*, *Option 2 —* in the order added;
- on the proposal they are announced *Group B — 2 options, choose one*, as a room offer's options
  are (§4.11), and never added together: the total We Lodge invoices says *plus the option chosen
  for Group B* until the client chooses;
- *Client chose this* accepts that option and declines the others in one step, recorded in the
  History;
- an option goes into the agreement, the cost analysis and the Briefing's margin only once chosen.

**A heading over several services** (the owner, 2026-12-10: "there should be one service, and
then under the service there should be options"). Services can share a *Heading on the proposal*,
for example *Airport transfers GIG ⇄ Othon Palace Copacabana*. On the proposal the heading shows
once, larger, and its services follow under it; each is then named by what is its own (*Group A — 3
passengers with luggage*), and an option by its vehicle alone (*Group B · Option 1 — Car*, the
choice's name up to its dash). On the tab they sit under the same heading, in the order added, a
choice's options together.

**Simpler tables.** When every line of a service is one of something, its table on the proposal has
two columns, as on the PDF offers: the line and its price, headed with the unit (*Price per trip*),
and a total when there is more than one line. Otherwise it shows quantity, unit, price each and
subtotal.

**Where a service stands with the client:**

| Status | Meaning |
| --- | --- |
| Draft | Being put together; not on the proposal |
| Proposed | On the proposal sent to the client |
| Accepted | The client said yes |
| Declined | The client said no |

The buttons follow the order of the table: *Mark as proposed*, then *Client accepted* or *Client
declined*, then *Back to proposed*. Every change is recorded in the request's History.

**The proposal for the client.** *Proposal for the client →* opens a page in the same look as the
room offer (§4.13, *One look for every offer*), to print or save as a PDF and send.
- It lists every proposed or accepted service, at the client's prices, with each service's total.
- A service the client pays directly says *Arranged by We Lodge, payable directly to [supplier] at
  their price. Not invoiced by We Lodge.*
- It ends with the total We Lodge invoices.
- It never shows what a supplier charges us or our margin.

*Preview for the client* opens the same page for one service, even a draft.

**The client's link** (2026-12-10). *Client link* on the Services tab makes a private web address
(os.welodge.net/services/…) and copies it, to send to the client. They open the proposal without
signing in: the proposed and accepted services, at their prices, with the opening and notes, as it
is now — a change on the tab shows at once. It never shows our costs, margin or notes. *Turn off*
stops the link for anyone who has it; a new one can be made later. Made and turned off are recorded
in the History. Claude can make it too (*share_services_proposal*), only when asked to share.

**Text for the whole proposal** (2026-12-10). What applies to every service — the vehicles, what is
included, how to book, conditions — is written once, not in each service's description. Under the
services, *Text for the whole proposal* opens a popup with:
- an **opening**: a heading (*The service* when left empty) and its text, shown at the top of the
  proposal before the services;
- **notes at the bottom**: sections, each a heading and its points (one per line), shown once after
  the last service and before the closing box, side by side in two columns (one on a phone), as on
  the PDF offers; their order can be changed;
- **Hide the total We Lodge invoices**: for prices the client picks per group, where adding them up
  would confuse.

Nothing set, nothing shows. Claude can set it too (*save_services_page*).

**In the agreement — optional** (the owner, 2026-12-10: "it can go into the agreement, not always
however"). A service we sell can be ticked *Put it in the client's agreement*. Then:
- it is listed in the agreement's Schedule 2 under *Additional Services*, line by line, and in the
  Schedule 2.1 table with the rooms;
- its price is added to the agreement's total, so the payment schedule (its percentages) covers it;
- when the agreement is signed, or vouched for by an admin, the service is marked accepted, and the
  contract registered from the offer carries the total with the service in it.

Only a proposed or accepted service goes in (an option of a choice only once the client has chosen
it), and only in the agreement's own currency: a service in
another currency is left out, with a warning on its card, until both are in one currency. A service
the client pays to the supplier directly is never in our agreement. Not ticked, a service stays on
its own proposal, as before.

**In the cost analysis** (§4.14). A service written into an agreement is shown in that agreement's
section, its lines under the rooms, and counted in its total. Every other accepted service we sell
is shown in its own section, *Additional services* (one per currency), and counted in the client's
total. A saved version's changes list says when a service was added or gone. Services the client
pays directly are not in the cost analysis.

**In the President's Briefing** (§2.16). There is no list of services. Accepted services we sell
count in the revenue, cost and margin: the totals at the top, each event's row in *Sales against
acquisitions*, and each client's and booking's margin. They are converted to US dollars like
everything else.

**With Claude** (§2.10). Claude can list a request's services, add or change one — from a
contractor's quote, a property or a named supplier, with a markup or a client price per line — and
mark it proposed, accepted or declined. Given a contractor's quote, it copies the quote's lines,
prices and currency, as *Start from their quote* does, so a quote's PDF can go to the contractor
and then into a client's service in one conversation. It shows the lines, both prices and the markup first and
waits for a yes.

**Not built yet:**
- Accepting a service does not register a contract or payments with the supplier. Accepting the
  contractor's quote on the contractor's page (§3.11) still does that.
- The offer's own "other charges" (§4.11), such as parking under the rooms, stay as they are.

## 5. Reporting and derived views

**The Position tab is for management only** (the owner, 2026-12-14: "this should be hidden from
the team, only Ami, Volki, Brandon and Raphael should see it"). Those four are marked as seeing
it; for anyone else the tab is not shown, its address shows nothing, a start tab set to it opens
on Properties instead, and its exposure, money and per-client figures are refused. The headline
counts and *what we can still offer* (§5.3) stay open to the team where they show elsewhere —
the Properties tab, the stock sheet, Claude's *event position*. There is no screen yet to give
it to someone else: that is a change to the system.

**By client** (the owner, 2026-12-14: "add per-client margin and nights … now per project only").
On the Position tab, beneath *Money*, a row per client with nights at the event (and for the
property chosen at the top): room-nights **sold** — how many of them bought, how many short —
and **blocked**; the **revenue** of the nights sold; the **realised margin** on nights both bought
and sold, with its share of what those nights bring in; and the **pipeline margin** on nights
sold but not bought yet, never added to the realised (§7). Margins across currencies follow §7:
the contract's locked rate, else today's. Sold nights with no buying or selling price are
counted, not guessed. The client's name opens their page. The busiest client first.

### 5.1 Position per property/category/night

For any `(property, category, date)`: counts by acquisition state, counts by hard-hold
sales state, request pressure (distinct clients requesting, total rooms requested), and
net position:

```
held      = count(BOUGHT)
committed = count(SOLD)
short     = count(SOLD)   - count(SOLD AND BOUGHT)      // sold but not owned
long      = count(BOUGHT) - count(BOUGHT AND hard hold) // owned but unsold
```

### 5.2 Exposure report

Every night where the sales position is stronger than the acquisition position, valued:

- **Short exposure** — `SOLD` (or `BLOCKED`) without `BOUGHT`. Value = expected buy cost we
  have not secured, plus the sale price we would fail to deliver.
- **Long exposure** — `BOUGHT` with no hard hold. Value = committed cost sitting on the
  book. *(Not selected as a blocking Operations validation, but it is the direct
  financial consequence of sitting on stock, so it belongs in this report.)*
- **Deadline exposure** — value of everything whose option or block expires inside the
  reminder window.

### 5.3 Availability — what we can still offer

Distinct from *position*, and the thing a rep needs when a client asks "what have you got?".
The legacy definition — computed by the supplier summary and written back into the Supplier
sheet — is deliberately strict and worth keeping as the default:

> Availability for a `(property, category)` over an **event period** is the number of
> **whole slots** free on **every night** of that period. A slot is free on a night if the
> night falls outside the period, or if we hold it (`BOUGHT` or `OPTION`) and it is not
> `SOLD`.

Three consequences, all intentional, two worth confirming (§9):

- **All-or-nothing per slot.** A slot free for 19 of 21 nights contributes zero. We sell
  whole stays, not fragments, so a partially free room is not offerable as-is.
- **Only `SOLD` consumes availability.** Blocks and requests do not reduce it — an
  optimistic reading that assumes blocks lapse. A second, conservative figure —
  *availability net of hard holds* — is computed alongside it, but the conservative one is
  what a rep sees as the headline; the optimistic figure only surfaces as a note ("up to N
  if blocks lapse") when the two actually differ, rather than as a second number to compare
  every time.
- **Only held stock counts.** `IN_PROGRESS` and unacquired nights are *not* available,
  which is correct: we cannot offer what we have not secured.

The event period is per `(property, category)`, not global — a hotel may be relevant for
only part of an event. Until open question 10 is settled, the period is **derived from the
inventory that exists** for that `(property, category)` — its first night to its last — and
can be overridden per report. That is a reporting choice, not a commercial fact: if the
window a hotel will contract for is a real term of the deal, it belongs on the contract.

**Genuinely free**, the conservative figure, is the headline on the Position tab's "What
we can still offer" report and in the sales team's at-a-glance position on the Properties
tab: how many whole rooms are actually available to offer, per room category, without
opening the stock sheet. The stock sheet itself is the exception: its "rooms available"
counts a room when at least half its nights are ours and unsold (§5.4).

### 5.4 The stock sheet (the date-grid)

The familiar spreadsheet view is generated, never stored: supplier / room category / room
down the rows, one column per night. Rows are grouped property → category → slot number,
collapsed to the property level by default — **opening a hotel opens all its room types at once**
(the owner, 2026-11-30), each of which can still be folded on its own — and columns span whatever check-in/check-out
window is currently in view, filtered by property and client. **It opens on the first night
with anything on it** (the owner, 2026-11-18: FDFA's addendum, sold for July 2028, looked
missing because the sheet opened in January): on first showing, and whenever the property or
client filter changes, the sheet scrolls sideways to a couple of days before the first night
with a client, someone asking, or anything started with the hotel; after that it stays where
it is scrolled. **The guests' names from the rooming lists are written on the rooms**
(§6.9; the owner, 2026-11-26: "add the names onto the inventory board — this is what we would
look at to see the guest arrivals"): each stay on a room shows as a tag with its guests' names,
from its check-in across the nights they are there, so a room with several ins and outs shows
each one; pointing at it shows the names and the arrival time. A stay with nobody named yet
shows nothing; a stay taken off the list is not shown. The property and client filters
and *Show empty* **stay as set until reset**, per event, in each person's browser (the team,
2026-11-12) — only when **Remember filters** is ticked on the page (the owner, 2026-12-04: "for the most part this thing is annoying"); otherwise the page opens with its filters clear; *Reset filters* clears them, and a link from an acquire task sets them. **The client filter
offers only the clients on this event's sheet** (the owner, 2026-11-18) — holding, buying or
asking for any of its nights, in any state and on any date, not just those in view — rather
than every client on file; with none yet it says *No clients on the sheet yet*. A client
chosen before stays offered. The panel's client list, for putting a client on nights, still
offers every client. The client filter finds a client by
full name or by short name — "CNOSF", "OBS" — ignoring capitals and accents, lists each with
its short name beside it, and puts the best match first, so an exact short name wins: "nos"
is NOS before CNOSF. The panel's client list shows the short name first too.

**Blocks, not one mark per night.** The Google Sheet put an emoji in every cell; a client
holding ten rooms for three weeks was 210 identical ticks. The sheet now draws **one block**
wherever neighbouring room-nights say the same thing — the same client, the same sales state
and the same acquisition state, within one room type — and labels it once:
**client · status · check-in · check-out · rooms**, as in "CNOSF · Sold · CI 10 Jul · CO 31
Jul · 10 rooms". A block does not have to be a rectangle: rooms in it may check in or out on
different days, and the label then gives the spread ("CI 10–12 Jul"). A block splits where
the story changes — a different client, a sale beside a block, or one room whose option runs
out sooner and so needs attention sooner.

- **Five things are drawn** (the fifth, *On option, not bought*, below): solid for *Sold*, outlined light for *Blocked*, green for our own
  stock nobody holds, and — since 2026-11-25 (the owner: "I registered three rooms (start
  negotiating) and it didn't reflect the table") — a dashed amber outline on pale amber for
  **Being negotiated**: in progress with the supplier, nobody holding it. A legend above the
  sheet says so. Being negotiated is still not secured: a room type with only that says
  "nothing secured". The line written across a blank room type's first row (below) is left out
  where anything is drawn — it would run over the block (the owner, 2026-11-25). Everything else is left **blank**, the same as a day with no inventory at
  all: a night nobody holds and we neither hold nor are negotiating — nothing started, or
  handed back. A
  soft request holds nothing (§4.3), so a requested night is drawn as whatever it is on our
  side — our stock if we hold it, otherwise blank — and who asked is named in the hover
  summary. A sale or block on a night we have not secured is still drawn, with its warning.
  **Options apart from real stock (2026-12-08).** The owner: "I took an option … and it
  shows as our stock. Option (block) should be kept as blocked to have a clear difference
  from the real stock (bought)." A night on option with nobody holding it is drawn as its own
  fifth kind, **On option, not bought**: a green outline on near-white, like a client's block,
  never the solid green of bought stock. And a client's block or sale says what it stands on
  with the hotel wherever that is not bought — "Paramount · Blocked · on option · CI …",
  "… · nothing bought · …" (or "being negotiated", "released") — since rooms on option and
  rooms with nothing started under the same client otherwise looked the same.
  Blank nights can still be selected. So that a room type or a whole hotel that is entirely
  blank does not look broken, it says so in words: "nothing secured" beside the room type,
  "Nothing secured for these dates" beside the hotel, and a line across its first room once
  opened. A room a client has **requested** is not empty, so it shows without *Show empty*,
  though a request holds nothing and draws nothing (§4.3); the line then says who is asking —
  "Requested by Hungarian Olympic Committee — nothing secured from the hotel yet" (the team,
  2026-12-15: "should be empty?? but it's shown").
- **Rooms can be dragged to renumber them** within their room type (the owner, 2026-12-08:
  "Is there a way to reorder rooms in the inventory? Drag them in different order" — "room
  numbers within a room type" — "we might want room 8 to become room 16"). Each room's label
  has a handle (⋮⋮); dropping it on another room of the same type gives it that room's number,
  and the rooms in between move up or down one (#8 dropped on #2 becomes #2; #2–#7 become
  #3–#8). A room is the same room renumbered: its stays, rooming list, inspections and the
  hotel's own room number go with it. The numbers are the hotel's, so the change shows on every
  event, and it is written in the property's history ("#8 → #2, #2 → #3, …").
- **Check-in and check-out are explicit.** Because the sheet counts nights, a stay's
  check-out day is not a night and would be blank. Instead the stay's bar runs on across that
  day, marked **CO**, unless another client's stay begins that very day. Pointing at a CO
  shows that stay's summary headed "Check-out day: 31 Jul", with a reminder that it is not a
  night of the stay and is not counted among its nights. Our own unsold stock is drawn the same
  way where it ends — its bar runs on into the day the room goes back to the hotel, marked
  **CO** (the team, 2026-12-15: "confusing not to have CO mark on the stock bar to keep the same
  visual as sold") — unless anything at all starts in that room that day. Its label stays a
  plain range ("10 Jul – 31 Jul"), as do unsecured nights; only client stays say CI and CO in
  their label.
- **Where the dates in view cut a stay off**, the label and the card still give **the real
  check-in and check-out** — "CI 17 Jun" on a sheet that starts on 24 Jun — read night by night
  beyond the window (the owner, 2026-12-16: "Check-in and check-out dates info don't make
  sense", after the sheet said "CI before 24 Jun" for stays from 17 Jun). The card then counts
  the nights of the whole stay. Only a stay running more than a year past the window still says
  "before" or "after" the edge.
- **Pointing at one room of a booking of several** puts that room first on the card, in a
  lilac box (the owner, 2026-12-16: "when we hover over a row on inventory can it give us the
  specifics of the row we are hovering over?"): *This room: #4*, its own check-in, check-out
  and nights, what the client pays for it, and its option or client deadline. The booking's
  summary follows as before. A room holding the booking in two stretches lists both.
- **Something needing attention is marked**, with a red or amber "!" in the label, **the
  label on that colour, diagonal stripes across the whole booking and a thick outline round
  it** — amber for a warning, red for urgent or critical, so it stands out at a glance
  (2026-10-01):
  the same judgement as §4.4 — sold without having secured it, an option or a block that is
  running out — taken from the worst night in the block, so grouping never hides a problem.
  A deadline inside the urgent window says so in words: *"The deadline is today (30
  Sep)"*. The *Look out for* counts above the sheet count these blocks as issues (see
  above).
- **Hovering over a block summarises it**, without clicking anything: who it is for, the
  **Sales** position (sold, blocked, requested, no client) and the **Acquisition** position
  (bought, option, in progress) as two separate lines, any clients who have asked for it,
  check-in and check-out with the
  number of nights, and which rooms — "5 rooms of 30 · #1–#5" — followed by the §4.4 sentence
  and any deadline.

Grouping changes only how the sheet is drawn. What a night means is still decided by §4.4
for each night on its own, and selecting still works night by night: a selection is drawn
over the blocks, as a tint with one outline around it, and can cut across them.

**What is available, at a glance.** Each hotel row carries how many of its rooms are
available ("30 rooms available", or "No rooms available"), so it can be read with every
hotel still collapsed, and each room type the same once opened. It is always written out as
"N rooms available", never a bare number beside a room count, so it cannot be misread, and
carries no dates: in practice every room checks in and out on different days, so there is
no single period to name. There is no total across hotels above the sheet; added up, it
said nothing a rep could act on.

**Urgent and critical are said loudly.** Whenever anything is urgent or critical, a red
banner sits above the sheet — *"3 room-nights need attention now — 1 critical, 2 urgent"* —
with *Show only those*. (From Ami's review, 2026-09-30: the counts alone did not feel
critical.)

**Look out for — issues, not nights.** Above the sheet the §4.4 severities are counted
as **issues**: one client at one hotel with the same problem over the same stay is one
issue, however many rooms and nights it covers — "1 critical", not 168 room-nights, which
made things look far worse than they were. An issue is a block (see below), and blocks of
the same client, state and hotel count once even across room types. *Watch* is mostly our
own unsold stock: not wrong, but money on the book.

**Clicking a count shows only those issues:** the sheet narrows to the hotels, room types
and rooms that have one, opens them, and fades every other block in those rooms. Clicking it
again, or *Show everything*, puts the sheet back. A filter whose issue disappears — fixed,
or outside newly chosen dates — lapses by itself.

**A room counts as available when at least half of its nights are free.** Its nights are
the room-nights it has in inventory within the dates shown; a night is free when we hold
it (bought or on option) and it is not sold. Exactly half counts. So a room with 26 nights
in view, 21 of them bought and unsold, counts (81%); one with 4 of 10 free does not. Two
choices sit inside that:

- **Only a sale takes a night.** A blocked night still counts as free, because a block is a
  hold that may lapse.
- **A night where nothing has been started counts against the room**, since it is not
  something we can offer — but only nights in inventory are counted at all.

This is deliberately looser than §5.3's whole-stay rule, which the Position tab and the
map's side panel keep: there a room counts only if it is free on every night, and blocks
count as taken. The stock sheet asks "roughly how much have we got?", the Position tab
"what can we promise for the whole stay?", so the two will often differ. Narrowing the dates
to the stay a client wants makes the stock sheet's answer about exactly those nights.

The figure follows the property filter but not the client filter: what is free is free,
whichever client is asking.

The sheet scrolls in both directions inside a frame no taller than the window, so the row of
dates stays pinned along its top and the room column down its left however far it is
scrolled. Scrolling with the pointer over the sheet moves the sheet, not the page behind it.

**The window is remembered.** It starts as the event's own dates, but check-ins often fall
before the event begins, so whatever window a rep last chose for an event is kept and
restored when they come back to the tab — per event, and per browser: it is a convenience
kept on the rep's own computer, not a setting shared with colleagues. *Back to event dates*
appears beside the window whenever it differs from the event's, and choosing it forgets the
remembered one.

**The sheet scrolls on** (the owner, 2026-11-11: "we might miss dates … would be best if we
could just scroll"). It **opens wide enough for every night with anything on it** for the
event — bought, held, blocked, sold or asked for — with a few days either side, even where
those nights fall outside the remembered window or the event's dates. **Scrolling sideways to
either edge adds two more weeks there**, as often as wanted: the dates stay pinned along the
top, what was in view stays in view, and the From and Until boxes follow. Scrolling down the
rooms never changes the dates. The boxes, the period chips and *Back to event dates* still set
the window directly.

**Zoom** (the owner, 2026-12-07: "the ability to zoom out on the inventory… hold CMD and scroll
to zoom out"). Holding **⌘** (Ctrl on Windows) and scrolling over the sheet — or pinching on a
trackpad — draws the whole sheet smaller or larger, from 30% to 150%; the date under the pointer
stays where it is, and the browser's own page zoom is left alone. **− / 100% / +** beside the
dates do the same, and *100%* puts it back. Zoomed out, the sheet adds days on the right until
it fills the width (up to two years). Selecting, dragging and the side panel work the same at
any zoom. The zoom is remembered in this browser.

**Changing the dates.** A new date takes effect once it has stopped changing for half a
second and is a whole date, and the sheet stays on screen while it reloads. So the
browser's calendar can be used as it is meant to: its month arrows move a month at a time
without closing it, and the day wanted can then be clicked, however many months away. A
year still being typed is ignored until it is complete. (From Ami's review, 2026-10-01:
each month arrow used to reload the sheet and close the calendar, so only whole-month jumps
were possible.)

Editing happens by highlighting a rectangle of cells — a set of rooms crossed with a
contiguous range of days — which opens a panel scoped to exactly that selection.

**The panel says which rooms** (Ami, 2026-11-09): under "2 rooms · 130 room-nights", how many
of each room type — "1 × Suite K, 1 × Fam 3" — and, when the selection spans several hotels,
each hotel with its own ("Courtyard by Marriott Culver City: 30 × ROH · Hotel Carmel: 4 ×
Queen").

**The panel shows what is already recorded** on those nights, under *Recorded now*: each
side's status, and every detail — buy price, option date, supplier reference, Accommodation
Manager, supplier notes; client, sell price, deadline, client reference, Sales Manager,
client notes — as the one value the nights share, or, where they differ, **the values
themselves** ("varies — US$ 450.00 · US$ 500.00"; Ami's feedback, 2026-10-25).
Every box below starts filled in with what the nights share, so amending an entry starts
from what is there rather than from nothing; a box where the nights differ starts empty and
shows the values it holds ("Varies: 450 · 500"), and left empty keeps each night's own (§4.8).
**The client's offered rates, to pick from** (the owner, 2026-12-08: "If it's just one room
and I wanna do it manually, it would be possible to choose the rates that we offered to the
client? possibly from the rate card, proposal or the draft agreement"). Once the sales
request is chosen, under *Client pays, per night* the panel lists what that request was
offered at this hotel: every offer but a withdrawn one (the proposal shows it and the
agreement is drawn up from it; "Offer of 01 Dec 2026, signed", or "Agreement of …" once one
is drawn up) and the request's rate cards' selling rates. Clicking one fills in the price and
its currency. The same room type comes first; the hotel's other room types follow, named
and outlined dashed, since a room swapped late (one meeting room for another) keeps the
rate agreed for the first.
**The hotel's quoted rates, the same on the supplier side** (the owner, 2026-12-09: "Can we
have the same function on the acquisition side as well?"). Under *We pay, per night* the panel
lists the rates in the hotel's quotations for the event (§3.10) — every one but a declined
one, *"USOPC Request · 06 Feb 2026, accepted"* — the same room type first, then the hotel's
others dashed, accepted quotations before the rest, a day-charged line marked *(per day)*.
Clicking one fills in the buying price and its currency. **Each is the all-in price** — the rate
with the taxes and fees the quotation adds on top (*R$ 6'325.00 all-in · R$ 5'500.00 + taxes*), as
we pay it (the owner, 2026-12-09: "the tax is not included in the price"); a quotation whose rates
include taxes shows its rate as it is.
**Amending is just changing what differs** (Ami's feedback, 2026-10-25): when every
selected night already is what the action makes it — bought, or blocked or sold to the
chosen client — the panel says so ("These nights already are this. Change what you need…"),
the price is no longer required (left empty, each night keeps the price it has — even
nights that had none), there is no "update them anyway?" question, and the button reads
*Save changes*. So a note, a reference, a manager or a contract is added without typing the
rates again. The server applies the same rule.
**Changing the dates at the top of the panel keeps all this** for the selected nights still
inside them (it used to clear it); nights added by widening the dates are not shown, and
*Recorded now* says so. Choosing a different client empties
the client's boxes. **The action starts as what the nights already are** on that side —
Option nights open on *Take an option*, bought ones on *Buy*, sold ones on *Sell to a
client*, a mixed selection on what most of its nights are — with their option or block
date filled in too, so amending an entry is change what differs and save. Nights where
nothing has started open on the first action, as before. (2026-10-01.) Pointing at a booking on the sheet shows its price per night, client
notes and supplier notes as well. **The card points at the cause.** Where a booking needs attention,
the fact that makes it so is highlighted in the warning's colour, with its "!": the
supplier side when a client holds what we have not bought (*Acquisition: Nothing
started*), or the date running out — the option deadline or the client's deadline, which the card
lists whenever they apply. A booking blocked with nothing bought and an expired block has
both marked. (2026-10-01.) **A problem is said where it is.** What is missing in the panel —
the client, the price, a block or option date, the manager — is pointed out under that
field before anything is sent, and the panel scrolls to the first one and puts the cursor
in it; the message goes as soon as the field is filled in. A refusal from the system about
one field lands under it too; one about the nights themselves (*"already sold to another
client"*) stays by the button, which the panel scrolls to. (2026-10-01.) (From Ami's review, 2026-09-30: notes could be written
but never read back.) **The last
day highlighted is the check-out day**, as a stay is written everywhere else: highlighting
10 Jul to 31 Jul selects check-in 10 Jul, check-out 31 Jul, 21 nights, and changes those 21
nights. That day is drawn lighter and marked CO in the selection, and the counter while
dragging reads "CI 10 Jul → CO 31 Jul · 2 rooms × 21 nights". A single day on its own is
that one night, since nobody checks in and out on the same day. So that a stay can end on
the window's own check-out day, the sheet has one column more than it has nights: the day
after the last night, in lighter grey. Nothing is drawn in it except the CO of stays that
leave that day.

**One click takes the whole stay; a double click one night** (the owner, 2026-12-09: "where
there are already entries, it's rare to change only a few nights"). Clicking a night that is
part of a stay — sold, blocked, requested, bought, on option, being negotiated — selects that
room's whole stay as drawn (within the dates shown), check-out day included; clicking a blank
night selects that night. **Double-click** takes just the night clicked. Dragging works as
before.

**⌘ (Ctrl on Windows) adds to the selection, as in Excel** (the owner, 2026-12-09). Hold ⌘ and
click or drag elsewhere — another room, other dates — and what was picked stays picked; the
panel stays open and the sheet behind it can be clicked while ⌘ is held. Rooms picked on the
same dates are one stay of several rooms. Picked on **different dates**, the panel lists each
stay with its own dates (*1 room · 10 Jul – 29 Jul · 19 nights*), its dates cannot be edited and
*Different rates for different dates* is not offered; the change is applied to each stay on
its own dates, the same way, each its own line in *What changed*. If one is refused, the ones
before it stay done and the panel says how many.

**Keep ⌘ held and pass over the stays** (Ami, 2026-12-10: "select cells while I keep pressing
command and not click every time"). After a ⌘-click, as long as ⌘ stays held, every stay the
pointer passes over is added too — that room's whole stay, or one night where there is none — so
a dozen stays take one click and a sweep. Letting go of ⌘ ends it. Holding ⌘ without that first
click, to zoom, selects nothing.

**Blank cells and extending.** A selection may include blank cells — rooms with nothing on
them yet, or nights past the end of a stay. Any change — sell, block, buy, take an option —
applies to the whole selection, blank cells included, as **one step, all or nothing**: if
the change is refused for any night (a night already sold to someone else, a block to
extend that is not there), nothing changes anywhere (§3.6). **Except when lifting or
extending** (the owner, 2026-12-07: "when i highlight an entire booking, even if it has
different dates… If im releasing of course its only that which we have blocked"): *Release the
client's hold*, *Cancel the sale*, *Extend the block* and *Extend the option* act on the nights
in the selection that have that hold, sale, block or option, and **leave the empty nights
around them alone** (for a release, nights that are only requested or whose sale was cancelled
count as empty too — there is no hold on them to lift) — so one rectangle over a booking with ragged dates releases it in one go.
The message counts only the rooms and nights changed. Only when none of the selected nights has
it is the change refused, with the reason. Only rooms of properties on the
event's list can be used. Extending a sale into nights we
have not yet bought from the hotel is allowed — it is a real situation — and those nights
carry the red *needs attention* mark until they are bought. A
selection can run past what is on screen: dragging to within a finger's width of an edge,
or past it, scrolls the sheet that way — faster the further out the pointer goes — and the
rectangle keeps growing with it. If that edge of the sheet is itself off screen, because the
page is not scrolled right down to it, the page scrolls first, just far enough to bring the
sheet fully into view, and then the sheet scrolls; the page never runs on past the sheet.
Scrolling with the wheel or trackpad in mid-drag moves the selection along too. Letting go anywhere on the page, even outside the sheet,
finishes the selection. The
rectangle is the same unit §4.8's bulk operations already work on; nothing about *how* a
change is validated or logged differs from selecting it by hand, only how the rectangle is
chosen.

### 5.5 Client map links — sharing a shortlist

A **client map link** is a web page a rep sends to a client: a Google map (§3.8) showing a
hand-picked set of properties for one event and the places of interest that matter to them,
with how many rooms are still available and how long it takes to get from each property to
each place.

**Clients cannot sign in** (§2.5), so a link is the key. Anyone who has it can open the page;
nobody can guess it. This is the one part of the system that is reachable without a Workspace
account, and it shows only what is listed below.

A link is made by a rep and records:

| Field | Notes |
| --- | --- |
| `event` | The event the shortlist is for. |
| `client` | Who it was made for, from the client list. Required, so "what have we shown this client?" can be answered. |
| `properties` | The subset the rep picked. Only properties on this event's scouting list can be picked. |
| `placesOfInterest` | The subset of the event's places of interest to show. All of them unless the rep narrows it. |
| `createdBy`, `createdAt` | |
| `revokedAt`, `revokedBy` | Set when the link is switched off. |

**The link is live, not a snapshot.** Opening it shows the position as it stands at that
moment. If rooms are sold to someone else in the meantime, the client sees fewer available.
The rep can change which properties and places a link shows after it has been sent, and the
same address shows the new selection. A link that must not change should be switched off
and a new one made.

**Switching a link off** takes effect immediately: the page says the link is no longer
active and shows nothing else. It can be switched back on. Links never expire on their own;
consistent with §2.4, nothing changes without a person deciding it.

**What the client sees**, per property:

- name, type (hotel, apartment, aparthotel), star rating, address, and pin on the map;
- amenities;
- per room category: its name, what it sleeps (bed configuration for a hotel room;
  bedrooms and bathrooms for an apartment), and **how many are still available**;
- travel time by bike, car and public transport to each place of interest on the link, as
  §3.8 describes, fetched when the client opens that property; the straight-line distance
  is shown straight away while the travel times load.

Per place of interest: name, category and, for a train station, its lines.

**What the client never sees:** any price, buy or sell; supplier references; other clients
or anything they hold; scouting status; our notes; the property's contacts, website or phone;
anything about properties or places the rep did not pick.

**"Still available"** is the availability figure from §5.3, with two choices made for an
outside audience:

- **The conservative figure: blocked rooms count as taken.** §5.3 keeps both an optimistic
  figure (blocks are assumed to lapse) and a conservative one, and open question 7 has not
  decided between them. For a client that choice is easy: a room blocked for another client
  cannot be promised to this one. The optimistic figure is never shown outside We Lodge.
- **Whole stays over the period we hold,** exactly as §5.3 defines it, and the page states
  that period ("available for every night 10 Jul – 31 Jul"). A room free for only part of
  it is not counted.

A property on the link that has **no inventory yet** (still being scouted, not contracted)
shows its room categories with availability **"to be confirmed"**, not zero. Zero would tell
the client it is full; the truth is that we have not secured it yet. A category we hold but
have fully let shows **"none available"**.

**Two views from inside the system:** a rep can open any link exactly as the client sees it,
and the event lists every link made for it, per client, with its state.

---

## 6. Phase 3 — Operations

Operations begins **once the client has booked and we have the property under contract**:
sales introduces the client to the operations team, and the job becomes getting every guest
into a room that is ready for them, and out again without disputes.

**The plan** (the owner and Till, 2026-11-23), built in this order:

1. **Property information for the client** — one live page per client and event with what
   guests need to know about each property (§6.8). *Built.*
2. **Rooming list** — a *fixed* rooming list made by the system from what the client bought:
   rooms and dates are locked as per the contract and the client fills in their people, through
   a link, with several ins and outs per room. Anything outside their contract is flagged on
   their side as they enter it and becomes an **extension request**: acquisitions gets a task
   to change the room nights with the supplier, and once they are bought the client is told
   (and invoiced if need be). The finished list is shared with the supplier. Cancellation
   allowances are not calculated: the client's changes are captured, and what they owe is
   worked out by the team. This replaces the spreadsheet upload of §6.2 below. *Built (§6.9),
   extension requests included.*
3. **Inspections and defects — apartments only.** Hotels inspect their own rooms. Before
   check-in (a week before at best, two days usually, the day itself at worst) one of the team
   goes through each apartment: a dump of general photos from every angle, and a checklist
   pre-filled from the supplier's stock sheet ("4/6 knives", "Stove works", "Counter has no
   visible damage"). Every item that is not right becomes a **defect** with a description
   (pre-filled for missing items) and photos; cleaning is a defect too. The runner gives its
   severity — **must fix before check-in**, **must fix**, **just document** — or marks it
   *not sure* for the office to decide. Defects land in a **defect inbox** and become cleaning,
   maintenance or other tasks; once fixed and re-checked, the apartment is **Ready for check-in**. *Built (§6.10).*
4. **Check-in** — check-in tasks made from the rooming list (guest, arrival time, contact, room);
   lights and air-conditioning on before arrival; the guest's email confirmed at the door and
   the apartment's inspection report sent to them, with 24 hours to add anything we missed.
5. **Check-out** — simple (the guests leave the keys) or detailed (a set time, the checklist
   walked through with the guest, signed at the end).

Later: role labels and working schedules, with suggestions of who should take which task.

**Apartment numbers** — the building's own numbers, which the guest and the front desk use —
are entered by the acquisitions team once they are known: a month before at best, sometimes
only a week before; for hotels, often only the day before.

The rest of this chapter (§6.1–§6.7) is the earlier design for the rooming list and its
checks, kept for step 2; it will be revised when that step is built.

### 6.1 Entities

**Party** — a travelling group inside a client (a team, a delegation, a crew). Fields:
`client`, `name`, `nominalArrival`, `nominalDeparture`, `pax`, `earliestArrival`,
`latestDeparture`, `categoryPreference`, `propertyPreference`, `notes`.

`earliestArrival` / `latestDeparture` are the **flexibility window**: the pre-authorised
range within which this party may move without renegotiation. "Team 1 might arrive 3
nights earlier, Team 2 arrives 7 days later" is exactly this field. A shift inside the
window is an operational change; a shift outside it is a commercial change and must go back
through Sales.

**Guest** — a named person: `firstName`, `lastName`, `party`, `arrival`, `departure`,
`sharingWith`, `accessibilityNeeds`, `notes`. A guest's dates default to the party's and
may be individually overridden.

**Assignment** — the link between guests and inventory: `slot` + date range + the guests
occupying it. An assignment consumes room-nights we hold. An assignment also carries the
**actual unit number** — the hotel's own room number, which we only learn at allocation
time and which is what the guest and the front desk actually use. Our slot number and the
hotel's room number are different things and both must be visible on operational exports.

**Planned vs actual dates.** The legacy Overview sheet carries two check-in columns: the
contracted date and the operationally confirmed one. Keep both. `plannedArrival` is what was
sold; `confirmedArrival` is what operations expects to happen. Divergence between them is
precisely the flexibility this phase exists to absorb, and it is what drives the arrival
reminders below.

### 6.2 Rooming list intake

A rooming list arrives as a spreadsheet per client per party. Intake must: accept an
upload, map columns, validate rows, and produce a diff against the previously loaded
version (added guests, removed guests, changed dates, changed sharing) rather than
overwriting. Versions are retained — "which rooming list were we working from" is an
operational question that gets asked after the fact.

### 6.3 Validation — coverage

For every guest-night implied by the rooming list, there must be a corresponding room-night
that is **`BOUGHT` and `SOLD` to that client**.

Failure modes, each reported per night with counts:

- **Uncovered night** — no assignment exists for a guest on that night.
- **Not owned** — assigned to a night whose acquisition state is not `BOUGHT` (this is
  short exposure landing in operations; severity inherits from §4.4).
- **Wrong client** — assigned to a night sold to a different client.
- **Over-assignment** — more guests assigned to a slot-night than its capacity.
- **Category mismatch** — assigned to a category the party did not buy.

### 6.4 Validation — capacity and occupancy

- `pax` on a slot-night ≤ category `capacity`.
- Bed configuration vs sharing: two unrelated guests sharing a King is a flag, not an
  error; three guests in a twin is an error.
- Apartment units: total guests ≤ unit `capacity`; report `bedrooms` vs party size so the
  operator can judge.
- Accessibility needs must land in a property carrying the `Accessible` amenity.
- Unassigned guests and unoccupied sold nights are both reported.

### 6.5 Date-shift what-ifs

A **simulation**, never a commit. Input: one or more proposed shifts (`Party X: −3
nights`, `Party Y: +7 days`). Output, without touching stored state:

- the new coverage picture, with every check from §6.3 and §6.4 re-run;
- **what breaks** — the specific nights that become uncovered or not-owned;
- **what frees up** — nights that become idle and could be resold;
- whether each shift sits inside or outside the party's flexibility window;
- the financial delta (nights to buy, nights now unsold).

A simulation can be **applied**, which turns it into a bulk operation (§4.8) with a single
ledger entry describing the shift. Simulations are saved so two options can be compared.

### 6.6 Arrival reminders

Carried over from the add-on and worth keeping as-is in behaviour: an all-day calendar
event per **client per property per check-in date**, titled with the head count
(`CNOSF (24 PAX) check-in @ Hotel Carmel`). The reconciliation rule matters more than the
format — on each run the job diffs desired reminders against existing ones and **updates
the head count when it changes**, deletes reminders whose check-in has disappeared, and
removes duplicates. Rooming lists change constantly; a reminder showing a stale PAX count is
worse than none.

### 6.7 Re-validation

Validation is continuous, not a one-off gate. Any change to a rooming list, an assignment,
or the underlying inventory re-runs the checks for the affected event and updates the
issue list. The operational dashboard is "open issues, by severity, by party".

### 6.8 Property information for the client

(The owner, 2026-11-23.) Before check-in, the client is sent everything their guests need to
know about each property — what used to be a PDF "property spec sheet", sent with the request
for the rooming list. It is now **one live web page per sales request**: sent once, always up to
date, and the client can **Save as PDF** from it.

**On the property — Guest information tab.** What guests need to know, edited in a popup:
check-in from / check-out by, **how to check in** (where to go, reception hours, how keys are
handed over), **what is needed at check-in** (a credit card, a deposit, passports), **city
tax**, breakfast, parking, Wi-Fi, cleaning, laundry, gym, getting around, house rules, the
**emergency contact at the property**, and anything else. Check-in/out times, breakfast,
cleaning, laundry, gym and getting around are the same fields as under *More about the
property*. The tab shows the property exactly as the client will see it, and lists what is
still to fill in among the essentials (check-in and check-out times, how to check in, what is
needed at check-in, city tax, emergency contact). The grey examples in empty boxes start with
"e.g." so nobody mistakes them for what is saved.

**Extra fields** (the owner, 2026-11-23: "our team should also be able to add custom fields").
In the editor, *+ Add a field* adds one of the team's own to this property — a name (*Pool
hours*, *Shuttle to the venue*) and what it says, which can be left for the property to fill
in. They are this property's only, show after the standard fields (before *Anything else*) on
the client's page and the property's link, and can be renamed or removed.

**A link for the property** (the owner, 2026-11-23: "a link that we share with the provider —
easier for them to fill in"). On the tab, *Make a link* gives the property its own private page
— separate from its contracting-details link (§3.9) — with every field, the extra ones
included, filled with what we have, to check, correct and complete, and *Send to We Lodge*.
What it sends lands on the property at once, every change in its Log as sent by the property;
whoever made the link is told in the bell, and the tab says when it was last sent. The property
can come back and send again; only the team adds, renames or removes extra fields. Copy,
Open, Switch off and Make a new link work as for the other links.

**On the sales request — Guest information tab.** The properties the page covers — every
property where the client has **sold** rooms at the event (blocked rooms are not shown: the
page is for rooms the client has booked) — each with the client's rooms there ("4 × 3 Bedroom
Apartment, 7 Jul – 31 Jul 2028") and what is still missing, linked to its tab. **Our contact
for guests** — We Lodge's person on the ground, set once per event, shown at the top of every
client's page for that event. And the **link**: made, copied, opened and switched off as the
contracting link is; no sign-in, so it goes only to the client.

**The client's page** shows the event, our contact, and per property: a photo, the address
with a Google Maps link, the website, their rooms, and the guest information that is filled
in (empty fields are left out; a property with none says "More details to follow"). It never
shows prices, the supplier's own contacts or our notes. It works on a phone.

### 6.9 The rooming list

(The owner, 2026-11-23.) Who sleeps where, on **the sales request's *Rooming list* tab** and on
**the client's own link**. It is a **fixed** list: made from the rooms the client has **sold**
at the event — per property, each room with its type, how many it sleeps, and the dates it is
theirs (*Booked 10 Jul – 30 Jul 2028*). Nobody adds or removes rooms or dates here; that is
the contract's.

**A sheet** (the owner, 2026-11-23: "the current layout is so hard to add to… maybe a table or
sheet works better"). Each property is a table to type straight into: one row per stay, the room
(type, number, how many it sleeps, its booked dates and how many nights are named) beside its
rows, then check-in, check-out, a column per guest (as many as the property's largest room
sleeps, up to four; cells beyond a room's beds are greyed), arriving and notes. Every room with
nights nobody is named for has an empty row, its dates set to the first such stretch — type a
name and the stay is there. A room's rows are always **in date order**, the empty row among
them where its dates fall (the owner, 2026-11-23); the rooms themselves go **by room number** — Room 1, 2, 3… — whatever their type (the owner, 2026-11-24). **A row saves when the cursor leaves it** (or with *Save*); × takes
a stay out. A guest is typed as one full name, kept as first and last name (the last word is the
last name), as hotels want them.

**Stays.** Into each room go its **stays**: the dates, the **guests sharing the room** for those
dates (as many as the room sleeps), **each guest's own arrival** — **Airport**, **Flight No.** and
**Landing Time**, three boxes under each guest's name — and notes. Per guest, as guests sharing a room
may fly in apart (the owner, 2026-12-09: "guests can have different flights. And airport is important
as well"); the flight number above all ("with flight # we can check when there is a delay"). Always
asked, on the team's sheet and the client's link alike; a flight number is kept in capitals (*lh 5692*
→ *LH 5692*), an airport code too (*lax* → *LAX*). Until 2026-12-09 a stay had one box for a time or
a flight, then one flight and one landing time for the room; what was in them moved onto each of
the room's guests.

**Leaving before the booking ends** (the owner, 2026-12-09). When a stay's check-out falls before the
end of the room's booked nights and no other stay in that room starts on that day, the row asks
**why**, with three choices: **Guest change — another guest comes in**; **Guest change — the room
stays empty for a while first**; **Early check-out — no one after**. The choice saves with the stay
(the client's own list asks it too) and shows on the event's Overview (§6.13). It is only recorded:
it releases nothing and changes no booking — early check-outs are for the team to follow up. A client
no longer needs a made-up guest ("Empty") to mark a gap.

**What the answer does to the list** (the team, 2026-12-10, Ami's suggestion). The answer shapes
the lines after the stay, on the client's link and on the team's list alike:

- **Another guest comes in.** The next line starts on the check-out day, for the next guest. Until
  that guest is on the list, the client sees *Guest change on 30 Jun — add the next guest on the line
  below.*
- **The room stays empty for a while first.** The client sees *Room empty from 30 Jun — when does the
  next guest check in?* The next line has no check-in date yet: the client gives it with the name.
  Once the next guest is on the list, the gap shows as a line of its own: *Room empty 30 Jun – 14 Jul —
  then the next guest.*
- **Early check-out.** No blank line follows. The client sees *Early check-out — no one stays from
  30 Jun. This room remains available to you until 31 Jul.* To put someone in after all, the client
  changes the answer.
- **Guest changes, for the team.** Whenever one guest leaves and a different one arrives the same day
  in the same room, the team's list shows *🧹 Guest change on 30 Jun — arrange a guest-change
  cleaning*. The same people staying on, with their stay split in two, is not a guest change.
- **Nights left empty on purpose count as done, everywhere** (the owner, 2026-12-10). A gap after
  "empty for a while" (once the next guest is on the list) and the nights after an early check-out are
  left out of what is still to fill:
  - on the list, the room's dot turns green and the team sees *✓ done · 10 nights left empty*;
  - the client's "rooms have their guests" count includes the room;
  - the Rooming lists view counts those nights with the named ones, so they no longer make a list
    *partly named* or pressing;
  - the hotel's Excel lists them as *Empty — early check-out* or *Empty — between guests*, not *To be
    named*;
  - Claude's rooming-list check does not report them as nights with nobody named.

**"TBC" and "Empty" are not guests** (the owner, 2026-12-09: "the system should not count TBC or
Empty as a person"). A name that is only a placeholder — *TBC*, *TBA*, *to be confirmed*, *Empty*,
*Vacant*, *Guest 2*, *N/A*, *XXX*, *?*, *-* and the like — names nobody. The row is kept as typed, with a
note under it, but its nights **count as not named**
everywhere: the room's *named* count, the Rooming lists view (partly named, pressing), the Overview
(*No names yet*), the stock sheet (no guest shown), and the hotel's Excel, where those nights go as
*To be named*. A stay of placeholders after another does not count as a guest following on, so the
stay before still asks why it ends early. A guest with a real name sharing with *TBC* counts as named.

The note depends on the placeholder (the team, 2026-12-10):

- **A name to be confirmed** — *TBC*, *TBA*, *to be advised*, *name to follow* and the like — means
  someone is coming and the name follows. The client is asked for the name **3 days before** the
  hotel's rooming-list deadline for the event (§6.10), so we have a margin (the owner, 2026-12-10):
  *Name to be confirmed — please give it by 12 May*. After that date it reads *it was due 12 May.
  Please give it as soon as you can*. With no deadline set, it reads *please give it as soon as you
  know it*. The team sees both dates: the hotel's deadline and the day the client is asked for.
- **A TBC button.** Beside an empty guest box on the client's list, a **TBC** button fills in *TBC*
  and saves at once.
- **"Empty" and the like** (*Empty*, *Vacant*, *XXX*…) mean no one. The client is told: *"Empty"
  isn't a guest's name. If no one stays in the room, remove this line (×) and, on the guest above,
  choose why the room is free.*

**More about each guest, when the list needs it** (the owner, 2026-11-23). On the request's
*Rooming list* tab, *Also ask for, per guest*: **gender, nationality, passport no., email, car
plate (parking)** —
each ticked on for this client's list (some properties and countries need them; Japan asks for
foreign guests' passport details). **Car plate (parking)** (Ami, 2026-12-10) is left empty for a
guest without a car and is never a missing detail; a guest with a plate is a car. Each property
on the list then says **Parking: 2 spaces booked · up to 3 cars on the list a night**, in amber
with the first night when there are more cars than parking spaces sold to the client there (the
spaces sold from the parking stock, §3.9); Claude's rooming check says it too. Ticked, each named guest in the sheet gets those boxes under
their name, on the team's list and the client's link alike; the Excel has a column for each,
and reading the client's own sheet offers those columns to match too. A room used in turns —
one team then another — gets one stay after the other. Each room says how many of its nights
are named, and the list how many of all of them (*20 of 505 nights named across 25 rooms*). The
system refuses, saying why:
- dates that neither overlap nor touch the room's booking — *"Those dates do not touch your
  booking for this room (10 Jul – 30 Jul 2028)…"* (dates next to or overlapping it are an
  extension request, below);
- extra nights in a room another client holds on those nights;
- a stay overlapping another in the same room — guests sharing go in the same stay;
- more guests than the room sleeps.

**Reading the client's own spreadsheet** (the owner, 2026-11-23: "a client might send us a
rooming list in Excel, can the system automatically view, update and flag any discrepancies…
if they could upload an Excel they have and map it accordingly"). On the team's list *⬆ Read the
client's Excel*, and on the client's link *⬆ Upload your own Excel or CSV*: an Excel file
(.xlsx — the old .xls is refused, asking for .xlsx or CSV) or a CSV, read in the browser. Its
heading row is found — of the first twenty, the one with the most filled cells, so a title and
the client's name above it are passed over — and **each column is matched** to ours by its
heading — guest full name, or first and last name; a second guest sharing; check-in; check-out
(*Actual check-in* is taken over a contract date); hotel (when the client has rooms at
several); room type; the building's room number; the sheet's own **room line** (*Apt #*);
the arrival airport, flight number and landing time (an ETA) — the row's guests', a second name on
the row travelling with the first; notes — each changeable. Without arrival columns, each guest's
arrival on the list is kept. Dates are read as Excel
stores them or as written (10/07/2028, 10 Jul 2028, 3 March2025, July 10…); where 05/07 could be
either, the reader is asked which way round. Without dates, a room's booked dates are used.

Written the way our own template is (the owner's Hotel Olympia Cortina list, 2026-11-23): a room
line's first row carries its number, type and dates, and the rows under it with those cells
blank **belong to it** — they carry on with its number, type and hotel, and its dates while they
give none. Rows on the same line and the same dates **share the room** (a twin); on other dates
they **follow each other in it**, and are kept in the same room of ours where it is free. A row
with nobody on it (a second contract line) is skipped. **The same person can stay twice** — a
room change, a second trip: a guest already on the list is matched by name *and* overlapping
dates, so their second stay is added rather than replacing the first.

*Check it against the rooms* then shows, without changing anything: **to add** — each new stay
and the room it goes in; **to change** — a guest already on the list (matched by name), with what
differs (dates, room, sharing, arrival); **already right**; **not placed**, in red with the
sheet's row and why — *no "Suite" booked (booked: ROH)*, *outside the booking (these rooms are
booked 10 Jul – 30 Jul 2028)*, *no room left: all 5 matching rooms are taken*, *3 guests but these
rooms sleep 2*, no name, check-out before check-in; and **on the list but not in the file**, with
a tick to take them out when the file is the whole list — the rooms they leave are then free for the file's own stays (2026-12-02). A room number we do not know yet is a
warning, and the stay is placed by its type. *Apply to the rooming list* makes the changes —
each on its own, the same rules as typing them in — and says what was added, changed and taken
out; the request's history records the file. What was not placed stays to be fixed in the file
or typed into the sheet.

**The client's link** (*Make a link for the client*; copy, open, switch off as the other
links): no sign-in; every change saves at once and is in the request's history as made by the
client. It never shows prices, our notes, other clients or what the hotel has been sent. **Made
for the client** (the owner, 2026-11-23: "why is it boxed… still quite hard to understand"): the
page uses the whole width with no boxes — at the top, large, **the client's name**, and the
properties in their list as tags beneath it, so whose list and where is seen at once (Ami,
2026-12-11), with the event in the small line above — three short lines on how it works (*each
line is a room you booked, with its dates · type who stays in it — it saves by itself · someone
only part of the time? change the dates — a new line appears for the rest*), *Have it in Excel
already? Upload it*, and how many rooms have their guests (the green bar under it was taken
out, 2026-12-11: not needed). Then per property, under its
name and check-in times, **every room they booked**: on the left *Room 1 · No. 101*, its type,
how many it sleeps and its booked dates, with a dot (green when all named, amber when partly,
empty when not yet); on the right **a line per stay** — *Guest*, *Sharing with* (more people via
*+ another person* in larger rooms). A room that **sleeps one** has no *Sharing with*: the guest
takes that space too, its details on one line (Ami, 2026-12-11: "when it's single occupancy,
we could use the space efficiently"); a property of rooms all for one heads the column *Guest —
one per room* — or, in a room with **one bed for
a couple** (a King), just the one name and **+ partner** for a second (the owner, 2026-11-23:
"when it's a double room it should have sharing with; when it's a King, leave only one name, but a
plus for a partner"); the team's sheet does the same. One bed is read from the room type's bed
configuration ("1 King"), else its name: *King* or a single *Queen* is one bed; *Double*, *Twin*,
*Double Queen*, suites and apartments are sharing; a room type with neither (*ROH*) is sharing — *From*, *To*, *Notes* — each guest's *Airport*, *Flight No.* and *Landing Time* under their name — and an empty line ready for the room's next free dates. On a phone each line
stacks with its labels. The *Notes* box wraps and grows with what is written, so a whole note reads at a
glance, and turns pale yellow once it holds a note so none is missed (2026-12-11; on the team's sheet too).

**Room numbers.** Beside each room the team types **the building's own number** (*No. 4B*) once
known — a month before at best, sometimes a week; for hotels often the day before. It belongs to
the room, so it shows wherever that room does: on the client's link and on the property's list.

**Extension requests** (the plan's step 2; the owner, 2026-11-23). A stay may start before or
end after its room's booking — next to or overlapping it, in a room no other client holds on
those nights. It is kept, and those **extra nights** are flagged on its row — the whole stay
highlighted in yellow, its note a yellow ⚠ label, so it stands out (the owner, 2026-12-01): to the client *"You
asked for 3 extra nights (07 Jul – 10 Jul 2028) — we are getting them for you and will
confirm"*, to the team *"Extension requested…"*; the list's top counts the extra nights asked
for. One **Extra nights** task per request and property goes to whoever has those rooms with the
property (else whoever handled its contact task, else the event's accommodation managers, else
the account manager), listing every stay's extra nights; it follows as stays change, and closes
itself if nothing is asked for any more. Once acquisitions has the nights and **sells them to the
client** (§4.8), the stay is simply within the booking: its flag goes, the task closes as
*"All the extra nights are booked"*, and the account manager is told in the bell to let the
client know. Reading the client's sheet places such stays too, with a warning that they ask for
extra nights. What the extra nights cost the client is the team's to settle, as agreed.

**Booked but not used.** Each room says how many of its booked nights nobody is named for
(*2 nights not used*) once anyone is in it, and the list's top counts them all.

**One list per client at an event.** A client's rooming list is the same whichever of their sales
requests it is opened from — an addendum's tab and link show the same guests — so nobody is entered
twice. Clients only ever see their own rooms and guests.

**The master list per property** (the owner, 2026-11-23: "1 master list per property, we should be
able to get the master from the properties page… the hotel's list should show all the rooms booked
at the property"). On **the property's page, *Rooming list* tab** — per event, chosen when the
property has rooms sold at several — **every client** with rooms sold there, each with their rooms
and guests as on their own list (and editable there, as there), linked to their request; a client
with rooms but no sales request at the event shows their rooms only, as nobody can name guests in
them yet (which can no longer happen: a sale is always on a request, §4.3). Its header counts clients, rooms and booked nights named. **What the hotel gets is sent
from here**, and **its versions sit here** (the owner: "keep the clients' rooming list on the sales
request but any versions sent to the hotel should sit on the properties page"): **Mark V2 as sent to
the property** keeps what was sent — every client's stays — as that version, with who and when
(now *Sent it another way? Mark V2 as sent*, beside *Send to the property* below);
*Earlier versions…* downloads any version as it was sent. On each client's own list (the team's
view, never the client's) the property's header says which version the hotel has, how many of this
client's stays changed since, and links to the master; every stay **new**, **changed** (saying
what: dates, room, guests, arrival, details) or **taken out** since that version is highlighted with
who did it.

**Order, filters, notes, run of house** (Ami, 2026-12-11). Every rooming list keeps **the stock
sheet's order** — room type by room type in the sheet's order, then our room number (before, our
room numbers alone, so types were mixed). The master list has **filters**: a search through guests,
room numbers and notes, a client, a room type, and *Names missing*, *Changed since last sent* or
*With notes*, with *n of N rooms* and *Clear*. The stock sheet's **notes** on the nights sold
(*Supplier note*, *Client note*, each once) show in yellow under the room on the team's lists and in
the Operations overview's notes (and its Excel) — never on the client's link or the hotel's Excel. A
**run-of-house** room (a type named *Run of house* or *ROH*) has an **Actual type** beside its
number, typed or picked from the property's room types once the hotel says: it shows on the client's
list, in the Operations overview and the hotel's Excel (*Run of house — Classic Side Sea View*), and
the change is in the property's log. Parking and meeting rooms show as a line under each client on
the master list.

**Extra nights asked, in sight** (Ami, 2026-12-11: "the extra night request should be visible
somewhere as it's important"). On Operations › *Rooming lists*, every stay reaching beyond the nights
sold to its client is listed at the top in yellow — client, property and room, guests, the extra
nights and their dates, when asked — with a tile (*Extra nights asked*, how many nights in how many
stays), *+2 extra nights asked* on the hotel's and the client's rows (which then count as still to
do), and the count on the *Rooming lists* tab itself, in yellow. They clear once the nights are sold
to the client.

**To the property.** **⬇ Download Excel for the hotel** gives the master list made to be read at a
glance: a few lines first — *Rooming list — Hotel Carmel*, the event and how many clients, the
version (*V2 — the latest, not yet marked as sent*), the property's check-in and check-out times,
the number of rooms and guests (and whether anything changed since the last version) — then **one
row per guest**: client, **room** (our own reference, *Studio 1*), the hotel's room number once known,
room type, arrival, departure, nights, last name, first name, **sharing with**, any extra details a
client's list asks for, each guest's airport, flight number and landing time, and the **note from We
Lodge**; every room booked with nights nobody is named for yet as *To be named*, so the hotel sees all
the rooms we have there. **Each room's lines sit together and read as one** (Ami, 2026-12-11: "it's
difficult to see the split of the period within the same unit"): the room named first on each of
its lines, a line drawn above each room and every other room shaded pale blue-grey, so a room
shared out over the period — a guest, empty nights, the next guest — is seen as one room.

**The client's notes never go to the hotel** (Ami, 2026-12-11: the client's whole comment went
across, and it must never carry our sales rates — *"Would the rate for the extra night be the
same?"*; the owner chose a separate note). Each stay has, for the team only, a **note for the
hotel** — under the notes on the client's list on the request and on the master list (*For the
hotel*, in blue), and in the Operations overview's panel — and that is what the hotel's Excel shows
as *Note from We Lodge*: *late arrival around 23:00*, *baby cot*. The client never sees or sets it.
A change to it is a change the hotel has not been sent (it counts towards *changes since V2* and
shows in the Changes sheet); a change to the client's own notes is not. Every row changed since the last version is **yellow**
with a *Change since V1* column, and a second sheet, **Changes since V1**, lists each change — new,
changed (was → now) and **cancelled** (in red), with the client — so the hotel sees at once what to
update. A stay asking for **extra nights** (an extension request, above) is **strong yellow and bold**,
whatever else changed, with an **Extension** column saying *Extension requested: 1 extra night
(09 Jul 2028 – 10 Jul 2028) — to be confirmed*, and a line at the top counting them (the owner,
2026-12-01: "highlight the rows in yellow that asked for an extension, with a note"). It reads the
extensions as they stand when the file is made, also for an earlier version downloaded again; the
column is left out when no stay asks for any.

**✉ Send V2 to the property** (the owner, 2026-11-24: "a send to hotel button where we can insert an
email address and a message") opens a popup: *To* (one address or several, with the property's
contacts' addresses, its general and contracts emails offered to add), and a *Message* written
ready — *Dear Hotel Carmel team, please find attached our rooming list for … version 2; changes
since version 1 are highlighted in yellow…*, signed with the sender's name — to change as wanted.
*Send* emails it from *<sender> · We Lodge*, the Excel attached (labelled *V2 — sent <date> by
<sender>*), a copy to the sender, replies to the sender's own inbox; only once it has gone is it
kept as V2, with whom it went to and the message (shown in *Earlier versions…*). Off the live site
only the test addresses are emailed (§2.9).

**Submitting** (the owner, 2026-11-24: "They should actually have to click submit. And it should
save as a version. We need to be able to track changes… The versions could sit at the top neatly,
named by a time and date stamp. The person dealing with that property should get notified… an email
as well as bell"). Typing on the list still saves as it goes, as a draft, so nothing is lost; the
client's link has a bar along the bottom — *1 new, 2 changed — not submitted yet* — and **Submit
rooming list**, which keeps the list as it stands as their next **version** (refused when nothing
changed since the last), then thanks them. The how-it-works lines gain a fourth: *Ready? Press
Submit — we are told, and it is kept as a version.* **The versions sit along the top**, each named
by its date and time (*24 Nov 2026, 14:53*, in the reader's time; the latest highlighted); opening
one shows the client and the properties in its title, who submitted it, and **the list as it
was, as a timeline** (Ami, 2026-12-11: "something easy to visualize the whole stay per unit and
what was updated"): per property — the client's name above it — *2 new · 1 changed · 0 taken
out*, the booking's start and end marked, then a bar per room across the booking, each stay a
block with its guests, dates and note; a stay **new** since the version before outlined green, a
**changed** one orange; nights nobody is in shown with why — *Early check-out · free 26 Jul – 31
Jul*, *Empty a while*, or in red *No one · reason not given*; a name still to come (TBC) in
amber; nights outside the booking hatched and extra nights asked underlined in orange; stays
taken out listed under their room. *Show changed rooms only* hides the rest. **As a list** gives
the same as a table, with what changed since the one before — new, changed (and how) or taken
out — and why each stay ends early. A version is the list **as it was submitted**: what was
typed after it is in the next version only once submitted (the popup says so: *to change
anything, edit the list on this page and submit again*). Why a stay ends early is kept in a
version from 2026-12-11; versions before then do not have it, and a change of it alone shows as
*why it ends early*. There is no separate client account: the link is the client's page, with
their list, their versions and the Submit button. The team sees the same row on the request's tab, with
*Since version 2: 1 changed, not in a version yet* and **Save as a version** for changes they made
themselves. Each submission tells **whoever looks after each property with changes in it** — its
account manager on the event (§3.9), else the request's owner — in the bell **and by email** (*Beyond
Limits submitted their rooming list — version 3*, with the event and per property *Hotel Carmel:
1 new, 2 changed*), linking to the request's *Rooming list* tab. A version is the client's whole
list at the event, every property in it.

**Flagged on the event and the property until the hotel has it** (the owner, 2026-12-01: "when a
rooming list is submitted can we please make a notification on the event and then the property").
A list submitted (or saved as a version by the team) since a property's master list was last sent
to it is shown in yellow in three places: across the top of the **event's page** — *Rooming lists
submitted — not sent to the hotels yet*, each property with the clients, their version and when,
and *Send the hotel its list →*; on that **property's row** in the event's list — *📋 Rooming list
submitted — Das Erste (ARD)*; and above the **master list on the property's page**. It goes when the
property is sent its next version (sent from OS or marked as sent) — nobody has to dismiss it.

**The rooming lists at a glance, on Operations** (the owner, 2026-11-30: "would make sense to have
the rooming lists on operations as well, at least an oversight — what's been sent, what hasn't,
what's urgent"). The event's Operations tab has a **Rooming lists** view, second after the
calendar. It changes nothing; each row opens the list itself, whose *← back* link then returns to this view (2026-11-30, the owner: "have a back button so I can come back to this rooming list page"). At the top, three counts: **to the
hotels** — not sent yet, with changes not sent, up to date; **from the clients** — no names yet,
partly named, with changes not submitted, all named; and how many are **pressing**. Then two
tables, the most pressing first, then by first arrival:
- **To the hotels** — every property with rooms sold at the event (it opens the property's master
  list): how many clients and rooms; where it stands — *Waiting for names* (nobody named, nothing
  sent), *Not sent yet*, *3 changes not sent* (and which: new, changed, taken out since the version
  the hotel has) or *✓ V2 up to date*; the last version sent, when, and to whom (or who marked it
  sent); how many of the booked nights are named; **the hotel's rooming-list deadline** (from the
  property's contract details on the event; *Not set* when nobody entered it); and the first
  arrival.
- **From the clients** — every client with rooms sold at the event (it opens their request's
  *Rooming list* tab): their rooms and properties; *No link made* (no link and nobody named),
  *Waiting for names* (a link, nobody named yet), *60% named* or *✓ All named*, and *Typed in by us
  — no link* when we fill it; the last version they submitted and how many changes since are not
  submitted; the nights named; **needed by** — the earliest deadline of the hotels they are at —
  and their first arrival.

**How pressing** (our rule, to change if it does not fit): a list still to do — a hotel's not sent
and up to date with every night named, a client's not all named and submitted — is **overdue** once
the hotel's deadline has passed or its first guests arrive, **urgent** within a week of the
deadline or two weeks of the first arrival, **soon** within three weeks of the deadline or a month
of the first arrival. Days are counted in the event's own time zone. The view opens on *Still to
do*; *Pressing* shows only overdue and urgent, *All* everything, and a search finds a hotel or a
client.
---

### 6.10 Inspections and defects — apartments

> **Built** (2026-11-26). The owner: "the apartment list should be a standard list that we can
> add and adjust as we need", with the check-in inspection sheets used at EXPO Osaka 2025
> (Bay Wheel, Eslead, moco) as the example. Apartments by default; **any other property can be
> added** (2026-11-29, the owner: "Like Hotel Carmel, we will most certainly do full inspections
> here").

**The checklist.** An inspection walks a checklist in two parts, area by area, as the Osaka
sheets did: the **facility check** — what should work (doorbell, main door lock, shower and hot
water, AC, Wi-Fi, stove, cabinets…), each answered yes or no — and the **inventory** — what
should be there and how many (4 spoons, 2 pillows, 1 hair dryer…), each counted. **The standard
checklists** live under *Inspection checklists* (from an event's Operations tab, *Standard
checklists*): the first, *Standard apartment*, is made from the Osaka sheets and **set for US apartments**
(2026-11-29, the owner: "Lets remove rice cooker. That was for Japan, these apartments will be in
Los Angeles") — out went the rice cooker, chopsticks, room slippers, shoehorn, sanitary box and
drying rack; in came the dishwasher, oven, range hood, garbage disposal, washer and dryer, smoke and
carbon monoxide alarms, fire extinguisher, water heater, thermostat, windows and blinds, coffee
maker, toaster, plunger, iron, first aid kit and the like, and *floor, walls and ceiling* in every
room. *Power outlets* was taken out of the living room on 2026-12-11 (Ami: "there should be many
power outlets in the house so it could take some time to check everything"). **The safety items say
how to check them** (2026-12-11, Ami: "How do we know if there is a carbon monoxide alarm and if it's
working? Should each unit have a fire extinguisher by law? Safety = water heater?"), in a line under
the item on the inspection — written for Los Angeles: the smoke and carbon monoxide alarms, press and
hold the test button (a CO alarm is required by California law where there is gas, a fireplace or an
attached garage, else N/A); the fire extinguisher is not required inside each apartment — buildings
keep theirs in the halls — so N/A when there is none, and when there is one its gauge is in the
green; the water heater — hot water, no leak, the tank strapped to the wall (a California earthquake
rule) — moved from Safety to Laundry the same day (the owner: "please move Water Heater from safety"). An item can carry such a line on any checklist; the
standard ones show on lists made before the lines existed. Any can be
changed — areas and items added, renamed, removed, reordered, counts set or left empty ("just
count it") — and more added (a copy of the standard to start); one is **the standard**, used
for every property without its own copy. **Each property has its own copy** (2026-11-29, the
owner: "these lists will change from property to property … a different copy for each
property"): *Property checklist* on the Operations tab, beside the property's name. It is the
standard one until it is changed there or an inspector's suggestion is approved (below) — then
it is the property's own, and later changes to the standard one no longer reach it; *Back to the
standard checklist* undoes it. **Each room type can adjust its own** on top (*<room type>
checklist*): it starts from the property's checklist, and is changed to what those rooms have.
A room is inspected with its room type's own checklist, else its property's, else the standard
one. An inspection keeps the checklist it was planned with — later changes do not move it, but
for one thing: an approved suggestion is added to the inspections at that property planned and
not started yet. The same goes for an item put on the checklist from a property's ops
details (§6.15, *Add to checklist*), in an area *Agreed for the units*.

**Where it is done** (2026-11-29, the owner: "the Operations tab is not enough"). On the event — an
Operations page in the main menu, across events, was tried and taken out the same day (the owner:
"this doesn't fit and will be confusing"); the inspector's inspections and defect tasks are on the
Tasks board:

- **An event's Operations tab, in views** along its top, in this order (2026-11-29, the
  owner: "calendar first, then rooms, then defects … then the last 2"; the Overview put before them
  all 2026-12-09): **Overview** (§6.13; the tab opens on it), **Calendar** (below), **Rooming lists** (§6.9, 2026-11-30 — every hotel's and every client's list at a
  glance), **Pre-Inspections** (named so 2026-11-30; it was *Rooms*),
  **Defects**, **Check-in** (§6.11), **Call log**, **Additional requests**, **Apartment Guidelines** (named so 2026-11-29, after the
  guideline sheets of EXPO Osaka), and last **Check-out** (§6.12). **Rooms** —
  every room to inspect and where it stands (below), with a line for each thing waiting
  elsewhere ("2 defects stopping a check-in →"); **Calendar** — a month at a time. Each day shows **whose guests arrive and how many rooms** — one
line per client ("Eda · 1", the most first), **coloured by where those rooms stand** (2026-11-29,
the owner: "we don't have to have both"): **green** all ready for check-in, **amber** on the way
(inspection planned, or defects to fix), **red** when a room arrives with no inspection done or
planned by then; and, in grey, inspections that day of rooms arriving later. **Pointing at a day**
shows every room arriving: the room and property, the client and **the guests' names**, where it
stands, its inspection day and open defects. A line on top counts the red rooms, with *Plan them
before each arrival*. A day opens who arrives — by property and room, with the client, where each
stands, when it is inspected — and that day's inspections, with *Plan these* (before each
arrival) or *Inspect them on this day*; **Defects** — the defect inbox (below) on a page of
  its own, filtered by *Stop a check-in*, *No task yet* or *Fixed, to check*, by property, and by
  words ("fridge", "102"); **what the inspectors suggest for the checklists** waits at the top of the Defects view, to approve (no view of its own since 2026-11-29), counted on its tab for those who approve. **There is no Reports view any more** (2026-12-11, Ami: "I guess we can check reports easily on the pre-inspection tab"): a property's report opens from *Report* beside it on Pre-Inspections or the Defects view, and the old address leads to Pre-Inspections. (It was a list of the properties, searched and sorted, added 2026-11-29.) **Apartment Guidelines** — each stay's page for its guests (§6.11). A count is red where something stops a check-in, or where a
  suggestion waits on someone who can approve it.

**The Operations tab** on each event lists **every room we hold there to inspect** — with
nights bought from the supplier or sold to a client — grouped by property. **Which properties:** **every property where we hold rooms** — hotels, aparthotels and
apartments alike (2026-11-29, the owner: "lets include all properties with bookings off the bat.
There can be a button that says no inspections needed"; until then hotels had to be added). *No
inspections needed* beside a property (2026-11-30, the owner: "it should not disappear, could it rather
highlight in green that it's ready?") keeps it on the list, **in green, its rooms counted as ready** —
the hotel checks its own rooms — with *Inspect after all* to undo. **The rooming list is confirmed with
the hotel instead** (the owner: "we need to call the hotel the day before to make sure the rooming list
matches if we can't go there, otherwise we need to go to the hotel and double check"): on **each room's
row** (2026-12-11, Ami: "the Called button can be in each row to avoid any confusion"), under *Hotel
confirmed*, its arrival day's *By <the day before>* and **📞 Called** or **🏨 Checked there**, recorded
with who and when (*undo* takes it back). The confirmation is still one per arrival day — one call
covers the day — so every room arriving that day shows it; a line under the property's name says so
and counts the days confirmed. (Until then the arrival days were listed under the property.) Marking a property
this way gives whoever looks after it (its account manager, else the event's project lead) **a task
for the day before each arrival to come** — *Confirm the rooming list with <hotel> — 30 rooms arriving
10 Jul* — done when it is confirmed; arrival days added later get theirs with *Make the tasks for new
arrival days*. A hotel's rooms are inspected exactly as an apartment is
— the same standard checklist, adjusted per room type — and are named *Room 204* rather than
*Apt 204*. **What shows at first, and in what order** (2026-12-11, Ami: "If there are 50 double rooms in
one property, it shows a big list? The first check-in should be on top … the default filter can be
this week & next week check-in"): **Check-in this week & next** — the rooms whose next arrival falls
between today and the Sunday of next week — with **All dates** beside it; with nothing in that time it
says when the next check-in is. Rooms go **by their next arrival, the first on top**, then in the
building's order, and the properties follow their first arrival. Each row shows **its next check-in
and how soon** — *in 5 days* — **amber within a week and red within 3 days while the room is not
ready** (the first check-in, marked *arrived*, once every arrival is past; from the rooming list, else
the first night held). **A room with open defects stands out** (Ami: "better if we can see which unit
has issue in this list"): its row tinted, and **⚠ 3 open · 1 stops check-in** — red when a defect stops
the check-in, amber otherwise — linking to the Defects view. **Its
guests** — the names on the rooming list for that arrival, and the client (2026-11-29; later stays,
when the room is used in turns, on a hover) — its inspection, its open defects
and **where it stands**: *Not inspected*, *Inspection planned*, *Inspection under way*,
*Defects to fix*, *Fixed — to check*, or **Ready for check-in**. Counts of each along the top
filter the list. This is worked out on reading, never stored. Each property folds away with the arrow beside
its name (2026-11-29), leaving one line — how many rooms, how many ready, its open defects —
and *Fold every property* folds them all; what is folded is remembered on that device.

**Planning.** Tick one room or several, *Plan inspection*, and who goes — then **when**: **before
each arrival** (the usual way, 2026-11-29: "we would do the inspections based on the arrival
dates"), a number of days — 7 to start with — before each room's own first arrival, so rooms
arriving on different days get different days, never before today; or **all on one day**. Before
each arrival, the window **lists every room chosen with its check-in and the day it will be
inspected** (2026-12-11, Ami: "the timing depends on each check-in date or property"), changing with
the number of days. Each gets an **Inspect <apartment>** task on the
board for that day, typed *Inspection*, linking to the inspection; planned again, the same
inspection and task move to the new day and person.

**← Back** (2026-11-29, the owner: "if I click on Open here I'd like to go back to this page
easily"): an inspection, a room's full report and a property's report each open with a *← Back*
button, to the page they were opened from — the Rooms list, the calendar, a report, the defects —
or, opened from a link or a new tab, to the Rooms list (the reports list for a report).

**Room by room** (2026-11-30, the owner: "keep kitchen and kitchen together … It's much more practical
when we're in a unit to stay in one room before moving on"): the inspection — and the guests' report
and the room's full report — goes **area by area**, each area once, with **What works** and **What's
there** as two tabs under its name, each with how many are done ("6/6"); an area with both done says
*✓ done*. The checklist is still kept as before; only how it is walked changed.

**Walking it — on a phone.** An inspection is started in any of three places, all the same
(2026-11-29, the owner: "We should be able to start the inspection from the Operations board"):
**on the Operations tab** — *Start →* on a planned room, or *Start now →* on one not planned
yet, which plans it for today with whoever presses it, makes their task, and starts it; **on its
task** — *Start the inspection →* takes the place of *Start it*, and the task's details open on a
button to the inspection; or **on the inspection itself**, *Start the inspection*. The inspection
and its task move together: started anywhere, the task is In progress — and a task moved to In
progress on the board starts its inspection. **When the inspection is finished, its task is
Done** on its own; a task marked Done by hand does not finish the inspection, whose answers are
on the inspection. The defects it found carry on with their own tasks (below). Then:

- **Photos** — *Add photos* takes as many as wanted at once, from the camera or the phone's
  photos, into the site's private file store, saved in tens as they upload; every room from
  every angle, before the guests arrive.
- **Facility** — ✓ or ✗ on each item. A ✗ opens a defect, pre-written "<item> — not working".
- **N/A** (2026-11-29) — on every item, facility or inventory: *not applicable*, not in this
  apartment. It counts as checked and opens no defect; the item shows struck through.
- **A note, or a problem, on any item** (2026-11-29, the owner: "the fridge is there, but it
  needs to be cleaned … Same with Microwave") — under every item, *+ Note* keeps a few words with
  the answer ("small dent on the left door"), shown on the inspection. *⚠ Report a problem* is for
  something that is there and works but is not right: **Needs cleaning**, **Damaged**, **Not
  working properly** or **Something else**. Each opens a defect pre-written "Refrigerator — needs
  cleaning", with photos and how serious; *Needs cleaning* starts as *Fix before check-in* (it
  can be changed), and its task is offered as a **Cleaning** task in the defect inbox. The item's
  own answer — ✓, the count — stays as it was: the fridge is there, and still needs cleaning.
- **Speed test** (2026-11-29, the owner: "wi-fi also needs a speed test and a field to enter the
  result with a screenshot") — the Wi-Fi item, besides ✓ or ✗, has *Run the speed test ↗*
  (speedtest.net, in a new tab, on the apartment's Wi-Fi), **download** and **upload** in Mbps to
  type in, and **a screenshot of the result**. Any facility item can be given one (*Speed test* on
  the checklist editor); the standard checklist's Wi-Fi has it, and so does any item named Wi-Fi or
  internet on a checklist made before the setting existed. It is a record, not a pass mark: no
  minimum speed is set, and the inspector still ticks ✓ or ✗.
- **Inventory** — *All there*, or − and + to the count found. Fewer than there should be opens a
  defect pre-written "**2 missing Knives (Kitchen)**".
- **Other defects** — cleaning needed, a bad smell, a scratch: anything not on the checklist,
  with its area.
- **Suggest an item** (2026-11-29, the owner: dessert forks — "not a common thing, but these
  apartments have it") — *+ Suggest an item* at the foot of each area, or *in another area* for
  an area the list does not have: what it is and, for the inventory, how many are there. It is on
  this inspection at once, counted as found, marked *Suggested · waiting for approval*. While it
  waits and the inspection is under way, **Remove** beside it takes it off the inspection — with what
  was ticked or counted — and withdraws the suggestion (2026-12-11, Ami: "I added the item to the wrong
  section but there is no button to delete"); whoever suggested it, or someone who approves
  suggestions, can. Items are only added to a checklist this way, never removed — a thing not there
  is N/A.
- **Words to describe a defect** (2026-12-11, Ami: "for non-native English speakers it'd be helpful to
  have a word list for issues to avoid misunderstanding") — under the box, a tap adds *not working*,
  *broken*, *missing*, *dirty*, *stained*, *scratched*, *cracked*, *chipped*, *leaking*, *loose*, *bad
  smell*, *mould*, *noisy*, *no hot water*, *blocked / clogged*, *burnt-out bulb*, *low battery* or *too
  weak* to what is written.

**Approving suggestions.** Those who **approve suggestions** — Ami and the owner to begin with,
set under *Inspection checklists*, where only they can change who does — are told by the bell
when one comes in, and find them on the event's Operations tab, at the top of the **Defects** view, under *Suggested
for the checklists*. **Approve** (the wording and count can be put right first) adds the item to the
checklist that room was inspected with: its room type's own, if it has one, else the
property's own copy, made from the standard one the first time. From then on every inspection at
that property has it. **Decline** leaves it off the list; it stays on the inspection it was found
on, marked *Not added to the list*. Anyone else sees who it is waiting for.

Every defect has what is wrong, photos if wanted, and **how serious, chosen by the person on
site**: **Fix before check-in** (broken shower, bad smell, cleaning needed), **Must fix** (to fix,
but guests can move in), **Just document** (a scratch, a chip — on record only), or **Not sure**
— the office decides. A defect added by mistake can be removed while nobody is fixing it. A
memo, then *Finish the inspection*: the inspector's task is done. Reopened, it can be changed.

**Ready for check-in** — once the inspection is finished and **no defect that stops a check-in
is left**: one marked *Fix before check-in* or *Not sure* stops it until it is checked as fixed;
*Must fix* and *Just document* do not. The moment it becomes ready — on finishing, or on the
last defect checked — the screen celebrates it, for the ground staff (the owner: "get that
dopamine").

**The defect inbox**, on the Operations tab: every open defect that is not just documented,
and every fixed one waiting to be checked — **the rooms whose guests come soonest first**, each with
its next check-in and how soon (amber within a week, red within 3 days; 2026-12-11, Ami: "the urgency
of each unit depending on how many days we have before check-in"), and within a room the most serious
first. There the office **decides
the *Not sure* ones**, and **makes a task** for each — **Cleaning**, **Maintenance** or **Other**
— with who fixes it and by when (a fix-before-check-in task is high priority). **When that task
is marked Done** — anywhere: board, list, or Claude — **the defect is fixed, waiting to be
checked**; reopened, it is to fix again. *Fixed on the spot* marks one fixed without a task. A
fixed defect is **checked** on the apartment's inspection or in the inbox: *Checked — fixed*,
or *Not fixed* — to fix again, with a new task.

**✓ Fixed, from the inbox** (2026-11-29, the owner: "we should be able to mark as fixed from here,
which should also update the room inspection sheet"): on any open defect, with a task or without —
**fixed and checked in one**, by whoever presses it. Its task, if it has one, is marked Done; and
**the room's inspection sheet shows the item as it now is**: a facility item ✓ works, an inventory
item as many as there should be (the defect keeps the history of what was wrong). The same happens
to the sheet when a fixed defect is *Checked — fixed*. If it was the last thing stopping the room, the
inbox says the room is ready for check-in.

**A fixed defect reads as fixed** (2026-11-29, the owner: "it still shows here as it must be fixed"):
once fixed and checked its badge is a green **✓ Fixed** — in the report, on the inspection, anywhere —
not how serious it was; *Fixed — to check* while it waits for its check; one *Just document* is
**On record**, not "to fix". In the report, open ones come first, then those on record, then those
fixed; **Open defects** counts only what is still to fix.

**How a defect reads** (2026-11-29, the owner: "If the person does not give proper notes you would
have no idea what 'missing' is"): **the checklist item it was found on goes first**, unless the
words already name it — "Missing" on the bedside lamp reads **Bedside lamp — Missing**, in the
inbox, on its task and in the report; a defect added from now on is saved that way. **The inbox is
in the building's order** — by property, then room (101 before 201, 2 before 10), the most serious
first in each room — with each defect's first photo beside it, and counts along the top of what
stops a check-in, what has no task and what is fixed and to check.

**A room's full report** (2026-11-29, the owner: "we should be able to open the reports from here …
the full report done by whoever"): the whole sheet as the inspector walked it — when, by whom, how
many items checked; the memo; the room's defects with their badges and photos; then every area,
each item ✓ works / ✗ not right, or the count found against what there should be, N/A struck
through, the inspector's notes, the speed test, and the defect found on it (green once fixed); and
the room's photos. Opened from the room's name or *Room report →* on the property's report, and
*Full report →* on a finished inspection; *Print or save as PDF* to send.

**A property's inspection report** (2026-11-29, the owner: "the ability to create a report from a
property") — *Report* beside the property on the Operations tab and in the defect inbox opens it:
the property, its address and provider, the event and the day; how many rooms, how many ready, how
many open defects and how many stop a check-in; then **every room in the building's order**, with
where it stands, when it was inspected and by whom, and its defects — what, how serious, where,
where they stand, whose task and by when, and their photos — and the inspector's notes, the speed
test and the memo. **Open defects** (rooms ready with nothing open left out) or **Everything** (the
whole record, N/A items too); *Every photo* adds each room's photo dump. *Print or save as PDF*
makes a clean page to send — to the owner of the apartments, to the team on site.

**Not yet:** a printable blank inspection
sheet, suggestions of who should take which task. (The guest's check-in report with its 24 hours
is built — §6.11; the check-out inspection — §6.12.)

### 6.11 The guests' room page

> **Built** (2026-11-29). The owner, with the apartment guideline used at EXPO Osaka 2025 (Eslead
> Namba Kuromon, apartment 504): "our guests need information about their specific rooms … A link
> maybe where they can find the info? On this link they should also be able to report issues to
> us." And on the inspection: "when the guest arrives they need to give us their email address and
> then they can get the full inspection report … if anything doesn't match what the report says,
> they need to report back to us in 24 hours … Otherwise, after 24 hours, we take our inspection
> as the final word."

**One page per stay.** Every stay on a rooming list (§6.9) — a room, from check-in to check-out,
with the guests sharing it — can have its own private page, at a link with no sign-in. Guests
reach it two ways (the owner's choice, 2026-11-29: both): **by email** — *Email the links* sends
each guest with an email on the rooming list their room's link; and **by a QR card in the room** —
*Print QR cards* makes an A5 card per stay, We Lodge's colours like the Osaka guideline, with the
room, the dates, the guests' names and a QR code to the page. *New link* replaces a link (the old
one, and its card, stop working).

**The check-in, from 2026-11-29** (the owner: "we should change our check-in philosophy").
- **Every guest's own, active email.** Each client's rooming list now always asks for each guest's
  email (no longer a tick-box; the lists made before have it switched on) — it is where their check-in
  goes. Sent ahead with *Email the links*, the page opens on the arrival morning.
- **Without it, in the lobby.** Operations, **Check-in** view — made for the phone of whoever does the
  check-in, and done **per property** (2026-11-29, the owner: "This will be per property rather than
  per room"): the day (*Today* by the event's time zone, ← →, any date — and **the event's arrival days
  along the top**, to jump straight to one, with *Next arrivals →* on a day nobody arrives; a Calendar
  day's **Check-in this day →** opens it here — 2026-12-11, Ami: "I didn't want to click a thousand
  times to see the actual check-in day in June 2027 … maybe merge this page with the calendar"), then **where you are checking
  guests in** — each property arriving that day with its rooms, guests and how many are in (straight
  in when there is only one). The property's screen: how many rooms are checked in, with a bar; how
  many guests, passports received and **guests without an email** ("ask them"); a search for a guest
  or room; **Send to all not sent yet**; then **one list of its rooms** — each with its guests, each
  guest's **email** (from the rooming list, or a red box to type the one they give at the desk — kept
  on the rooming list as soon as it is typed) and whether **their passport photo** has arrived; **Send
  check-in** for the room (every guest with an email gets the link at once; *✓ Sent*, *Send again*);
  **Key handed over**, when there is a physical key; and **Check in** (the room turns green).
- **A photo of the passport, first.** The top of the guests' page asks for **a photo of each guest's
  passport** — one per guest named on the room, from the camera or the phone's photos; the page then
  only says *✓ Received* (it can be replaced). The photos are kept privately for the team: on the
  Check-in view (*Passport · name*) and counted on Apartment Guidelines (*Passports 1/2*).
- **The check-in report needs no email any more**: its 24 hours start **when the guests first open
  their page on the arrival day, or when they are checked in on site**, whichever is first.

**When it shows the room.** The room's own details — codes, Wi-Fi, the passport photos, the report,
the problem button — show **from the morning of the arrival day** (2026-11-29, the owner: "the
check-in information will only become available that morning of their arrival"; until then, two
days before) **to the day after check-out**, by the date **where the event is** — its time zone, set
under Apartment Guidelines (LA28: America/Los_Angeles; none set, the office's). Before, the page says
the check-in arrives that morning and shows the property's information; after, that the stay has
ended. So a past guest's link no longer opens the door codes, and a link sent early opens on the day.

**What the page shows**, made for a phone:
- **Welcome** — the room ("Apt 504"), the property, the dates and the guests.
- **Getting in** — the address with a map link; the **main entrance code** and **door code or
  key**, big, each copied with a tap; the **Wi-Fi** network and password; anything else about the
  room; and the property's *How to check in* (§6.8).
- **Something not right? Report** — see below; with the guests' reports listed under it, each
  *Received — we're on it* or *Fixed*.
- **Your check-in report** — see below.
- **Emergency** — the event's **emergency numbers** ("Fire, ambulance, police: 911"), the property's
  emergency contact, and **We Lodge on the ground** (the event's contact for guests, §6.8).
- **The property** — everything from its guest information (§6.8): check-in and out times,
  cleaning, laundry, house rules, getting around, and the team's own fields.
It never shows prices, the supplier's contacts or our notes.

**The room's own details** are kept per event (codes change): on the event's Operations tab,
**Apartment Guidelines** view, *Codes and Wi-Fi* on each room — main entrance code, door code or key, Wi-Fi
network and password, anything else. The same view sets, once for the event, **what every page
shows**: the emergency numbers and who guests call.

**Reporting a problem.** *Report*: where (kitchen, bathroom…), what is wrong, photos from the
phone, the guest's name, and **It's urgent** (no water or power, locked out, a leak, something
unsafe — with a reminder to call the emergency number first for a danger). It becomes a **defect
on that room** (§6.10), marked **From the guests** with who sent it, in the event's defect inbox:
**Not sure** for the office to judge — or **Fix before check-in** when urgent. **The event's team —
its project lead and accommodation managers — and the property's account manager are told at once,
by the bell and by email** (the owner's choice, 2026-11-29), "URGENT —" first when it is. From there
it is given a cleaning or maintenance task and checked like any defect; the guests see it turn
*Fixed*.

**The check-in report and its 24 hours.** From the arrival day the report is open — its 24 hours
starting at the guests' first visit that day or their check-in on site (until 2026-11-29 an email
opened it). The report is the room's **latest finished inspection**: what was **already noted before they arrived**
— every defect not yet checked as fixed, with its photos — then **room by room**, what works and
how many of each thing are there (N/A items left out, the inspector's notes shown), and the photos
of the room. Until the deadline (shown, "by Mon 13 Jul, 14:00"): **✓ Everything matches**, or
**Something doesn't match** — the same form as a problem, recorded as a defect marked **Guests: not
as in the report**, so the difference is on record from the start. **After 24 hours the report is
final**: the page says the report stands as the room's condition on arrival, and anything new is
reported as a problem. The Apartment Guidelines view shows where each stay stands: *on arrival*, *waiting
for their email*, *24 hours running*, *confirmed by guests* or *final*, and what the guests
reported. This is what protects us with the owners (everything was checked before) and with the
guests (what was there on arrival is agreed).

**On the stock sheet** (2026-11-30, the owner: "when we hover over a name, can we please see the room
status … instead of the whole booking, we are closer to arrival so would be better if we could see more
info on the exact room"): the guests' names on a room start with a dot in the colour of where the room
stands (green ready, red defects to fix, amber to check, blue planned, grey not inspected), and
pointing at a room where guests are staying shows **that room**, not the booking: its number, type and
property; the guests, the client, their dates and arrival; where the room stands, its inspection and
open defects; the check-in sent, passports received, the key, and whether they are checked in or out.
Pointing at nights with no guests on them still shows the booking.

### 6.12 Check-out

> **Built** (2026-11-30). The owner: "it also protects us against the guests that if anything breaks or
> anything changes when they check out and we do the checkout inspection, then we know that it was
> them."

**The check-out inspection.** When a stay ends, its room is walked again — the same way, on a phone,
with **the checklist it was last inspected with**, and **compared with that inspection**: the room as the
guests found it. Beside each item the inspector sees what it was then — *At check-in: ✓ worked*, *4
there*, *N/A* — and answers as usual: ✓/✗, counts, N/A, a problem with photos, new damage. It is an
inspection of its own kind (**Check-out**), made for the stay — its inspector gets a *Check-out: <room>*
task, due the check-out day, done when it is finished — and finishing it marks the guests **checked out**.
Its defects go to the defect inbox like any other, so the room is fixed before the next guests; for a
room used in turns, it is also the room as the next guests find it.

**Operations, Check-out view** — per property, on a phone, as check-in is: the day (*Leaving today*, ← →),
then where you are checking guests out — each property leaving that day with how many rooms are
inspected; then its rooms: the guests, the client, since when they stayed; **Inspect →** (starts the
check-out inspection and opens it), *Carry on →*, or once done **N differences →** / *✓ No differences*
to the report; **Key returned** (where a key was handed over at check-in — the top counts the keys
still out); and **Checked out**. The calendar shows the rooms leaving each day ("↗ 2 leave").

**What counts as a difference** — worked out from the two inspections, never typed: an item that
**worked at check-in and does not now**; **fewer of a thing than there were at check-in** (or than there
should be, where it was not counted); and **any defect added at check-out** that is not on one of those
items — **new damage** (a wine stain on the sofa). What was already wrong at check-in is not a
difference.

**The check-out report** (*Check-out report →* on the inspection, or from the Check-out view): the room,
the client, the guests and their dates; who inspected it as found and as left, and the key; counts of
differences, those that are the guests' doing, and those still to decide; then **each difference** —
what it is and where, *at check-in* and *at check-out*, the defect written for it with its photos — with
the office's call: **The guests' doing — charge**, **Wear and tear**, or **Was there before**, with who
decided and when; and **what the guests told us** themselves on their room page — at check-in within its
24 hours, and problems during the stay — to weigh before deciding. *Print or save as PDF* to send to the
client. Nothing is charged automatically: the call is a record for the office to act on.

### 6.13 The overview

> **Built** (2026-12-09). The owner: "what we are used to see is the overview where we can check which
> property, which client is checking in today or tomorrow or within the week in one list. If there
> are 3 different clients and 3 different properties check-ins in one day, we need to check 3 different
> rooming lists … our team is used to seeing a comprehensive list of all bookings, guest names etc." —
> the team's *WOL26 Overview* sheet.

The first view of an event's Operations tab. **One line per room and stay, across every property and
every client**, from what is already in the system — nothing is typed into it:

- **Status** — *To arrive*, *Arriving today*, *In house*, *Leaving today*, *Checked out*; **Not checked
  in** (red) once a stay's first day has passed with no check-in recorded; **No names yet** (red) for a
  booking the client has not named anyone for. Check-in and check-out are those recorded (§6.11–6.12);
  without them, the dates decide (a stay whose last day has passed counts as checked out). Days are the
  event's own time zone.
- **Property** and its town; **client**; **room** — the building's number (else its place in its
  type) and the room type.
- **Contracted** — the run of nights sold to that client for the room, which the stay sits in; and
  **Actual** — the stay's own dates from the rooming list, **amber where they differ**, with why it ends
  early when the list says (§6.9). A stay outside anything sold shows *Beyond the booking*.
- **Guests** — each name, gender and email where the list has them, and **under each guest their own
  arrival**: flight number, airport, landing time (*no flight yet* when none); the
  property's **cleaning**; the stay's **notes**.

A booking with nobody named is a line of its own, so the list shows every room we sold, named or not.
Each client has a colour, the same on the summary, the client tag and the timeline. Under
*Cleaning*, besides the property's cleaning, a **🧹 guest change** — the stay's guests leave and
others come into the room the same day, or the list says another guest comes in — so the cleaning is
arranged from here (Ami, 2026-12-11: "we see the guest change cleaning warning in the client's RL but
not here … we mainly work on this"); a stay with nights outside what was sold says how many.

**What needs doing stands out until it is done** (the team, 2026-12-16: "once we arrange it, we check
the box and it can be less visible but make it more vivid until the needed action is taken"):
- **A guest-change cleaning** shows in strong amber — *🧹 Guest change 10 Jul — arrange the cleaning* —
  with a tick box, in the list, on the timeline and in the stay's panel. Ticked, it fades to *✓
  Cleaning arranged*; it can be unticked. Who ticked it and when is in the client's list's history.
- **Nights outside the contract** show in strong red — *📅 1 night outside the contract — to get* —
  with **Hotel OK** and **Client OK** ticks and a link to their request (below, *Additional
  requests*). Both ticked, the nights are booked and the box goes: the contracted dates now take them.
- **Parking.** A stay can say **🅿 Needs a parking space** (in its panel; a car plate on the list
  counts too) — a 🅿 on the timeline and on the line. A memo from the stock sheet that speaks of
  parking, with no stay saying so yet, shows *🅿 The memo asks for parking — tick it on the stay*
  (🅿? on the timeline). Above the list, for each client and property with parking sold: *🅿 Paramount
  at Othon Palace: 7 spaces booked · 1 stay needs one*, in amber with the nights it is short when more
  stays need a space than are booked. A stay needs a name to be saved — *TBC* will do.

**The summary** (Ami, 2026-12-11: "11 no names: which client? 11 rooms? 11 nights? can we filter only
the units needing action?"). Four cards, each a number with what it counts, a bar split by client and
the clients' counts, and a line of detail; **a click lists only those**, again (or *show everything*)
to go back. Both phases also have **guest changes to arrange** — cleanings not ticked yet, from today
on. **Before the event**: **names missing** — rooms with no one named, and the first arrival
among them; **flights missing** — guests yet to arrive with no flight number; **outside the
contract** — nights of stays beyond what was sold; **client notes** — stays with a note. **During the
event**: **guest change today** — rooms to clean between out and in; **arriving today**; **leaving
today**; **in house tonight**. It shows *During* from the first arrival, *Before* until then; either
can be chosen.

**Finding what you need.** **All dates / Today / Tomorrow / Next 7 days / Pick dates**; for a day or a
week **Check-ins & check-outs / Check-ins / Check-outs / In house**; **Pick dates** lists every booking
with a night in the period — with a client chosen, what that client has then (so on dates in the middle
of the event, nearly every booking). **Spare rooms** (the team, 2026-12-16: "when OBS needed one or two
nights urgently, the client called me to check if OBS had some empty/spare rooms for that period") lists
instead the rooms free on a night of the dates picked (or of the whole event): **a client's rooms** with
nobody on their list those nights — *No names on their list yet* or *Nobody on their list these
nights* — and **our own rooms bought and not sold to anyone**, *Ours — free to sell*; each with the
free nights, property, room and type, filtered by property and client like the list. Picking dates
offers *Rooms free in these dates →*. A property, a client,
and a search (a guest, a flight, a room). It opens on **all dates** (Ami, 2026-12-11), in date order;
**any column sorts** A–Z, and Z–A on a second click.

**List or timeline** (Ami, 2026-12-11, "a bar style"). The timeline shows each room of each client as
a bar across the dates shown: what was sold faintly behind, each stay a block with its guests and
dates — **✈** when every guest's flight is in, struck through when not, **🅿** a car plate, **💬** a
note, an orange line under nights outside the contract — *no names yet* in pink, *TBC* in amber, past
stays faded, **today a red line**; on the left the room's status (*Turnover today* on a guest change)
and what is next (*Next: check-out 14 Jul*, *Next: check-in 10 Jul*), and under the bar the guest
changes to clean. The list stays for scanning and the Excel; the timeline for seeing the rooms over
time.

**Changing a stay here** (Ami, 2026-12-11: "it jumps to the client page and takes a few seconds, then
the rooming list another few … ideally we can change the info directly — not all clients update every
time there is a change"). A line, or a block on the timeline, opens **the stay in a panel on the
side**, over the list: the guests and room, the client; the dates (with the contracted ones, nights
outside the contract and a guest change shown); why they leave early when they leave before the
booking ends; each guest's name, the details the client's list asks for and their airport, flight and
landing time — **missing ones in red**; another guest up to what the room sleeps; the notes and the
stock sheet's notes. **Save** writes it to the client's rooming list exactly as typing there would —
in its history as changed by that person, counted as a change since the hotel's last version, and so
in the master list's next version. A room with no names yet is named the same way. *Their whole
rooming list →* opens the client's list. **⬇ Excel** downloads the lines shown, in the old sheet's columns
(contracted and actual dates, the guest-change day, up to three guests each with gender, email, airport, flight number and landing time).

Not in it yet: the departure flight, and the transport between airport and property (§9 when wanted).

### 6.14 The call log and additional requests

Ami, 2026-12-11: "We should also have call log (issue report list / history) and additional request
tab." Two views on Operations, after *Check-in*, each one list of entries at the event; the owner
chose an **issue tracker** for the call log and **requests with a price**.

**Call log.** Every call or message about a problem during the stay — from a guest, the client's
coordinator or the hotel — is an entry: the **property**, the **room** and the **stay** (its guests)
where known, the **client** following from the stay or the room's sale; **who** called or wrote and
**how** (call, WhatsApp, email, in person, other); the issue in a few words and its details;
**urgency** (urgent, normal, low); **who handles it**, told in the bell and by email; and its status:
*Open* → *In progress* → *Solved*, or *Not an issue*. Opened, an entry shows its **history** — logged
by whom and when, then every note added, each with who, when and the status it moved to — and a box
to add the next note and status; whoever handles it and whoever logged it are told of each. An issue
with the room itself is **made a defect** in one click: a defect in that room (*Not sure* how serious,
reported by the caller) on the Defects view (§6.10), the entry moving to *In progress* and linking to
it. The tab counts the open entries, in red when one is urgent; the view has tiles (open, urgent and
open, solved), *Open* / *Solved* / *All*, a property filter and a search through guests, rooms and
notes, the open and urgent first.

**Additional requests.** What a guest asks for on top of the room — an extra bed, a cot, an early
check-in, a late check-out, a room change, a transfer, extra cleaning or linen, parking, or anything
typed — with the same property, room, guests, who asked and how, details, who handles it and history;
and the **dates**, **what the hotel charges us** and **what we charge the client** (in the event's
currency unless changed), both optional. Each request is ticked **Confirmed with the hotel** and
**Confirmed with the client**, each on its own (the team, 2026-12-16); its status follows: *Asked* →
*Being confirmed* (one ticked) → *Done* (both), or *Declined* by hand. The tab counts the open ones and
each open line says *Hotel ✓ · Client —*. Not yet: a request's charge going on an invoice or the
client's offer (it is recorded for that, §7).

**Extra nights come here on their own** (the team, 2026-12-16: "once we get that request from
clients, it can automatically go to the additional request tab and once we confirm both with the
provider and client, we can check the box and the contracted date will be reflected
automatically"). A stay on a rooming list asking for nights beyond its booking (§6.9) makes an
**Extra night** request for it — *2 nights beyond the booking for Anna Keller*, with the dates, from
*Their rooming list* — kept up to date as the stay changes, and closed as *Declined* if nothing is
asked any more. **Both ticks given, the nights are booked**: those not yet bought are bought, then all
are sold to the client on their sales request — at the request's cost and price spread over the
nights when written, else at the rates and under the contracts of the room's booking next to them —
through the stock sheet's own rules, so a night held for another client stops it and says why (nothing
is then ticked). The request is then *Done*, the Extra nights task closes and the account manager is
told (§6.9), and the overview's contracted dates take the nights. A request made before 2026-12-16
for a stay already asking gets its request when the tab is next opened.

**From the guests' room page and through Claude** (the owner, 2026-12-11: "the MCP needs to be able
to add to the call log … people will also submit issues through their link, it should update here as
well"). A problem the guests send from their room page (§6.11) is logged by itself as well as being a
defect: *Their room page* as how it came, the guest as who reported it, the room, the stay and the
client, urgent when they said so, linked to its defect — and problems sent before this was built were
added when it went live. Any entry linked to a defect follows it: the defect said to be fixed, the
entry is *In progress*; fixed and checked, it is *Solved* — each a line in its history. Through
Claude, the team says "I had this chat" or "a guest called about…": Claude finds the room and guests
(*call_log_context*), logs it (*log_call* — an issue or a request, with when it came, who and how,
and, if it was already sorted, its status and a note), lists what is open (*list_call_log*) and adds
follow-ups (*update_call_log*). It never invents a charge.

### 6.15 Ops details — what is included at each property

> **Built** (2026-12-15). Asked by the team: "before and during the ops, it would be useful to
> see what is included in the contract (and in the actual units) and it would help create an
> apartment guideline or inspection sheet and a ops plan at later stage. Sometimes we have that
> info in the CA or somewhere in the contract and sometime after signing the contract, nearer
> the time, we agree in the meeting or email. any details like frequency of cleaning,
> additional services and items and its costs etc."

**Kept on the property, for each event, never on the contract** (the owner, 2026-12-15:
"nothing additional needs to be added in the contract … however we need to see it on the
system somewhere … definitely don't change the contract, anything that needs to be in the
contract will be added by the sales manager dealing with it"). A first version on the supplier
contract was built and taken back the same day, before reaching the live site.

- **One line per item**, of one of four kinds:
  - *Included in the rate*: Wi-Fi, cleaning twice weekly, linen.
  - *In each unit*: a microwave, a burner, with how many in each unit.
  - *Shared by the units*: two washing machines for the four apartments, with how many in all.
  - *Extra, at a cost*: an extra clean, a cot, with its cost, currency and what it is per
    (*per clean*). The cost is for information: it adds no payment and changes no contract.
- **Where it was agreed**: in the contract, in the CA, in a meeting, by email or otherwise,
  with the date and a link (the email, the minutes, the CA). A meeting is the default, as
  most of these are agreed after signing.
- **One room type**, or every one. **Still to decide**: agreed in principle, the details later
  (*furniture replaced before move-in*). It shows in red.
- **Where it is filled in**: the property's panel on the event (*Quick view* beside it on the
  Properties tab), tab **Ops details**; and the property's page, tab **Ops details**, a list for each event the
  property is on. Anyone signed in can add, change and remove lines; each change goes in the
  property's Log.
- **Where it is read together**: the event's Operations tab, view **Ops details** — every
  contracted property of the event (and any other with lines), property by property, with how
  many lines are still to decide. The count is on the view's tab, in yellow. *Only what is
  still to decide* filters to those. *Change →* opens the property on its Ops details tab.
- **Onto the inspection checklist** (§6.10): beside an *In each unit* or *Shared* line,
  **Add to checklist** puts the item, with how many, on the room type's own checklist if it has
  one, else the property's, in an area *Agreed for the units*, and on inspections there planned
  but not started. It is added once; the line then says *On the inspection checklist*.
- **Claude** (§2.10) can read a property's or an event's ops details and add or change lines
  from a contract, a CA, minutes or an email, after showing the person every line.
- **Not yet**: the apartment guideline and ops plan built from these lines. For now they're read
  from here.

## 7. Financials

Money is carried on the room-night, on both axes, in **minor units** (integer cents) with
an explicit currency. This is the finest grain at which a rate can genuinely differ, and
every aggregate is a sum over nights.

| Field | Axis | Meaning |
| --- | --- | --- |
| `buyPriceCents`, `buyCurrency` | acquisition | What we pay the supplier for that night |
| `sellPriceCents`, `sellCurrency` | sales | What the client pays us for that night |

Derived:

- **Margin per night** = `sellPrice − buyPrice` (only meaningful where both are set), in
  the selling currency. **Bought in one currency and sold in another** (2026-11-19 — the
  Women's World Cup is bought in reais and sold in dollars), the buying price is converted
  into the selling currency through the US dollar, **at the rate locked when the contract
  was signed** (the owner, 2026-11-19: "it needs to lock" — at signing, not at each
  payment). A contract in anything but dollars, once it has a signing date, keeps the
  European Central Bank's rate *for that date* (the business day before, at a weekend),
  shown on the contract as *Rate to US$ — locked at signing*; it is locked again only if
  the signing date or the currency is changed, and let go if the date is cleared. Each side
  uses its own contract: the hotel contract for the buying price, the client contract for
  the selling price. A night whose contract is not signed yet — or that has none — uses
  today's rate until it is, and the report says how many nights are locked and how many
  still on today's rate. When a rate cannot be fetched, those nights are left out of the
  margin and counted, never guessed; the lock is tried again the next time the contract or
  the report is opened. Payments do not lock their own rate.
- **Committed cost** = Σ `buyPrice` over `BOUGHT` nights.
- **Contracted revenue** = Σ `sellPrice` over `SOLD` nights.
- **Realised margin** = over nights that are both `BOUGHT` and `SOLD`.
- **Pipeline margin** = over nights not yet in both states, reported *separately* and
  never added to realised margin.
- **Cost at risk** = Σ estimated `buyPrice` over `SOLD`-not-`BOUGHT` nights, using the
  category's indicative price where no negotiated price exists. This is the number that
  makes short exposure concrete. *Since the indicative price is no longer entered
  (2026-10-06), a category scouted after that adds nothing here until its nights carry a
  buying price — not yet changed to use the event rate (§3.9); to decide.*
- **Idle cost** = Σ `buyPrice` over `BOUGHT` nights with no hard hold.

Aggregations must be available by event, property, category, client, party and date range.

**Out of scope for v1:** invoicing, FX conversion beyond a night's margin and the ≈ USD guide
(aggregates are reported per currency),
taxes and tourist levies, commission splits. Payment schedules and their tracking — once out
of scope here — are now §7.1.

### 7.1 Contracts, payments and cancellation deadlines

> **Built, in a first version.** Contracts with their payment and cancellation terms, the
> Finances section, and buying and selling under a contract. The signed PDF is uploaded
> into the site's file store or given as a link (§2.8, since 2026-11-23). Reading the
> terms out of the PDF automatically was considered and left for later. Nothing has been
> imported from monday.com's *Payables*, *Payments from Clients* or *Cancellation
> Deadlines* boards.

Every contract we sign — with a supplier or with a client — carries payment and
cancellation deadlines. **A contract is a record of its own**: who it is with (a hotel — or a
contractor, §3.11 — on a supplier contract; a client, and the sales request it came from, on a client contract), the
event, its name ("Group Sales Agreement"), the signed PDF (uploaded, or a link), when it
was signed, its account manager, notes, and **its total** — what the whole contract is worth,
with its currency (§4.5).

**One contract, several properties of one provider** (the team, 2026-12-15: "when we upload the
signed contract, it would be nice to choose which properties under the same provider we want to
include, then payment and cancellation actually can be shared between the chosen properties.
However, obviously each property has its own row on the inventory sheet"). A supplier contract
with a hotel or apartment can **also cover** that property's provider's other properties: when
it is added, ticks under the property list the provider's others on the event, and on the
contract's page **Covers** lists them all with *Change*. A property can only be covered when it
has the same provider, so a property with none covers only itself. The contract stays one: one
total, one set of payments and one set of cancellation deadlines, shared between them. Each
property keeps its own rows on the stock sheet; rooms at any of them can be bought under it (on
the stock sheet, or from the contract's *On the stock sheet*), and a property it stops covering
must have no rooms bought under it first. It shows on each covered property's Contracts tab,
puts each of them in **Contracted** on the properties board (§3.9), and its cancellation
deadlines count the rooms of them all (Finances › Cancellations). Claude can do the same
(*alsoPropertyIds* on registering or correcting a contract). Every change is in the contract's
history ("now also covers …", "no longer covers …").

**Rooms bought with no contract chosen still count** (the team, 2026-12-17: "We signed one agreement
for 2 properties and therefore they share cancellation terms"). Moxie's agreement covers two
buildings; the rooms at the first were bought under it, those at the second with none, so its
cancellation share and its agreement check counted only the first. Now a supplier contract counts,
with its own rooms, the rooms bought with no contract at every property **only it covers** at that
event — so one agreement's cancellation terms apply to all its properties' rooms. Where two supplier
contracts cover the same property, which one such rooms are under cannot be told and they are not
counted. On the stock sheet, **a hotel with one supplier contract has it chosen for you** in the
side panel ("Chosen for you — the only supplier contract for this hotel"), so the rooms bought
there are tied to it; *None* can still be picked. Properties whose terms differ have their own
contract.

**Where the invoice goes** (the owner, 2026-11-24: "sometimes they have specific instructions like
send to this email address or upload to this system, we need to remember this. It needs to be on
the reminder and on the payment sheet"). Each contract has **invoice and payment instructions** —
on a client contract *Where the invoice goes* ("Email invoices to ap@client.com, quoting PO
4500123", "Upload to their Coupa portal, link…"), on a supplier contract *How to pay them*. They
are added and changed at the top of the contract's *Payment terms* (*+ Where the invoice goes*,
*Change*), or under *Edit*; links in them open. They show, as a yellow 📌 note, **under every
payment of that contract on the Payments sheet**, and as a 📌 line **in every payment reminder**
and in the Friday overdue email (§7.1 reminders). A new contract with the same client (or hotel,
or contractor) starts with the instructions of their latest contract that has any, so they are
remembered. **A client's say first** (2026-12-04): the contract made when a client signs an offer
(§4.11) starts from *where to send invoices* in the request's contracting details, else the
client's; a client contract added by hand with no earlier instructions starts from the client's. Claude's connector reads and sets them with the contract (§2.10).

**Taxes on top** (the owner, 2026-11-11): where the hotel's agreement adds taxes to the rooms,
the contract keeps the **total as the rooms** and the **taxes** beside it, and shows *Rooms*,
*Taxes* and *Total payable*; the contracts lists show the total payable. **Payment shares are
shares of the rooms**, and a payment can also take **all of the taxes** — 30% + tax 100% is
$152,441.10 + $80,822.85 at Hotel Carmel. A contract made from a quotation brings its taxes
and its *+ all taxes* payments with it; on any contract they are set under *Edit*.

**Payment terms** are the payments the contract schedules, each with a description ("1st
deposit"), a due date, and **its share of the contract's total** — 20% of US$ 198,450 is
US$ 39,690. The amount is worked out from the total every time it is read, never stored, so
changing the total changes every share with it (§2 conventions). Where a payment is not a
plain share — a tax charged on top, say — it can be a set amount instead. Each payment
moves through a status: for a supplier *To be paid → Invoice requested → Invoice received →
Paid*, for a client *To be paid → Invoice issued → Paid*, and *Refund* on either; marking it
paid records the date. It can carry links to the invoice and the proof of payment, and, on
a supplier payment, the beneficiary's name.

**The payments must add up to the total** (the team, 2026-12-16, after the Moxie contract:
its last payment is 30% plus a US$ 50,000 deposit covering the occupancy tax and a security
deposit, and was entered as the US$ 50,000 alone — "it would be better if there is another way
to keep the same total contract value with the total payment amount to avoid potential
mistakes"). The contract's page adds the payments up **in money** — shares of the total and set
amounts alike, the taxes a payment takes included — and sets them against the total with its
taxes: a green *✓ The payments add up to the contract's total*, or a red *The payments add up
to US$ 281,750.00, US$ 49,750.00 less than the contract's total of US$ 331,500.00* (or more).
**A contract whose payments do not add up is flagged** like one missing its terms — *This
contract is missing payments that add up to its total* — on its page, in the contracts lists,
in the count of incomplete contracts and in the President's Briefing. A cent a payment either way,
from rounding shares, is not a difference.
- **The agreement against the stock sheet** (the team, 2026-12-16: *"if we save wrong info on
  the inventory, automatically we will have wrong # of units/nights on the cancellation board"*).
  Under *Contract → Edit*, **What the agreement covers** takes the rooms or units and the
  room-nights as the signed agreement counts them — written once, optional. The contract page then
  compares them with what the stock sheet holds under the contract (bought with a supplier, sold
  with a client; parking spaces left out; each room or apartment one unit): a green *✓ The stock
  sheet matches the agreement*, or a red *The stock sheet does not match the agreement* listing
  each difference ("The agreement has 60 rooms or units; the stock sheet has 15 bought under
  it"). A difference flags the contract — *missing a stock sheet that matches the agreement* — in
  the same places as missing terms. Nothing is changed on its own: someone corrects the sheet, or
  the numbers if they were written wrong. **Signing an offer fills them in** from its lines: the
  room-nights, and per room type the most rooms on any one night. Left blank, nothing is checked.
  The stock sheet stays the one source of the board's numbers; the check is what makes a gap with
  the signed agreement visible. Claude's connector can set them too.
- **A deposit** — a security deposit, a deposit covering a tax — is paid **on top of the
  total**, not as part of it: its payment is ticked *A deposit, on top of the contract's total*,
  shows as *Deposit*, and is left out of the check; the line then says *Deposits on top of it:
  US$ 50,000.00, US$ 381,500.00 in all*. Claude's connector can add one too.
- **Adding or editing a payment** shows *Left to schedule: US$ 99,450.00 (30%)* — what the total
  still lacks once the other payments are counted — and **Fill it in** puts it in the payment, as
  a share when it is a whole share of a total without taxes, else as a set amount.

**Cancellation terms** are the contract's cut-offs, each with its date and kind —
*Attrition* (we may reduce the rooms or nights by an agreed share without paying for them)
and *Release* (we may hand rooms back, or an exclusivity lapses) on a supplier contract,
*Client cancellation* (the client may cancel, free or for a fee) on a client contract, and
*Other* — the share that may go, what it applies to in words ("63 room-nights"), the room
type, the fee ("30%"), and remarks. **A cut-off is a reminder**: nothing is released or
cancelled on its own (§2.4). Someone ticks it once it has been dealt with.

**Deadline reminders by email** (the owner, 2026-11-20: "on payment and cancellation
deadlines we need to get notified… send an email to the person who sets up the agreement.
But we should be able to change it"). The contract's **account manager** — whoever added
the contract, unless changed under *Edit* — is emailed **1 month (30 days) before, 1 week
before and on the day** of each payment's due date and each cancellation deadline, until the
payment is *Paid* (or *Refund*) or the deadline is ticked as dealt with. Both who and when
can be changed on each contract: *Account manager*, and under *Edit* → *Email reminders to
the account manager*, the three ticks plus any other days before ("14, 3"); unticking all
turns them off. The contract's details say *Reminders: Emailed 1 month and 1 week before,
and on the day* — or, in red, that nobody gets them while it has no account manager. Each
reminder goes once (into the bell, and by email at once, but not again in the morning
summary); a deadline added late gets only the nearest reminder reached (a payment due in
five days: one email now, then on the day); a date that changes is reminded about afresh.
They are written once a day at 06:00 UTC. **Every Friday at 8:00** in their own time, each
account manager also gets **one email of the payments overdue** on their contracts — not
paid, the due date gone — with the amount, how late and the status; nothing on a week with
none. *No email* on *My profile* stops both.

**Deleting a contract** (2026-11-05) is for one made by mistake or twice — as when a
quotation's *Accept and make the contract* made a second contract for a hotel whose signed
one was already typed in. *Delete this contract*, at the foot of its details, asks first,
and takes its payments and cancellation deadlines with it. It is **refused, saying why**,
while anything rests on it: rooms bought or sold under it (move them to another contract
on the stock sheet first), a client's signed offer it records, a sales request contracted
on it — only when it is that request's **last** contract: a contracted request with another
client contract keeps standing on that one, so a duplicate can go (the owner, 2026-11-18: FDFA's
contract typed in by hand, then made again from the signed offer) — or an addendum tied to it. A quotation that made it moves to the hotel's one other
contract for the event when there is exactly one — the contract it duplicated — so the
quotation does not offer to make the contract again; otherwise it is simply untied, still
accepted. The deletion is written to the contract's history and to the hotel's Log (or the
client's history).

**Incomplete contracts are flagged.** A contract missing its total, its payment terms, its
cancellation terms (unless it has been said, on purpose, that it has none) or its signed PDF
says so in red on its page, in the list of contracts, and where it is chosen. It can still be
used meanwhile — that was the decision (2026-10-01) — but it stays flagged until complete.
**The signed PDF is added where it is missing** (the owner, 2026-11-09: "it says it's missing
but there is no clear place to add it"): the red notice on the contract's page, and its
*Signed PDF* line, each have **📎 Upload file** for the PDF, or a box for a link — *Add the signed PDF*
(§2.8, *Documents on records*). The notice also says where the other missing
parts go.

**Buying and selling can name their contract — they do not wait for it.** *Buy* on the
stock sheet offers the supplier contract — one with that hotel, for that event — and
*Sell*, whether on the stock sheet or from a sales request (§4.11), the client contract:
that client's, for that event. Both are optional: rooms can be bought or sold before the
contract is registered, and tied to it afterwards. One that is chosen must be with that
hotel or client, for that event; anything else is refused. Where there is none yet,
*+ New contract* adds one on the spot with its name, total and PDF link, its terms to
follow. (Until 2026-10-02 the contract was required for Buy and Sell; the owner decided it
should not hold the team up. A sales request still needs its client contract to be marked
*Signed* — §4.11.) The nights then carry their contracts:
the panel's *Recorded now* shows them, the ledger records them (*"Supplier contract: — →
Group Sales Agreement"*), *Update supplier details* and *Update client details* can attach
nights to one after the fact, and undo puts them back. Abandoning the supplier negotiation
unties nights from their supplier contract; releasing a client's hold unties them from the
client's; a cancelled sale stays on its contract, as it stays with its client. Blocking and
requesting need no contract — nothing has been signed yet. A sales request shows its client
contracts and adds one already filled in with the client, the event and the request's value
as its total.

**Contracts live with their event — shown with the hotel or the client.** Every contract —
supplier and client side alike — is for one event, always, and its page sits under that
event. **The event's Contracts tab is hidden for now** (the owner's decision, 2026-10-02; it
is kept, to be worked on later, and its page still exists). Meanwhile:

- **A hotel's contracts are on the property's page**, on its *Contracts* tab next to
  *Quotations*: one list per event the hotel is on, each with its total, whether its terms
  are complete, its PDF, and *+ New contract* for that event. Accepting a quotation adds one
  there too (§3.10).
- **A client's contracts are on their sales request** (§4.11), as before.
- A contract's page goes back to the hotel's page, or to the sales request, or else to the
  event. A contract added on the stock sheet while buying or selling belongs to its event
  in the same way.

**The Finances section** — *Finances* in the menu, a panel like *Events* and *Sales* — is
the view **across every event**, for whoever pays and chases invoices without opening each
event in turn. **A red count beside *Finances* in the menu** (the team, 2026-12-15: "like the
update notification, we could show the number in red next to the finance") gives the payments
needing attention — not paid, and due within a week or already overdue, to suppliers and from
clients — the same number the panel spells out under *Payments*; it is gone once each is paid or
its date moved. **The same payments are in their morning email** (§2.9). **Both are shown only to
Ami, Brandon, Megan and Volki** (the owner, 2026-12-15) — a tick on each person's account, set for
those four; everyone else sees *Finances* without a count:

- **Payments**, *To suppliers* and *From clients*: every open payment from every contract,
  soonest first, with what it is for, its share and amount, its status (changed right in
  the list), and its documents. Overdue ones are red and those due within 7 days amber, and
  a line above sums each per currency. Paid ones are under *Paid*.
- **Both boards filter by name** (the team, 2026-12-17: "Can we have a filter here for
  provider/property name?"), besides by event: a list of the properties, providers and clients
  on the board, each shown once.
- **Cancellations**: *With suppliers* (green, like our stock on the stock sheet — what we may
  give back) and *With clients* (purple, like sold — what clients may give back to us), **both on
  the one page**, soonest first, ticked off as they are dealt with; it opens on **All**, dealt
  with included, and can be narrowed to *Still open* or *Dealt with* (the team, 2026-12-15). Each
  side's band sums its open cut-offs: how many, how many passed or within 30 days, the next
  date, and the room-nights and units that could go. Each row has a coloured edge (red passed,
  amber within 30 days) and **Can be cancelled** in numbers: the cut-off's share of what its
  contract holds today — bought, with a supplier; sold, with a client — in room-nights and in
  units, each rounded down ("10% → 63 room-nights · 3 of 30 units, of 630 bought"). A cut-off
  naming a room type counts only that type, or every type if the name matches none (it says
  so). Rooms bought or sold before contracts were tied to rooms are counted from the hotel's
  bought rooms at that event, or the deal's sold rooms, and marked *not tied to the contract*.
  A cut-off with no share or number shows *No share set*. The numbers guide; the contract's own
  words, under Remarks, decide.
- **What a cut-off counts** (the team, 2026-12-16: *"What if we can't cancel individual nights but
  the whole unit?"*). Each cut-off says **what can be cancelled**: *whole rooms or units, for their
  whole stay* — the board then shows only units ("0 of 15 units · whole units, for their whole
  stay") — or *room-nights*, shown alone; left unsaid, both are shown as before. A cut-off can also
  carry **the agreement's own number** ("3 rooms may go"), in what it counts: the board then shows
  that number *as the agreement says*, with what the stock sheet holds beside it, instead of
  working out a share — for an agreement whose share is of something the sheet does not count
  (Moxie's 5% of its bedrooms, against 15 apartments on the sheet). **Applies to** stays a note in
  the agreement's own words and is not counted.
- **A supplier contract covering several of a provider's properties** is named on the board by
  all of them — "2714 Portland St + 2909 Orchard Avenue" — not only the one it was made from.
Each row names its event and opens the contract. The panel says how many payments are due
within a week or overdue, how many cut-offs fall within 30 days, and how many contracts are
missing terms — each found on its hotel's page or its sales request. Every change to a contract, its
payments and its deadlines is in the contract's history.

---


#### A hotel's contract and its nights on the stock sheet (2026-11-27)

The owner: "Megan loaded the provider's contract, so the rooms are contracted — yet inventory
still shows them as not contracted. The system needs to match a contract to the room nights and
make the updates." A contract added by hand or through Claude was not tied to any night; only an
accepted quotation bought its rooms (§3.10). Now a **hotel's contract page** opens with **On the
stock sheet**:

- How many of the hotel's nights on the event are **bought under this contract**, and how many
  of its booked nights — held or sold to a client, or in progress with the hotel — are **not
  bought yet**, room by room, as periods with the client ("3 Jul – 30 Aug · 58 nights · sold to
  Paramount"). Highlighted in amber while none are bought under it; a green line once every
  booked night is.
- **The rooms the contract names are picked out**: a room whose name or building number is
  written in the contract's name or notes ("Apartments 202, 203, 204 and 205") is marked *named
  in the contract* and ticked to start with (every booked room, when the contract names none).
- **When the rooms don't match** — booked rooms the contract does not name, and rooms it names
  that are empty — it says so and offers **Move to …** for each, which moves the booking as on
  the stock sheet (§4.8): for Ocean Luxury Lofts, 201's booking to 205.
- **Mark … bought under this contract** buys the ticked rooms for the dates shown (from the
  first booked night to the last check-out, changeable), at a buy price per night — suggested as
  the contract's total over the nights of the rooms it names when that divides evenly ($73,080 ÷
  232 = $315), or left empty — through the stock sheet's own rules and history (§4.8).
- When Claude records a hotel's contract and the hotel has booked nights not bought yet, it says
  so and points to this card.

Nothing is bought without a person pressing the button: the contract's words are read to make a
suggestion, never to change the stock sheet on their own.

#### Checking a contract against its signed PDF (2026-12-16)

A contract made from an offer copies the offer's payments and cancellation lines (§4.11), but
the agreement is sometimes corrected by hand before it is signed. On 15 Dec 2026 the Paramount
agreement was signed with a cut-off of 19 Dec 2026, a 10% reduction and a 15% handling fee
after that date, while the offer, and so the contract, said 10 Dec, no share and nothing after.
The owner asked for the system to read the signed PDF.

- **Where**: at the top of every contract whose signed PDF is uploaded to the site,
  *Check against the signed PDF* with **Read the signed PDF**. Right after *✓ Client signed*
  (or *Add the signed agreement* after a trust guarantee) with an uploaded PDF, it runs by
  itself under the offer. A pasted link (Drive, Dropbox) cannot be read: the card says to
  upload the PDF.
- **What is read**: Claude (Anthropic's Opus model) reads the PDF and returns each payment (on
  signature or its date, its share or amount, its clause) and each cancellation rule (a share
  that may be reduced free until a date, a fee from a date, its condition, its clause), and
  whether no cancellation is permitted at all. A date written in the document counts, including
  one in brackets after a relative term (*180 days prior to arrival (19 December 2026)*). A date
  it had to work out, or could not, is listed under *Not sure of*. It never invents a term.
- **What is shown**: every difference from what the contract holds, in plain sentences
  (*Cancellation 1 (clause 7.1): cut-off 19 Dec 2026 in the PDF, 10 Dec 2026 on the contract*),
  and the PDF's terms beside them. When nothing differs, a green line says the PDF matches.
- **What can be done**: **Use the PDF's cancellation terms** replaces all the contract's
  cancellation lines with the PDF's (a rule without a date goes in the contract's notes, as
  when a contract is made from an offer). **Use the PDF's payment terms** replaces the payments,
  only while none is invoiced, has an invoice or is paid; otherwise payments are changed one by
  one as before. *Keep the contract as it is* closes the card. Nothing changes without one of
  these clicks, and each is recorded in the contract's history.
- **The AI key**: reading needs the site's Anthropic key (ANTHROPIC_API_KEY), which Till sets on
  Vercel. Without it, the card says so and asks for the terms to be checked by hand.
- **Not read**: the rates and rooms. A total the PDF states differently is listed as a
  difference, but it is not changed from here.

### 7.2 Client invoices made in AbaNinja

> **Built (2026-12-14); first invoices tested on We Lodge AG's account.** The US entity's
> QuickBooks, which pays the suppliers, comes later.

**Who invoices whom** (the owner, 2026-12-14). We Lodge AG in Switzerland invoices every client,
in **AbaNinja**, and the clients pay into Switzerland; the US entity pays the suppliers, in
QuickBooks. OS makes the client invoices in AbaNinja itself — the team no longer types them.

**The event's codes.** Each event carries an **invoice code** — what our invoices call it, *SOL28*
— and its **AbaNinja product code** — the product its invoices are booked on, *D0008* for LA28 —
set under *Edit* on the event's details. The product code is how the accountant links the invoice
on their side (the owner: "it's very important that we use the correct thing"), so **no invoice is
made for an event without both**, and AbaNinja must have that product, at 0% VAT, or the invoice is
refused. LA28 was set to SOL28 / D0008 when this was built, the FIFA Women's World Cup to WWC / D0009 (the owner, 2026-12-14).

**The client's AbaNinja customer.** A client is linked **once** to their customer in AbaNinja (the
BBC is A0207), chosen from AbaNinja's own list the first time one of their payments is invoiced —
so no duplicate customer is ever made. *Change* picks another.

**Create invoice.** Each payment of a **client** contract has **Create invoice** in its *Invoice*
column. It opens a popup with the invoice worded as the team writes it (invoices R0234–R0250):

- **Product** — the event's AbaNinja product, one piece, at the payment's amount; **VAT 0%**.
- **Description** — the event's code; *Accommodation in* the event's city; each property with its
  rooms (*26 x Queen Room*); *Accommodation cost as per attached list* and the contract's total;
  the *Settlement Date*; which instalment and its share (*1st Installment: 20% Payment =
  $85,928.00*); *VAT rate of 0% included in total amount*. The rooms are the contract's offer
  lines, or — a contract entered by hand — the nights sold under it. **An event in several
  cities** (the Women's World Cup, whose city is *Many*) names the hotels' city instead and heads
  the invoice as R0254 was: *WWC - Rio de Janeiro Accommodation (1st Inst)* (the owner, 2026-12-14). Everything can be changed
  in the popup before the invoice is made.
- **Reference** — the client's PO, where their invoice instructions quote one (§7.1).
- **Invoice date** — today, changeable. **Due date** (the owner, 2026-12-14): a payment due **on
  signature** (or already due) is due **seven days** after the invoice; **every other payment on
  its own due date**. Changeable.

*Create invoice in AbaNinja* makes it there: AbaNinja gives it **the next invoice number** and its
bank details and payment reference, as for an invoice typed by hand. It cannot be undone from OS — a
mistaken invoice is cancelled in AbaNinja. A payment can be invoiced once; a second click is refused.

**The PDF** (the owner: "the PDF visible in OS that we can then send to our client"). AbaNinja's
invoice comes back with **the schedule joined behind it**, as one PDF — the schedule as the team
made it by hand: *<client> - Schedule 2.1 - <hotel>*, a row per room type and dates (rooms, check-in,
check-out, nights, rate, subtotal) with the offer's inclusions as notes, the totals, and the payment
plan with its grand total, in our green and purple. It is kept in the site's file store, named as on
the shared drive — *R0234_BBC_$85,928.00_261013.pdf* (number, client, amount, due date) — and
shows on the payment as **R0234 · PDF**. The payment moves to **Invoice issued**. Sending it to the
client stays as today, by email or their portal (§7.1, *Where the invoice goes*). If the PDF cannot be
fetched, the invoice is still made and recorded, and *Get the PDF* fetches it again.

**Testing** (the owner, 2026-12-14). AbaNinja has no test mode and every invoice takes a real
number, so staging and this computer are pointed at a **separate test company** in AbaNinja; only
the live site is pointed at We Lodge AG. The connection is two settings on the host — the API token
and the company's account — never kept in the code. **A safeguard**: a test site, or a computer,
still pointed at We Lodge AG's real AbaNinja shows the invoice but refuses to make it, saying so in
the popup — only the live site makes real invoices.

**Not yet:** a payment marked *Paid* when the client pays in AbaNinja; a refund as a credit note;
the additionals (§6.14) invoiced at the end; QuickBooks for the supplier side.

## 8. Non-goals for v1

- Channel-manager or GDS integration; all supplier communication stays human.
- Guest-facing anything — no booking engine, no confirmations to guests.
- Automatic release of stock on expiry (§2.4).
- Selling sub-units of an apartment (§3.3).
- Yield management, dynamic pricing or demand forecasting.
- Multi-currency consolidation.
- A live connection to Google My Maps. Google does not offer one; the map is imported once
  and then kept here (§3.1).
- Client accounts. Clients see what we send them through a link (§5.5); they do not sign in.

---

## 9. Open questions

1. **Release deadlines on bought stock.** Do supplier agreements carry a cancellation
   window where bought nights can still be handed back? If so `RELEASED` needs its own
   deadline clock alongside options and blocks.
2. **Slot stability across suppliers.** If a client's rooms move from Aloft to Courtyard,
   does the sale follow the client (re-point the hold to new slots) or is it cancelled and
   re-sold? This determines whether a hold is an object in its own right or purely a
   property of nights.
   *Still open, and now blocking: a hold is currently a property of nights, which is why
   split/merge is not a single operation (§4.8).*
3. **Contracted vs indicative price.** Should a negotiated rate live on the category
   (a rate card per event) with the night-level price as an override, rather than being
   entered per night? *Half answered: the rate card now exists — each room category's
   buying rate per event, on the Properties tab (§3.9). But the nights do not use it yet:
   the stock sheet's buy price is still entered per night, and the financials (§7) read
   only that. Open: should a night with no buy price of its own take its category's buying
   rate? Partly answered 2026-11-17: marking a room type Contracted prices its bought nights
   from the quotation on record (§3.9, *Rates from the quotation*).*
4. **Roles and permissions.** Is the "We Lodge Rep" an accountability label only, or does
   it gate who may sell/buy/release?
5. **Overbooking policy.** Do we ever deliberately sell more than we hold at a category
   level, and if so should the system allow a configured tolerance rather than flagging
   every night?
6. **Apartment slot numbering.** Do apartment units carry a real unit identifier from the
   operator, or is our internal slot number sufficient?
7. **Availability semantics (§5.3).** Should blocks reduce availability by default? And is
   whole-period, all-or-nothing availability still right, or should partial availability be
   offerable when a client's own stay is shorter than the event window?
   *Still open. Both figures are reported side by side in the meantime, so the answer can be
   read off real data rather than guessed at.*
8. **Indefinite blocks (§4.2).** Are there clients whose blocks genuinely have no deadline,
   and if so what is the review cadence that replaces an expiry date?
9. **Event period per property.** The legacy Supplier sheet sets a start/end per
    `(property, category)`. Is that a commercial fact (the window the hotel will contract
    for) or just a reporting filter? If the former it belongs on the contract, not the view.
    *Still open. Availability currently derives the window from the inventory on record,
    which is the reporting reading (§5.3).*
10. **Indicative price auto-fetch.** Could the price range in §3.2/§3.3 be populated
    automatically from a source like Booking.com instead of typed by hand? Worth a
    feasibility check — no public API exists for this, so it would mean scraping or a
    paid data provider, neither of which is built.
11. **Update mentions and notifications (§2.6).** Should tagging a colleague with `@Name`
    actually notify them — an email, at minimum, since that is the only sending path
    already wired up (magic-link sign-in, §2.5) — or is the visual highlight the intended
    behaviour going forward? Left as a visual tag only until this is answered, since it is
    the smaller and fully reversible choice.
12. *Answered 2026-11-10 — everyone sees every email with a client; no "Only me" (§4.10).*
13. **Addenda (§4.11, 2026-10-30).** Two things to confirm. *Its contract*: a signed
    addendum is made a contract of its own, named *Addendum to …*, rather than changing the
    original contract's total, payments and cut-offs — is that how Finances should follow
    it? *Its wording*: there is no addendum template, so an addendum's document is the
    framework agreement with a warning, to edit or replace. Should there be one, and what
    does it say?

---

## 10. Glossary

| Term | Meaning |
| --- | --- |
| **Room-night** | One room slot on one calendar date. The atomic record. |
| **Room slot** | `property + category + slot number`. Our internal identity for a countable room. |
| **Category contract** | One room category's own supplier-contract status on one event's scouting list, independent of the property's and of every other category. |
| **Hard hold** | `BLOCKED` or `SOLD` — exclusive; at most one per room-night. |
| **Soft request** | `REQUESTED` — non-exclusive; many clients may request the same night. |
| **Short** | Sold (or blocked) without being bought. |
| **Long / idle stock** | Bought with no hard hold against it. |
| **Exposure** | Any night where the sales position is stronger than the acquisition position. |
| **Flexibility window** | A party's pre-authorised `earliestArrival` → `latestDeparture` range. |
| **Position grid** | The `(acquisition, sales)` matrix that yields icon and severity. |
| **Update** | A permanent, append-only post on a property or client's history — a meeting note, a call summary, feedback. Can mention a colleague, as a visual highlight only. |
| **Undo** | Restores a ledger entry's room-nights to their exact prior fields, or deletes them if the entry created them. Refused once anything later has touched the same nights. |
| **Audit trail** | The general, read-only history (§4.9) of everything that isn't a room-night — statuses, and property/client/event edits. |
| **Place of interest** | Somewhere guests need to get to for one event: a venue (such as the stadium or the IBC), train station, airport, or other. |
| **Client map link** | A private web page showing one client a chosen shortlist, with availability and travel times. |
| **Addendum** | More rooms, or a change, under an agreement a client already has with us. A sales request that names the contract it adds to; once signed, a contract of its own (§4.11). |
| **Waiting on** | What an open sales request is waiting for — *Contract sent*, *Waiting for approval*, *Pending* — marked beside its stage, never moving it (§4.11). |

---

## 11. Appendix — inherited business logic (`duvet` Apps Script)

Rules that exist only in the legacy add-on's code, recorded so they are inherited
deliberately rather than lost or re-discovered. Source: `~/duvet` (`src/inventory/*`,
`src/reminders/*`, `src/tests/*`).

### 11.1 What the add-on actually does

Three sheets in, two sheets out. `Inventory` (`Supplier, Room Category, Room Number,
Check-in, Check-out, Status, Option expires, We Lodge Rep`) and `Sales` (same plus
`Reservation expires, Client`) are read as stay rows and **exploded into a room-night
matrix**; that matrix is written back as the `Stock` sheet — one row per slot, one column
per night, coloured and captioned — and an availability figure is written back into the
`Supplier` sheet. A master spreadsheet holds a `URLs` tab listing one workbook per event,
which the scheduled reminder job iterates.

**This confirms both foundational decisions (§2).** The night grain and the two-axis model
are not new: they are what the add-on computes internally at every run. What it lacks is
the ability to *store* them — the sheets remain range-shaped, so the explosion is redone
from scratch each time and cannot be edited at the grain the business actually operates at.

### 11.2 Validation rules to carry over

Enforced today on stay rows, per `roomId`, per axis:

| Rule | Legacy behaviour |
| --- | --- |
| At least one night | `checkIn >= checkOut` is invalid — a zero-night row is rejected |
| Option needs a deadline | Status `option` without `Option expires` is invalid |
| No overlaps | Two non-cancelled rows on the same slot and axis may not overlap |
| Fail loud | Any invalid row aborts the entire run; offending rows are highlighted red |
| Header contract | Column headers are checked by name and position before anything is read |

Two notes. First, the overlap check has a **known gap**: it detects an overlapping row that
starts or ends inside another, but not one that fully *contains* another, so a wholly
enclosing duplicate slips through. Second, and more importantly, **storing room-nights
makes overlap structurally impossible** — uniqueness on `(slot, date)` replaces the check
entirely, along with its bug. Zero-night and missing-deadline validation still apply, at
input time.

The "fail the whole run" behaviour should *not* be carried over verbatim. Refuse the
invalid operation, not the entire dataset; the equivalent of red-highlighting is a per-night
explanation attached to the rejected bulk operation (§4.8).

### 11.3 Cancellation is an overlay, not a state

The single least obvious rule in the codebase. A row with status `cancelled` **subtracts**
from any overlapping non-cancelled row for exactly the nights it covers:

```
bought      31-Dec → 05-Jan
cancelled   31-Dec → 01-Jan
cancelled   04-Jan → 05-Jan
⇒ held on 01, 02, 03 Jan only
```

It is a workaround for range-shaped storage: it punches holes in a stay without splitting
the row, and preserves the fact that something *was* held. On a night grain the subtraction
disappears — you simply set those nights — but the intent must survive: **releasing or
cancelling must never erase history.** That is what `RELEASED` / `CANCELLED` plus the ledger
(§4.7) are for. Cancelled rows are also exempt from validation today, and the ledger makes
that exemption unnecessary.

### 11.4 Rendering rules embedded in the stock sheet

The cell text is richer than the printed legend and encodes real judgement:

| Position | Legacy cell |
| --- | --- |
| bought + sold | `✅ {client}` |
| bought + blocked | `⚠️ Blocked by {client} until {date}. We have it on stock` |
| bought + requested | `🙋 Requested by {client}. We have it on stock` |
| bought only | `🏠 Stock` (green) |
| option + sold | `🚀 Acquire for {client}. We have option until {date}` (yellow) |
| option + blocked/requested | `⚠️`/`🙋` + `We have option until {date}` |
| option only | `🕙 Option until {date}` |
| in progress + sold | `🚀 Acquire for {client}. We are in progress` (yellow) |
| in progress only | `⚙️ In progress` |
| nothing + sold | `🚀 Acquire for {client} urgently.` (red) |
| nothing + blocked | `⚠️ Blocked by {client} until {date}.` (yellow) |

The new stock sheet draws blocks rather than a mark per cell (§5.4); the sentences above
live on in its hover summary, and the colours in its "needs attention" marks.

The pattern: **the cell states the action and the deadline, not just the state.** Red is
reserved for sold-with-nothing-secured; yellow for sold-against-an-option or
blocked-against-nothing. That is the severity scale of §4.4, and it should be computed from
one table rather than re-derived per surface.

### 11.5 Odds and ends

- **Dates** are parsed and stored as UTC midnight from a `1-Jan-24` string. Calendar dates
  with no time component is the right model (§2.1); the string format is a spreadsheet
  artefact and should not survive.
- **Room-nights per row** = `checkOut − checkIn` in whole days, confirming the closed-open
  night convention.
- **The matrix spans** the earliest check-in to the latest check-out across *all* rows —
  the stock view has no fixed calendar of its own.
- **Naming drift.** Reminder bodies still say "Khaya rep"; test fixtures use
  `till@khaya.global` and a two-part `roomId`. Cosmetic, but a reminder that a
  string-keyed identity drifts. The new system should use real foreign keys, not
  `supplier::category::number` strings.
- **Operations sheet columns** worth mining when Phase 3 is specified: `Status`, `#`,
  `# per property`, `Property`, `Client`, `Unit Type`, `Actual unit number`, `Check In`,
  `Check out`, `Total RN`, `Check In` (confirmed).

---

## 12. Implementation status

What is actually built, as of the last commit that touched this file. **This table is part
of the contract**: anything marked *Built* can be relied on; anything else is a description
of intent, not of software. Keep it accurate in the same commit as the code.

| Section | Status | Notes |
| --- | --- | --- |
| §2.5 Google Workspace sign-in | **Built** | Live. A `@welodge.net` account, or an address on the approved list; first sign-in creates the user |
| §2.5 Roles and permissions | **Not built** | Every signed-in user has full access to everything — see §9, open question 5 |
| §2.5 Sign-in screen only for visitors | **Built** | Signed out, every address — the front page included — goes to the sign-in screen, which says nothing about what the system does |
| §2.5 Magic-link sign-in by email | **Built** | Switched on; answers only @welodge.net addresses and the approved list |
| §2.5 People from outside We Lodge, let in one by one | **Built** | Live 2026-12-03. Team page list; any other address is refused before a link is sent; taking someone off signs them out and stops their Claude connection; "Welcome to We Lodge OS" email when added, and *Send welcome again*; *Copy sign-in link*, one-time for 24 hours, to send by text. From 2026-12-08 the card is *Add people* and takes @welodge.net addresses too, for their welcome email |
| §2.5 Deployed and reachable | **Built** | https://os.welodge.net, on Vercel with a Neon PostgreSQL database. `master` deploys automatically. `welodge-os.vercel.app` redirects there |
| §2.5 Staging | **Built** | https://staging.welodge.net, from the `staging` branch, on a branch of the live database that is reset to the live data every night at midnight UTC |
| §2.6 Updates (was Feedback, 2026-10-01 → 10-06) | **Built** | Feed per property and per client, with `@Name` mentions rendered as a highlight. The author can edit their own post, which then shows when it was edited; earlier wordings are kept but not shown. Each update one line, opened with *Read more*; ten at first, then *Show 10 older*. No deleting. No notification is sent — see §9; on a sales request too, shown on its client's feed (2026-11-10) |
| §3.11 Contractors | **Built** (2026-11-19) | A Contractors tab per event — each contractor belongs to one event (no menu item since the same day); each with what it does, contacts, contracting details, properties it serves among the event's (shown on the property too), supplier contracts and payments, tasks and updates (board's Other providers tab); laid out like a provider's page with meeting notes, updates and its emails from connected Gmail first, details on the right edited in a popup (2026-12-14); quotes (accepted → its contract) and files and links (2026-11-26); Claude can add and fill in contractors, their quotes and links (2026-11-26) |
| §3.13 Reports | **Built** (2026-12-07) | A Reports tab per event: feedback reports from exploring an area, and the event's site visit reports, meeting feedback, call summaries and site inspection feedback shown with them (filter buttons) — title, day, area, who went, the report, files uploaded and links; listed in the order they were put on OS, the last one first (not by the day they are about, 2026-12-08), with a search, read in a popup, added and edited in a popup, in the event's Log; posted and corrected through Claude too, a link opening the report (`?report=`) |
| §3.14 Documents on a property | **Built** (2026-12-10) | A Documents tab on each property: upload files (up to 100 MB each) or paste links, filed as Our proposals / Their proposals & offers / Property information / Other, with an optional event and note; edit or remove (removing deletes the uploaded file). Claude does not read them yet |
| §3.15 Partners | **Built** (2026-12-17) | A Partners tab per event: the city, tourism, permit and other offices we work with — kind, what they are to us, people; what we are working on with each and where it stands; notes and meetings, emails, tasks and history on its page; in the task form and on the Updates board; added and kept up through Claude |
| §3.12 Site visit reports | **Built** (2026-11-26) | One visit to one or several properties: verdict per place, at a glance, room by room, issues and needs with video times, videos; a Site visits tab on each property and the provider, full-size report in Alex's layout, printable; verdict badge on the properties board; written on the site or posted by Claude. In-OS Claude writer waits on the AI key |
| §2.6 Updates board | **Built** (2026-11-17) | Menu item with a red count; tabs Client · Accommodation · Other providers · For the team; one update shown on the board and on each page it is about, as links; several at once; hotel-chain updates (also on its properties, *via*); other providers by name; filters from existing records and text search, kept; *New* since last looked; *Notify* (emailed); Google Drive link as the file. File uploads **not built** |
| §2.6 Update kinds and templates | **Built** | Note, Meeting feedback, Call summary, Site inspection feedback (properties only); date it took place; template headings drafted — to be replaced by the monday.com ones. Emails from contacts in the feed not built (needs the Gmail link) |
| §2.7 Team profile | **Built** | Name, job title, any number of phone numbers each marked Mobile, WhatsApp or both; the sign-in email shown, not editable. Each person edits only their own |
| §2.7 Team directory | **Built** | Everyone who has signed in, with their contact details and a *Message* button |
| §2.7 Presence | **Built** | Automatic Active/Away from activity; Do not disturb and Set as away chosen by hand, each until changed. Refreshes every half minute or so |
| §2.7 Status in your own words | **Built** | Emoji and up to 64 characters, six ready-made ones, and a choice of when it stops showing — including a custom date and time, or never |
| §2.7 Chat | **Built** | Private conversations and named groups, text only, with unread counts. Checks for new messages every few seconds rather than instantly. The sender can edit a message, which then shows *Edited*; earlier wordings are kept but not shown. No deleting |
| §2.7 Reactions, replies, emoji | **Built** | Quick reactions (your three most used), the full emoji picker with search and skin tones, the team's own emoji (added by anyone, kept in the database, not yet removable), quote replies that jump to the original, emoji in the text |
| §2.7 GIFs | **Built, needs a key** | GIPHY search and trending, sent as a link, PG-13. Needs `GIPHY_API_KEY` on the live site (`docs/todos.md`) |
| §2.7 File sharing in chat | **Not built** | Needs file storage switched on first (e.g. Vercel Blob) |
| §2.7 Team tags | **Built** (2026-11-19) | On the Team page; @LA in an update, reply, task or comment tells every member as a mention (bell and email); made and changed by anyone |
| §2.7 Calling | **Not built** | Deliberately left for a later iteration |
| §2.7 Chat notifications | **Partly built** | A chime and the unread count while the system is open, switchable per browser and silenced by Do not disturb. No email or push |
| §2.8 Tasks | **Built** | Files uploaded onto a task, kept in the private file store (2026-11-18). One board for everyone, Kanban (drag between Backlog, To do, In progress, Done) and List; filters incl. *My tasks*; task page with comments and Log, opened as a popup on the board; *+ Add task* in each column and the list, opening the form in a popup; types named as needed; links to event, property, client and sales request; *My work* on My profile. Type workflows, notifications and tasks on the linked pages not built |
| Drive folders per property | **Removed** (2026-11-23) | Built on 2026-11-20 to make each property's folder on the shared drive, but never switched on; the owner: "not needed anymore". Files are kept in the site's own file store instead (§2.8) |
| §2.8 Private task board | **Built** (2026-11-23) | Each person's own private board beside the team board; private tasks seen only by their maker (lists, task, comments, files, history, sales request and contractor counts), no assignees but the maker and no notifications to others; *Private* tick on the new-task form; *Move to the team board*, one way |
| §4.8 Blocking task to the supplier | **Built** (2026-11-23; widened 2026-12-17) | Blocking rooms for a client — on the stock sheet, from a sales request, by an offer or by Claude — makes a Blocking task per hotel (rooms, nights, client's deadline) for the hotel's account manager on the event, else the acquisition rep, else the hotel's contact-task owner, else the accommodation managers; more rooms for the same client add a comment. Not on extending a block; blocks made before this have no task |
| §2.8 Documents on records uploaded | **Built on staging** (2026-11-23) | Quotation, signed contract (everywhere it is asked for), payment invoice and proof, and an update's file can be uploaded to the file store (Vercel Blob) or given as a link; the field shows the file's name. Not yet: Claude uploading a file; removing a file from a record leaves it in the store |
| §2.9 Notifications | **Built, email needs Resend** | Bell with unread count and latest thirty; told on being given a task, @mentioned, a comment, a status change, due tomorrow, overdue; email at once / daily summary (default) / none, chosen on My profile; morning run at 06:00 UTC (Vercel cron). Email goes to the server log until `RESEND_API_KEY` is set (Till); off the live site only brandon@, ami@, till@, volki@welodge.net and britz.brandon@gmail.com are emailed, marked [Test] |
| §2.10 Claude connector | **Built** (2026-11-10) | MCP server at /api/mcp for claude.ai and the Claude app; OAuth 2.1 sign-in with PKCE and dynamic registration, an Allow page; 10 look-up and 9 everyday-change tools, each calling the site's own action as the person, history marked "via Claude"; no deleting, rooms, offers or contracts; My profile → Claude with Disconnect. Connected and working from claude.ai (the owner, 2026-11-10) |
| §2.11 The guide | **Built** (2026-11-10) | Guide in the team menu: /guide lists the guides, the Sales guide at /guide/sales: twelve sections with steps, notes and screenshots of demo data, Your first day checklist, the journey of a request, I'm stuck answers, search across all of it; linked from Sales requests (How this works) |
| §4.11 First come, first served | **Built** (2026-12-18; replaces blocking on agreement sent, 2026-11-20) | Making an offer requests its rooms, not exclusive — the same rooms offered to many clients; *Mark as sent* blocks nothing; the first to sign gets them, a later signer gets other free rooms of the type or is refused saying which; *Block the rooms now* still reserves them; the client's link says *valid until …* and *not reserved — subject to availability, first come, first served* (or *reserved for you until …* when blocked); editing, extending, withdrawing and signing work on requested or blocked rooms |
| §4.11 Agreement as a Word draft | **Built** (2026-11-20) | *Download Word* on the client's agreement and on our agreement with a hotel: the same text as the page, as a .docx for redlines — numbering, highlighted gaps, contents, signature blocks, wide schedules landscape ; *Upload their redlines* reads the returned Word file — tracked or untracked changes and comments — and takes the ticked changes into the wording |
| §2.10 Claude: from a PDF | **Built** (2026-11-20) | 13 more connector tools: search, add a property (room types, contacts) and put it on an event, add a room type (rename, merge or remove an unused one since 2026-12-18); list and record a hotel's quotation; list, read, register and fill in contracts with payments and cancellation deadlines. Claude confirms what it will add before writing; never buys/sells rooms, offers, or deletes |
| §2.10 Claude: selling rooms | **Built** (2026-12-04, staging) | *request_rooms* (what a request holds, by room type and state) and *sell_rooms* (sell a request's blocked or requested rooms of a room type, or free rooms for a stay, under a client contract, at a rate or rates by period), through the site's own actions; with a signed client contract, register it then sell its rooms, after the person's yes. Still not: buying rooms, releasing blocks, cancelling sales, deleting |
| §2.11 Welcome to We Lodge OS | **Built** (2026-11-19) | /guide/welcome, first on the Guides page: what OS is, monday.com view only, the daily habit, how people are told, where things live, five house rules |
| §2.11 Accommodation team guide | **Built** (2026-12-01) | /guide/accommodation, on the Guides page, for the Los Angeles accommodation team's onboarding: where each part of the work goes (scouting, visits, photos, providers and updates, quotations), the properties board's groups, scouting step by step, site visit reports and their verdicts, the Media tab, quotations, connecting Claude with what to ask it and a prompt to copy, and handing over to the back office, who contract |
| §2.11 Operations guide | **Built** (2026-11-30) | /guide/operations, on the Guides page: seventeen sections from the Operations tab to room status on the stock sheet, the life of a stay, fifteen I'm stuck answers, search; contents down the side, Jump to on a phone, quick links; How this works on every Operations view opens its section. Not yet: screenshots |
| §2.11 Meeting feedback with Claude | **Built** (2026-12-14) | /guide/meeting-feedback, on the Guides page: where feedback is posted, connecting OS to Claude, six steps (Claude looks up, shows the feedback, posts only on a yes, offers tasks), a prompt to copy for the acquisition side and one for the sales side, the basics for every meeting, the acquisition side and the sales side heading by heading each with a whole example, and a checklist before posting (the owner's shared guideline, 2026-12-14); Claude's instructions and post_update name the four Meeting feedback headings |
| §2.11 Site visit reports with Claude | **Built** (2026-11-26) | /guide/site-visits, on the Guides page: where a report shows (property, provider, verdict badge on the board), connecting OS to Claude, a new chat per report and uploading the videos (how to film is left to the visitor, the owner 2026-11-26), six steps (Claude looks up, shows the report, posts only on a yes), a prompt to copy with a Copy button, the four verdicts, what a report holds, changing a report |
| §2.3 Event team | **Built** | Project lead and accommodation managers per event, in its settings; shown on its page. They receive each new sales request's Sourcing task and its notice |
| §3.1 Property | **Built** | Name, type, address, city, country, coordinates, stars, website, phone, notes, stated total |
| §3.1 More property types | **Built** (2026-11-11) | Motel, extended stay, student housing, hostel, bed & breakfast and other, beside hotel, apartment and aparthotel — for the LA28 move from monday.com (the owner). Each behaves as a hotel (rooms with beds, stars), an apartment (units with bedrooms, no stars: student housing) or both (extended stay, like an aparthotel). monday's furnished, luxury and complex apartments come in as Apartment, budget hotels as Hotel. Rating is stars only — monday's review scores (4.3/5) are not brought over (the owner) |
| §3.1 Types from the team | **Built** (2026-11-17) | Added *Furnished apartment*, *Unfurnished apartment*, *Guest house*, *Individual home* and *Resort / lodge* (the team) — renamed *Resort* on 2026-12-17, with its own *Resorts* layer on the map (§3.7). Guest houses and resorts behave as hotels; both apartments and individual homes as apartments (units with bedrooms and bathrooms). The apartments already on the system are not guessed: they show as **Apartment (to sort)** until someone sorts each into furnished or unfurnished (the owner asked Ami to, 2026-11-17); the type stays last in every list for that |
| §3.1 Address search on Google Maps | **Built** | On the property form (new and edit). *Places API (New)* switched on and allowed on `GOOGLE_MAPS_SERVER_KEY` (Till, 2026-10-05) — the same switch moved the sourcing task's search for properties not in the system, and its contact lookup, from OpenStreetMap to Google |
| §3.1 Scouting form in tabs | **Built** (2026-11-17) | The whole property form, grouped into tabs, as a pop-up over the event's Properties tab and as a page; save from any tab, the problem's tab opened and marked red, *Save and scout another*. Replaces the quick scouting screen (2026-10-03) |
| §3.1 Duplicate properties | **Built** | Compared by distinctive name words, street address and 150 m on the map, on the scouting form and the server; shown with why, to open or add instead; saving anyway needs *It is a different property* |
| §3.2 Hotel categories | **Built** | Name, room count, capacity, bed configuration, size, notes; the event rate per event read from the agreed rate or the quotations (§3.9) — the indicative price range is no longer entered (2026-10-06) |
| §3.3 Apartment units | **Built** | Bedrooms and bathrooms, halves allowed |
| §3.4 Amenities | **Built** | Controlled list; edited in `prisma/seed.ts`, not in the app. `pnpm run db:seed:amenities` loads the vocabulary alone, which is what a live database gets |
| §3.5 Scouting list | **Built** | Per-event entries, pursuit status, filters by status and type (the amenity filter removed 2026-10-11), grouped by stage; per-category contract status (`CategoryContract`), independent of the property's own status |
| §3.5 Organising committee | **Replaced** (2026-11-17) | Was a status of its own (2026-11-11); now *Ruled out* with the status *Official hotel* (§3.9 *Groups and statuses*) |
| §3.9 Rates from the quotation | **Built** (2026-11-17) | Marking a room type Contracted, or moving a property into Contracted, fills the empty buying rate (with includes, TOT, period) and prices the bought nights without a price, from the accepted quotation or the only one not declined; several and none accepted → asked, not guessed; nothing bought, nothing overwritten |
| §3.9 Groups and statuses | **Built** (2026-11-17) | Groups set by hand (Contracted, Shortlisted, Reached out, Prospect, Ruled out), moved by dragging or by ticking several and *Move to*; a contract keeps a property in Contracted; a status beneath for the detail — Contracted (from a supplier contract or contracted room type, 2026-12-15) and the contact and quote statuses worked out (*auto*), Rate TBC, No availability, Official hotel and Under construction chosen by hand; columns Property · Status · Last update · Location · Type · Rooms (total) · To venue; several types at once in the filter |
| Map view | **Built** | Google Maps (§3.8), list-first as specified; pins coloured by scouting status, drawn larger than the places of interest and above them, with the open one ringed. Clicking a pin opens the side panel. Shows a notice instead of a map when no Google key is set, or when Google refuses the one there is |
| Google My Maps import | **Not built** | Coordinates are typed in by hand for now. Waiting on an export of the current My Map to see what it holds |
| Booking.com-style price auto-fetch | **Not built** | Moot since 2026-10-06: the indicative price is no longer entered; rates come from quotations |
| §3.7 Map: Contracted, Hotels and Apartments layers | **Built** (2026-11-19; split on staging 2026-11-23) | The event's map shows its properties as three layers, *Contracted* (hotels and apartments together), *Hotels* and *Apartments* (everything else, by kind), each ticked on or off; all follow the list's filters. Adding to the map: a searched address is the pin, and a click elsewhere moves it (2026-11-23). A search box on the map for addresses and our own properties and places (staging 2026-11-23) |
| §3.7 Places of interest | **Built** | Several per event, by category, replacing the event's single venue. The scouting list's distance column is now to the nearest venue, and names it |
| §3.8 Travel times | **Built** | Bike, car and public transport, from an opened property to each of the event's places of interest, fetched from Google's Routes API per look and never stored. A mode Google cannot answer for reads "not available" |
| §3.8 Side panel | **Built** | Replaces the pin bubble: what the property is, rooms still available per category (§5.3, conservative), and the travel times |
| §3.9 Groups | **Built** | Per event: add, rename, recolour (ten colours), move up and down, delete — its properties go to *No group*, nothing leaves the list. Each group's header shows how many properties it holds, and collapses. A property's group is chosen in its row |
| §3.9 Providers | **Built** | The page of every provider (2026-12-01; out of the menu 2026-12-02, opened from an event's Providers tab): every provider with its properties, events, contacts and site visits, searched, *+ Add provider*; a *Provider* section at the top of a property's Details panel with its contacts, website, notes and other properties, chosen or added with Edit. Also opened from a provider's name on the Properties tab and in the side panel, whose back link returns to the event. A page per provider with its contracting details, contacts and properties. Added from a property's form. The Properties tab filters by provider. A property with no contracting details of its own shows its provider's, marked "From …"; its provider's contacts are listed after its own. Claude posts updates — notes, meeting feedback, call summaries — on a provider too (`post_update` with `providerId`, the owner 2026-12-03), shown on the provider and each of its properties |
| §3.9 Property details | **Built** | Area, year built, general email, video, check-in and check-out times, breakfast, cleaning, laundry, gym, public transport, and the eight contracting details — on the property's form and page. Changes are recorded in its activity. Each section of the property's page edits in place, room categories included (add, edit, remove, with the inventory rules). The video is a column on the Properties tab, with Open and Copy link |
| §3.10 Quotations | **Built** | On the property's page, third of its tabs (Updates, Room categories, Quotations, Contracts, Log — since 2026-10-06), one tinted line each until opened, per event; the facts in one Details panel of folding sections, empty fields left out; Updates showing only the latest. Several per property per event, lines of periods × room categories with rooms and rates, the rooms quoted for, rates include and taxes as on a room category, quoted terms as text, Drive link; totals worked out; Received/Accepted/Declined; *Accept and make the contract* creates the supplier contract and buys the quoted rooms on the stock sheet (2026-11-05); *Buy its rooms on the stock sheet* for one already tied to a contract. *With quotations* filters the list and the map. Sales request overlay, Google Places research, website reading and hotel forms not built |
| §2.3 / §4.5 Event currency, ≈ USD | **Built** (2026-11-18) | Currency chosen on the event (BRL added to every currency list); new quotations, unset room type rates and new rate cards start in it; quotations in another currency also show ≈ USD at today's ECB rate, a guide only |
| §3.10 / §7.1 Taxes on quotations and contracts | **Built** (2026-11-11; tax lines 2026-11-18) | A line per tax or fee, picked from a list, each a % of the rate or a fixed amount per room per night; none added when the rates include taxes; taxes worked out per line and shown as rooms + taxes = total, with a tax-per-night column; *+ all taxes* on a payment; contracts keep the rooms as their total with the taxes beside it and show the total payable; a contract made from a quotation carries both |
| §3.10 Quote updates room types | **Built** (2026-11-11) | A quotation for more rooms than a room type has on the system says so and offers *Update the room types to match the quote*; accepting or buying its rooms asks and updates them first. Raised only, recorded on the property |
| §3.10 Event periods | **Built** (2026-11-11) | Named periods per event on its Edit page (no overlaps, gaps allowed); coloured bars and jump-to chips on the stock sheet; *Split by the event's periods* for rates on the stock sheet and in Add rooms; one-click period dates on quotation lines, request lines and the client's needs form. A rate card column per period is **not built** |
| §3.9 Per-event terms and side panel | **Built** | Account manager, applicable period, rates include, deposit, cancellation and payment terms, block expiry, rooming list deadline, minimum stay in nights — edited in the side panel opened from the property's name. Account manager shown in the row |
| §3.9 Room category rates and taxes | **Built** | Per event, edited in place in the room category table under each property: buying rate and currency, rate include (ticked from a list, cleaning with how often, plus anything else in words), TOT, other applicable tax, applicable period. Size and notes per category on the property's form |
| §3.9 Fill from room categories | **Built** | Drafts the property's applicable period and rates include in the side panel; asks before replacing |
| §3.9 Nearby dining and convenience store | **Built, not yet seen working** | Built to Google's Places service and tested only without a key (the laptop has none); needs Places switched on for the live key. Travel times to the event's places of interest also shown in the side panel |
| §3.9 Monday import | **Not built** | Decided later, as agreed |
| §5.5 Client map links | **Specified, not built** | Nothing can be shared with a client today |
| §4.10 Clients and contacts | **Built** | Category, account manager, general phone, email and website; contacts with title, email, mobile, phone, type, priority, account manager and comments, added, edited and removed on the client's page, and added with the client on *+ Add client* (2026-12-02); every change in the client's history |
| §4.10 Search by company or person | **Built** | Companies view finds a client by its own details or any of its contacts, and names who matched; People view lists every contact with their company. 50 to a page, with page numbers and the total (2026-11-12) |
| §4.10 Private person as a client | **Built** (2026-11-11) | *A company / A private person* on Add client and on the new-client popup from a sales request (the owner: "add a person's details that's not associated to a company"). The client is named after the person, category *Private person*, and they are its one contact — so requests, emails, contracts and rooms work as for a company. People list says *Private person* in the Client column. A taken name is refused in plain words |
| §4.10 Emails from Gmail | **Built** (2026-11-10) | Connect Gmail on My profile, and a card on every page until connected (Not now = a day) (read-only, key encrypted); only emails with a client contact brought in — the last month at first, then what is new, a new contact's last month at the next sync; kept once across mailboxes, as text with attachment names; on each request's Emails tab and the client's page (one contact to choose); synced on opening (10 min), Sync now and every morning; Claude can read them. Google set up and the owner's mailbox connected on staging, 2026-11-10; each colleague connects theirs on the live site |
| §4.10 Contracting details | **Built** (2026-11-12) | Card on the client's page (trade name, address, VAT, registration, two signatories), edited with Add/Edit, in the client's history. A request with no details of its own shows the client's on its contracting link and rate card; what the client sends is written back to the client |
| §4.10 Import from monday.com | **Built** (2026-11-12) | Review and import built; names approved and mismatched categories corrected by the owner. **Ran on the live site 2026-11-12:** 1,387 clients added, 33 existing ones had blanks filled in, 1,779 people added (rehearsed on staging first; a second run adds nothing). 120 people with no company to go on are left for the team to add by hand, from the review's *3 to place by hand* |
| §4.11 Several locations on one request | **Built** (2026-11-24, staging) | Locations on the request in detail and the client's needs form, each with its close-to places, units and periods, name and notes; budget, preferences and comments once per request; one agreement; a sourcing task per location, its map, nearby properties, get-rate and hotel emails for that location only; existing requests moved into one location |
| §4.11 Offer options | **Built** (2026-12-04) | An offer of rooms at several properties can be options the client chooses between: each property's own total and inclusions, never added together, on the card, the client's link and PDF; *They chose …* keeps that property and lets the others' rooms go; agreement, block, signing and trust wait for the choice. 2026-12-18: lines included in every option (a base package), charges for every option or one, named options, options side by side with *Total with included accommodation*, payments per option; Claude's *choose_option*. 2026-12-18: each property's photos and video with its rates on the client's link |
| §4.11 Enquiry → sales request | **Built** | Enquiry with what they asked for, owner and follow-up reminder; Email the client (own mailbox) with the owner's booking link and/or a needs form the client fills in without signing in; details as fields (lines of units × type × period — a unit is a hotel room or a whole apartment — budget, close to, comments); becomes a sales request once given; Summary for the lawyers to print; a Sourcing task to the event's accommodation managers when it becomes a sales request, the project lead told, with a map of the client's places and the properties we have nearby judged against the request, and places to stay not in the system found on the map (Google Maps once Places API is on for our key, OpenStreetMap until then), each added to our properties and the event in one click, which also makes a Hotel contact task — what to find out from the property, ticked as it is filled in; rate cards made from the ticked properties — selling rates over our event rates with a markup, short descriptions (written by hand; the Claude writing helper is off for now), preview, print/PDF and a client link, never our buying rates; room types renamed or added on the card (added to the property too) properties added to a card later and put in order; rooms offered at "Rate to be confirmed"; the client's link full width with the map beside it, "I like it!" on each room, rates include and payment & cancellation terms, editable general terms at the foot (the standard line by default, templates such as *Rate changes with length of stay* or *Indicative only*, or the team's own words — Ami, 2026-11-26), and "Request a proposal" at the end (switchable to look-only); the client's map shows only the properties plus the layers and places chosen on the card, and the distance beside each property is to the nearest of them; new cards remember each property's description and client rates; Sales › Rate cards lists and makes every card, each sent to a client (kept on their page) or any client (2026-11-17), which the client answers (rooms they are interested in, nights, notes, a change of dates), the team told; delete one that went nowhere (refused with rooms or a contract) |
| §4.11 Sales requests | **Built** | Registered with the client's initial interest; seven stages, moved by hand; Signed only with the client's contract registered against the request (chosen, or registered on the way); follow-up date and next step; proposal, block and close dates; value; contracting details; every change in the request's history. The list groups open requests by stage and flags due follow-ups; its account manager is changed right in the list (2026-11-09); a click anywhere on a row opens the request (2026-11-18) |
| §3.9 Hotel fills in its own details by link | **Built** | From the property's page or its contact task: Email it to the hotel (from your own mailbox), Copy link, Open, Switch off, Make a new link. The property, room categories (change and add, not remove), amenities, services and contacts — not rates, event terms or contracting details; lands on the property and in its Log; whoever made the link is told; can be sent again |
| §3.9 Provider fills in its contracting details by link | **Built** (2026-12-03) | Under Details on the provider's page: Email it to the provider, Copy link, See what they see, Switch off, Just make / Make a new link; the provider's form (company, US bank details, who signs; US bank details also added to every property's, provider's and contractor's contracting details beside IBAN and BIC) with no sign-in; sent details land on the provider, its history and the bell of whoever made the link |
| §4.11 Not interested on the sales list | **Built** (2026-11-20) | Each open row on the Sales requests list ends in *Not interested* instead of *Delete*: it closes the request as Lost/Declined with the new reason *Not interested* (also under Mark as…), reopenable from its page. Delete stays only on the request's own page |
| §4.12 Stagger Planner | **Built** (2026-11-19) | Sales › Stagger planner: scenarios listed, made, copied, renamed, archived; the editor saves as you go and refuses to overwrite a colleague's newer save; a read-only, unindexed owner's link (on/off, replaced); the reference page's sums in one tested module; Decron – OBS 50 units made by the migration |
| §4.13 Artifacts | **Built** (2026-11-24; live 2026-12-02) | Sales › Artifacts: pages saved by Claude through the connector (save, read, list, share) or uploaded as HTML; each served walled off; client link at /p/… (on/off, replaced, noindex); every replaced page kept as a version, viewable and put back; archive; offers and proposals from one standard template, the room offer's look (2026-12-10) |
| §4.14 Cost analysis | **Built** (2026-12-08, stage 1 of 4) | Sales request › Cost analysis: sections per agreement from the nights sold, charges, taxes, payments paid/outstanding, signed-vs-now note, rooms not under an agreement, grand total; saved versions with what changed; client link per version, printable to PDF. Additionals, the property (buying) side and the end-of-event summary are not built |
| §4.15 Services besides the rooms | **Built** (2026-12-10) | A Services tab on each sales request: transfers, meeting rooms, parking, catering from a contractor (priced from its quote), a property or any supplier; sold through us with a markup, or paid by the client to the supplier directly; draft / proposed / accepted / declined; options the client chooses one of (never added together; choosing one declines the others); a heading over several services; a client link (no sign-in, can be turned off); the proposal's own opening and notes for all services, and a hidden total when wanted; a printable proposal at the client's prices; optionally in the agreement (Schedules 2 and 2.1, its total and payments); accepted ones in the cost analysis and the Briefing's revenue and margin; Claude can list, add and update them. Not yet: supplier contracts on accept |
| §4.12.1 Staggered lease scenarios | **Built** (2026-11-24, staging) | A second scenario type beside move-in waves; settings and reservation list kept with the scenario; CSV upload checked line by line, *Use original list*, *Reset everything*; the reference's calculation in one tested module (the seed's figures held by tests); editor with the *Edit numbers* panel and safe autosave; read-only provider's link, dark mode, Letter print; *Decron – OBS staggered lease, 60 units* made by the migration |
| §4.12 Stagger Planner, revised reference | **Built** (2026-11-20; 2-beds back on staging 2026-11-23) | Studio, 1-bed and 2-bed (scenarios without 2-beds take a 0 share and the default rate); defaults 20/60/20 at $4,000/$4,500/$5,500; the day-by-day chart, its tooltip and the single-block option removed; *Rental periods* first with *Wave N* rows and a legend; new story, three figures, two notes; title *Decron Apartments OBS*; *Save as PDF* (print) with the two-page Letter layout |
| §4.11 Client fills in contracting details by link | **Built** | Company details, signatories and contact persons; lands on the request and in its history; can be sent again; switched off or replaced by a rep. No email is sent — the rep sends the link; also asked on the rate card straight after the client sends their request, and reminded there until given (2026-10-14) |
| §4.11 Selling from the request | **Built** | Add rooms (request, block, sell) by category, count and dates, with the rooms picked for the rep; each row blocked, sold, extended, released, withdrawn or cancelled from the request — all through the inventory's rules, ledger and undo. Nights carry their request; the stock sheet asks which request, and loose holds can be tied to one. Moving the stage is offered, never automatic |
| §4.11 The offer | **Built** (2026-10-14) | Made from the client's rate card answer in a popup — lines, rates, holding date (7 days), payment and cancellation terms (the last offer on the event's to start), inclusions and conditions; requests its rooms, all or nothing — blocked until it runs out once its agreement is marked sent (2026-11-20); request to Negotiation; flagged when it runs out, extended or withdrawn by a person |
| §4.11 The agreement | **Built** (2026-10-14) | The framework agreement filled from the contracting details, the offer and the event — payment schedule in words, Schedules 1, 2 and 2.1, validity line; neutral wording for signatories; gaps highlighted and listed; wording changed per client or for every client; print/save as PDF; marked as sent. USD account only. 2026-12-01: wording brought up to the new blank agreement; Schedule 1 and the Event venues (10.4, 17.1) filled from the event; "n/a" signatories ignored. 2026-12-01: parking and other charges on an offer — in its total, payments, agreement and contract; buying them from the hotel not tracked yet |
| §4.11 Rate card for any client | **Built** (2026-10-26) | From the event's properties board, Contracted properties ticked to start; not tied to a request; each answer (with the company) finds or adds the client and starts its own sales request at Proposal sent with lines, contact and a Contract task; no one sees another's answer; a resend from the same browser stays on its request |
| §4.11 Addenda, Mark as…, the offer before there is one | **Built** (2026-10-30) | A request can be an addendum to one of the client's contracts for the same event — started with + Addendum from the client's new *Contracts* card or a request's *Contract* card, chosen on the new-request form, or set afterwards on the request; banner, *Addendum* tags, addenda listed under each contract; signed, it is its own contract named *Addendum to …*. *Close as…* became *Mark as…*, adding *Contract sent*, *Waiting for approval* and *Pending* beside the stage, cleared on closing. *Make an offer →* shown on any open request with no offer or rate card answer. Registering a request stays busy until its page opens. Not yet: addendum wording (§9.13) |
| §4.11 Get rate task | **Built** (2026-10-18) | *Get rate* on a sourcing row with no rate for the request; a task for whoever handled the hotel, else the accommodation managers, with the dates, rooms and budget; email, call, register the quote; closes on its own when the quote is in |
| §4.11 Contract task, signing, acquire tasks | **Built** (2026-10-14) | Contract task to the account manager when the client chooses rooms on a rate card; client signed (Drive link) or Volki's trust guarantee → client contract from the offer, rooms sold, request Contracted, account manager told; an acquire task per hotel for whoever handled it, the rooms in progress with it; hotel contract made from the quote, marked signed → rooms bought, task done; whose agreement on the quote; Volki signs for US events, Raphael Dornier otherwise. Our agreement with hotels for US events, filled from the quote and contract. Not yet: follow-up task before an offer runs out, our hotel agreement outside the US, uploading PDFs (Till), AI check of the signed copy |
| §4.11 Import from monday.com | **Built** (2026-11-09) | *Sales requests → Import from monday.com*: a file of monday deals, monday's events matched to ours, a preview (client new or existing, event, manager, contacts, warnings), each deal its own request at Initial interest, contacts on the client, never imported twice. Prepared: the 36 Initial Interest deals; the 3 signed SOL28 deals entered by hand. **Run on the live site: not yet** |
| §3.6 Scouting → inventory | **Built** | No bring-in step since 2026-10-02: every room of every category of a listed (not Rejected) property is on the stock sheet, blank until used; nights are made by the first change on them. Empty rooms hidden behind *Show empty rooms*; choosing one property shows all its rooms. The Contracted gate, *Bring rooms into inventory*, *Only add them to inventory* and *Remove from inventory* are gone |
| §4.1 Acquisition axis | **Built** | All five states, the transitions the diagram allows, and no others |
| §4.2 Sales axis | **Built** | Hard hold as stored state; `blockExpiry` mandatory, with no way to record an indefinite block |
| §4.3 Exclusivity and contention | **Built** | One hard hold per night, enforced; requests are a set, and contention is counted on the stock sheet and per night |
| §4.4 Position grid and severity | **Built** | One table, used by every screen. Cells the spec left unscored are recorded in §4.4 |
| §4.5 Invariants | **Built** | 1–4 and 7–9 are enforced on write; 5 is a flag, as specified; 6 is the exposure report |
| §4.6 Deadline dashboard | **Built** | Everything expiring, soonest first, grouped by property and client, with value at stake. Since 2026-12-04 each row shows its owner |
| §4.6 Deadline emails to the owner | **Built** (2026-12-04, staging) | Option and client deadlines on the stock sheet: the owner emailed 1 month, 1 week and 1 day before, one email per Deadlines-page row; owner falls back to the property's / request's / client's account manager, then the event's accommodation managers. The days are fixed, not changeable per event |
| §4.6 Calendar reminders | **Not built** | Needs Google credentials and a scheduled job. The dashboard carries the same aggregation |
| §4.7 Ledger and ownership | **Built** | One entry per bulk operation, linked to every night it touched; an owner per axis |
| §4.7 Details in the ledger | **Built** | Each change records what it did to prices, references, dates, managers and notes, field by field, shown under the entry in "What changed" |
| §4.8 Empty keeps, update details only | **Built** | A detail left empty keeps each night's own; *Update supplier details* / *Update client details* change only what is filled in; a night passing to another client does not keep the last one's details |
| §4.1–§4.2 Prices required | **Built** | Buy needs the buy price; Block and Sell need the sell price — unless every night already carries one |
| §5.4 Recorded now, notes on hover, red banner | **Built** | The panel shows and prefills what the selected nights share; the hover card shows price and notes; urgent and critical bookings are outlined and bannered |
| §4.8 Rate periods | **Built** | A pre rate, the event rate and a post rate in one change — on the stock sheet and in a sales request's Add rooms; all or nothing, one ledger entry per period |
| §4.11 Editing an offer | **Built** (2026-11-18) | *Edit the offer* on an open offer: rooms, dates, rates, hold date and terms; changed rooms released and re-blocked in one all-or-nothing step; a hand-edited agreement flagged to check |
| §3.10 / §4.11 Cancellation by rooms, terms in words | **Built** (2026-11-18) | A cut-off can be a number of rooms (with an optional room type) that may be cancelled until a date, free or for a fee; or a term in words with or without a date; on quotations and offers, written into the agreement, carried to the contract (words without a date as notes) |
| §7.2 Client invoices in AbaNinja | **Built** (2026-12-14) | Event invoice code and AbaNinja product code (LA28 = SOL28 / D0008, Women's World Cup = WWC / D0009; an event in several cities is invoiced by the hotels' city); client linked once to its AbaNinja customer; *Create invoice* on each client payment — worded as the team's invoices, 0% VAT, PO as reference, due 7 days after on signature else on the payment's due date — made in AbaNinja, numbered there; its PDF with our schedule joined behind, named as on the shared drive, kept on the payment, which moves to Invoice issued. Tested on a separate AbaNinja test company first. Not yet: paid status back from AbaNinja, credit notes, additionals, QuickBooks |
| §7.1 Deadline reminders | **Built** (2026-11-20) | The contract's account manager is emailed 1 month, 1 week and on the day of each payment due date and cancellation deadline until paid or handled — the days changeable per contract under Edit (ticks + other days), the manager changeable; every Friday at 8:00 their time (7:00 until 2026-12-07), one email of their overdue payments. Since 2026-11-24 (staging) each carries the contract's invoice and payment instructions — where the invoice goes — which also show under each payment on the Payments sheet |
| §7 Margin across currencies | **Built** (2026-11-19) | A night bought in one currency and sold in another (BRL bought, USD sold) has its margin in the selling currency at the European Central Bank rate locked when its contract was signed (shown on the contract), today's until then; the event report's money totals show ≈ USD in all beneath. Payments do not lock their own rate |
| §7.1 / §2.9 Payments needing attention | **Built** (2026-12-15) | Red count beside *Finances* in the menu of payments not paid and due within 7 days or overdue; the same payments as a part of the morning email, with a fifth tile — both for Ami, Brandon, Megan and Volki only (a tick on their accounts, set by the migration) |
| §2.9 Stock-sheet alerts in the morning email | **Built** (2026-12-16) | Every open event's warning, urgent and critical items from the stock sheet (§4.4), one line per hotel, room type, client and state, critical first, at the top of the morning email of Ami, Megan, Brandon and Alex (a tick on their accounts, set by the migration), with an extra tile; each opens the event's stock sheet |
| §4.11 / §3.6 Parking sold on signing; real stay dates on the sheet | **Built** (2026-12-16) | Signing an offer that charges parking sells the client's held parking spaces at its hotels too. The stock sheet's labels and card give the real check-in and check-out of a stay the dates in view cut off |
| §3.6 The room pointed at, on the stock sheet's card | **Built** (2026-12-16) | In a booking of several rooms, the card opens with the hovered room's own check-in, check-out, nights, rate and deadline |
| §7.1 Payments checked against the total; deposits | **Built** (2026-12-16) | The payments are added up in money against the total with taxes; a mismatch flags the contract as incomplete. A payment can be ticked as a deposit on top of the total; *Fill it in* schedules what is left |
| §7.1 The agreement checked against the stock sheet; how a cut-off counts; every covered property named | **Built** (2026-12-16) | A contract can hold the rooms or units and room-nights its signed agreement covers; they are compared with what the stock sheet holds under it (parking left out) and a difference flags the contract. Signing an offer fills them in. A cancellation cut-off says whether whole rooms or units (for their whole stay) or room-nights can go, and can carry the agreement's own number instead of a share. The board names every property a supplier contract covers |
| §6.13 / §6.14 Spare rooms; cleanings and extra nights ticked off; parking on the stays | **Built** (2026-12-16) | The overview lists the rooms free on the dates picked (a client's with nobody on their list, ours not sold). Guest-change cleanings are ticked once arranged, amber until then. A stay asking for extra nights makes an Extra night request on Additional requests; ticked confirmed with the hotel and the client, the nights are bought and sold to the client. A stay can need a parking space, counted against the spaces sold; a memo about parking is flagged |
| §4.10 One mailbox further back, with attachments | **Built** (2026-12-15) | Each person has their own Gmail span (a month by default) and an attachments tick. Louis: a year back, attachments put in the file store and opened from the email by anyone signed in. Small pictures in the body and files over 25 MB stay in Gmail. Set by the migration |
| §6.15 Ops details | **Built** (2026-12-15) | What is included at each property for an event — in the rate, in each unit, shared, extras and their cost — and where it was agreed, on the property (panel and page), never on the contract; all together on Operations › Ops details with what is still to decide; unit items onto the inspection checklist; Claude reads and adds them. The guideline and ops plan from them: not yet |
| §7.1 Checking a contract against its signed PDF | **Built** (2026-12-16), **needs the AI key on the live site** | Claude reads an uploaded signed PDF's payment and cancellation terms, lists every difference from the contract, and takes the PDF's cancellation lines or payments on a click (payments only before any is invoiced or paid); runs by itself after *✓ Client signed* with an uploaded PDF. Without ANTHROPIC_API_KEY it says so. Not yet seen reading a real PDF: there is no key on the laptop |
| §7.1 Contracts, payments and cancellations | **Built** | Contracts with total, PDF link, payment shares of the total with statuses, and cancellation cut-offs; the event's Contracts tab hidden since 2026-10-02 — a hotel's contracts on the property's Contracts tab, a client's on the sales request; the Finances section with Payments and Cancellations across every event; incomplete contracts flagged. *Delete this contract* for one made by mistake or twice, refused once rooms, a signed offer, a contracted request (unless another contract of the request remains, 2026-11-18) or an addendum rest on it (2026-11-05). PDF upload into Drive waits on Till; reading the PDF automatically deferred |
| §7.1 Buying and selling under a contract | **Built** | Buy offers the hotel's supplier contract and Sell the client's contract, both optional since 2026-10-02, on the stock sheet and from a sales request; new ones added on the spot; nights carry their contracts in the panel, ledger and undo |
| §7.1 One contract, several properties | **Built** (2026-12-15) | A supplier contract can also cover the same provider's other properties — ticked when added or changed under Covers on its page, or by Claude — sharing its payments and cancellation deadlines; each keeps its own stock rows, rooms at any of them bought under it; shows on each property, puts each in Contracted, counted in cancellations |
| §4.7 Undo | **Built** | Restores a ledger entry's nights to their exact prior fields; refused while anything later still in force has touched the same nights. Undoing the latest change and then the one before works; an entry can be undone once, and then shows as Undone |
| §4.8 Bulk operations | **Built** | Every required action except shift-dates (Phase 3) and split/merge as one act (open question 3) |
| §4.9 General audit trail | **Built** | Scouting status, contract status, and property/client/event edits — no undo, and no field-level diff of nested categories/contacts |
| §5 Position tab management-only; by client | **Built** (2026-12-14) | Only Ami, Volki, Brandon and Raphael see the tab (seesPosition); per-client sold/bought/short/blocked nights, revenue, realised % and pipeline margin |
| §5.1 Position per night | **Built** | Counts by state, request pressure, and net short/long |
| §5.2 Exposure report | **Built** | Short, long and deadline exposure, valued per currency |
| §5.3 Availability | **Built** | The conservative figure is the headline on both the Position and Properties tabs; the optimistic one only shows as a note when it differs |
| §5.4 Stock sheet | **Built** | Client filter offers only the clients on the sheet (2026-11-18). A date-grid of blocks — one per client and status, labelled with check-in, check-out and rooms, CO on the check-out day, a summary on hover — edited by selecting a rectangle of nights, which scrolls the sheet when dragged past an edge. Dates and rooms stay pinned while scrolling — the hotel and room type lines too, with their rooms available and Select all (2026-11-11); the sheet opens wide enough for every night with anything on it and grows two weeks at a time when scrolled sideways to an edge (2026-11-11); the date window is remembered per event, per browser. Rooms available — a room counts when at least half its nights in view are ours and unsold, blocks counted as free — in total and per hotel and room type. Look out for counts issues (one per client, state and hotel), not room-nights, and clicking one shows only those. Rooms can be extended into new nights from a selection, as one all-or-nothing step, for contracted room types |
| §5.4 Selecting on the stock sheet | **Built** (2026-12-09) | One click on a stay selects that room's whole stay; a double click one night; ⌘/Ctrl adds other rooms or dates to the selection (⌘-click, then keep ⌘ held and pass over others), stays on different dates changed each on its own dates |
| §5.4 Quoted rates to pick from | **Built** (2026-12-09) | Under *We pay, per night*, the hotel's quoted rates for the event (not declined), the same room type first; a click fills in price and currency; all-in, taxes and fees on top included (2026-12-09) |
| §6 Operations | **Planned** (2026-11-23) | The five steps at the head of §6, in that order. Steps 1 and 2 are built |
| §6.8 Property information for the client | **Built** (2026-11-23) | Guest information tab on each property; Guest information tab on the sales request with the properties covered, what is missing, our contact for guests per event, and the client's link; the client's live page, with Save as PDF, phone-friendly; extra fields per property, and a link for the property to fill it in. Not yet: emailing it from OS, other languages |
| §3.9 Parking spaces, rooming-list cars, Claude with the hotel | **Built** (2026-12-10) | A room type is rooms or parking spaces: quoted, bought and sold like rooms, said as spaces on quotations and the stock sheet, after the room types and out of the rooms available; off rooming lists, Operations and inspections. *Car plate (parking)* per guest on the rooming list when ticked, with spaces booked against the most cars a night, flagged when more. Claude records rooms or parking bought, on option or in negotiation (*supplier_rooms*, preview then for real). Not yet: a parking line on an offer taking spaces from the parking stock |
| §6.9 Rooming list | **Built** (2026-11-23; reasons shape the lines after, TBC with its deadline 2026-12-10) | Fixed list from the rooms sold, on the sales request and the client's link, as a sheet typed into (rows save on leaving); stays with guests sharing, arrival, notes, and gender/nationality/passport/email when ticked on; reading the client's own Excel/CSV with column matching and a preview; extension requests with their Extra nights task, settled when the nights are sold to the client; booked nights not used; room numbers; one list per client at an event (across their requests); a master list per property on the property's page with every client, sent and versioned there, its Excel one row per guest with the client, changes in yellow and a Changes sheet. Live 2026-11-24. Live 2026-11-26: the client submits the list as a version (versions along the top by date and time, what each changed), the property's account manager told by bell and email; *Send to the property* emails the Excel with a message from OS. Built 2026-11-30: the Rooming lists view on Operations — every hotel's list (sent, changes not sent, deadline) and every client's (named, submitted), the most pressing first. Built 2026-12-01: extension requests in yellow on the list and, with an Extension note, in the hotel's Excel; a submitted list flagged on the event, the property's row and its master list until the hotel is sent it. Built 2026-12-09: each guest's own arrival — airport, Flight No., Landing Time (in the hotel's Excel, read from a client's sheet, and through Claude); why a stay ends before the booking (guest change, empty a while, early check-out); placeholder names (TBC, Empty, Guest 2…) count as not named. Built 2026-12-11: a version opens as a timeline per room (new and changed outlined, empty nights with why), *As a list* beside it; the client's name and properties large at the top of their link; single rooms use the whole width; the progress bar gone; the hotel's Excel groups each room's lines (room first, a line above each room, every other shaded) and shows the team's note for the hotel, never the client's notes |
| §2.12 Rows open on a click | **Built** (2026-11-27) | A click anywhere on a board's row opens what its name opens |
| §4.11 Acquire tasks close on their own | **Built** (2026-11-27) | Closed once every room-night sold to the client at the hotel is bought — after each stock-sheet change and hourly |
| §4.8 / §7.1 Room moves; contracts matched to the stock sheet | **Built** (2026-11-27) | Move a booking to another free room at the same property, with everything on its nights and its guests; a hotel's contract page shows its nights bought and not bought, picks the rooms the contract names, offers moves when rooms don't match, and buys them under the contract in one step |
| §4.11 Several account managers; client's contacts kept | **Built** (2026-11-27; all told alike since 2026-12-14) | + Add another account manager on a request — every one told alike (client actions, follow-up reminders, updates on the deal, hotel signed, extra nights, the contract's deadlines), found by the filter; contact persons and signatories a client sends become the client's contacts, without duplicates; every client action from a link emailed |
| §4.11 Hotels' terms on the rate card | **Built** (2026-11-27) | See the hotels' terms — a read-only popup over the rate card with each property's supplier contract and quotation payment and cancellation terms |
| §4.11 Offer shared with the client | **Built** (2026-11-27) | Share the offer → a no-sign-in page (link, or saved as PDF) with the rooms, rates, payments, cancellation and how long it holds, before the agreement; copy, open, switch off; contracting buttons after it. Offer periods each with their own number of rooms |
| §3.10 Quotation lines per day | **Built** (2026-11-27) | Per night or per day on each quotation line; days count first to last day; room-days on the quote; bought day by day on the stock sheet. Not yet: offers to clients per day |
| §3.9 Provider page layout, event Providers table | **Built** (2026-12-02) | The event's Providers tab is the providers table for that event — since 2026-12-11 every provider, in one list by name — with search and *+ Add provider*; a provider's page has meeting notes and updates first, then emails (no site visits, 2026-12-02), with contacts, properties (events and statuses) and details on the right, edited in a popup |
| §3.9 / §4.10 Property and provider emails, event Providers tab | **Built** (2026-12-01) | Emails with property and provider contacts brought in from connected Gmail; an *Emails* tab on each property (one contact to choose) and *Emails* on each provider's page; Claude reads them; a *Providers* tab on each event |
| §3.9 Property and provider pages, 2026-12-01 | **Built** | The page of every provider with *+ Add provider* (out of the menu 2026-12-02); a *Provider* section on each property's Details panel; *Contacts* the second tab of the property form |
| §4.11 Agreement cover page | **Built** (2026-12-01) | Logo, title and parties centred in the middle of page 1, contents on page 2, Definitions from page 3 — in the PDF and the Word file |
| §3.10 Factsheet for guests | **Built** (2026-12-04; several per property 2026-12-07) | From the Media tab or Marketing: an editor with a live preview, then a shareable link (no sign-in) to a factsheet in our own design — cover, your stay, a page per room type with photos, getting around — that prints as a PDF, one 16:9 page each. Never a rate. Title, words, what's included, last line, every photo, each room type's page and the places listed editable; empty boxes follow the property. Several per property, each general or for a client, one can start as a copy of another. Not built: a factsheet in another language |
| §2.14 Marketing | **Built** (2026-12-07) | A menu panel with two pages: every factsheet (search, make, edit, copy link, switch off, delete) and every property video (search, play, open). Not built: videos made or edited here |
| §2.15 Activity | **Built** (2026-12-08; every action in OS writes history since 2026-12-14 — inspections, defects, guest links, photos, map, groups, comments, updates, agreement templates, profile; agreement edits say what was taken out and put in) | Team › Activity, admins only: per person over today / 7 / 30 / 90 days — changes, areas, room-nights moved, through Claude, a bar per day, last active — and every change, by day, named and linked, with details; filter by person, area, word. Counts what the history and the room-night ledger record; page views, chat and emails are not tracked |
| §2.16 President's Briefing | **Built** (2026-12-09) | One page for Volki, Raphael and Brandon only: Overview (money in US$ at the day's rate, agreements, pipeline opening to its requests, position, money by event), Agreements (client and supplier, with status and signed copy), Clients & bookings with the margin per contract, Sales vs acquisitions per event, Needs attention. Read only, worked out on opening. No screen to give someone else access yet. **Risks** (2026-12-17): risk map and register (twenty starting risks the board can rescore, own, close, hide or add to; findings from our agreements added as their own risks), the money if we lose a client, a hotel or an event, and the legal side — the register is the one thing the briefing stores |
| §3.10 Media uploads and dragging | **Built** (2026-12-01) | Photos and videos for clients dropped onto the Media tab or chosen with *Upload from computer*, kept in the private file store under the property and served to rate cards and guests' pages from the site; removing one deletes it from the store; photos reordered by dragging |
| §6.10 Inspections and defects | **Built** (2026-11-26; live with the rest of Operations 2026-12-02) | Standard apartment checklists (facility yes/no, inventory counts, area by area) kept and edited under Inspection checklists, the first from the EXPO Osaka sheets; each room type can adjust its own; the event's Operations tab with every apartment held, and the rooms of any hotel the team adds (2026-11-29), where it stands (not inspected → planned → under way → defects to fix → fixed, to check → Ready for check-in); planning with an Inspection task for the inspector; the inspection walked on a phone — photo dump, ✓/✗, counts, defects pre-written for missing items, severity chosen on site or Not sure; the defect inbox: decide Not sure, make Cleaning / Maintenance / Other tasks, Done → fixed, then checked; a celebration on Ready for check-in. Built 2026-11-29: every property with bookings by default (*No inspections needed*), planning before each arrival, the calendar, notes and problems on any item, N/A, the Wi-Fi speed test, suggested items approved by the office, each property's own checklist, the US standard checklist, the defect inbox by property and room, the property report, the event's Operations views. Built 2026-12-11 (Ami's feedback): Pre-Inspections opens on this week's and next week's check-ins, the first on top, with how soon and the rooms with defects marked; the hotel confirmation on each room's row; each room's inspection day shown before planning; Remove on a suggestion that waits; words to describe a defect; how to check the safety items; Power outlets out of the standard list; the defect inbox soonest check-in first; the Reports view folded into Pre-Inspections; arrival days to jump to on Check-in. Not yet: the check-out inspection, a printable sheet |
| §6.12 Check-out | **Built** (2026-11-30; live 2026-12-02) | The check-out inspection of each stay, compared with the room as the guests found it (what worked, how many were there), the previous answer shown beside each item; the Check-out view per property on a phone — inspect, key returned, checked out; departures on the calendar; the check-out report with every difference, its photos and the office's call (charge, wear and tear, was there before), and what the guests reported |
| §6.13 The overview | **Built** (2026-12-09) | First view on Operations: every booking at every property for every client in one list — status, property and town, client, room, contracted and actual dates, guests with gender and email and each guest's own airport, flight number and landing time, cleaning, notes; bookings with no names as lines of their own; today / tomorrow / next 7 days / all, check-ins / check-outs / in house, by property, client and search; tiles for arriving today and tomorrow, leaving today, in house, no names; the lines shown as Excel. Built 2026-12-11: opens on all dates; a summary before / during the event split by client that filters the list; pick any period; sort by any column; guest changes to clean; a timeline view per room; a stay opened and changed in a side panel, saved to the client's list. Not yet: departure flights, transport |
| §6.14 Call log and additional requests | **Built** (2026-12-11) | Two Operations views: issues called or written about (property, room, guests, who and how, urgency, who handles it, Open → In progress → Solved / Not an issue, history of notes and status changes, made a defect in one click; guests' room-page reports logged by themselves and following their defect; logged and followed up through Claude) and guests' additional requests (what, dates, hotel's charge and ours, Asked → Confirmed → Done / Declined); counts on the tabs, filters and search. Not yet: a request's charge invoiced |
| §6.11 The guests' room page | **Built** (2026-11-29; live 2026-12-02) | A private page per stay, emailed to the guests (each guest's email always asked on the rooming list, or taken in the lobby on the Check-in view) and as a QR card in the room; open from the morning of arrival (the event's time zone) to the day after check-out; a passport photo per guest first; on-site check-in on a phone — emails, send the check-in, key, checked in; the room's codes and Wi-Fi, the property's guest information, emergency numbers and our contact; *Report a problem* (with photos, urgent) as a defect from the guests, the event's team and the property's account manager told at once; the check-in inspection report, its 24 hours from the first visit on the day or the check-in, to confirm or say what does not match, then final |
| §7 Financials | **Built** | Buy and sell price per night; committed cost, contracted revenue, realised and pipeline margin, cost at risk, idle cost — per currency, never converted |
| Deadline windows configurable | **Not built** | 7 days and 48 hours are constants in the code, with no screen to change them |

### Deliberate departures from the specification above

Recorded here rather than silently: each is a place where building it changed our mind.

1. **Scouting status moved from the property to the scouting entry** (§3.1, §3.5). A hotel
   can be shortlisted for one event and rejected for another; a single status per property
   cannot express that. The specification was updated to match.
2. **Amenities are seeded, not managed in the app.** §3.4 calls the list admin-editable.
   Until there is an admin screen, it is edited in `prisma/seed.ts` — which is honest for
   Phase 1 but is a gap, not a decision. The seed script now has an `--amenities-only`
   mode, because the full run deletes and rebuilds every event, property and client it
   finds, and a live database needs the vocabulary without any of that.
3. ~~**Categories are replaced wholesale on save**, rather than diffed.~~ **Resolved in
   Phase 2.** Room slots now hang off a category, so categories are edited in place. A
   category that already carries inventory cannot be removed, and its room count cannot be
   reduced below the highest room number in use — both are refused with an explanation
   rather than quietly taking the inventory with them.
4. **A soft request is never stored as a night's state** (§4.2, §4.3). The night stores the
   hard hold; requests are separate records. This is what makes "one hard hold per night" a
   fact of the database rather than a rule somebody has to remember to check.
5. **A room slot is a stable identity across events; the room-night carries the event**
   (§2.1, §2.3). `(slot, date)` is unique, which is what makes the legacy overlap check —
   and its known bug — unnecessary rather than reimplemented.
6. **`RELEASED` and `CANCELLED` collapse to "nothing" for every count and every position**,
   because that is what §4.1 and §4.2 say they mean. They keep their own wording on screen,
   because "we handed this back" and "nothing ever happened here" are different facts and a
   rep needs to tell them apart.
7. **Calendar dates are formatted in UTC.** They are stored as calendar days at the property
   (§2.1); rendering them in the reader's own time zone showed 09-Jul to a reader in Los
   Angeles for a night that begins on the 10th. This was a latent Phase 1 defect that Phase 2
   made unmissable.
8. **Margin is left out where buy and sell are in different currencies**, and the count of
   such nights is reported. Inventing a rate would be the one thing invariant 9 forbids.
9. **A property's time zone is estimated from its longitude** (§3.8), at 15° to the hour,
   rather than looked up. It is used for one thing only — asking Google for a weekday
   mid-morning public transport departure — where being an hour out changes nothing a rep
   would notice. A real lookup is another paid Google service for a number that never
   reaches the screen.
10. **An update, and a chat message, can be edited by its author** (§2.6, §2.7), where both
   were first specified as unchangeable once posted, like the ledger. Reps asked to be able
   to correct what they wrote. What the original rule protected — that what was said is
   never lost — is kept by storing every replaced wording, and a reader is always told when
   something has been edited.
11. **The stock sheet's "rooms available" is its own, looser figure** (§5.4): a room counts
   when at least half its nights in view are ours and unsold, and a block does not take a
   night — where §5.3 counts only rooms free on every night, blocks as taken. Asked for by
   the business: rooms rarely share one check-in and check-out, so the whole-stay rule said
   "none" beside rooms that plainly had space. The Position tab and the map panel keep §5.3.
12. **The stock sheet draws blocks, not one icon per room-night** (§5.4, §11.4). The legacy
   sheet's emoji per cell worked in a spreadsheet but buried the one thing a rep needs —
   which client holds which dates — under hundreds of identical marks. Each night is still
   judged on its own by §4.4; only the drawing groups them, and the per-night sentence moved
   into the hover summary.


