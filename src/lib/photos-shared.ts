/**
 * The couple's photographs: types and pure helpers shared by the server, the admin page and the
 * guest website (no Node APIs here).
 *
 * Every photo is stored once as uploaded (private, never served) and as web versions in several
 * widths, AVIF and WebP, re-encoded without any metadata (no EXIF / GPS). Web files are named
 * `<id>-<width>.<avif|webp>` and served by /api/media.
 */
import { z } from "zod";

export const PHOTO_ID_RE = /^[a-f0-9]{32}$/;
/** Target widths of the web versions (never larger than the original). */
export const PHOTO_WIDTHS = [480, 828, 1200, 1920, 2560] as const;
export const MAX_PHOTOS = 40;
export const ALT_MAX = 200;

export const PhotoSchema = z.object({
  id: z.string().regex(PHOTO_ID_RE),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Widths that exist on disk, ascending. */
  widths: z.array(z.number().int().positive()).min(1),
  alt: z.string().max(ALT_MAX),
  /** Point of interest (0–100 %), used when a photo has to be cropped (the hero). */
  focusX: z.number().min(0).max(100),
  focusY: z.number().min(0).max(100),
  /** Optional separate focus point for wide (desktop) screens; falls back to focusX/focusY. */
  desktopFocusX: z.number().min(0).max(100).optional(),
  desktopFocusY: z.number().min(0).max(100).optional(),
  /** Tiny blurred preview (data: URL) shown while the photo loads. */
  placeholder: z.string().max(4000),
});
export type Photo = z.infer<typeof PhotoSchema>;

/** Parse the stored JSON defensively: invalid entries are dropped, never thrown. */
export function parsePhotos(raw: unknown): Photo[] {
  if (!Array.isArray(raw)) return [];
  const out: Photo[] = [];
  for (const item of raw) {
    const r = PhotoSchema.safeParse(item);
    if (r.success && !out.some((p) => p.id === r.data.id)) out.push(r.data);
  }
  return out;
}

export function photoUrl(id: string, width: number, format: "avif" | "webp"): string {
  return `/api/media/${id}-${width}.${format}`;
}

export function srcSet(p: Pick<Photo, "id" | "widths">, format: "avif" | "webp"): string {
  return p.widths.map((w) => `${photoUrl(p.id, w, format)} ${w}w`).join(", ");
}

/** A fallback `src` of a sensible size (the largest version up to `max`). */
export function fallbackSrc(p: Pick<Photo, "id" | "widths">, max = 1200): string {
  const fit = p.widths.filter((w) => w <= max);
  return photoUrl(p.id, fit.length ? fit[fit.length - 1] : p.widths[0], "webp");
}

/**
 * `sizes` for the full-width hero. The photo covers a box that is usually taller than the photo at
 * screen width, so it is drawn wider than the screen (much wider on phones). Asking for "100vw" would
 * fetch a version too small and look blurry. The heights match .rsvp-hero in globals.css.
 */
export function heroSizes(p: Pick<Photo, "width" | "height">): string {
  const ratio = (p.width / p.height).toFixed(4);
  return `(min-width: 768px) max(100vw, calc(max(620px, min(92vh, 980px)) * ${ratio})), max(100vw, calc(clamp(560px, 82vh, 780px) * ${ratio}))`;
}

/** `sizes` for the lightbox, where the whole photo fits within 94vw × 80vh. */
export function lightboxSizes(p: Pick<Photo, "width" | "height">): string {
  return `min(94vw, calc(80vh * ${(p.width / p.height).toFixed(4)}))`;
}

export const isLandscape = (p: Pick<Photo, "width" | "height">) => p.width > p.height;

/**
 * The hero photo: the one the admin chose, otherwise the first landscape photo, otherwise the first.
 * The gallery holds all the others, in order.
 */
export function splitHero(photos: Photo[], heroId: string): { hero: Photo | null; gallery: Photo[] } {
  const hero = photos.find((p) => p.id === heroId) ?? photos.find(isLandscape) ?? photos[0] ?? null;
  return { hero, gallery: photos.filter((p) => p !== hero) };
}

/** Reorder by a list of ids; unknown ids are ignored, photos missing from the list keep their order at the end. */
export function reorder(photos: Photo[], ids: string[]): Photo[] {
  const byId = new Map(photos.map((p) => [p.id, p]));
  const first = ids.map((id) => byId.get(id)).filter((p): p is Photo => !!p);
  const seen = new Set(first.map((p) => p.id));
  return [...first, ...photos.filter((p) => !seen.has(p.id))];
}

/** Web version widths for an original of this width. */
export function widthsFor(originalWidth: number): number[] {
  return [...new Set(PHOTO_WIDTHS.map((w) => Math.min(w, originalWidth)))].sort((a, b) => a - b);
}
