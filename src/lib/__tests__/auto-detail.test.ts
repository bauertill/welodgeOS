import { describe, expect, it } from "vitest";

import { autoDetailOf } from "~/lib/stages";

describe("autoDetailOf", () => {
  const base = { quotations: [], contactTasks: [], status: "CONTRACTED" as const };

  it("says Contracted for a contracted property with no quotation", () => {
    expect(autoDetailOf({ ...base, contracted: true })).toBe("CONTRACTED");
  });

  it("puts Contracted ahead of a quote received", () => {
    expect(autoDetailOf({ ...base, contracted: true, quotations: [{ status: "ACCEPTED", validUntil: null }] })).toBe("CONTRACTED");
  });

  it("keeps the quote statuses for properties not contracted", () => {
    expect(autoDetailOf({ ...base, status: "SHORTLISTED", quotations: [{ status: "RECEIVED" as never, validUntil: null }] })).toBe("QUOTE_RECEIVED");
    expect(autoDetailOf({ ...base, status: "SHORTLISTED" })).toBeNull();
  });
});
