import { describe, expect, it } from "vitest";

import { cancellableAmount } from "~/lib/finance";

const nights = (slot: string, type: string, count: number) => Array.from({ length: count }, () => ({ slotId: slot, roomType: type }));

describe("cancellableAmount", () => {
  const held = [...nights("a", "3 Bedroom Apartment", 21), ...nights("b", "3 Bedroom Apartment", 21), ...nights("c", "Townhouse", 21)];

  it("takes the share of every night and room, rounded down", () => {
    expect(cancellableAmount(held, 1000, null)).toEqual({ heldNights: 63, heldRooms: 3, nights: 6, rooms: 0, typeMatched: null });
  });

  it("counts only the room type the cut-off names", () => {
    expect(cancellableAmount(held, 5000, "3 bedroom apartment")).toMatchObject({ heldNights: 42, heldRooms: 2, nights: 21, rooms: 1, typeMatched: true });
  });

  it("counts every room when the named type matches none, and says so", () => {
    expect(cancellableAmount(held, 2500, "ROH")).toMatchObject({ heldNights: 63, typeMatched: false });
  });

  it("has nothing to say without a share or without rooms", () => {
    expect(cancellableAmount(held, null, null)).toBeNull();
    expect(cancellableAmount([], 1000, null)).toBeNull();
  });
});
