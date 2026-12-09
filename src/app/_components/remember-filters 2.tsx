"use client";

import { useRemembersFilters } from "~/lib/remembered";

/**
 * *Remember filters* (the owner, 2026-12-04): ticked, this page's filters stay
 * as they are set next time it is opened, in this browser; unticked — the
 * usual — the page opens with its filters clear.
 */
export function RememberFilters({ page, className = "" }: { page: string; className?: string }) {
  const [on, set] = useRemembersFilters(page);
  return (
    <label
      title={on ? "These filters stay as they are next time you open this page. Untick to forget them." : "Keep these filters for next time you open this page"}
      className={`inline-flex cursor-pointer items-center gap-1.5 text-xs font-light whitespace-nowrap select-none ${on ? "text-brand-700" : "text-ink-500 hover:text-ink-700"} ${className}`}
    >
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="accent-brand-600" />
      Remember filters
    </label>
  );
}
