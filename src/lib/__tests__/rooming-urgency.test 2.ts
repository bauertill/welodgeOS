import { describe, expect, it } from "vitest";

import { roomingUrgency } from "~/lib/rooming";

describe("how pressing a rooming list is (doc §6.9, Operations)", () => {
  const today = "2028-06-01";
  it("is never pressing once done", () => {
    expect(roomingUrgency({ done: true, deadline: "2028-05-01", firstArrival: "2028-06-02" }, today)).toBeNull();
  });
  it("is overdue past the hotel's deadline, or once guests arrive", () => {
    expect(roomingUrgency({ done: false, deadline: "2028-05-31", firstArrival: null }, today)).toBe("overdue");
    expect(roomingUrgency({ done: false, deadline: null, firstArrival: "2028-06-01" }, today)).toBe("overdue");
  });
  it("is urgent with the deadline within a week or arrivals within two", () => {
    expect(roomingUrgency({ done: false, deadline: "2028-06-08", firstArrival: null }, today)).toBe("urgent");
    expect(roomingUrgency({ done: false, deadline: null, firstArrival: "2028-06-15" }, today)).toBe("urgent");
  });
  it("is soon within three weeks of the deadline or a month of arrivals, else not pressing", () => {
    expect(roomingUrgency({ done: false, deadline: "2028-06-20", firstArrival: null }, today)).toBe("soon");
    expect(roomingUrgency({ done: false, deadline: null, firstArrival: "2028-07-01" }, today)).toBe("soon");
    expect(roomingUrgency({ done: false, deadline: null, firstArrival: "2028-07-20" }, today)).toBeNull();
  });
});
