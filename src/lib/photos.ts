/**
 * Server side of the couple's photographs: web versions, storage and the stored order.
 *
 * - The uploaded file is kept untouched in `<PHOTO_DIR>/originals/` (private, never served).
 * - Web versions are re-encoded by sharp in several widths as AVIF and WebP. EXIF orientation is
 *   applied first; the output carries no metadata at all (no EXIF, GPS, XMP or camera data).
 * - Order, hero choice, alt texts and focus points live in WeddingSettings.photos / heroPhotoId.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type Metadata } from "sharp";
import { prisma, type Db } from "./db";
import { getSettings } from "./settings";
import { ALT_MAX, MAX_PHOTOS, PHOTO_ID_RE, parsePhotos, widthsFor, type Photo } from "./photos-shared";

export const PHOTO_DIR = process.env.PHOTO_DIR ? path.resolve(process.env.PHOTO_DIR) : path.join(process.cwd(), "data", "uploads", "photos");
export const PHOTO_FILE_RE = /^([a-f0-9]{32})-(\d{2,4})\.(avif|webp)$/;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const FORMATS: Record<string, string> = { jpeg: "jpg", png: "png", webp: "webp", heif: "avif" };

export class PhotoError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Decode, validate and store one uploaded photograph; returns its record (not yet listed). */
export async function processPhoto(buf: Buffer, opts: { alt?: string; dir?: string } = {}): Promise<Photo> {
  const dir = opts.dir ?? PHOTO_DIR;
  if (buf.length > MAX_UPLOAD_BYTES) throw new PhotoError(413, "התמונה גדולה מדי (עד 25MB)");
  let meta: Metadata;
  try {
    meta = await sharp(buf).metadata();
  } catch {
    throw new PhotoError(400, "הקובץ אינו תמונה תקינה");
  }
  const ext = meta.format ? FORMATS[meta.format] : undefined;
  if (!ext || !meta.width || !meta.height) throw new PhotoError(400, "יש להעלות JPG, PNG, WebP או AVIF");
  const rotated = (meta.orientation ?? 1) >= 5;
  const width = rotated ? meta.height : meta.width;
  const height = rotated ? meta.width : meta.height;
  if (width < 200 || height < 200) throw new PhotoError(400, "התמונה קטנה מדי");

  const id = randomBytes(16).toString("hex");
  const widths = widthsFor(width);
  await mkdir(path.join(dir, "originals"), { recursive: true });
  try {
    for (const w of widths) {
      // .rotate() applies the EXIF orientation; sharp writes no metadata unless asked to.
      const pipe = sharp(buf, { failOn: "error" }).rotate().resize({ width: w, withoutEnlargement: true });
      await pipe.clone().avif({ quality: 55, effort: 4 }).toFile(path.join(dir, `${id}-${w}.avif`));
      await pipe.clone().webp({ quality: 80 }).toFile(path.join(dir, `${id}-${w}.webp`));
    }
    const tiny = await sharp(buf).rotate().resize({ width: 24 }).blur(0.6).webp({ quality: 40 }).toBuffer();
    await writeFile(path.join(dir, "originals", `${id}.${ext}`), buf);
    return {
      id,
      width,
      height,
      widths,
      alt: (opts.alt ?? "").trim().slice(0, ALT_MAX),
      focusX: 50,
      focusY: 50,
      placeholder: `data:image/webp;base64,${tiny.toString("base64")}`,
    };
  } catch (err) {
    await removePhotoFiles(id, dir);
    if (err instanceof PhotoError) throw err;
    throw new PhotoError(400, "לא ניתן לעבד את התמונה");
  }
}

/** Delete every file of a photo (web versions and the original). */
export async function removePhotoFiles(id: string, dir = PHOTO_DIR) {
  if (!PHOTO_ID_RE.test(id)) return;
  const del = async (d: string) => {
    for (const name of await readdir(d).catch(() => [] as string[])) {
      if (name.startsWith(`${id}-`) || name.startsWith(`${id}.`)) await unlink(path.join(d, name)).catch(() => {});
    }
  };
  await del(dir);
  await del(path.join(dir, "originals"));
}

export async function listPhotos(db: Db = prisma): Promise<{ photos: Photo[]; heroPhotoId: string }> {
  const s = await getSettings(db);
  return { photos: parsePhotos(s.photos), heroPhotoId: s.heroPhotoId };
}

export async function savePhotos(photos: Photo[], heroPhotoId: string, db: Db = prisma) {
  if (photos.length > MAX_PHOTOS) throw new PhotoError(400, `אפשר עד ${MAX_PHOTOS} תמונות`);
  const hero = photos.some((p) => p.id === heroPhotoId) ? heroPhotoId : "";
  await db.weddingSettings.upsert({ where: { id: 1 }, create: { id: 1, photos, heroPhotoId: hero }, update: { photos, heroPhotoId: hero } });
  return { photos, heroPhotoId: hero };
}

/** Add a new photo at the end, or put it in the place of `replaceId` (keeping alt and hero choice). */
export async function addPhoto(buf: Buffer, opts: { alt?: string; replaceId?: string } = {}) {
  const { photos, heroPhotoId } = await listPhotos();
  const old = opts.replaceId ? photos.find((p) => p.id === opts.replaceId) : undefined;
  if (opts.replaceId && !old) throw new PhotoError(404, "התמונה לא נמצאה");
  if (!old && photos.length >= MAX_PHOTOS) throw new PhotoError(400, `אפשר עד ${MAX_PHOTOS} תמונות`);
  const photo = await processPhoto(buf, { alt: opts.alt ?? old?.alt });
  const next = old ? photos.map((p) => (p.id === old.id ? photo : p)) : [...photos, photo];
  const saved = await savePhotos(next, old && heroPhotoId === old.id ? photo.id : heroPhotoId);
  if (old) await removePhotoFiles(old.id);
  return { ...saved, photo };
}

export async function deletePhoto(id: string) {
  const { photos, heroPhotoId } = await listPhotos();
  if (!photos.some((p) => p.id === id)) throw new PhotoError(404, "התמונה לא נמצאה");
  const saved = await savePhotos(
    photos.filter((p) => p.id !== id),
    heroPhotoId === id ? "" : heroPhotoId,
  );
  await removePhotoFiles(id);
  return saved;
}
