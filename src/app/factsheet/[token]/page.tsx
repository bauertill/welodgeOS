import { FactsheetView } from "~/app/_components/factsheet-view";
import { api } from "~/trpc/server";

/**
 * A property's factsheet, from its link — no sign-in (doc §3.10). The link's
 * code is the only key; it shows photos, rooms, amenities and what is nearby,
 * never a rate or our notes. Saved as a PDF from the browser's print dialog.
 */
export const metadata = { title: { absolute: "Factsheet — We Lodge" }, robots: { index: false, follow: false } };

export default async function SharedFactsheetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const sheet = await api.factsheet.shared({ token }).catch(() => null);
  if (!sheet) {
    return (
      <div className="mx-auto mt-10 max-w-xl rounded-2xl bg-white p-8 text-center">
        <h1 className="text-ink-900 text-lg font-medium">This factsheet is not shared any more</h1>
        <p className="text-ink-500 mt-2 text-sm font-light">Please ask your contact at We Lodge for the latest link.</p>
      </div>
    );
  }
  return <FactsheetView sheet={sheet} />;
}
