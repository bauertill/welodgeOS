import { RoomingList } from "~/app/_components/rooming-list";
import { api } from "~/trpc/server";

/**
 * The client's rooming list, from its link — no sign-in (doc §6.9). Their
 * rooms and dates are fixed as per the contract; they put in their people.
 */
export const metadata = { title: "Rooming list — We Lodge", robots: { index: false, follow: false } };

export default async function SharedRoomingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const list = await api.rooming.shared({ token }).catch(() => null);
  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-6 px-4 pt-6 pb-28 sm:px-8 sm:pt-10">
      <header>
        <p className="text-brand-700 text-xs font-medium tracking-wide uppercase">
          We Lodge · Rooming list{list?.event ? ` · ${list.event.name}` : ""}
        </p>
        {list && (
          <>
            {/* Whose list and where, seen at once (Ami, 2026-12-11). */}
            <h1 className="text-ink-900 mt-1 text-3xl font-semibold">{list.client}</h1>
            {list.properties.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {list.properties.map((property) => (
                  <span key={property.id} className="bg-brand-50 text-brand-800 rounded-full px-3 py-1 text-[13px] font-medium">
                    {property.name}
                  </span>
                ))}
              </div>
            )}
            <p className="text-ink-500 mt-2 text-[14px] font-light">Who stays where. It saves as you type; press Submit when it is ready, and each submission is kept as a version you can open above the list. Come back to this link any time.</p>
          </>
        )}
      </header>
      <RoomingList token={token} />
    </div>
  );
}
