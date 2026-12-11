import type { DefectSeverity, DefectStatus, InspectionStatus } from "generated/prisma";
import { z } from "zod";

/**
 * Apartment inspections and defects (doc §6.10, Phase 3 step 3). Before
 * check-in one of the team walks each apartment with its checklist: what
 * should work (facility) and what should be there, how many (inventory), area
 * by area — the We Lodge check-in inspection sheet, now on a phone. What is
 * not right becomes a defect; once every defect that stops a check-in is fixed
 * and checked, the apartment is Ready for check-in.
 */

export type ChecklistItem = {
  id: string;
  label: string;
  /** Inventory: how many there should be; empty for "count it". */
  expected: number | null;
  /** Facility: measured as well as ticked — the Wi-Fi's speed, with a screenshot of the test. */
  speedTest?: boolean;
  /** On an inspection only: added there by the inspector, waiting for the office (doc §6.10). */
  suggestionId?: string;
  /** How to check it, shown under the item on the inspection (Ami, 2026-12-11: "how do we know…?"). */
  hint?: string;
};
export type ChecklistSection = { id: string; kind: "facility" | "inventory"; area: string; items: ChecklistItem[] };

export const checklistItem = z.object({
  id: z.string().min(1).max(40),
  label: z.string().trim().min(1, "Every item needs a name.").max(200),
  expected: z.number().int().min(0).max(999).nullable(),
  speedTest: z.boolean().optional(),
  suggestionId: z.string().max(40).optional(),
  hint: z.string().trim().max(300).optional(),
});

/**
 * Whether an item gets a speed test (doc §6.10, the owner 2026-11-29: "wi-fi also needs a speed
 * test and a field to enter the result with a screenshot"): as set on the checklist, else any
 * Wi-Fi or internet item — so checklists made before the setting existed get it too.
 */
export const isSpeedTest = (item: Pick<ChecklistItem, "label" | "speedTest">) => item.speedTest ?? /wi-?fi|internet/i.test(item.label);

/** The site the inspector runs the test on — download, upload and ping on one screen. */
export const speedTestUrl = "https://www.speedtest.net/";
export const checklistSection = z.object({
  id: z.string().min(1).max(40),
  kind: z.enum(["facility", "inventory"]),
  area: z.string().trim().min(1, "Every area needs a name.").max(100),
  items: z.array(checklistItem).max(80),
});
export const checklistInput = z.array(checklistSection).max(40);

/** A checklist as stored — anything malformed is left out rather than breaking the page. */
export function readChecklist(value: unknown): ChecklistSection[] {
  const parsed = checklistInput.safeParse(value);
  return parsed.success ? parsed.data : [];
}

export const newId = () => Math.random().toString(36).slice(2, 10);

export const severityLabels: Record<DefectSeverity, string> = {
  BEFORE_CHECK_IN: "Fix before check-in",
  MUST_FIX: "Must fix",
  DOCUMENT: "Just document",
  NOT_SURE: "Not sure",
};
export const severityHints: Record<DefectSeverity, string> = {
  BEFORE_CHECK_IN: "Broken shower, bad smell, cleaning needed",
  MUST_FIX: "To fix, but guests can move in",
  DOCUMENT: "A scratch, a chip — on record only",
  NOT_SURE: "The office decides",
};
export const severityStyles: Record<DefectSeverity, string> = {
  BEFORE_CHECK_IN: "bg-[#fbd5dc] text-[#8f1d35]",
  MUST_FIX: "bg-[#fde3c4] text-[#8a4b00]",
  DOCUMENT: "bg-ink-50 text-ink-700 ring-1 ring-ink-200",
  NOT_SURE: "bg-[#e6f0fb] text-[#1d5fa8]",
};
export const severityOrder: DefectSeverity[] = ["BEFORE_CHECK_IN", "MUST_FIX", "DOCUMENT", "NOT_SURE"];

export const defectStatusLabels: Record<DefectStatus, string> = { OPEN: "To fix", FIXED: "Fixed — to check", CHECKED: "Fixed and checked" };
/** Where a defect stands, in words: one just documented is on record, not to fix. */
export const defectStatusText = (defect: { severity: DefectSeverity; status: DefectStatus }) => (defect.severity === "DOCUMENT" && defect.status === "OPEN" ? "On record" : defectStatusLabels[defect.status]);
export const inspectionStatusLabels: Record<InspectionStatus, string> = { PLANNED: "Planned", IN_PROGRESS: "Under way", DONE: "Done" };

/** A defect stops the check-in until it is checked as fixed: fix-before-check-in, and anything nobody has judged yet. */
export const blocksCheckIn = (defect: { severity: DefectSeverity; status: DefectStatus }) =>
  (defect.severity === "BEFORE_CHECK_IN" || defect.severity === "NOT_SURE") && defect.status !== "CHECKED";

export type Readiness = "NOT_PLANNED" | "PLANNED" | "IN_PROGRESS" | "TO_FIX" | "TO_CHECK" | "READY";
export const readinessLabels: Record<Readiness, string> = {
  NOT_PLANNED: "Not inspected",
  PLANNED: "Inspection planned",
  IN_PROGRESS: "Inspection under way",
  TO_FIX: "Defects to fix",
  TO_CHECK: "Fixed — to check",
  READY: "Ready for check-in",
};
export const readinessStyles: Record<Readiness, string> = {
  NOT_PLANNED: "bg-ink-50 text-ink-500 ring-1 ring-ink-200",
  PLANNED: "bg-[#e6f0fb] text-[#1d5fa8]",
  IN_PROGRESS: "bg-[#e6f0fb] text-[#1d5fa8]",
  TO_FIX: "bg-[#fbd5dc] text-[#8f1d35]",
  TO_CHECK: "bg-[#fde3c4] text-[#8a4b00]",
  READY: "bg-[#d9f99d] text-[#2f4a00]",
};

/**
 * Where an apartment stands, worked out on read (nothing derived is stored):
 * from its latest inspection and its defects at the event. Ready once the
 * inspection is done and no defect stops the check-in.
 */
export function readinessOf(latest: { status: InspectionStatus } | null, defects: { severity: DefectSeverity; status: DefectStatus }[]): Readiness {
  if (!latest) return "NOT_PLANNED";
  if (latest.status === "PLANNED") return "PLANNED";
  if (latest.status === "IN_PROGRESS") return "IN_PROGRESS";
  const blocking = defects.filter(blocksCheckIn);
  if (blocking.some((defect) => defect.status === "OPEN")) return "TO_FIX";
  if (blocking.length) return "TO_CHECK";
  return "READY";
}

/**
 * A checklist with one more item, in the area of that name (any case) and kind — or a new area at
 * the end of that kind's areas. Used for an item an inspector suggests (doc §6.10).
 */
export function withItem(sections: ChecklistSection[], kind: ChecklistSection["kind"], area: string, item: ChecklistItem): ChecklistSection[] {
  const at = sections.findIndex((section) => section.kind === kind && section.area.trim().toLowerCase() === area.trim().toLowerCase());
  if (at >= 0) return sections.map((section, index) => (index === at ? { ...section, items: [...section.items, item] } : section));
  const lastOfKind = sections.map((section) => section.kind).lastIndexOf(kind);
  const added: ChecklistSection = { id: newId(), kind, area: area.trim(), items: [item] };
  return lastOfKind < 0 ? [...sections, added] : [...sections.slice(0, lastOfKind + 1), added, ...sections.slice(lastOfKind + 1)];
}

/**
 * A defect as it reads anywhere — the inbox, a task, a report (the owner 2026-11-29: "If the person
 * does not give proper notes you would have no idea what 'missing' is"): the checklist item it was
 * found on goes first, unless the words already name it. "Missing" on the bedside lamp reads
 * "Bedside lamp — Missing".
 */
export function defectHeadline(description: string, itemLabel: string | null | undefined) {
  if (!itemLabel) return description;
  const name = itemLabel.replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase();
  return description.toLowerCase().includes(name) ? description : `${itemLabel} — ${description}`;
}

/** Rooms in the order a building is walked: 2 before 10, 101 before 201; ours by number where it has none. */
export function compareUnits(a: { unitNumber: string | null; slotNumber: number }, b: { unitNumber: string | null; slotNumber: number }) {
  if (a.unitNumber && b.unitNumber) return a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true });
  if (a.unitNumber || b.unitNumber) return a.unitNumber ? -1 : 1;
  return a.slotNumber - b.slotNumber;
}

/** A missing item, written for the defect: "2 missing Spoons (Kitchen)". */
export const missingText = (label: string, missing: number, area: string) => `${missing} missing ${label.replace(/\s*\(\s*\d*\s*\)\s*$/, "")} (${area})`;

/**
 * How to check the safety items (Ami, 2026-12-11: "How do we know if there is a carbon monoxide
 * alarm and if it's working? Should each unit have a fire extinguisher by law? Safety = water
 * heater?"). Written for Los Angeles (California rules); a property's list can change them.
 */
const safetyHints: Record<string, string> = {
  "Smoke alarm": "Press and hold its test button — it beeps loudly. Every bedroom and the hall outside should have one.",
  "Carbon monoxide alarm":
    "Press and hold its test button — it beeps (often a combined smoke + CO alarm, marked \"CO\"). Required by California law where there is gas, a fireplace or an attached garage; N/A if the apartment has none of these.",
  "Fire extinguisher": "Not required inside each apartment — buildings keep theirs in the halls. If there is one: the needle on its gauge is in the green. None in the apartment: N/A.",
  "Water heater": "Hot water comes within a minute, no leak or puddle under the tank, and the tank is strapped to the wall (a California earthquake rule) — that is why it is under Safety.",
};
/** How to check an item: its own, else the standard one for its name — so lists made before hints existed get them too. */
export const hintOf = (item: Pick<ChecklistItem, "label" | "hint">) => item.hint ?? safetyHints[item.label] ?? null;
const withHint = (item: ChecklistItem): ChecklistItem => (safetyHints[item.label] ? { ...item, hint: safetyHints[item.label] } : item);

const items = (...rows: (string | [string, number])[]): ChecklistItem[] =>
  rows.map((row) => (Array.isArray(row) ? { id: newId(), label: row[0], expected: row[1] } : { id: newId(), label: row, expected: null }));

/**
 * The standard apartment checklist. Built from the check-in inspection sheets used at EXPO Osaka
 * 2025 (Bay Wheel, Eslead, moco), then made for apartments in the United States — Los Angeles for
 * LA28 (the owner, 2026-11-29: "Lets remove rice cooker. That was for Japan"): what was Japanese
 * (rice cooker, chopsticks, room slippers, shoehorn, sanitary box, drying rack) is out; what a US
 * apartment has and an inspector should see (dishwasher, oven, garbage disposal, dryer, smoke and
 * carbon monoxide alarms, thermostat, blinds) is in; floors, walls and ceilings are checked in every
 * room. Kept in OS and changed there; counts are a starting point — each property is adjusted to
 * what is there.
 */
export function standardChecklist(): ChecklistSection[] {
  const section = (kind: ChecklistSection["kind"], area: string, list: ChecklistItem[]): ChecklistSection => ({ id: newId(), kind, area, items: list });
  const surfaces = "Floor, walls and ceiling";
  return [
    section("facility", "Entrance", items("Main door and lock", "Doorbell / intercom", "Light", surfaces, "Smoke alarm").map(withHint)),
    section(
      "facility",
      "Living room",
      items("Light", surfaces, "Windows and blinds", "AC and heating", "Thermostat", "Wi-Fi", "TV").map((item) => (item.label === "Wi-Fi" ? { ...item, speedTest: true } : item)),
    ),
    section("facility", "Bedroom", items("Door", "Light", surfaces, "Windows and blinds", "Closet", "Smoke alarm").map(withHint)),
    section(
      "facility",
      "Kitchen",
      items("Light", surfaces, "Stove", "Oven", "Range hood (fan and light)", "Refrigerator and freezer", "Dishwasher", "Sink and faucet", "Garbage disposal", "Cabinets and drawers"),
    ),
    section("facility", "Bathroom", items("Toilet (seat and flushing)", "Shower / tub and hot water", "Sink and faucet", "Light", surfaces, "Mirror", "Exhaust fan")),
    section("facility", "Laundry", items("Washer", "Dryer")),
    section("facility", "Safety", items("Carbon monoxide alarm", "Fire extinguisher", "Water heater").map((item) => ({ ...item, hint: safetyHints[item.label] }))),
    section("facility", "Balcony / patio", items("Light", surfaces, "Door and lock")),
    section("inventory", "Entrance", items(["Keys / fobs", 2])),
    section(
      "inventory",
      "Living room",
      items(["TV remote", 1], ["Sofa", 1], ["Coffee table", 1], ["Dining table", 1], ["Dining chairs", 4], ["Lamp", 1], ["Vacuum cleaner", 1], ["Trash can", 1], ["Guest guide", 1]),
    ),
    section(
      "inventory",
      "Bedroom",
      items(["Bed", 1], ["Mattress protector", 1], ["Sheet set", 1], ["Pillows", 2], ["Pillowcases", 2], ["Comforter / duvet", 1], ["Nightstand", 1], ["Bedside lamp", 1], ["Hangers", 10], ["Iron and ironing board", 1], ["Trash can", 1]),
    ),
    section(
      "inventory",
      "Kitchen",
      items(
        ["Refrigerator", 1],
        ["Microwave", 1],
        ["Coffee maker", 1],
        ["Electric kettle", 1],
        ["Toaster", 1],
        ["Frying pan", 1],
        ["Saucepans", 2],
        ["Baking sheet", 1],
        ["Dinner plates", 4],
        ["Side plates", 4],
        ["Bowls", 4],
        ["Mugs", 4],
        ["Glasses", 4],
        ["Wine glasses", 4],
        ["Forks", 4],
        ["Knives", 4],
        ["Spoons", 4],
        ["Teaspoons", 4],
        ["Chef's knife", 1],
        ["Cutting board", 1],
        ["Spatula", 1],
        ["Serving spoon", 1],
        ["Colander", 1],
        ["Can opener", 1],
        ["Bottle / wine opener", 1],
        ["Dish rack", 1],
        ["Dish soap", 1],
        ["Dishwasher detergent", 1],
        ["Sponge", 1],
        ["Paper towel roll", 1],
        ["Salt and pepper", 1],
        ["Trash can", 1],
      ),
    ),
    section(
      "inventory",
      "Bathroom",
      items(["Bath towels", 2], ["Hand towels", 2], ["Washcloths", 2], ["Bath mat", 1], ["Hair dryer", 1], ["Hand soap", 1], ["Shampoo", 1], ["Conditioner", 1], ["Body wash", 1], ["Toilet paper rolls", 2], ["Toilet brush", 1], ["Plunger", 1], ["Trash can", 1]),
    ),
    section("inventory", "Laundry", items(["Laundry detergent", 1], ["Laundry basket", 1])),
    section("inventory", "Safety", items(["First aid kit", 1], ["Flashlight", 1])),
  ];
}

/** One answer on an inspection sheet, as compared at check-out. */
export type SheetAnswer = { ok: boolean | null; count: number | null; notApplicable: boolean };

/** A difference between the room as the guests found it and as they left it (doc §6.12). */
export type CheckoutFinding = {
  /** "item:<id>" or "defect:<id>" — what the office's decision is kept against. */
  key: string;
  itemId: string | null;
  area: string | null;
  label: string;
  kind: "broken" | "missing" | "damage";
  before: string | null;
  after: string | null;
  /** The defect the inspector wrote for it at check-out, if any. */
  defectIds: string[];
};

/**
 * The check-out comparison (doc §6.12, the owner: "if anything breaks or anything changes when they
 * check out and we do the checkout inspection, then we know that it was them"): item by item, what
 * worked at check-in and does not now, and fewer of a thing than there were; then every defect the
 * inspector added at check-out that is not on such an item — new damage. What was already wrong at
 * check-in is not a difference.
 */
export function compareCheckout(
  checklist: ChecklistSection[],
  before: Map<string, SheetAnswer>,
  after: Map<string, SheetAnswer>,
  defects: { id: string; itemId: string | null; area: string | null; headline: string }[],
): CheckoutFinding[] {
  const findings: CheckoutFinding[] = [];
  for (const section of checklist) {
    for (const item of section.items) {
      const was = before.get(item.id);
      const now = after.get(item.id);
      if (!now || now.notApplicable) continue;
      if (section.kind === "facility") {
        if (now.ok === false && was?.ok !== false)
          findings.push({ key: `item:${item.id}`, itemId: item.id, area: section.area, label: item.label, kind: "broken", before: was?.ok === true ? "Worked" : "Not checked", after: "Not right", defectIds: [] });
      } else {
        const had = was && !was.notApplicable && was.count !== null ? was.count : item.expected;
        if (now.count !== null && had !== null && now.count < had)
          findings.push({ key: `item:${item.id}`, itemId: item.id, area: section.area, label: item.label, kind: "missing", before: String(had), after: String(now.count), defectIds: [] });
      }
    }
  }
  for (const defect of defects) {
    const onItem = defect.itemId ? findings.find((finding) => finding.itemId === defect.itemId) : undefined;
    if (onItem) onItem.defectIds.push(defect.id);
    else findings.push({ key: `defect:${defect.id}`, itemId: defect.itemId, area: defect.area, label: defect.headline, kind: "damage", before: null, after: null, defectIds: [defect.id] });
  }
  return findings;
}

/**
 * The checklist room by room (the owner 2026-11-30: "keep kitchen and kitchen together … It's much more
 * practical when we're in a unit to stay in one room before moving on"): each area once, in the order
 * it first comes, with what should work and what should be there under it.
 */
export function byArea(sections: ChecklistSection[]) {
  const areas: { area: string; facility: ChecklistSection | null; inventory: ChecklistSection | null }[] = [];
  for (const section of sections) {
    const key = section.area.trim().toLowerCase();
    let entry = areas.find((one) => one.area.trim().toLowerCase() === key);
    if (!entry) {
      entry = { area: section.area, facility: null, inventory: null };
      areas.push(entry);
    }
    const current = entry[section.kind];
    entry[section.kind] = current ? { ...current, items: [...current.items, ...section.items] } : section;
  }
  return areas;
}
