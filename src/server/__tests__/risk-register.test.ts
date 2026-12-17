import { describe, expect, it } from "vitest";

import { riskBand, starterRisks } from "~/lib/risks";
import { riskRegister } from "~/server/risks";

const row = (fields: Record<string, unknown>) => ({
  id: "r1",
  key: null,
  title: "",
  category: "Money",
  description: null,
  likelihood: 1,
  impact: 1,
  residualLikelihood: null,
  residualImpact: null,
  owner: null,
  controls: null,
  legal: null,
  status: "OPEN",
  hidden: false,
  updatedById: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...fields,
});
const register = (rows: ReturnType<typeof row>[]) => riskRegister({ risk: { findMany: async () => rows } } as never);

describe("the risk register", () => {
  it("bands scores the usual 5×5 way", () => {
    expect([riskBand(4), riskBand(5), riskBand(10), riskBand(15), riskBand(25)]).toEqual(["low", "medium", "high", "critical", "critical"]);
  });

  it("starts with every starting risk, as written", async () => {
    const risks = await register([]);
    expect(risks).toHaveLength(starterRisks.length);
    expect(risks.every((risk) => risk.starter && risk.id === null)).toBe(true);
  });

  it("uses the board's own scores for a starting risk, keeps hidden ones flagged, and adds their own", async () => {
    const risks = await register([
      row({ id: "a", key: "pandemic", title: "Pandemic", likelihood: 4, impact: 5, owner: "Volki" }),
      row({ id: "b", key: "fraud", title: "Payment fraud", hidden: true }),
      row({ id: "c", title: "Our own risk", likelihood: 2, impact: 2 }),
    ]);
    const pandemic = risks.find((risk) => risk.ref === "pandemic")!;
    expect([pandemic.likelihood, pandemic.impact, pandemic.owner, pandemic.scenario]).toEqual([4, 5, "Volki", "event"]);
    expect(risks.find((risk) => risk.ref === "fraud")!.hidden).toBe(true);
    const own = risks.find((risk) => risk.ref === "c")!;
    expect([own.starter, own.title]).toEqual([false, "Our own risk"]);
    expect(risks).toHaveLength(starterRisks.length + 1);
  });
});
