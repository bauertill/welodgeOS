import Anthropic from "@anthropic-ai/sdk";
import { get } from "@vercel/blob";
import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "generated/prisma";

import { env } from "~/env";
import { isStoredLink, STORED_PREFIX } from "~/lib/file-link";
import { formatDate } from "~/lib/format";
import { signedTermsSchema, type SignedTerms } from "~/lib/signed-terms";

/**
 * Reading a signed agreement's payment and cancellation terms from its PDF (doc §7.1, the owner
 * 2026-12-16), with Claude. The agreement is often corrected by hand after the system drew it
 * up, so the contract — made from the offer — can say something else; this reads what was
 * actually signed. Nothing is changed here: the person compares and chooses.
 */

export const readerConfigured = () => Boolean(env.ANTHROPIC_API_KEY);

/** Claude reads PDFs up to this size here; larger ones are checked by hand. */
const MAX_PDF_BYTES = 20 * 1024 * 1024;

const nullable = (type: string) => ({ type: [type, "null"] });
const day = { type: ["string", "null"], description: "YYYY-MM-DD, or null" };

/** The answer's shape, as JSON schema for structured output (matches signedTermsSchema). */
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["payments", "cancellations", "noCancellation", "total", "currency", "doubts"],
  properties: {
    payments: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["description", "onSignature", "dueOn", "percent", "amount", "clause"],
        properties: {
          description: { type: "string" },
          onSignature: { type: "boolean" },
          dueOn: day,
          percent: { ...nullable("number"), description: "Share of the total, 25 for 25%" },
          amount: { ...nullable("number"), description: "A set amount, when not a share" },
          clause: nullable("string"),
        },
      },
    },
    cancellations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "cutoffOn", "percent", "feePercent", "appliesTo", "roomType", "remarks", "clause"],
        properties: {
          kind: { type: "string", enum: ["ATTRITION", "RELEASE", "CLIENT_CANCELLATION", "OTHER"] },
          cutoffOn: day,
          percent: { ...nullable("number"), description: "Share that may go free of charge until the cut-off, 10 for 10%" },
          feePercent: { ...nullable("number"), description: "Fee that applies from the cut-off, 15 for 15%" },
          appliesTo: nullable("string"),
          roomType: nullable("string"),
          remarks: nullable("string"),
          clause: nullable("string"),
        },
      },
    },
    noCancellation: { type: "boolean" },
    total: nullable("number"),
    currency: nullable("string"),
    doubts: { type: "array", items: { type: "string" } },
  },
};

const INSTRUCTIONS = `You read signed accommodation agreements for We Lodge, which buys rooms from hotels and sells them to companies for events. Extract the payment terms and the cancellation terms exactly as the signed document states them. The document may differ from any template: only what is written in it counts.

Payments: one entry per payment, in the document's order. onSignature is true for a payment due on signing. Give dueOn for a dated payment. percent is the share of the total (25 for 25%); use amount only for a set sum.

Cancellation: one entry per rule with a date.
- A share of rooms or nights that may be reduced or cancelled free of charge until a date: kind ATTRITION, percent that share, cutoffOn that date, feePercent null.
- A fee that applies from a date ("after this date … a handling fee of 15% applies", "from 1 May, 50% is charged"): kind CLIENT_CANCELLATION, cutoffOn the date it starts (the same date as the rule before it when the text says "after this date"), feePercent the fee. Put any condition (for example "only if We Lodge resells the rooms at the same rates") in remarks.
- Rooms handed back to a hotel: RELEASE. Anything else: OTHER.
- Put the clause's wording in remarks, shortened only if long, and its number in clause.
- If the agreement permits no cancellation at all, set noCancellation true and leave cancellations empty.

Dates: use a date written in the document (also one in brackets after a relative term, like "180 days prior to arrival (19 December 2026)"). If only a relative term is given, work it out from dates in the document and say so in doubts; if you cannot, leave the date null and say why in doubts. Never invent a term, a date or an amount.

total and currency: the agreement's total, if it states one. doubts: anything you were not sure of, in plain English.`;

/** The stored file behind an uploaded document's address, read whole. */
async function storedPdf(db: PrismaClient, documentUrl: string) {
  const id = documentUrl.slice(STORED_PREFIX.length).split("/")[0];
  const file = id ? await db.storedFile.findUnique({ where: { id } }) : null;
  if (!file) throw new TRPCError({ code: "NOT_FOUND", message: "The signed PDF is no longer in the file store." });
  if (file.size > MAX_PDF_BYTES) throw new TRPCError({ code: "BAD_REQUEST", message: "The signed PDF is over 20 MB — check its terms by hand." });
  const stored = await get(file.pathname, { access: "private" });
  if (!stored || stored.statusCode !== 200) throw new TRPCError({ code: "NOT_FOUND", message: "The signed PDF is no longer in the file store." });
  const bytes = Buffer.from(await new Response(stored.stream).arrayBuffer());
  const type = stored.blob.contentType || file.contentType || "";
  if (!type.includes("pdf") && !file.name.toLowerCase().endsWith(".pdf")) throw new TRPCError({ code: "BAD_REQUEST", message: "The signed copy is not a PDF — only a PDF can be read." });
  return bytes;
}

/** Read the signed PDF of a contract: what it says about payments and cancellation. */
export async function readSignedTerms(db: PrismaClient, contract: { documentUrl: string | null; signedOn: Date | null; party: string }): Promise<SignedTerms> {
  if (!readerConfigured())
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Reading the PDF needs the AI key (ANTHROPIC_API_KEY) on the site — Till can add it on Vercel." });
  if (!contract.documentUrl) throw new TRPCError({ code: "BAD_REQUEST", message: "There is no signed PDF on this contract yet." });
  if (!isStoredLink(contract.documentUrl)) throw new TRPCError({ code: "BAD_REQUEST", message: "The signed copy is a link to elsewhere — upload the PDF to the contract so it can be read." });
  const pdf = await storedPdf(db, contract.documentUrl);

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "high", format: { type: "json_schema", schema: SCHEMA } },
    system: INSTRUCTIONS,
    messages: [
      {
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf.toString("base64") } },
          {
            type: "text",
            text: `This is a signed ${contract.party === "CLIENT" ? "agreement with a client" : "contract with a supplier"}${contract.signedOn ? `, signed on ${formatDate(contract.signedOn)}` : ""}. Extract its payment and cancellation terms.`,
          },
        ],
      },
    ],
  });
  if (response.stop_reason === "refusal") throw new TRPCError({ code: "BAD_REQUEST", message: "The PDF could not be read — check its terms by hand." });
  if (response.stop_reason === "max_tokens") throw new TRPCError({ code: "BAD_REQUEST", message: "The PDF's terms were too long to read in one go — check them by hand." });
  const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The reading came back unclear — try again, or check by hand." });
  }
  const checked = signedTermsSchema.safeParse(parsed);
  if (!checked.success) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The reading came back unclear — try again, or check by hand." });
  return checked.data;
}
