"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { EventsPanel } from "~/app/_components/events-panel";
import { FinancePanel } from "~/app/_components/finance-panel";
import { MarketingPanel } from "~/app/_components/marketing-panel";
import { SalesPanel } from "~/app/_components/sales-panel";
import { api } from "~/trpc/react";

// Properties has no standalone section — a property belongs to the event(s)
// it is scouted for, so it is browsed and managed from inside an event's own
// tab, not as a global list (doc §3.5). Providers likewise: each event's
// Providers tab, which links to the page of every provider (doc §3.9).
export const navItems = [
  // Dashboard hidden while it is reworked (the owner 2026-12-03); it still answers at /dashboard.
  { href: "/events", label: "Events" },
  // The team's shared task board (doc §2.8).
  { href: "/tasks", label: "Tasks" },
  // What the whole team should see (doc §2.6, the team 2026-11-17).
  { href: "/updates", label: "Updates" },
] as const;

/**
 * The sales side (doc §4.10, §4.11) is one menu item that opens a panel, as
 * Events does: its Requests and Clients pages live under these paths.
 */
const salesPaths = ["/sales", "/clients", "/stagger", "/artifacts"];

/**
 * Pages opened by people outside We Lodge — a client filling in their
 * contracting details (doc §4.11) — show none of our own menus or header.
 */
export function isPublicPath(pathname: string) {
  return pathname.startsWith("/contracting/") || pathname.startsWith("/oauth/") || pathname.startsWith("/needs/") || pathname.startsWith("/property-details/") || pathname.startsWith("/provider-details/") || pathname.startsWith("/rate-card/") || pathname.startsWith("/offer/") || pathname.startsWith("/services/") || pathname.startsWith("/cost-analysis/") || pathname.startsWith("/rate-cards/") || pathname.startsWith("/stagger/view/") || pathname.startsWith("/stay/") || pathname.startsWith("/factsheet/") || pathname.startsWith("/guest-details/") || pathname.startsWith("/rooming/") || pathname.startsWith("/room/");
}

/** The team's own sidebar and header, left out on a public page. */
export function TeamChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return isPublicPath(pathname) ? null : <>{children}</>;
}

/**
 * The menu on a phone (the owner, 2026-12-14: "the mobile version of OS does not have the right
 * menu so we can't access anything other than the events"): the sidebar is hidden on a small
 * screen, so ☰ in the header opens it as a drawer — the same menu, the same panels. It closes on
 * going to another page, on ×, or on tapping beside it.
 */
export function MobileMenu({ children }: { children?: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  if (pathname.startsWith("/signin") || pathname.startsWith("/signout")) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open the menu"
        aria-expanded={open}
        className="-ml-2 flex h-10 w-10 items-center justify-center rounded-full text-white hover:bg-white/10 md:hidden"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>
      {open && (
        <div className="md:hidden">
          <div className="fixed inset-0 z-[1000] bg-black/40" onClick={() => setOpen(false)} aria-hidden="true" />
          <aside role="dialog" aria-label="Menu" className="bg-ink-700 fixed inset-y-0 left-0 z-[1005] flex w-72 max-w-[85vw] flex-col overflow-y-auto py-5 shadow-xl">
            <div className="mb-6 flex items-center justify-between px-5">
              <Link href="/" className="inline-flex rounded-lg bg-white px-3 py-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- an SVG needs no optimisation */}
                <img src="/welodge-logo.svg" alt="We Lodge" width={784} height={146} className="h-5 w-auto" />
              </Link>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close the menu" className="flex h-9 w-9 items-center justify-center rounded-full text-xl text-white hover:bg-white/10">
                ×
              </button>
            </div>
            <Nav />
            {children && <div className="mt-auto px-6 pt-6">{children}</div>}
          </aside>
        </div>
      )}
    </>
  );
}

/** Sign-in lives inside the shell but without its navigation. */
export function useIsAuthRoute() {
  const pathname = usePathname();
  return pathname.startsWith("/signin") || pathname.startsWith("/signout");
}

export function Nav() {
  const pathname = usePathname();
  const [eventsOpen, setEventsOpen] = useState(false);
  const [salesOpen, setSalesOpen] = useState(false);
  const [financeOpen, setFinanceOpen] = useState(false);
  const [marketingOpen, setMarketingOpen] = useState(false);
  // Requests with a client's answer nobody has opened yet — the red count on Sales (doc §4.11).
  const newAnswers = api.rateCard.newAnswers.useQuery(undefined, { refetchInterval: 30_000, enabled: !isPublicPath(pathname) && !pathname.startsWith("/signin") && !pathname.startsWith("/signout") });
  const unseen = newAnswers.data?.requests ?? 0;
  const canBrief = api.briefing.canSee.useQuery(undefined, { staleTime: Infinity, enabled: !isPublicPath(pathname) && !pathname.startsWith("/signin") && !pathname.startsWith("/signout") });
  // Updates come in since you last looked at the board — its red dot (doc §2.6).
  const updatesNew = api.update.boardNew.useQuery(undefined, { refetchInterval: 60_000, enabled: !isPublicPath(pathname) && !pathname.startsWith("/signin") && !pathname.startsWith("/signout") });
  const newUpdates = Object.values(updatesNew.data ?? {}).reduce((sum, tab) => sum + tab.count, 0);
  // Payments not paid and due within a week or overdue — the red count on Finances, for Ami, Brandon, Megan and Volki only (doc §7.1, 2026-12-15).
  const financeSummary = api.finance.summary.useQuery(undefined, { refetchInterval: 300_000, enabled: !isPublicPath(pathname) && !pathname.startsWith("/signin") && !pathname.startsWith("/signout") });
  const paymentsDue = financeSummary.data?.paymentAlerts ? financeSummary.data.supplierDue + financeSummary.data.clientDue : 0;

  if (pathname.startsWith("/signin") || pathname.startsWith("/signout"))
    return null;

  const itemStyles = (active: boolean) =>
    `rounded-full px-4 py-2.5 text-left text-[13px] transition-colors ${
      active
        ? "bg-brand-400 text-white"
        : "text-ink-200 hover:bg-white/10 hover:text-white"
    }`;

  return (
    <>
      <nav className="flex flex-col gap-1 px-3">
        {navItems.map((item) => {
          const active = pathname.startsWith(item.href);

          // Events opens a panel rather than navigating: switching event
          // should not cost you the page you are on.
          if (item.href === "/events") {
            return (
              <button
                key={item.href}
                type="button"
                onClick={() => setEventsOpen(true)}
                aria-current={active ? "page" : undefined}
                aria-haspopup="dialog"
                aria-expanded={eventsOpen}
                className={itemStyles(active)}
              >
                {item.label}
              </button>
            );
          }

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`${itemStyles(active)} flex items-center justify-between gap-2`}
            >
              {item.label}
              {item.href === "/updates" && newUpdates > 0 && (
                <span
                  title={`${newUpdates} new ${newUpdates === 1 ? "update" : "updates"} since you last looked`}
                  className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#e0234e] px-1.5 text-[11px] font-medium text-white"
                >
                  {newUpdates}
                </span>
              )}
            </Link>
          );
        })}

        {/* Factsheets and videos, for guests and clients (doc §2.14, the owner 2026-12-07). */}
        <button
          type="button"
          onClick={() => setMarketingOpen(true)}
          aria-current={pathname.startsWith("/marketing") ? "page" : undefined}
          aria-haspopup="dialog"
          aria-expanded={marketingOpen}
          className={itemStyles(pathname.startsWith("/marketing"))}
        >
          Marketing
        </button>
        <button
          type="button"
          onClick={() => setSalesOpen(true)}
          aria-current={salesPaths.some((path) => pathname.startsWith(path)) ? "page" : undefined}
          aria-haspopup="dialog"
          aria-expanded={salesOpen}
          className={`${itemStyles(salesPaths.some((path) => pathname.startsWith(path)))} flex items-center justify-between gap-2`}
        >
          Sales
          {unseen > 0 && (
            <span
              title={`${unseen} ${unseen === 1 ? "request has" : "requests have"} a new answer from the client`}
              className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#e0234e] px-1.5 text-[11px] font-medium text-white"
            >
              {unseen}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setFinanceOpen(true)}
          aria-current={pathname.startsWith("/finances") ? "page" : undefined}
          aria-haspopup="dialog"
          aria-expanded={financeOpen}
          className={`${itemStyles(pathname.startsWith("/finances"))} flex items-center justify-between gap-2`}
        >
          Finances
          {paymentsDue > 0 && (
            <span
              title={`${paymentsDue} ${paymentsDue === 1 ? "payment" : "payments"} due within a week or overdue`}
              className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#e0234e] px-1.5 text-[11px] font-medium text-white"
            >
              {paymentsDue}
            </span>
          )}
        </button>
        {/* For Volki, Raphael and Brandon only (doc §2.16) — last in the menu (the owner, 2026-12-14). */}
        {canBrief.data && (
          <Link href="/briefing" aria-current={pathname.startsWith("/briefing") ? "page" : undefined} className={itemStyles(pathname.startsWith("/briefing"))}>
            President's Briefing
          </Link>
        )}
      </nav>

      {eventsOpen && <EventsPanel onClose={() => setEventsOpen(false)} />}
      {salesOpen && <SalesPanel onClose={() => setSalesOpen(false)} />}
      {financeOpen && <FinancePanel onClose={() => setFinanceOpen(false)} />}
      {marketingOpen && <MarketingPanel onClose={() => setMarketingOpen(false)} />}
    </>
  );
}
