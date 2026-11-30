import { describe, expect, it } from "vitest";

import { blocksCheckIn, checklistInput, missingText, readinessOf, standardChecklist, withItem, defectHeadline, compareUnits, compareCheckout, byArea, type ChecklistSection, type SheetAnswer } from "~/lib/inspections";

describe("apartment readiness (doc §6.10)", () => {
  it("follows the inspection until it is done", () => {
    expect(readinessOf(null, [])).toBe("NOT_PLANNED");
    expect(readinessOf({ status: "PLANNED" }, [])).toBe("PLANNED");
    expect(readinessOf({ status: "IN_PROGRESS" }, [])).toBe("IN_PROGRESS");
    expect(readinessOf({ status: "DONE" }, [])).toBe("READY");
  });

  it("is held back by fix-before-check-in and unjudged defects only", () => {
    expect(readinessOf({ status: "DONE" }, [{ severity: "MUST_FIX", status: "OPEN" }, { severity: "DOCUMENT", status: "OPEN" }])).toBe("READY");
    expect(readinessOf({ status: "DONE" }, [{ severity: "BEFORE_CHECK_IN", status: "OPEN" }])).toBe("TO_FIX");
    expect(readinessOf({ status: "DONE" }, [{ severity: "NOT_SURE", status: "OPEN" }])).toBe("TO_FIX");
    expect(readinessOf({ status: "DONE" }, [{ severity: "BEFORE_CHECK_IN", status: "FIXED" }])).toBe("TO_CHECK");
    expect(readinessOf({ status: "DONE" }, [{ severity: "BEFORE_CHECK_IN", status: "CHECKED" }])).toBe("READY");
    expect(blocksCheckIn({ severity: "NOT_SURE", status: "CHECKED" })).toBe(false);
  });

  it("writes a missing item for the defect", () => {
    expect(missingText("Knives", 2, "Kitchen")).toBe("2 missing Knives (Kitchen)");
    expect(missingText("Room slippers ( 4 )", 1, "Entrance")).toBe("1 missing Room slippers (Entrance)");
  });

  it("starts from a valid standard checklist", () => {
    const sections = standardChecklist();
    expect(checklistInput.safeParse(sections).success).toBe(true);
    expect(sections.some((section) => section.kind === "facility")).toBe(true);
    expect(sections.some((section) => section.kind === "inventory" && section.items.some((item) => item.label === "Knives" && item.expected === 4))).toBe(true);
  });
});

describe("withItem", () => {
  const base: ChecklistSection[] = [
    { id: "a", kind: "facility", area: "Kitchen", items: [] },
    { id: "b", kind: "inventory", area: "Kitchen", items: [{ id: "k", label: "Knives", expected: 4 }] },
    { id: "c", kind: "inventory", area: "Bedroom", items: [] },
  ];
  it("adds to the area of that name and kind", () => {
    const out = withItem(base, "inventory", "kitchen ", { id: "d", label: "Dessert forks", expected: 6 });
    expect(out[1]!.items.map((item) => item.label)).toEqual(["Knives", "Dessert forks"]);
    expect(out[0]!.items).toEqual([]);
  });
  it("makes a new area after the last of that kind", () => {
    const out = withItem(base, "facility", "Terrace", { id: "e", label: "Awning", expected: null });
    expect(out.map((section) => section.area)).toEqual(["Kitchen", "Terrace", "Kitchen", "Bedroom"]);
  });
});

describe("defectHeadline", () => {
  it("puts the item first when the words do not name it", () => {
    expect(defectHeadline("Missing", "Bedside lamp")).toBe("Bedside lamp — Missing");
  });
  it("leaves words that already name it", () => {
    expect(defectHeadline("Refrigerator — needs cleaning", "Refrigerator")).toBe("Refrigerator — needs cleaning");
    expect(defectHeadline("1 missing Hangers (Bedroom)", "Hangers")).toBe("1 missing Hangers (Bedroom)");
    expect(defectHeadline("Light flickers", "Light (above the sink)")).toBe("Light flickers");
  });
  it("leaves a defect with no item", () => {
    expect(defectHeadline("Bad smell", null)).toBe("Bad smell");
  });
});

describe("compareUnits", () => {
  it("walks the building in number order", () => {
    const rooms = [{ unitNumber: "201", slotNumber: 1 }, { unitNumber: "12", slotNumber: 2 }, { unitNumber: "102", slotNumber: 3 }, { unitNumber: null, slotNumber: 4 }];
    expect([...rooms].sort(compareUnits).map((room) => room.unitNumber)).toEqual(["12", "102", "201", null]);
  });
});

describe("compareCheckout", () => {
  const checklist: ChecklistSection[] = [
    { id: "f", kind: "facility", area: "Kitchen", items: [{ id: "stove", label: "Stove", expected: null }, { id: "hood", label: "Range hood", expected: null }] },
    { id: "i", kind: "inventory", area: "Kitchen", items: [{ id: "knives", label: "Knives", expected: 4 }, { id: "mugs", label: "Mugs", expected: 4 }] },
  ];
  const answer = (ok: boolean | null, count: number | null = null): SheetAnswer => ({ ok, count, notApplicable: false });
  it("finds what broke and what went missing, not what was already wrong", () => {
    const before = new Map([["stove", answer(true)], ["hood", answer(false)], ["knives", answer(true, 4)], ["mugs", answer(false, 3)]]);
    const after = new Map([["stove", answer(false)], ["hood", answer(false)], ["knives", answer(false, 2)], ["mugs", answer(false, 3)]]);
    const found = compareCheckout(checklist, before, after, []);
    expect(found.map((one) => `${one.kind} ${one.label} ${one.before}→${one.after}`)).toEqual(["broken Stove Worked→Not right", "missing Knives 4→2"]);
  });
  it("puts a defect on its item, and a loose one as new damage", () => {
    const before = new Map([["stove", answer(true)]]);
    const after = new Map([["stove", answer(false)]]);
    const found = compareCheckout(checklist, before, after, [
      { id: "d1", itemId: "stove", area: "Kitchen", headline: "Stove — burner cracked" },
      { id: "d2", itemId: null, area: "Living room", headline: "Wine stain on the sofa" },
    ]);
    expect(found.map((one) => [one.key, one.defectIds])).toEqual([["item:stove", ["d1"]], ["defect:d2", ["d2"]]]);
  });
});

describe("byArea", () => {
  it("keeps each room together, in the order it first comes", () => {
    const areas = byArea([
      { id: "1", kind: "facility", area: "Kitchen", items: [] },
      { id: "2", kind: "facility", area: "Bathroom", items: [] },
      { id: "3", kind: "inventory", area: "kitchen", items: [] },
      { id: "4", kind: "inventory", area: "Toilet", items: [] },
    ]);
    expect(areas.map((one) => `${one.area}:${one.facility ? "F" : ""}${one.inventory ? "I" : ""}`)).toEqual(["Kitchen:FI", "Bathroom:F", "Toilet:I"]);
  });
});
