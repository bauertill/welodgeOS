import { describe, expect, it } from "vitest";

import { DEFAULT_CLOSING, MAX_HIGHLIGHTS, resolveFactsheet, type FactsheetBase } from "~/lib/factsheet";

const photo = (id: string, categoryId: string | null = null) => ({ id, src: `/p/${id}.jpg`, caption: null, categoryId });
const base: FactsheetBase = {
  name: "Hotel One",
  apartments: false,
  stars: 4,
  address: "1 Main St",
  place: "Los Angeles",
  description: "From the rate card.",
  totalRooms: 40,
  facts: [
    { label: "Check-in", value: "from 15:00" },
    { label: "Breakfast", value: "Included" },
  ],
  amenities: ["WiFi", "Gym"],
  rooms: [
    { id: "king", name: "King", facts: ["1 King"] },
    { id: "twin", name: "Twin", facts: ["2 Twin"] },
  ],
  photos: [photo("a"), photo("b"), photo("plan", "king"), photo("c"), photo("d"), photo("e")],
  nearby: [],
  places: [],
  mapUrl: null,
};

describe("a property's factsheet (doc §3.10)", () => {
  it("left alone, is what OS knows: first photo the cover, untagged photos beside the stay, tagged ones on their room's page", () => {
    const sheet = resolveFactsheet(base, null);
    expect(sheet.title).toBe("Hotel One");
    expect(sheet.intro).toBe("From the rate card.");
    expect(sheet.cover?.id).toBe("a");
    expect(sheet.gallery.map((p) => p.id)).toEqual(["b", "c", "d"]);
    expect(sheet.rooms.find((room) => room.id === "king")?.photos.map((p) => p.id)).toEqual(["plan"]);
    expect(sheet.highlights).toEqual(["WiFi", "Gym", "Breakfast: Included"]);
    expect(sheet.closing).toBe(DEFAULT_CLOSING);
  });

  it("takes the team's words and photos, and an empty box falls back to OS's", () => {
    const sheet = resolveFactsheet(base, {
      title: "  The One  ",
      intro: "   ",
      coverPhotoId: "d",
      galleryPhotoIds: ["e", "missing", "a"],
      highlights: ["Pool", " ", "Spa"],
      rooms: { twin: { hidden: true }, king: { text: "Our favourite", photoIds: ["c"] } },
    });
    expect(sheet.title).toBe("The One");
    expect(sheet.intro).toBe("From the rate card.");
    expect(sheet.cover?.id).toBe("d");
    // A photo removed from the Media tab simply drops out.
    expect(sheet.gallery.map((p) => p.id)).toEqual(["e", "a"]);
    expect(sheet.highlights).toEqual(["Pool", "Spa"]);
    expect(sheet.rooms.map((room) => room.id)).toEqual(["king"]);
    expect(sheet.rooms[0]).toMatchObject({ text: "Our favourite", photos: [{ id: "c" }] });
  });

  it("never lists more than fit on the page", () => {
    const sheet = resolveFactsheet(base, { highlights: Array.from({ length: 20 }, (_, i) => `Line ${i}`) });
    expect(sheet.highlights).toHaveLength(MAX_HIGHLIGHTS);
  });
});
