import { useEffect, useState } from "react";

/**
 * Filters that can be kept until they are reset — but only when asked
 * (the owner, 2026-12-04: "remembering the filter … can we remove this
 * entirely, maybe make a button that says remember filter, but for the most
 * part this thing is annoying"). Since then a page opens with its filters
 * clear, unless *Remember filters* is ticked on that page (RememberFilters) —
 * then, as from 2026-11-12, they stay as they were set, in this browser, for
 * this person. Unticking forgets them.
 *
 * A key's first part names its page ("sales:event" → "sales"); the tick is per
 * page. Something that is not a filter — which tab or view was open — passes
 * `always` and is kept as before.
 */

const flagKey = (group: string) => `welodge:filter-remember:${group}`;
const valueKey = (key: string) => `welodge:filter:${key}`;
const CHANGED = "welodge:remember-filters";
export const filterGroup = (key: string) => key.split(":")[0] ?? key;

/** Is *Remember filters* ticked for this page, in this browser? */
export function remembersFilters(group: string) {
  try {
    return window.localStorage.getItem(flagKey(group)) === "1";
  } catch {
    return false;
  }
}

/** Tick or untick *Remember filters* for a page; unticking forgets what was kept. */
export function setRemembersFilters(group: string, on: boolean) {
  try {
    if (on) window.localStorage.setItem(flagKey(group), "1");
    else {
      window.localStorage.removeItem(flagKey(group));
      for (const key of Object.keys(window.localStorage)) {
        if (key.startsWith(valueKey(`${group}:`))) window.localStorage.removeItem(key);
      }
    }
  } catch {
    // No storage: nothing to keep or forget.
  }
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: group }));
}

/** Whether a page's filters are remembered, following the tick as it changes. */
export function useRemembersFilters(group: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(remembersFilters(group));
    const changed = (event: Event) => {
      if ((event as CustomEvent<string>).detail === group) setOn(remembersFilters(group));
    };
    window.addEventListener(CHANGED, changed);
    return () => window.removeEventListener(CHANGED, changed);
  }, [group]);
  return [on, (next: boolean) => setRemembersFilters(group, next)];
}

export function useRemembered<T>(
  key: string,
  initial: T,
  /** What a link asked for — it wins over what was kept, and is kept from then on. */
  prefer?: T,
  options?: { always?: boolean },
): [T, (value: T | ((current: T) => T)) => void, boolean] {
  const [value, setValue] = useState<T>(initial);
  const [restored, setRestored] = useState(false);
  const storageKey = valueKey(key);
  const group = filterGroup(key);
  const always = options?.always ?? false;
  const [ticked] = useRemembersFilters(group);
  const keeps = always || ticked;

  useEffect(() => {
    try {
      const kept = always || remembersFilters(group);
      if (prefer !== undefined) {
        setValue(prefer);
        if (kept) window.localStorage.setItem(storageKey, JSON.stringify(prefer));
      } else if (kept) {
        const saved = window.localStorage.getItem(storageKey);
        if (saved !== null) setValue(JSON.parse(saved) as T);
      } else {
        // Kept before filters had to be asked to be remembered: forgotten.
        window.localStorage.removeItem(storageKey);
      }
    } catch {
      // No storage, or something unreadable in it: the default.
    }
    setRestored(true);
    // Only when the page opens: a link's wish is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  // Kept while the page's filters are remembered — from the moment it is ticked, what is set then.
  useEffect(() => {
    if (!restored || !keeps) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Nowhere to keep it: it lasts as long as the page.
    }
  }, [restored, storageKey, value, keeps]);

  return [value, setValue, restored];
}
