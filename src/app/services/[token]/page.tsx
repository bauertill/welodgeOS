import { ServicesProposalView } from "~/app/_components/client-services";
import { api } from "~/trpc/server";

/**
 * The services proposal opened by the client from its link — no sign-in (doc §4.15, 2026-12-10).
 * The same page the team sees, as it is now: proposed and accepted services at the client's
 * prices, never our costs or margin. Prints or saves as a PDF.
 */
export const metadata = { title: "Additional services — We Lodge", robots: { index: false, follow: false } };

export default async function SharedServicesPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await api.clientService.shared({ token }).catch(() => null);
  if (!data) {
    return (
      <div className="mx-auto mt-16 max-w-xl rounded-2xl bg-white p-8 text-center">
        <h1 className="text-ink-900 text-lg font-medium">This proposal is not shared any more</h1>
        <p className="text-ink-500 mt-2 text-sm font-light">Please ask your contact at We Lodge for the latest one.</p>
      </div>
    );
  }
  return <ServicesProposalView data={data} />;
}
