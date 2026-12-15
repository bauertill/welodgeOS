import { describe, expect, it, vi } from "vitest";

vi.mock("~/env", () => ({ env: {} }));

import { attachmentParts, readMessage } from "~/server/gmail";

const b64 = (text: string) => Buffer.from(text).toString("base64url");

const message = {
  id: "m1",
  payload: {
    mimeType: "multipart/mixed",
    parts: [
      { mimeType: "text/plain", body: { data: b64("Hello"), size: 5 } },
      // A signature logo in the body: not an attachment.
      { mimeType: "image/png", filename: "image001.png", headers: [{ name: "Content-ID", value: "<logo>" }], body: { attachmentId: "a1", size: 4_000 } },
      // A large photo pasted in the body: kept.
      { mimeType: "image/jpeg", filename: "room.jpg", headers: [{ name: "Content-ID", value: "<p1>" }], body: { attachmentId: "a2", size: 900_000 } },
      { mimeType: "application/pdf", filename: "CA signed.pdf", body: { attachmentId: "a3", size: 200_000 } },
      // Over Gmail's limit: left in Gmail.
      { mimeType: "application/zip", filename: "huge.zip", body: { attachmentId: "a4", size: 30 * 1024 * 1024 } },
      // Small enough to come with the message itself.
      { mimeType: "text/csv", filename: "list.csv", body: { data: b64("a,b"), size: 3 } },
    ],
  },
};

describe("Gmail attachments", () => {
  it("keeps real attachments, not logos in the body or files over the limit", () => {
    expect(attachmentParts(message).map((p) => p.filename)).toEqual(["room.jpg", "CA signed.pdf", "list.csv"]);
    expect(attachmentParts(message).find((p) => p.filename === "list.csv")?.data).toBe(b64("a,b"));
  });
  it("still lists every attachment's name on the email", () => {
    expect(readMessage(message).attachmentNames).toEqual(["image001.png", "room.jpg", "CA signed.pdf", "huge.zip", "list.csv"]);
    expect(readMessage(message).bodyText).toBe("Hello");
  });
});
