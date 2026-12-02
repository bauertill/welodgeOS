import { GuestRoomPage } from "~/app/_components/guest-room-page";
import { api } from "~/trpc/server";

/**
 * The guests' room page, from their link or the QR card in the room — no sign-in (doc §6.11). The
 * link's code is the only key.
 */
export const metadata = { title: "Your room — We Lodge", robots: { index: false, follow: false } };

export default async function RoomPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const page = await api.guestRoom.page({ token }).catch(() => null);
  if (!page) {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-2xl bg-white p-8 text-center">
        <h1 className="text-ink-900 text-lg font-medium">This page is not shared any more</h1>
        <p className="text-ink-500 mt-2 text-sm font-light">Please ask your contact at We Lodge for the latest link.</p>
      </div>
    );
  }
  return <GuestRoomPage initial={page} />;
}
