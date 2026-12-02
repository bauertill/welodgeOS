# Working in this repo

## Who this is for

**The owner of this project is not a technical user.** He describes what the
business needs to do, not how to do it, and he will read the documentation
rather than the code. Every conversation happens at the semantic level:
"a client blocked ten rooms until Friday", not "add a nullable `blockExpiry`
column".

What follows from that:

- **Explain changes in business terms.** Say what now happens differently for a
  rep, a supplier or a client. Mention a file or a column only when it is the
  clearest way to make the point.
- **The documentation is the interface to this system.** It is how he checks
  what was built, disagrees with it, and decides what comes next. Treat it as a
  deliverable, not a byproduct.
- **Surface decisions, don't bury them.** When something is ambiguous, name the
  choice you made and what it rules out. Do not present a technical constraint
  as a business rule.
- **Never assume domain knowledge is obvious.** If a rule seems odd, ask. The
  Google Sheet this replaces is full of rules that look wrong and are not.

## Documentation and implementation move together

**`docs/product-scope.md` is the source of truth for business logic, and it must
never drift from the code.** This is a hard rule, not a preference.

Every change that touches behaviour ships with its documentation change **in the
same commit**:

| If you… | Then… |
| --- | --- |
| Add or change a rule, state, field or calculation | Update the matching section of `docs/product-scope.md` in the same commit |
| Implement something the document already specifies | Update its status in §12 so the document says what is actually built |
| Find the code and the document disagree | Stop. Decide which one is right, fix the other, and say so in the commit message |
| Deliberately depart from the document | Change the document too, with the reason — the document records the decision, not the intention |
| Answer a question the document leaves open (§9) | Move it out of the open questions and into the body |
| Change how something is worked on screen — a button, a step, a view | Update the matching guide in the same commit: `src/lib/guide.ts` (sales), `src/lib/guide-operations.ts` (Operations, §6.9–6.12) — the team learns the system from them (§2.11) |

A commit that changes behaviour and touches no documentation is a bug in the
process, even when the code is correct. Reviewing the diff is how a
non-technical owner exercises control over this system; a silent behaviour
change removes that control.

Where the document is not yet reality — a specified phase that is not built —
say so explicitly in §12 rather than letting the reader assume it works.

## The domain, in short

We Lodge buys accommodation from suppliers and sells it to B2B clients. The
commercial position is what matters: **short** means sold before it was bought,
**long** means bought and unsold. Three phases: **Scouting** (what could we
contract), **Acquisition & Sales** (what do we hold and what have we promised),
**Operations** (will the rooming lists actually work).

Vocabulary is load-bearing and defined in §10 of the scope document. *Bought*,
*Option* and *In progress* describe our relationship with the **supplier**;
*Sold*, *Blocked* and *Requested* describe our relationship with the **client**.
They are independent — a room-night has one of each. Use these words as the
business uses them and do not invent synonyms in code, in UI copy or in
conversation.

## Conventions

- **Language the user speaks.** UI copy and labels live in `src/lib/scouting.ts`
  (Phase 1) and `src/lib/inventory.ts` (Phase 2), and in the components, in plain
  business English. No enum names on screen.
- **One place decides what a room-night means.** `src/lib/position.ts` turns the
  `(acquisition, sales)` pair into an icon, a sentence and a severity. Every
  screen asks it; nothing re-derives that judgement locally.
- **Money** is stored in minor units (`indicativePriceMinCents`) with an explicit
  currency. Never a float, never an implicit currency.
- **Dates** that describe a calendar day are `@db.Date`, not timestamps. A night
  is identified by the date it begins; check-out day is never a night.
- **Build only the phase that is documented.** Phase 3 models do not belong in
  the schema until their behaviour is agreed. An unused table implies a decision
  nobody made.
- **Nothing derived is stored.** The stock sheet, exposure, availability and
  every total are computed from the room-nights on read, so a report cannot
  drift from the position it describes.
- **No change to a room-night happens without a ledger entry**, and no state
  changes on its own — an expired option or block is flagged, never released.

## Commands

| Command | What it does |
| --- | --- |
| `./start-database.sh` | Local Postgres in Docker |
| `pnpm run db:push` | Apply `prisma/schema.prisma` straight to the *local* database, no migration recorded |
| `pnpm exec prisma migrate dev --name <what-changed>` | The way a schema change is made: writes a migration file and applies it |
| `pnpm run db:seed` | Reset demo data and load the amenity vocabulary |
| `pnpm run db:seed:amenities` | Load the amenity vocabulary only — the sole form safe against the live database |
| `pnpm run dev` | Development server on :3000 |
| `pnpm run typecheck` | `tsc --noEmit` |
| `./scripts/reset-staging.sh` | Overwrite staging's database with the live data, then re-apply staging's pending migrations. Also runs nightly at 00:00 UTC |
| `pnpm run build` | Applies pending migrations, then builds — run before claiming something works. Needs the database running |

`pnpm run db:seed` deletes and rebuilds the demo event and properties. The
amenity list is upserted, never wiped, because properties point at those rows.
Never point it at production; `pnpm run db:seed:amenities` writes the vocabulary
and stops, and is what a live database gets.

**A schema change is a migration, not a `db:push`.** `prisma/migrations` is the
record of how the database got its shape, and `pnpm run build` — the command the
host runs on deploy — applies anything outstanding before the new code serves a
request. So a change to `prisma/schema.prisma` ships with the migration that
applies it, in the same commit, or production gets code that expects a table
nobody created. That is not hypothetical: it took the live site down on
2026-09-25.

Where a change moves data as well as shape — a column becoming a table, a value
splitting in two — the move belongs *inside* the migration, between the create
and the drop. A step somebody has to remember to run is a step somebody will
forget, at the worst moment.

The live system is at https://os.welodge.net. Pushing to `master` deploys it, so
a merge reaches real users without further ceremony. The old address,
https://welodge-os.vercel.app, redirects there.

**Migrations use a direct database connection.** `schema.prisma` has
`directUrl = env("DIRECT_URL")`: Neon's address without `-pooler`, set on Vercel for
staging and production, and in `.env` locally. Through the pooler, the migration
lock could outlive the build and make every later release time out (P1002).

**Changes go to `staging` first, never straight to `master`.** Pushing to
`staging` deploys https://staging.welodge.net, which runs on a copy of the live
database, so a migration is rehearsed on real data before it reaches the team.
Once it has been checked there, `staging` is merged into `master` through a
pull request; `master` is protected and only merges when the build check in
`.github/workflows/check.yml` passes. Staging's data is real client and supplier
data: never run `pnpm run db:seed` against it.
