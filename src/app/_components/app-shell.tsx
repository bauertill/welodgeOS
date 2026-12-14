import Link from "next/link";

import { GmailPrompt } from "~/app/_components/gmail-prompt";
import { HeaderAuth } from "~/app/_components/header-auth";
import { NotificationBell } from "~/app/_components/notification-bell";
import { MobileMenu, Nav, TeamChrome } from "~/app/_components/nav";
import {
  MessageSound,
  PresenceHeartbeat,
  StatusPicker,
  TeamHeaderLink,
  TeamMenu,
} from "~/app/_components/team-menu";
import { auth } from "~/server/auth";

/**
 * The persistent chrome: charcoal sidebar carrying the We Lodge logo and
 * navigation, with the page rendered on the light neutral canvas beside it.
 */
export async function AppShell({ children }: { children: React.ReactNode }) {
  const session = await auth();

  return (
    <div className="flex min-h-screen">
      {session?.user && (
        <>
          <MessageSound />
          <PresenceHeartbeat />
          <GmailPrompt />
        </>
      )}
      <TeamChrome>
      <aside className="bg-ink-700 sticky top-0 hidden h-screen w-60 shrink-0 flex-col py-6 md:flex print:hidden">
        {/* The brand mark sits on a white card, as it does on welodge.net. */}
        <Link href="/" className="mb-8 block px-5">
          <span className="inline-flex rounded-lg bg-white px-3 py-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element -- an SVG needs no optimisation */}
            <img
              src="/welodge-logo.svg"
              alt="We Lodge"
              width={784}
              height={146}
              className="h-6 w-auto"
            />
          </span>
        </Link>

        <Nav />

        <div className="mt-auto px-6 pt-6">
          {session?.user ? (
            <TeamMenu />
          ) : (
            <p className="text-[11px] tracking-wide text-white/40 uppercase">
              We Lodge AG
            </p>
          )}
        </div>
      </aside>
      </TeamChrome>

      <div className="flex min-w-0 flex-1 flex-col">
        <TeamChrome>
        <header className="bg-ink-700 flex h-14 items-center justify-between gap-4 px-6 md:h-16 print:hidden">
          {session?.user && (
            <MobileMenu>
              <div className="space-y-4">
                <TeamMenu />
                <div className="flex flex-wrap items-center gap-3">
                  <StatusPicker />
                  <HeaderAuth email={session.user.name ?? session.user.email ?? null} />
                </div>
              </div>
            </MobileMenu>
          )}
          <Link href="/" className="md:hidden">
            <span className="inline-flex rounded-lg bg-white px-3 py-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- an SVG needs no optimisation */}
              <img
                src="/welodge-logo.svg"
                alt="We Lodge"
                width={784}
                height={146}
                className="h-5 w-auto"
              />
            </span>
          </Link>

          <div className="ml-auto flex items-center gap-4">
            {session?.user && <TeamHeaderLink />}
            {/* On a phone, the status and Sign out are in the ☰ menu, to leave the header room. */}
            {session?.user && (
              <span className="hidden md:inline-flex">
                <StatusPicker />
              </span>
            )}
            {session?.user && <NotificationBell />}
            <span className={session?.user ? "hidden items-center gap-4 md:flex" : "flex items-center gap-4"}>
              <HeaderAuth email={session?.user?.name ?? session?.user?.email ?? null} />
            </span>
          </div>
        </header>
        </TeamChrome>

        <main className="flex-1 px-6 py-8">{children}</main>
      </div>
    </div>
  );
}
