import { NextResponse } from "next/server";
import { adminRoute, HttpError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { deletePhoto, PhotoError } from "@/lib/photos";
import { PHOTO_ID_RE } from "@/lib/photos-shared";

export const DELETE = adminRoute<{ id: string }>(async (_req, { id }) => {
  if (!PHOTO_ID_RE.test(id)) throw new HttpError(404, "התמונה לא נמצאה");
  const saved = await deletePhoto(id).catch((err) => {
    if (err instanceof PhotoError) throw new HttpError(err.status, err.message);
    throw err;
  });
  await audit("photos.deleted", { actor: "admin" });
  return NextResponse.json(saved);
});
