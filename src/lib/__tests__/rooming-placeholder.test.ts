import { describe, expect, it } from "vitest";

import { endsEarly, isPlaceholderName } from "~/lib/rooming";

describe("isPlaceholderName — words where a name is not known yet (the owner, 2026-12-09)", () => {
  it.each(["Empty", "TBC", "tbc tbc", "To be confirmed", "Guest 2", "XXX", "?", "-", "N/A", "Name TBC", "Room empty", ""])("%s is nobody", (name) => {
    expect(isPlaceholderName(name)).toBe(true);
  });
  it.each(["Ami Suzuki", "Tbilisi", "Emptyson", "Freeman", "Guest House", "Xavier", "Na Li", "Nn Smith"])("%s is a person", (name) => {
    expect(isPlaceholderName(name)).toBe(false);
  });
});

describe("endsEarly — a stay of 'Empty' after does not count as the next guest", () => {
  const room = (next: string) => ({
    booked: [{ checkIn: "2027-06-01", checkOut: "2027-08-01" }],
    stays: [
      { id: "a", checkIn: "2027-06-01", guests: [{ firstName: "Ami", lastName: "Suzuki" }] },
      { id: "b", checkIn: "2027-06-30", guests: [{ firstName: next, lastName: "" }] },
    ],
  });
  const stay = { id: "a", checkIn: "2027-06-01", checkOut: "2027-06-30" };
  it("asks why when only 'Empty' follows", () => expect(endsEarly(room("Empty"), stay)).not.toBeNull());
  it("does not ask when a guest follows", () => expect(endsEarly(room("Lea Meier"), stay)).toBeNull());
});
