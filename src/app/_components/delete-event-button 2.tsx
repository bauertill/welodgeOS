"use client";

import { useRouter } from "next/navigation";

import { api } from "~/trpc/react";

/**
 * Delete on an event's card (the owner 2026-12-03). Asks first; an event that holds rooms,
 * contracts, sales and the like is refused with what it holds, and the advice to close it instead.
 */
export function DeleteEventButton({ id, name, properties }: { id: string; name: string; properties: number }) {
  const router = useRouter();
  const remove = api.event.delete.useMutation({
    onSuccess: () => router.refresh(),
    onError: (error) => window.alert(error.message),
  });
  return (
    <button
      type="button"
      disabled={remove.isPending}
      onClick={() => {
        const board = properties ? ` Its properties board (${properties} ${properties === 1 ? "property" : "properties"}) goes with it; the properties themselves stay.` : "";
        if (window.confirm(`Delete ${name}? This cannot be undone.${board}`)) remove.mutate({ id });
      }}
      className="text-ink-500 text-[13px] hover:text-[#c03654] disabled:opacity-50"
    >
      {remove.isPending ? "Deleting…" : "Delete"}
    </button>
  );
}
