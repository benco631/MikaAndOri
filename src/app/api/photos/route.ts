/** Admin: the couple's photographs (upload, replace, reorder, choose the hero, alt texts). */
import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, HttpError, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { addPhoto, listPhotos, MAX_UPLOAD_BYTES, PhotoError, savePhotos } from "@/lib/photos";
import { ALT_MAX, PHOTO_ID_RE, reorder } from "@/lib/photos-shared";

export const dynamic = "force-dynamic";

const rethrow = (err: unknown): never => {
  if (err instanceof PhotoError) throw new HttpError(err.status, err.message);
  throw err;
};

export const GET = adminRoute(async () => NextResponse.json(await listPhotos()));

/** multipart: file, optional alt, optional replace=<id>. */
export const POST = adminRoute(
  async (req) => {
    const form = await req.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") throw new HttpError(400, "לא נבחרה תמונה");
    if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "התמונה גדולה מדי (עד 25MB)");
    const replace = form.get("replace");
    const alt = form.get("alt");
    if (typeof replace === "string" && replace && !PHOTO_ID_RE.test(replace)) throw new HttpError(400, "מזהה תמונה לא תקין");
    const result = await addPhoto(Buffer.from(await file.arrayBuffer()), {
      alt: typeof alt === "string" ? alt : undefined,
      replaceId: typeof replace === "string" && replace ? replace : undefined,
    }).catch(rethrow);
    await audit(replace ? "photos.replaced" : "photos.uploaded", { actor: "admin", details: { bytes: file.size } });
    return NextResponse.json(result);
  },
  { limit: 60 },
);

const PatchSchema = z.object({
  order: z.array(z.string().regex(PHOTO_ID_RE)).max(100).optional(),
  heroPhotoId: z.union([z.literal(""), z.string().regex(PHOTO_ID_RE)]).optional(),
  updates: z
    .array(
      z.object({
        id: z.string().regex(PHOTO_ID_RE),
        alt: z.string().trim().max(ALT_MAX).optional(),
        focusX: z.number().min(0).max(100).optional(),
        focusY: z.number().min(0).max(100).optional(),
        desktopFocusX: z.number().min(0).max(100).optional(),
        desktopFocusY: z.number().min(0).max(100).optional(),
      }),
    )
    .max(100)
    .optional(),
});

export const PATCH = adminRoute(async (req) => {
  const input = PatchSchema.parse(await readJson(req));
  const current = await listPhotos();
  let photos = input.order ? reorder(current.photos, input.order) : current.photos;
  for (const u of input.updates ?? []) {
    photos = photos.map((p) =>
      p.id === u.id
        ? {
            ...p,
            ...(u.alt !== undefined && { alt: u.alt }),
            ...(u.focusX !== undefined && { focusX: Math.round(u.focusX) }),
            ...(u.focusY !== undefined && { focusY: Math.round(u.focusY) }),
            ...(u.desktopFocusX !== undefined && { desktopFocusX: Math.round(u.desktopFocusX) }),
            ...(u.desktopFocusY !== undefined && { desktopFocusY: Math.round(u.desktopFocusY) }),
          }
        : p,
    );
  }
  const saved = await savePhotos(photos, input.heroPhotoId ?? current.heroPhotoId).catch(rethrow);
  await audit("photos.updated", { actor: "admin", details: { count: saved.photos.length } });
  return NextResponse.json(saved);
});
