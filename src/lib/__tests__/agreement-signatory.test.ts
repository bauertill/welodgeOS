import { describe, expect, it } from "vitest";
import { fillAgreement, type AgreementData } from "~/lib/agreement";

const data = (name: string, country: string): AgreementData =>
  ({
    client: { name: "Client Ltd", address: null, signatories: [] },
    currency: "USD",
    event: { name, startDate: new Date("2028-07-14"), endDate: new Date("2028-07-30"), country, city: "Los Angeles" },
    lines: [],
    payments: [],
  }) as unknown as AgreementData;
const template = "{{welodge.represented}}\n\n{{welodge.signature}}\n\n{{event.dates}}";

describe("the client's agreement (doc §4.11)", () => {
  it("is always signed by Raphael, a US event too", () => {
    const text = fillAgreement(template, data("LA28", "USA"));
    expect(text).toContain("Raphael Angelo Dornier");
    expect(text).not.toContain("Volkhard");
  });
  it("puts no 'The' before a code like LA28, but keeps it for a name", () => {
    expect(fillAgreement(template, data("LA28", "USA"))).toContain("\nLA28 in Los Angeles, USA, 2028, currently");
    expect(fillAgreement(template, data("FIFA Women's World Cup", "Brazil"))).toContain("The FIFA Women's World Cup in Los Angeles, Brazil");
  });
});
