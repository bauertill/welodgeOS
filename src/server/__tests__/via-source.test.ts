import { describe, expect, it } from "vitest";

import { actingVia, logAudit, splitVia } from "~/server/audit";

// Only the summary logAudit would write is needed: a stand-in for the transaction keeps it.
const written = async () => {
  let summary = "";
  const tx = { auditEntry: { create: async ({ data }: { data: { summary: string } }) => ((summary = data.summary), data) } } as never;
  await logAudit(tx, { actorId: "me", entity: "Task", entityId: "t1", summary: "Task added: Call Joe" });
  return summary;
};

describe("where Claude got it from", () => {
  it("names the meeting in the history and splits it back out", async () => {
    let summary = "";
    await actingVia.run({ via: "Claude", from: "LA28 sales call, 15 Dec 2026" }, async () => {
      summary = await written();
    });
    expect(summary).toBe("Task added: Call Joe — via Claude, from “LA28 sales call, 15 Dec 2026”");
    expect(splitVia(summary)).toEqual({ summary: "Task added: Call Joe", viaClaude: true, from: "LA28 sales call, 15 Dec 2026" });
  });

  it("keeps the older lines, with no meeting", () => {
    expect(splitVia("Task added: Call Joe — via Claude")).toEqual({ summary: "Task added: Call Joe", viaClaude: true, from: null });
    expect(splitVia("Task added: Call Joe")).toEqual({ summary: "Task added: Call Joe", viaClaude: false, from: null });
  });
});
