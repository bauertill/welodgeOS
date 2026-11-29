"use client";

import { useRouter } from "next/navigation";

/**
 * "← Back" (the owner 2026-11-29: "if I click on Open here I'd like to go back to this page easily"):
 * to the page it was opened from — the Rooms list, a report, the defects — or, opened from a link or
 * a new tab, to the given page.
 */
export function BackButton({ fallback, label = "Back", className = "" }: { fallback: string; label?: string; className?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => {
        const fromHere = typeof document !== "undefined" && document.referrer.startsWith(window.location.origin) && window.history.length > 1;
        if (fromHere) router.back();
        else router.push(fallback);
      }}
      className={`text-ink-700 hover:bg-ink-50 border-ink-200 inline-flex items-center gap-1.5 rounded-full border bg-white px-3 py-1.5 text-[13px] font-medium print:hidden ${className}`}
    >
      ← {label}
    </button>
  );
}
