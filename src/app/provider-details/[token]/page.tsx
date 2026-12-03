import { ProviderContractingForm } from "~/app/_components/provider-contracting";

/**
 * Opened by a provider — a hotel group or landlord — from its private link, no sign-in (doc §3.9,
 * the owner 2026-12-03). The link's code is the only key; the page shows its contracting details
 * form and nothing else of ours.
 */
export const metadata = { title: "Contracting details", robots: { index: false, follow: false } };

export default async function ProviderDetailsPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className="mx-auto max-w-3xl">
      {/* eslint-disable-next-line @next/next/no-img-element -- an SVG needs no optimisation */}
      <img src="/welodge-logo.svg" alt="We Lodge" width={784} height={146} className="mx-auto mb-8 h-7 w-auto" />
      <ProviderContractingForm token={token} />
    </div>
  );
}
