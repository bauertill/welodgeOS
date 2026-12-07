"use client";

import Link from "next/link";
import { useState } from "react";

import { FactsheetList } from "~/app/_components/factsheet-box";
import { Input } from "~/app/_components/form";
import { Photo } from "~/app/_components/photo";
import { formatDate } from "~/lib/format";
import { youtubeId } from "~/lib/media";
import { api } from "~/trpc/react";

/** Marketing › Factsheets (doc §2.14): every factsheet, made and changed here. */
export function MarketingFactsheets() {
  return (
    <section className="rounded-2xl bg-white px-6 py-5 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
      <FactsheetList />
    </section>
  );
}

/** Marketing › Videos (doc §2.14): every property's videos. */
export function Videos() {
  const videos = api.factsheet.videos.useQuery();
  const [search, setSearch] = useState("");
  const [playing, setPlaying] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (videos.data ?? []).filter((video) => {
    const text = [video.title, video.property.name, video.property.city].filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <section className="rounded-2xl bg-white px-6 py-5 shadow-[0_1px_3px_rgba(0,0,0,0.06)]">
      {(videos.data?.length ?? 0) > 0 && (
        <div className="mb-4 max-w-sm">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search — a property, a city…" />
        </div>
      )}
      {videos.data && videos.data.length === 0 && <p className="text-ink-500 text-sm font-light">No videos yet. Add them on a property&apos;s Media tab.</p>}
      {videos.data && videos.data.length > 0 && shown.length === 0 && <p className="text-ink-500 text-sm font-light">No video matches “{search.trim()}”.</p>}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((video) => {
          const tube = video.kind === "YOUTUBE" ? youtubeId(video.url) : null;
          return (
            <li key={video.id} className="border-ink-200/60 overflow-hidden rounded-xl border">
              {tube ? (
                <a href={video.url} target="_blank" rel="noreferrer" className="relative block aspect-video bg-black">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`https://img.youtube.com/vi/${tube}/hqdefault.jpg`} alt="YouTube video" className="h-full w-full object-cover" />
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/55 pl-0.5 text-lg text-white">▶</span>
                  </span>
                </a>
              ) : video.kind === "YOUTUBE" ? (
                <a href={video.url} target="_blank" rel="noreferrer" className="bg-ink-50 text-brand-700 flex aspect-video items-center justify-center px-3 text-center text-xs break-all hover:underline">
                  {video.url} ↗
                </a>
              ) : (
                <button type="button" onClick={() => setPlaying(video.id)} className="relative block aspect-video w-full bg-black" title="Play">
                  <Photo src={video.src} alt={video.title} sizes="400px" controls={playing === video.id} />
                </button>
              )}
              <div className="px-3 py-2">
                <Link href={`/properties/${video.property.id}`} className="text-ink-900 hover:text-brand-700 text-[13px] font-medium hover:underline">
                  {video.property.name}
                </Link>
                <p className="text-ink-500 truncate text-xs font-light">
                  {[video.title, video.property.city, formatDate(video.at)].filter(Boolean).join(" · ")}
                </p>
                <div className="mt-0.5 flex items-center gap-3 text-xs">
                  <a href={video.url} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">
                    Open ↗
                  </a>
                  <button
                    type="button"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(new URL(video.url, window.location.origin).toString())
                        .then(() => (setCopied(video.id), setTimeout(() => setCopied((now) => (now === video.id ? null : now)), 2000)))
                    }
                    className="text-brand-700 font-medium hover:underline"
                  >
                    {copied === video.id ? "Copied" : "Copy link"}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
