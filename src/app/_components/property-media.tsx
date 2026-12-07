"use client";

import { upload } from "@vercel/blob/client";
import { useRef, useState } from "react";

import { FactsheetBox } from "~/app/_components/factsheet-box";
import { Button, Field, FormError, friendlyError, Input, Select, Textarea } from "~/app/_components/form";
import { Photo } from "~/app/_components/photo";
import { env } from "~/env";
import { DROPBOX_APP_KEY, youtubeEmbed, youtubeId } from "~/lib/media";
import { api } from "~/trpc/react";

type ChooserFile = { name: string; link: string };
type DropboxWindow = Window & {
  Dropbox?: {
    choose: (options: {
      success: (files: ChooserFile[]) => void;
      cancel?: () => void;
      linkType: "preview" | "direct";
      multiselect: boolean;
      extensions: string[];
      folderselect: boolean;
    }) => void;
  };
};

/** Dropbox's Chooser script, loaded once, when first needed. */
function loadChooser(appKey: string) {
  const win = window as DropboxWindow;
  if (win.Dropbox) return Promise.resolve(win.Dropbox);
  return new Promise<NonNullable<DropboxWindow["Dropbox"]>>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://www.dropbox.com/static/api/2/dropins.js";
    script.id = "dropboxjs";
    script.dataset.appKey = appKey;
    script.onload = () => (win.Dropbox ? resolve(win.Dropbox) : reject(new Error("Dropbox did not load")));
    script.onerror = () => reject(new Error("Dropbox did not load"));
    document.body.appendChild(script);
  });
}

const MAX_BYTES = 100 * 1024 * 1024;
const isMedia = (file: File) => file.type.startsWith("image/") || file.type.startsWith("video/");
/** Is something being dragged in from the computer, rather than a photo being moved? */
const carriesFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

/**
 * Upload photos and videos from the computer (the owner, 2026-12-01) into the
 * site's private file store, under the property, then record them — one at a
 * time, saying how far along it is.
 */
function useUploads(propertyId: string, onDone: () => void) {
  const record = api.media.addUploads.useMutation();
  const [status, setStatus] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (list: FileList | File[]) => {
    const all = Array.from(list);
    const files = all.filter((file) => isMedia(file) && file.size <= MAX_BYTES);
    const left = all.filter((file) => !files.includes(file));
    setProblem(left.length ? `Not added: ${left.map((file) => file.name).join(", ")} — only photos and videos, up to 100 MB each.` : null);
    if (!files.length) return;
    setBusy(true);
    const done: { pathname: string; name: string }[] = [];
    try {
      for (const [index, file] of files.entries()) {
        setStatus(`Uploading ${index + 1} of ${files.length}…`);
        const blob = await upload(`property-photos/${propertyId}/${file.name}`, file, {
          access: "private",
          handleUploadUrl: "/api/files/upload",
          clientPayload: `property-photo:${propertyId}`,
          multipart: file.size > 8 * 1024 * 1024,
          onUploadProgress: ({ percentage }) => setStatus(`Uploading ${index + 1} of ${files.length}… ${Math.round(percentage)}%`),
        });
        done.push({ pathname: blob.pathname, name: file.name });
      }
      const { added } = await record.mutateAsync({ propertyId, files: done });
      setStatus(`${added} uploaded.`);
    } catch (error) {
      // Whatever arrived before the problem is still recorded.
      if (done.length) await record.mutateAsync({ propertyId, files: done }).catch(() => null);
      setStatus(null);
      setProblem(error instanceof Error && error.message ? `Not uploaded: ${error.message}` : "The upload stopped — try again.");
    } finally {
      setBusy(false);
      onDone();
    }
  };
  return { send, status, problem, busy };
}

/**
 * A property's media (doc §3.10, Media): the YouTube video, the Dropbox
 * folder with all the team's photos, and the photos shown to clients on rate
 * cards — chosen from Dropbox, pasted as links, or dropped in from the
 * computer and kept in the site's file store (2026-12-01). Dragging a photo
 * moves it; the first is the cover.
 */
export function PropertyMedia({ propertyId, eventId }: { propertyId: string; /** The event it was opened from, for the factsheet's nearby places. */ eventId?: string }) {
  const utils = api.useUtils();
  const media = api.media.forProperty.useQuery({ propertyId });
  const refresh = () => void utils.media.forProperty.invalidate({ propertyId });
  const uploads = useUploads(propertyId, refresh);
  const [over, setOver] = useState(false);
  const reorder = api.media.reorderPhotos.useMutation({ onSettled: refresh });
  const [dragging, setDragging] = useState<string | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);

  if (!media.data) return <p className="text-ink-500 p-5 text-sm font-light">Loading…</p>;
  const data = media.data;
  // A YouTube video is picked media too — what rate cards show when there are no photos (the owner, 2026-10-18).
  const tube = youtubeId(data.videoUrl);
  const picked = data.photos.length + (tube ? 1 : 0);
  // While a photo is being dragged, the tiles show where it would land.
  const photos = order ? order.map((id) => data.photos.find((photo) => photo.id === id)!).filter(Boolean) : data.photos;
  const moveTo = (target: string) => {
    if (!dragging || dragging === target) return;
    const ids = [...(order ?? data.photos.map((photo) => photo.id))];
    const to = ids.indexOf(target);
    ids.splice(ids.indexOf(dragging), 1);
    ids.splice(to, 0, dragging);
    setOrder(ids);
  };
  const drop = () => {
    if (order && order.join() !== data.photos.map((photo) => photo.id).join()) reorder.mutate({ propertyId, ids: order }, { onSettled: () => setOrder(null) });
    else setOrder(null);
    setDragging(null);
  };

  return (
    <div className="space-y-6 p-5">
      <MediaLinks propertyId={propertyId} videoUrl={data.videoUrl} photosUrl={data.photosUrl} onSaved={refresh} />
      <FactsheetBox propertyId={propertyId} eventId={eventId} />
      <section
        className={`-m-2 rounded-xl p-2 transition ${over ? "bg-brand-50 ring-brand-300 ring-2" : ""}`}
        onDragOver={(e) => {
          if (dragging || !carriesFiles(e)) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => {
          if (dragging || !carriesFiles(e)) return;
          e.preventDefault();
          setOver(false);
          if (!uploads.busy) void uploads.send(e.dataTransfer.files);
        }}
      >
        <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-ink-900 text-[14px] font-medium">Photos & videos for clients ({picked})</h3>
          {data.photosUrl && (
            <a href={data.photosUrl} target="_blank" rel="noreferrer" className="text-brand-700 text-xs hover:underline">
              Open the Dropbox folder ↗
            </a>
          )}
        </div>
        <p className="text-ink-500 mb-3 text-xs font-light">
          The best few photos and videos — they are what rate cards can show. Drop them here from your computer, or pick them from the Dropbox folder. The first is the cover; drag a photo to move it. Tag a photo with its room category and it shows beside that room.
        </p>
        <AddPhotos propertyId={propertyId} onAdded={refresh} uploads={uploads} />
        {picked === 0 ? (
          <p
            className={`mt-3 rounded-lg border-2 border-dashed px-4 py-8 text-center text-[13px] font-light ${over ? "border-brand-400 text-brand-700" : "border-ink-200 text-ink-500 bg-ink-50/60"}`}
          >
            {uploads.busy ? uploads.status : "Drop photos and videos here — or use the buttons above."}
          </p>
        ) : (
          <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {tube && (
              <li className="border-brand-300 overflow-hidden rounded-xl border-2 bg-white">
                <div className="relative aspect-video bg-black">
                  {/* eslint-disable-next-line @next/next/no-img-element -- YouTube's own thumbnail */}
                  <img src={`https://img.youtube.com/vi/${tube}/hqdefault.jpg`} alt="The YouTube video" className="h-full w-full object-cover" />
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="rounded-xl bg-[#e0234e] px-4 py-2 text-lg leading-none text-white">▶</span>
                  </span>
                </div>
                <div className="px-3 py-2.5 text-[12px]">
                  <p className="text-ink-900 font-medium">YouTube video{data.photos.length ? "" : " — the cover"}</p>
                  <p className="text-ink-500 font-light">Plays on rate cards. Change it with <em>Edit links</em> above.</p>
                </div>
              </li>
            )}
            {photos.map((photo, index) => (
              <PhotoTile
                key={photo.id}
                photo={photo}
                index={index}
                last={index === photos.length - 1}
                categories={data.categories}
                onChanged={refresh}
                dragging={dragging === photo.id}
                drag={{
                  onDragStart: (e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", photo.id);
                    setDragging(photo.id);
                  },
                  onDragOver: (e) => {
                    if (!dragging) return;
                    e.preventDefault();
                    moveTo(photo.id);
                  },
                  onDrop: (e) => {
                    if (!dragging) return;
                    e.preventDefault();
                    drop();
                  },
                  onDragEnd: drop,
                }}
              />
            ))}
          </ul>
        )}
        {over && picked > 0 && <p className="text-brand-700 mt-3 text-center text-[13px]">Drop to upload them.</p>}
      </section>
    </div>
  );
}

function MediaLinks({ propertyId, videoUrl, photosUrl, onSaved }: { propertyId: string; videoUrl: string | null; photosUrl: string | null; onSaved: () => void }) {
  const [editing, setEditing] = useState(!videoUrl && !photosUrl);
  const [video, setVideo] = useState(videoUrl ?? "");
  const [folder, setFolder] = useState(photosUrl ?? "");
  const save = api.media.setLinks.useMutation({
    onSuccess: () => {
      setEditing(false);
      onSaved();
    },
  });
  const embed = youtubeEmbed(videoUrl);

  if (editing) {
    return (
      <section className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Video — a YouTube link">
            <Input value={video} onChange={(e) => setVideo(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
          </Field>
          <Field label="Photos folder — the Dropbox link">
            <Input value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="https://www.dropbox.com/scl/fo/…" />
          </Field>
        </div>
        <FormError message={save.error ? friendlyError(save.error) : null} />
        <div className="flex items-center gap-2">
          <Button type="button" disabled={save.isPending} onClick={() => save.mutate({ propertyId, videoUrl: video, photosUrl: folder })}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          {(videoUrl || photosUrl) && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setVideo(videoUrl ?? "");
                setFolder(photosUrl ?? "");
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="grid gap-4 sm:grid-cols-2">
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <h3 className="text-ink-900 text-[14px] font-medium">Video</h3>
          <button type="button" onClick={() => setEditing(true)} className="text-brand-700 text-xs hover:underline">
            Edit links
          </button>
        </div>
        {embed ? (
          <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
            <iframe src={embed} title="Video" allow="encrypted-media; picture-in-picture" allowFullScreen className="absolute inset-0 h-full w-full" />
          </div>
        ) : videoUrl ? (
          <a href={videoUrl} target="_blank" rel="noreferrer" className="text-brand-700 text-[13px] break-all hover:underline">
            {videoUrl} ↗
          </a>
        ) : (
          <p className="text-ink-500 text-[13px] font-light">No video yet.</p>
        )}
      </div>
      <div>
        <h3 className="text-ink-900 mb-1 text-[14px] font-medium">Photos folder</h3>
        {photosUrl ? (
          <a href={photosUrl} target="_blank" rel="noreferrer" className="text-brand-700 text-[13px] hover:underline">
            Open in Dropbox ↗
          </a>
        ) : (
          <p className="text-ink-500 text-[13px] font-light">No Dropbox folder yet.</p>
        )}
      </div>
    </section>
  );
}

function AddPhotos({ propertyId, onAdded, uploads }: { propertyId: string; onAdded: () => void; uploads: ReturnType<typeof useUploads> }) {
  const picker = useRef<HTMLInputElement>(null);
  const appKey = env.NEXT_PUBLIC_DROPBOX_APP_KEY ?? DROPBOX_APP_KEY;
  const [pasting, setPasting] = useState(false);
  const [links, setLinks] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [chooserError, setChooserError] = useState<string | null>(null);
  const add = api.media.addPhotos.useMutation({
    onSuccess: ({ added, skipped }) => {
      setResult(`${added} added${skipped ? ` · ${skipped} already there` : ""}.`);
      setLinks("");
      setPasting(false);
      onAdded();
    },
  });

  const choose = async () => {
    setChooserError(null);
    try {
      const dropbox = await loadChooser(appKey!);
      dropbox.choose({
        success: (files) => add.mutate({ propertyId, photos: files.map((file) => ({ url: file.link, name: file.name })) }),
        linkType: "preview",
        multiselect: true,
        extensions: ["images", "video"],
        folderselect: false,
      });
    } catch {
      setChooserError("Dropbox could not be opened — paste the photo links instead.");
    }
  };

  return (
    <div className="space-y-2">
      <input
        ref={picker}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        aria-label="Upload photos and videos"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) void uploads.send(files);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={uploads.busy} onClick={() => picker.current?.click()}>
          {uploads.busy ? "Uploading…" : "Upload from computer"}
        </Button>
        {appKey && (
          <Button type="button" variant="secondary" disabled={add.isPending} onClick={() => void choose()}>
            {add.isPending ? "Adding…" : "Choose from Dropbox"}
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={() => setPasting(!pasting)}>
          Paste links
        </Button>
        {result && <span className="text-xs text-[#0a7a47]">{result}</span>}
        {uploads.status && <span className={`text-xs ${uploads.busy ? "text-ink-500" : "text-[#0a7a47]"}`}>{uploads.status}</span>}
      </div>
      {uploads.problem && <p className="text-xs text-[#c03654]">{uploads.problem}</p>}
      {!appKey && (
        <p className="text-ink-500 text-xs font-light">
          Choosing straight from Dropbox comes once its app key is set (Till). Meanwhile: in Dropbox, open a photo, press <em>Copy link</em> and paste it here.
        </p>
      )}
      {chooserError && <p className="text-xs text-[#c03654]">{chooserError}</p>}
      {pasting && (
        <div className="space-y-2">
          <Textarea rows={3} value={links} onChange={(e) => setLinks(e.target.value)} placeholder={"One link per line — https://www.dropbox.com/scl/fi/…"} />
          <FormError message={add.error ? friendlyError(add.error) : null} />
          <Button
            type="button"
            disabled={add.isPending || !links.trim()}
            onClick={() =>
              add.mutate({
                propertyId,
                photos: links
                  .split(/\s+/)
                  .map((url) => url.trim())
                  .filter(Boolean)
                  .map((url) => ({ url })),
              })
            }
          >
            {add.isPending ? "Adding…" : "Add"}
          </Button>
        </div>
      )}
    </div>
  );
}

function PhotoTile({
  photo,
  index,
  last,
  categories,
  onChanged,
  dragging,
  drag,
}: {
  photo: { id: string; url: string; src: string; uploaded: boolean; name: string | null; caption: string | null; categoryId: string | null };
  index: number;
  last: boolean;
  categories: { id: string; name: string }[];
  onChanged: () => void;
  dragging: boolean;
  drag: Pick<React.HTMLAttributes<HTMLElement>, "onDragStart" | "onDragOver" | "onDrop" | "onDragEnd">;
}) {
  const [caption, setCaption] = useState(photo.caption ?? "");
  const update = api.media.updatePhoto.useMutation({ onSuccess: onChanged });
  const move = api.media.movePhoto.useMutation({ onSuccess: onChanged });
  const remove = api.media.removePhoto.useMutation({ onSuccess: onChanged });
  const busy = move.isPending || remove.isPending;

  return (
    <li className={`border-ink-200/70 overflow-hidden rounded-xl border bg-white transition ${dragging ? "opacity-40" : ""}`} onDragOver={drag.onDragOver} onDrop={drag.onDrop}>
      <a
        href={photo.url}
        target="_blank"
        rel="noreferrer"
        draggable
        onDragStart={drag.onDragStart}
        onDragEnd={drag.onDragEnd}
        className="bg-ink-50 relative block aspect-[4/3] cursor-grab active:cursor-grabbing"
        title={`Drag to move · click to open${photo.uploaded ? "" : " in Dropbox"}`}
      >
        <Photo src={photo.src} alt={photo.caption ?? photo.name ?? "Photo"} sizes="(min-width: 1280px) 260px, (min-width: 640px) 45vw, 100vw" />
        {index === 0 && <span className="bg-brand-500 absolute top-2 left-2 rounded-full px-2 py-0.5 text-[11px] font-medium text-white">Cover</span>}
      </a>
      <div className="space-y-2 p-3">
        {photo.name && <p className="text-ink-500 truncate text-[11px] font-light">{photo.name}</p>}
        <Input
          value={caption}
          placeholder="Caption — optional"
          aria-label="Caption"
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => caption !== (photo.caption ?? "") && update.mutate({ id: photo.id, caption, categoryId: photo.categoryId })}
        />
        <Select
          value={photo.categoryId ?? ""}
          aria-label="Room category"
          onChange={(e) => update.mutate({ id: photo.id, caption, categoryId: e.target.value || null })}
        >
          <option value="">Whole property</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </Select>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {index > 0 && (
            <>
              <button type="button" disabled={busy} onClick={() => move.mutate({ id: photo.id, to: "cover" })} className="text-brand-700 hover:underline">
                Make cover
              </button>
              <button type="button" disabled={busy} onClick={() => move.mutate({ id: photo.id, to: "earlier" })} className="text-ink-500 hover:underline" aria-label="Move earlier">
                ←
              </button>
            </>
          )}
          {!last && (
            <button type="button" disabled={busy} onClick={() => move.mutate({ id: photo.id, to: "later" })} className="text-ink-500 hover:underline" aria-label="Move later">
              →
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => window.confirm(
                photo.uploaded
                  ? "Remove this photo? It is deleted from OS and comes off any rate card showing it."
                  : "Remove this photo? It stays in Dropbox, but comes off any rate card showing it.",
              ) && remove.mutate({ id: photo.id })}
            className="ml-auto text-[#c03654] hover:underline"
          >
            Remove
          </button>
        </div>
        <FormError message={update.error ? friendlyError(update.error) : null} />
      </div>
    </li>
  );
}
