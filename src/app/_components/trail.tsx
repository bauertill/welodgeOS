"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * "← Back", the same everywhere (the owner 2026-11-30: "if I'm on a page which leads me somewhere
 * else, I should be able to click the back button and go back to where I was"). The pages visited
 * in this tab are kept as a trail, each with what it is called; a page's back link names the page
 * before it and returns there — as it was, its tab and scroll — and, opened from a link or a new
 * tab with nothing before it, goes to its own parent page instead.
 */

type Step = { url: string; label: string };
const KEY = "os-trail";
const EVENT = "os-trail";
const SUFFIX = " · We Lodge OS";

function read(): Step[] {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Step[]) : [];
  } catch {
    return [];
  }
}
function write(trail: Step[]) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(trail.slice(-50)));
  } catch {
    // Private windows may refuse storage — the back link then falls back to the parent page.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** What the page on screen is called: its heading, and the view's own name when the tab title adds one. */
function labelNow() {
  const heading = document.querySelector("main h1")?.textContent?.trim() ?? "";
  const title = document.title.endsWith(SUFFIX) ? document.title.slice(0, -SUFFIX.length).trim() : "";
  if (!heading) return title;
  if (title && title !== "We Lodge OS" && !heading.includes(title) && !title.includes(heading)) return `${heading} · ${title}`;
  return heading;
}

/** Kept once, in the layout: follows every page change and names each page. */
export function TrailKeeper() {
  const pathname = usePathname();
  const search = useSearchParams();
  const url = `${pathname}${search.size ? `?${search.toString()}` : ""}`;

  useEffect(() => {
    // Signing in is a doorway, not a page to go back to.
    if (pathname.startsWith("/signin")) return;
    const trail = read();
    if (trail.length >= 2 && trail.at(-2)!.url === url) trail.pop(); // went back
    else if (trail.at(-1)?.url !== url) trail.push({ url, label: "" });
    write(trail);
    // Name the page once it has drawn — and again just before it is left.
    const name = () => {
      const now = read();
      const last = now.at(-1);
      if (!last || last.url !== url) return;
      const label = labelNow();
      if (label && label !== last.label) write([...now.slice(0, -1), { url, label }]);
    };
    const timer = window.setTimeout(name, 600);
    document.addEventListener("click", name, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("click", name, true);
    };
  }, [url]);
  return null;
}

/** The page before this one in the trail, if there is one. */
export function usePrevious() {
  const [previous, setPrevious] = useState<Step | null>(null);
  useEffect(() => {
    const update = () => {
      const trail = read();
      setPrevious(trail.length >= 2 ? trail.at(-2)! : null);
    };
    update();
    window.addEventListener(EVENT, update);
    return () => window.removeEventListener(EVENT, update);
  }, []);
  return previous;
}

/** A page header's back link: to the page before, by name — else to the page's parent. */
export function TrailBack({ fallback }: { fallback?: { href: string; label: string } }) {
  const router = useRouter();
  const previous = usePrevious();
  const style = "text-ink-500 hover:text-brand-700 mb-2 inline-block text-[13px] font-light print:hidden";
  if (previous)
    return (
      <button type="button" onClick={() => router.back()} className={`${style} text-left`}>
        ← {previous.label || "Back"}
      </button>
    );
  if (!fallback) return null;
  return (
    <Link href={fallback.href} className={style}>
      ← {fallback.label}
    </Link>
  );
}
