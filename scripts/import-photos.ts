/**
 * Add the couple's photographs to the website in one go (the same processing as the admin
 * "תמונות" page: metadata-free AVIF/WebP web versions, the original kept privately).
 *
 *   npm run photos:import -- <folder>                 # every JPG/PNG/WebP/AVIF in the folder, by name
 *   npm run photos:import -- <manifest.json>          # [{ "file", "alt", "focusX", "focusY", "desktopFocusX", "desktopFocusY", "hero" }], in gallery order
 *   add --replace to remove the photos that are currently on the site first
 *
 * Photographs are personal: keep the folder out of Git (data/ is ignored).
 */
import "dotenv/config";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { listPhotos, processPhoto, removePhotoFiles, savePhotos } from "../src/lib/photos";
import type { Photo } from "../src/lib/photos-shared";

type Entry = { file: string; alt?: string; focusX?: number; focusY?: number; desktopFocusX?: number; desktopFocusY?: number; hero?: boolean };

async function entries(src: string): Promise<Entry[]> {
  if ((await stat(src)).isDirectory()) {
    const names = (await readdir(src)).filter((n) => /\.(jpe?g|png|webp|avif)$/i.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return names.map((n) => ({ file: path.join(src, n) }));
  }
  const list = JSON.parse(await readFile(src, "utf8")) as Entry[];
  return list.map((e) => ({ ...e, file: path.resolve(path.dirname(src), e.file) }));
}

async function main() {
  const args = process.argv.slice(2);
  const src = args.find((a) => !a.startsWith("--"));
  if (!src) throw new Error("Usage: npm run photos:import -- <folder | manifest.json> [--replace]");
  const current = await listPhotos();
  const added: Photo[] = [];
  let hero = "";
  for (const e of await entries(src)) {
    const p = await processPhoto(await readFile(e.file), { alt: e.alt });
    const photo: Photo = { ...p, focusX: e.focusX ?? 50, focusY: e.focusY ?? 50 };
    if (e.desktopFocusX !== undefined) photo.desktopFocusX = e.desktopFocusX;
    if (e.desktopFocusY !== undefined) photo.desktopFocusY = e.desktopFocusY;
    added.push(photo);
    if (e.hero) hero = photo.id;
    console.log(`+ ${path.basename(e.file)} → ${photo.width}×${photo.height}, ${photo.widths.join("/")}px`);
  }
  const replace = args.includes("--replace");
  const photos = replace ? added : [...current.photos, ...added];
  await savePhotos(photos, hero || (replace ? "" : current.heroPhotoId));
  if (replace) for (const p of current.photos) await removePhotoFiles(p.id);
  console.log(`${added.length} photos added (${photos.length} on the site).`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
