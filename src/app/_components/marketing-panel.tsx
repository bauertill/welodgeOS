"use client";

import Link from "next/link";
import { useEffect } from "react";
import { createPortal } from "react-dom";

/**
 * Marketing from anywhere (doc §2.14), opened from the menu like Events,
 * Sales and Finances: the factsheets and the videos.
 */
export function MarketingPanel({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onEscape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [onClose]);
  const row = (href: string, title: string, detail: string) => (
    <li>
      <Link href={href} onClick={onClose} className="hover:bg-ink-50 block rounded-lg px-3 py-2.5 transition-colors">
        <span className="text-ink-900 block text-sm font-medium">{title}</span>
        <span className="text-ink-500 mt-0.5 block text-xs font-light">{detail}</span>
      </Link>
    </li>
  );
  return createPortal(
    <>
      <div className="fixed inset-0 z-[1010] bg-black/20" onClick={onClose} aria-hidden="true" />
      <div className="border-ink-200/60 fixed inset-y-0 left-0 z-[1020] flex w-full max-w-sm flex-col border-r bg-white shadow-xl md:left-60">
        <div className="border-ink-200/60 flex items-start justify-between gap-3 border-b p-5">
          <div>
            <h2 className="text-ink-900 text-[15px] font-medium">Marketing</h2>
            <p className="text-ink-500 mt-0.5 text-xs font-light">What we show guests and clients — factsheets and videos.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-ink-400 hover:text-ink-700">
            ✕
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <ul className="space-y-1">
            {row("/marketing/factsheets", "Factsheets", "Pages for guests, general or for a client — find, make and share them")}
            {row("/marketing/videos", "Videos", "Every property's videos, to watch or download")}
          </ul>
        </div>
      </div>
    </>,
    document.body,
  );
}
