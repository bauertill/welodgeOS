import { env } from "~/env";

/**
 * AbaNinja, where We Lodge AG (Switzerland) makes its client invoices (doc §7.2, the owner
 * 2026-12-14). OS reads its customers and products and makes invoices there with a token
 * and the company's account; AbaNinja numbers them (R0234…) and makes the PDF.
 * The API: https://docs.abaninja.ch — https://api.abaninja.ch, a bearer token, the account in
 * every path. Never logs the token.
 */
const BASE = "https://api.abaninja.ch";

export const abaninjaConfigured = () => Boolean(env.ABANINJA_API_TOKEN && env.ABANINJA_ACCOUNT_UUID);

export class AbaNinjaError extends Error {}

async function call<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  if (!abaninjaConfigured()) throw new AbaNinjaError("AbaNinja is not connected on this site.");
  const response = await fetch(`${BASE}/accounts/${env.ABANINJA_ACCOUNT_UUID}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.ABANINJA_API_TOKEN}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: said below with the status.
  }
  if (!response.ok) {
    const said = json as { message?: string; error_description?: string; detail?: unknown } | null;
    const detail = said?.detail && typeof said.detail === "object" ? ` ${JSON.stringify(said.detail).slice(0, 400)}` : "";
    throw new AbaNinjaError(`AbaNinja said: ${said?.message ?? said?.error_description ?? `error ${response.status}`}${detail}`);
  }
  return json as T;
}

export type AbaNinjaCustomer = { companyUuid: string; addressUuid: string; customerNumber: string; name: string; city: string | null; kind: "company" | "person" };

type RawAddress = {
  uuid: string;
  type?: string;
  customer_number?: string | null;
  company_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  isArchived?: boolean;
  addresses?: { uuid: string; city?: string | null }[];
};

/** Every customer — companies and people — with their first address, for choosing one (a few hundred). */
export async function abaninjaCustomers(): Promise<AbaNinjaCustomer[]> {
  const [companies, persons] = await Promise.all([
    call<{ data: RawAddress[] }>("GET", "addresses/v2/companies?perPage=1000"),
    call<{ data: RawAddress[] }>("GET", "addresses/v2/persons?perPage=1000"),
  ]);
  const shape = (kind: "company" | "person") => (one: RawAddress) => ({
    companyUuid: one.uuid,
    addressUuid: one.addresses?.[0]?.uuid ?? "",
    customerNumber: one.customer_number ?? "",
    name: kind === "company" ? (one.company_name ?? "") : [one.first_name, one.last_name].filter(Boolean).join(" "),
    city: one.addresses?.[0]?.city ?? null,
    kind,
  });
  return [...companies.data.filter((one) => !one.isArchived).map(shape("company")), ...persons.data.filter((one) => !one.isArchived).map(shape("person"))]
    .filter((one) => one.addressUuid)
    .sort((a, b) => a.name.localeCompare(b.name));
}

type RawProduct = { uuid: string; productKey: string; taxRate: number; taxRateUuid: string; productUnit: { uuid: string; isocode: string } };

/** The product an event's invoices are booked on ("D0008"), with its VAT and unit — none when AbaNinja has no such product. */
export async function abaninjaProduct(code: string) {
  const products = await call<{ data: RawProduct[] }>("GET", "products/v2/products?perPage=1000");
  const product = products.data.find((one) => one.productKey.trim().toUpperCase() === code.trim().toUpperCase());
  return product ? { uuid: product.uuid, code: product.productKey, vatUuid: product.taxRateUuid, vatPercent: product.taxRate, unitUuid: product.productUnit.uuid } : null;
}

export type InvoiceToMake = {
  customer: { companyUuid: string; addressUuid: string; kind: "company" | "person" };
  product: NonNullable<Awaited<ReturnType<typeof abaninjaProduct>>>;
  currency: string;
  /** In minor units: 8592800 is 85,928.00. */
  amountCents: number;
  text: string;
  reference: string;
  invoiceDate: string;
  dueDate: string;
};

function invoiceBody(invoice: InvoiceToMake) {
  return {
    currencyCode: invoice.currency,
    reference: invoice.reference,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    pricesIncludeVat: true,
    receiver:
      invoice.customer.kind === "company"
        ? { companyUuid: invoice.customer.companyUuid, addressUuid: invoice.customer.addressUuid }
        : { personUuid: invoice.customer.companyUuid, addressUuid: invoice.customer.addressUuid },
    positions: [
      {
        kind: "product",
        positionNumber: 1,
        productUuid: invoice.product.uuid,
        productDescription: invoice.text,
        quantity: 1,
        unitUuid: invoice.product.unitUuid,
        singlePrice: invoice.amountCents / 100,
        vatUuid: invoice.product.vatUuid,
      },
    ],
  };
}

type RawInvoice = { uuid: string; invoiceNumber: string | null; documentTotal: number; status: string };

/**
 * We Lodge AG's own AbaNinja company. Only the live site makes invoices there; staging and a
 * computer are pointed at the test company (the owner, 2026-12-14: "lets do a test company in
 * abaninja first") — every invoice takes a real number, so a test there would leave a gap.
 */
const WE_LODGE_AG = "33666598-e413-4177-8ef9-9a8b45003303";
export const isRealCompany = () => env.ABANINJA_ACCOUNT_UUID === WE_LODGE_AG;
export const testingSite = () => process.env.VERCEL_ENV !== "production";

/** Make the invoice in AbaNinja: it is numbered there. */
export async function createAbaninjaInvoice(invoice: InvoiceToMake) {
  if (isRealCompany() && testingSite())
    throw new AbaNinjaError("This is a test site, connected to We Lodge AG's real AbaNinja. Point it at the AbaNinja test company to make invoices here.");
  const made = await call<{ data: { documents?: RawInvoice[] } | RawInvoice[] | RawInvoice }>("POST", "documents/v2/invoices", { documents: [invoiceBody(invoice)] });
  const data = made.data;
  const one = Array.isArray(data) ? data[0] : "documents" in data && data.documents ? data.documents[0] : (data as RawInvoice);
  if (!one?.uuid) throw new AbaNinjaError("AbaNinja did not say which invoice it made — look in AbaNinja before trying again.");
  // The number may be given a moment after; read it back.
  const read = await call<{ data: { documents: RawInvoice[] } }>("GET", `documents/v2/invoices/${one.uuid}`);
  const saved = read.data.documents[0] ?? one;
  return { uuid: saved.uuid, number: saved.invoiceNumber, total: saved.documentTotal };
}

/** The invoice's PDF as AbaNinja makes it. */
export async function abaninjaInvoicePdf(invoiceUuid: string) {
  const made = await call<{ data: { downloadUrl: string } }>("PATCH", `documents/v2/invoices/${invoiceUuid}/actions/downloadPdf`);
  const response = await fetch(made.data.downloadUrl, { cache: "no-store" });
  if (!response.ok) throw new AbaNinjaError("AbaNinja's PDF could not be fetched.");
  return new Uint8Array(await response.arrayBuffer());
}
