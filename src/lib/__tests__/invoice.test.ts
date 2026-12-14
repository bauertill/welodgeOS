import { describe, expect, it } from "vitest";

import { invoiceCity, invoiceDueOn, invoiceFileName, invoiceText, purchaseOrder } from "~/lib/invoice";

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("client invoice wording (doc §7.2)", () => {
  it("words the BBC's first instalment as R0234 was", () => {
    expect(
      invoiceText({
        eventCode: "SOL28",
        city: "Los Angeles",
        rooms: [
          { property: "Hotel Carmel", roomType: "Queen Room", rooms: 26 },
          { property: "Hotel Carmel", roomType: "King Room", rooms: 13 },
          { property: "Hotel Carmel", roomType: "Double Queen Room", rooms: 5 },
        ],
        totalCents: 42964000,
        currency: "USD",
        dueOn: d("2026-10-13"),
        instalment: 1,
        percentBasisPoints: 2000,
        amountCents: 8592800,
      }),
    ).toBe(
      "SOL28\nAccommodation in Los Angeles\n\nHotel Carmel:\n26 x Queen Room\n13 x King Room\n5 x Double Queen Room\n\nAccommodation cost as per attached list\nTotal Cost: $429,640.00\n\nSettlement Date:\n13 October 2026\n\n1st Installment:\n20% Payment = $85,928.00\n\nVAT rate of 0% included in total amount",
    );
  });

  it("dues an on-signature payment seven days after the invoice, any other on its own date", () => {
    expect(invoiceDueOn({ dueOn: d("2026-10-06"), onSignature: true }, d("2026-10-06"))).toEqual(d("2026-10-13"));
    expect(invoiceDueOn({ dueOn: d("2027-06-15"), onSignature: false }, d("2027-05-01"))).toEqual(d("2027-06-15"));
    expect(invoiceDueOn({ dueOn: d("2027-06-15"), onSignature: false }, d("2027-06-20"))).toEqual(d("2027-06-27"));
  });

  it("finds the client's PO and names the file as on the shared drive", () => {
    expect(purchaseOrder("Email invoices to ap@client.com, quoting PO 4500123")).toBe("PO4500123");
    expect(purchaseOrder(null, "PO4300207642")).toBe("PO4300207642");
    expect(purchaseOrder("Upload to their portal")).toBe("");
    expect(invoiceFileName("R0234", "BBC", 8592800, "USD", d("2026-10-13"))).toBe("R0234_BBC_$85,928.00_261013.pdf");
  });
});

describe("an event in several cities (doc §7.2)", () => {
  it("heads the invoice with the hotel's city, as R0254 was", () => {
    const where = invoiceCity("Many", [{ city: "Rio" }, { city: "Rio" }]);
    expect(where).toEqual({ city: "Rio", multiCity: true });
    expect(invoiceCity("Los Angeles", [{ city: "Santa Monica" }])).toEqual({ city: "Los Angeles", multiCity: false });
    const text = invoiceText({ eventCode: "WWC", ...where, rooms: [{ property: "Othon Palace Copacabana Rio", roomType: "Run of House Rooms", rooms: 16 }], totalCents: 29070200, currency: "USD", dueOn: d("2026-12-09"), instalment: 1, percentBasisPoints: 2500, amountCents: 7267550 });
    expect(text.split("\n\n")[0]).toBe("WWC - Rio Accommodation (1st Inst)");
  });
});
