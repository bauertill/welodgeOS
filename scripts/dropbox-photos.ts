/**
 * Fill each property's "Photos & videos for clients" from its Dropbox photos
 * folder (doc §3.10, the owner 2026-12-07: "can the system go through dropbox
 * and add all of the links to the various properties").
 *
 * For every property with a Photos folder link: list the photos in the folder
 * and its subfolders, make a Dropbox link for each photo picked, and add them
 * after the ones already there until it has 20. Photos are taken in turn from
 * the folder and each subfolder, so every room type gets some; a photo in a
 * subfolder named like one of the property's room types is tagged with it.
 * Videos and HEIC photos (which browsers cannot show) are left in Dropbox.
 * A photo already picked is never added twice; nothing is ever removed.
 *
 *   DROPBOX_TOKEN=… DATABASE_URL=… tsx scripts/dropbox-photos.ts            # dry run: says what it would add
 *   DROPBOX_TOKEN=… DATABASE_URL=… tsx scripts/dropbox-photos.ts --write    # adds them
 *   … --actor=brandon@welodge.net   whose name the Log shows (default: that one)
 */
import { PrismaClient } from "generated/prisma";

import { logAudit } from "~/server/audit";
import { closeGetMediaTasks } from "~/server/get-media";

const TARGET = 20;
const write = process.argv.includes("--write");
const actorEmail = process.argv.find((arg) => arg.startsWith("--actor="))?.slice(8) ?? "brandon@welodge.net";
const mapFile = process.argv.find((arg) => arg.startsWith("--map="))?.slice(6);
const token = process.env.DROPBOX_TOKEN;
if (!token) throw new Error("Set DROPBOX_TOKEN");

const db = new PrismaClient();
const PHOTO = /\.(jpe?g|png|webp|gif)$/i;

async function dropbox<T>(endpoint: string, body: unknown, rootNamespace?: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`https://api.dropboxapi.com/2/${endpoint}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(rootNamespace ? { "Dropbox-API-Path-Root": JSON.stringify({ ".tag": "root", root: rootNamespace }) } : {}),
      },
      body: JSON.stringify(body),
    });
    if (response.status === 429 && attempt < 5) {
      await new Promise((resolve) => setTimeout(resolve, Number(response.headers.get("Retry-After") ?? 2) * 1000));
      continue;
    }
    const text = await response.text();
    if (!response.ok) throw Object.assign(new Error(`${endpoint}: ${response.status} ${text.slice(0, 300)}`), { body: text });
    return JSON.parse(text) as T;
  }
}

type Entry = { ".tag": "file" | "folder"; name: string; path_lower?: string; path_display?: string };

/** A team Dropbox keeps shared folders under the team's root; use it when there is one. */
async function rootNamespace() {
  const account = await dropbox<{ root_info: { root_namespace_id: string; home_namespace_id: string } }>("users/get_current_account", null);
  return account.root_info.root_namespace_id !== account.root_info.home_namespace_id ? account.root_info.root_namespace_id : undefined;
}

async function listAll(path: string, root?: string) {
  const entries: Entry[] = [];
  let page = await dropbox<{ entries: Entry[]; cursor: string; has_more: boolean }>("files/list_folder", { path, recursive: true, limit: 2000 }, root);
  entries.push(...page.entries);
  while (page.has_more) {
    page = await dropbox("files/list_folder/continue", { cursor: page.cursor }, root);
    entries.push(...page.entries);
  }
  return entries;
}

/** A link to one file, as Dropbox's Copy link gives it: its existing one, else a new one. */
async function fileLink(path: string, root?: string) {
  try {
    const made = await dropbox<{ url: string }>("sharing/create_shared_link_with_settings", { path, settings: { audience: "public", access: "viewer" } }, root);
    return made.url;
  } catch (error) {
    const body = (error as { body?: string }).body ?? "";
    if (!body.includes("shared_link_already_exists")) throw error;
    const found = await dropbox<{ links: { url: string }[] }>("sharing/list_shared_links", { path, direct_only: true }, root);
    if (!found.links[0]) throw error;
    return found.links[0].url;
  }
}

async function existingLink(path: string, root?: string) {
  const found = await dropbox<{ links: { url: string }[] }>("sharing/list_shared_links", { path, direct_only: true }, root);
  return found.links[0]?.url ?? null;
}

/** The same Dropbox file however its link is written: its address without the extras after "?" but the key. */
function linkKey(url: string) {
  try {
    const link = new URL(url);
    return `${link.hostname.replace(/^www\./, "").replace("dl.dropboxusercontent.com", "dropbox.com")}${link.pathname.toLowerCase()}`;
  } catch {
    return url;
  }
}

type Mapping = { folder: string; property: string };

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function main() {
  const actor = await db.user.findUnique({ where: { email: actorEmail }, select: { id: true } });
  if (!actor) throw new Error(`No user ${actorEmail}`);
  const root = await rootNamespace();
  // With --map: a list of {folder, property} pairs, a Dropbox folder for each property by its exact name;
  // a property without a Photos folder link gets that folder's link. Without it: every property that has a link.
  const mapping: Mapping[] = mapFile ? JSON.parse(await import("node:fs").then((fs) => fs.readFileSync(mapFile, "utf8"))) : [];
  const folderOf = new Map(mapping.map((one) => [one.property, one.folder]));
  const properties = await db.property.findMany({
    where: mapFile ? { name: { in: mapping.map((one) => one.property) } } : { photosUrl: { not: null } },
    orderBy: { name: "asc" },
    select: { id: true, name: true, photosUrl: true, categories: { select: { id: true, name: true } }, photos: { select: { url: true, position: true } } },
  });
  if (mapFile) {
    const named = new Map<string, number>();
    for (const property of properties) named.set(property.name, (named.get(property.name) ?? 0) + 1);
    for (const one of mapping) if (named.get(one.property) !== 1) console.log(`${one.property}: NOT DONE — ${named.get(one.property) ? "more than one property has this name" : "no property has this name"}`);
  }
  console.log(`${properties.length} properties${write ? "" : " — dry run, nothing is written"}.\n`);

  const tally = { filled: 0, photos: 0, full: 0, linked: 0, problems: [] as string[] };
  const counts = new Map<string, number>();
  for (const property of properties) counts.set(property.name, (counts.get(property.name) ?? 0) + 1);
  for (const property of properties) {
    if (mapFile && counts.get(property.name) !== 1) continue;
    const url = property.photosUrl?.trim() ?? "";
    const mapped = folderOf.get(property.name);
    if (!url && !mapped) continue;
    try {
      let base: string;
      if (url) {
        const shared = await dropbox<{ ".tag": string; path_lower?: string }>("sharing/get_shared_link_metadata", { url }, root);
        if (shared[".tag"] !== "folder") throw new Error("the link is not to a folder");
        if (!shared.path_lower) throw new Error("the folder is not in our Dropbox — open the link and click “Add to my Dropbox”, then run again");
        base = shared.path_lower;
      } else {
        base = mapped!.toLowerCase();
        const link = write ? await fileLink(base, root) : ((await existingLink(base, root)) ?? `(new link to ${mapped})`);
        console.log(`${property.name}: Photos folder ← ${mapped}`);
        tally.linked++;
        if (write) {
          await db.$transaction(async (tx) => {
            await tx.property.update({ where: { id: property.id }, data: { photosUrl: link } });
            await logAudit(tx, { actorId: actor.id, entity: "Property", entityId: property.id, summary: `Media: Photos folder linked to its Dropbox folder` });
          });
        }
      }
      const room = TARGET - property.photos.length;
      if (room <= 0) {
        tally.full++;
        continue;
      }
      const files = (await listAll(base, root)).filter((entry) => entry[".tag"] === "file" && PHOTO.test(entry.name) && entry.path_lower);

      // In turn from each folder, top folder first, by name within each.
      const byFolder = new Map<string, Entry[]>();
      for (const file of files.sort((a, b) => a.path_lower!.localeCompare(b.path_lower!))) {
        const folder = file.path_lower!.slice(base.length).split("/").slice(1, -1)[0] ?? "";
        byFolder.set(folder, [...(byFolder.get(folder) ?? []), file]);
      }
      const folders = [...byFolder.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
      const picked: { file: Entry; folder: string }[] = [];
      for (let round = 0; picked.length < room && folders.some((folder) => byFolder.get(folder)!.length > round); round++) {
        for (const folder of folders) {
          const file = byFolder.get(folder)![round];
          if (file && picked.length < room) picked.push({ file, folder });
        }
      }

      const have = new Set(property.photos.map((photo) => linkKey(photo.url)));
      const fresh: { url: string; name: string; categoryId: string | null }[] = [];
      for (const { file, folder } of picked) {
        // A dry run only looks for a link the photo already has; a real one makes one where none is.
        const link = write ? await fileLink(file.path_lower!, root) : ((await existingLink(file.path_lower!, root)) ?? `(new link to ${file.path_display ?? file.name})`);
        if (have.has(linkKey(link))) continue;
        const category = folder ? property.categories.find((one) => norm(one.name) && (norm(folder).includes(norm(one.name)) || norm(one.name).includes(norm(folder)))) : undefined;
        fresh.push({ url: link, name: file.name, categoryId: category?.id ?? null });
      }
      const tagged = fresh.filter((one) => one.categoryId).length;
      console.log(`${property.name}: ${files.length} photos in Dropbox, ${property.photos.length} already picked → adds ${fresh.length}${tagged ? ` (${tagged} tagged to a room type)` : ""}`);
      if (!fresh.length) continue;
      tally.filled++;
      tally.photos += fresh.length;
      if (!write) continue;
      await db.$transaction(async (tx) => {
        const start = property.photos.reduce((max, photo) => Math.max(max, photo.position + 1), 0);
        await tx.propertyPhoto.createMany({
          data: fresh.map((one, index) => ({ propertyId: property.id, url: one.url, name: one.name, categoryId: one.categoryId, position: start + index, addedById: actor.id })),
        });
        await logAudit(tx, { actorId: actor.id, entity: "Property", entityId: property.id, summary: `Media: ${fresh.length} photos added for clients from its Dropbox folder` });
        await closeGetMediaTasks(tx, { propertyId: property.id, actorId: actor.id });
      });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      tally.problems.push(`${property.name}: ${why}`);
      console.log(`${property.name}: NOT DONE — ${why}`);
    }
  }
  console.log(`\n${write ? "Linked" : "Would link"} ${tally.linked} Photos folders.`);
  console.log(`${write ? "Added" : "Would add"} ${tally.photos} photos to ${tally.filled} properties; ${tally.full} already had ${TARGET} or more; ${tally.problems.length} could not be read.`);
}

await main().finally(() => db.$disconnect());
