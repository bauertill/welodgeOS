import { headers } from "next/headers";
import { redirect } from "next/navigation";
import QRCode from "qrcode";

import { PrintButton } from "~/app/_components/print-button";
import { formatRange } from "~/lib/format";
import { auth } from "~/server/auth";
import { api } from "~/trpc/server";

export const metadata = { title: "QR cards" };

/**
 * A printable A5 card per stay at a property (doc §6.11), like the EXPO Osaka apartment guidelines: the
 * room, the dates, and a QR code to the guests' room page — to leave in the room.
 */
export default async function GuestCardsPage({ params }: { params: Promise<{ id: string; propertyId: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id, propertyId } = await params;
  const data = await api.guestRoom.guests({ eventId: id });
  const rooms = data.rooms.filter((room) => room.propertyId === propertyId);
  const head = await headers();
  const origin = `${head.get("x-forwarded-proto") ?? "http"}://${head.get("host")}`;
  const cards = await Promise.all(
    rooms.flatMap((room) =>
      room.stays
        .filter((stay) => stay.token)
        .map(async (stay) => ({
          room,
          stay,
          qr: await QRCode.toString(`${origin}/room/${stay.token}`, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#1d1d2b", light: "#ffffff" } }),
        })),
    ),
  );
  return (
    <div className="space-y-4">
      <style>{`@page { size: A5 portrait; margin: 0; } @media print { .guest-card { break-after: page; } }`}</style>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-ink-700 text-[13px]">
          {cards.length} {cards.length === 1 ? "card" : "cards"} for {rooms[0]?.property ?? "this property"} — one per stay, A5. Leave each in its room.
        </p>
        <PrintButton />
      </div>
      <div className="flex flex-wrap gap-4 print:block">
        {cards.map(({ room, stay, qr }) => (
          <div key={stay.id} className="guest-card flex h-[210mm] w-[148mm] flex-col overflow-hidden bg-white shadow-[0_1px_3px_rgba(0,0,0,0.1)] print:shadow-none">
            <div className="bg-gradient-to-br from-[#6d4bea] to-[#9b6cf0] px-[12mm] pt-[10mm] pb-[8mm] text-white">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/welodge-logo.svg" alt="We Lodge" className="h-7 brightness-0 invert" />
              <p className="mt-[8mm] text-[11px] font-semibold tracking-widest text-white/80 uppercase">Welcome to your home away from home</p>
              <p className="mt-1 text-[34px] leading-tight font-bold">{room.unit}</p>
              <p className="text-[15px] text-white/90">{room.property}</p>
              <p className="mt-2 text-[13px] text-white/80">
                {formatRange(stay.checkIn, stay.checkOut)}
                {stay.guests.length ? ` · ${stay.guests.join(", ")}` : ""}
              </p>
            </div>
            <div className="flex flex-1 flex-col items-center justify-center px-[12mm] text-center">
              <div className="h-[62mm] w-[62mm]" dangerouslySetInnerHTML={{ __html: qr }} />
              <p className="text-ink-900 mt-[6mm] text-[17px] font-bold">Scan for everything about your room</p>
              <ul className="text-ink-700 mt-3 space-y-1 text-[13px]">
                <li>Door codes and Wi-Fi</li>
                <li>Your check-in report — please check it within 24 hours</li>
                <li>Report a problem — we&rsquo;ll take care of it</li>
                <li>Who to call in an emergency</li>
              </ul>
            </div>
            <div className="border-ink-100 text-ink-500 border-t px-[12mm] py-[5mm] text-center text-[11px]">This card is for this room&rsquo;s guests only — please don&rsquo;t share the code.</div>
          </div>
        ))}
      </div>
    </div>
  );
}
