import { CostAnalysisDocument } from "~/app/_components/cost-analysis-document";
import { PrintButton } from "~/app/_components/print-button";
import { formatDate } from "~/lib/format";
import { api } from "~/trpc/server";

/**
 * A saved cost analysis, opened by the client from its link — no sign-in (doc §4.14, the owner
 * 2026-12-08: "we can share it as a link, we usually actually send as a pdf"). Prints, or saves
 * as a PDF, landscape.
 */
export const metadata = { title: "Cost analysis — We Lodge", robots: { index: false, follow: false } };

export default async function SharedCostAnalysisPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const version = await api.costAnalysis.shared({ token }).catch(() => null);
  if (!version) {
    return (
      <div className="mx-auto mt-16 max-w-xl rounded-2xl bg-white p-8 text-center">
        <h1 className="text-ink-900 text-lg font-medium">This cost analysis is not shared any more</h1>
        <p className="text-ink-500 mt-2 text-sm font-light">Please ask your contact at We Lodge for the latest one.</p>
      </div>
    );
  }
  const { snapshot } = version;
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 px-4 pt-6 pb-20 sm:px-8 sm:pt-10 print:max-w-none print:p-0">
      <div className="flex justify-end print:hidden">
        <PrintButton label="Save as PDF or print" />
      </div>
      <article className="landscape-page rounded-2xl bg-white px-5 py-7 shadow-[0_1px_3px_rgba(0,0,0,0.06)] sm:px-8 sm:py-9 print:rounded-none print:px-0 print:py-0 print:shadow-none">
        <header className="border-ink-200/70 mb-6 flex flex-wrap items-start justify-between gap-6 border-b pb-6">
          <div>
            <p className="text-brand-700 text-[11px] font-medium tracking-[0.18em] uppercase">Cost analysis</p>
            <h1 className="text-ink-900 mt-1 text-2xl font-semibold">
              {snapshot.clientName}
              {snapshot.eventName && <span className="text-ink-500 font-light"> · {snapshot.eventName}</span>}
            </h1>
            <p className="text-ink-500 mt-1 text-sm font-light">
              {[`Version ${version.number}`, formatDate(version.savedOn), version.preparedBy ? `prepared by ${version.preparedBy}` : null].filter(Boolean).join(" · ")}
            </p>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- an SVG needs no optimisation */}
          <img src="/welodge-logo.svg" alt="We Lodge" width={784} height={146} className="mt-1 h-7 w-auto shrink-0" />
        </header>
        <CostAnalysisDocument snapshot={snapshot} forClient />
        <p className="text-ink-500 mt-6 text-[11px] font-light">Rates per room per night. Subject to the agreements. We Lodge · welodge.net</p>
      </article>
    </div>
  );
}
