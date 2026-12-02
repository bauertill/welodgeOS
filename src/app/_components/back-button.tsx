"use client";

import { useRouter } from "next/navigation";

import { usePrevious } from "~/app/_components/trail";

/**
 * "← Back" (the owner 2026-11-29: "if I click on Open here I'd like to go back to this page easily"):
 * to the page it was opened from, by name (the trail, as every page header's back link) — or, opened
 * from a link or a new tab, to the given page.
 */
export function BackButton({ fallback, label = "Back", className = "" }: { fallback: string; label?: string; className?: string }) {
  const router = useRouter();
  const previous = usePrevious();
  return (
    <button
      type="button"
      onClick={() => (previous ? router.back() : router.push(fallback))}
      className={`text-ink-700 hover:bg-ink-50 border-ink-200 inline-flex items-center gap-1.5 rounded-full border bg-white px-3 py-1.5 text-[13px] font-medium print:hidden ${className}`}
    >
      ← {previous?.label || label}
    </button>
  );
}
