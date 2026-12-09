"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button, Field, FormError, friendlyError, Input } from "~/app/_components/form";
import { Card } from "~/app/_components/ui";
import { contractingFields, type ContractingKey } from "~/lib/contracting";
import { formatDate, formatMomentInWords } from "~/lib/format";
import { api, type RouterOutputs } from "~/trpc/react";

type Values = Record<ContractingKey, string>;
const label = (key: ContractingKey) => contractingFields.find((field) => field.key === key)!.label;
const groups: { title: string; note?: string; keys: { key: ContractingKey; placeholder?: string; wide?: boolean; type?: string }[] }[] = [
  { title: "Company details", keys: [{ key: "tradeName", placeholder: "Your company's registered name", wide: true }, { key: "vatNumber" }, { key: "registrationNumber" }] },
  {
    title: "Bank details",
    note: "Where we pay you.",
    keys: [{ key: "bankName", wide: true }, { key: "accountHolder", wide: true }, { key: "accountNumber" }, { key: "routingNumber", placeholder: "9 digits" }],
  },
  {
    title: "Who signs",
    keys: [{ key: "signatoryName" }, { key: "signatoryTitle", placeholder: "General Manager" }, { key: "contractEmail", placeholder: "contracts@company.com", wide: true, type: "email" }],
  },
];

/**
 * The page a provider opens from its private link (doc §3.9, the owner 2026-12-03: "a link that we
 * can send to the provider with their contracting details, same as we have it on the clients side"):
 * the legal entity we sign with, its bank details and who signs — sent straight to its page in OS.
 */
export function ProviderContractingForm({ token }: { token: string }) {
  const form = api.provider.contractingForm.useQuery({ token }, { retry: false, refetchOnWindowFocus: false });
  const [values, setValues] = useState<Values | null>(null);
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (form.data && !values) setValues(form.data.values);
  }, [form.data, values]);
  const submit = api.provider.submitContracting.useMutation({
    onSuccess: () => {
      setSent(true);
      window.scrollTo({ top: 0 });
    },
  });

  if (form.isLoading) return <p className="text-ink-500 text-sm font-light">Loading…</p>;
  if (form.error || !form.data) {
    return (
      <Card>
        <h1 className="text-ink-900 text-lg font-medium">This link is not in use any more</h1>
        <p className="text-ink-500 mt-2 text-sm font-light">Please ask your contact at We Lodge for a new one.</p>
      </Card>
    );
  }
  if (!values) return null;

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate({ token, values });
      }}
    >
      <div>
        <h1 className="text-ink-900 text-2xl font-semibold">Contracting details</h1>
        <p className="text-ink-500 mt-1 text-sm font-light">
          For {form.data.name}. We need these to draw up our agreements with you. They come straight to your contact at We Lodge.
        </p>
      </div>
      {sent && (
        <p className="rounded-lg bg-[#e3f8ee] px-4 py-3 text-sm text-[#0a7a47]">
          Thank you — your details have been sent to We Lodge. You can still correct them here and send again.
        </p>
      )}
      {!sent && form.data.submittedAt && (
        <p className="bg-brand-50 text-brand-800 rounded-lg px-4 py-3 text-sm font-light">
          You sent these {formatMomentInWords(form.data.submittedAt)}. Change anything that is wrong and send again.
        </p>
      )}
      {groups.map((group) => (
        <Card key={group.title}>
          <h2 className="text-ink-900 text-[15px] font-medium">{group.title}</h2>
          {group.note && <p className="text-ink-500 text-xs font-light">{group.note}</p>}
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {group.keys.map(({ key, placeholder, wide, type }) => (
              <Field key={key} label={label(key)} className={wide ? "sm:col-span-2" : ""}>
                <Input type={type ?? "text"} value={values[key]} onChange={(e) => setValues({ ...values, [key]: e.target.value })} placeholder={placeholder} />
              </Field>
            ))}
          </div>
        </Card>
      ))}
      <div className="space-y-2">
        <FormError message={submit.error ? friendlyError(submit.error) : null} />
        <Button type="submit" disabled={submit.isPending}>
          {submit.isPending ? "Sending…" : "Send to We Lodge"}
        </Button>
      </div>
    </form>
  );
}

type Provider = NonNullable<RouterOutputs["provider"]["byId"]>;

/**
 * Sending a provider its contracting-details form (doc §3.9): a private link, emailed from your own
 * mailbox, that it fills in without signing in; what it sends lands on the provider. A new link
 * replaces the old one.
 */
export function ProviderContractingLink({ provider }: { provider: Provider }) {
  const router = useRouter();
  const utils = api.useUtils();
  const me = api.user.me.useQuery();
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => setOrigin(window.location.origin), []);
  const done = () => {
    void utils.provider.invalidate();
    router.refresh();
  };
  const make = api.provider.makeContractingLink.useMutation({ onSuccess: done });
  const off = api.provider.switchOffContractingLink.useMutation({ onSuccess: done });
  const url = (token: string | null | undefined) => (token ? `${origin}/provider-details/${token}` : null);
  const link = url(provider.contractingToken);
  const to = [provider.contractEmail, ...provider.contacts.map((contact) => contact.email)].find((email) => email?.trim()) ?? "";

  const email = (target: string) => {
    const subject = `${provider.name}: your contracting details — We Lodge`;
    const body = [
      "Hello,",
      "",
      `To draw up our agreements with ${provider.name}, could you please fill in your contracting details on this page — your company, US bank details and who signs:`,
      "",
      target,
      "",
      "It takes a few minutes, and no account is needed.",
      "",
      "Thank you,",
      me.data?.name ?? "",
      "We Lodge",
    ].join("\n");
    window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };

  return (
    <div className="border-ink-200/60 mt-4 border-t pt-4">
      <p className="text-ink-900 text-[13px] font-medium">Ask {provider.name} for its contracting details</p>
      <p className="text-ink-500 mb-2 text-xs font-light">
        {provider.contractingSubmittedAt
          ? `It sent its details on ${formatDate(provider.contractingSubmittedAt)}. `
          : link
            ? "It has a link to its form and has not sent it yet. "
            : "A private link to a form where it fills in its company, US bank details and who signs. No account needed; what it sends lands here. "}
        {!to && "No email is known for it — add a contact, or copy the link."}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <button
          type="button"
          disabled={make.isPending}
          onClick={() => {
            if (link) email(link);
            else make.mutate({ id: provider.id }, { onSuccess: (made) => email(url(made.contractingToken)!) });
          }}
          className="bg-brand-400 hover:bg-brand-500 rounded-full px-3.5 py-1.5 font-medium text-white disabled:opacity-60"
        >
          {make.isPending ? "Making the link…" : "Email it to the provider"}
        </button>
        {link ? (
          <>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(link).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                });
              }}
              className="text-brand-700 font-light hover:underline"
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            <a href={link} target="_blank" rel="noreferrer" className="text-brand-700 font-light hover:underline">
              See what they see ↗
            </a>
            <button
              type="button"
              disabled={off.isPending}
              onClick={() => window.confirm("Switch the link off? It will open nothing any more; what they sent stays.") && off.mutate({ id: provider.id })}
              className="font-light text-[#c03654] hover:underline"
            >
              Switch off
            </button>
          </>
        ) : (
          <button type="button" disabled={make.isPending} onClick={() => make.mutate({ id: provider.id })} className="text-brand-700 font-light hover:underline">
            {provider.contractingLinkMadeAt ? "Make a new link" : "Just make the link"}
          </button>
        )}
      </div>
      <FormError message={friendlyError(make.error) ?? friendlyError(off.error)} />
    </div>
  );
}
