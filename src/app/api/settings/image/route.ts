import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { adminRoute, HttpError } from "@/lib/api";
import { audit } from "@/lib/audit";

const UPLOAD_DIR =path.join(process.cwd(), "data", "uploads");
const TYPES: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
  "image/jpeg": { ext: "jpg", magic: (b) => b[0] === 0xff && b[1] === 0xd8 },
  "image/png": { ext: "png", magic: (b) => b.subarray(0, 4).toString("hex") === "89504e47" },
};

export const POST = adminRoute(async (req) => {
  const form = await req.formData();
  const file = form.get("file");
  if (!file || typeof file === "string") throw new HttpError(400, "לא נבחרה תמונה");
  // WhatsApp image limit is 5MB; JPEG/PNG only.
  if (file.size > 5 * 1024 * 1024) throw new HttpError(413, "התמונה גדולה מדי (עד 5MB)");
  const type = TYPES[file.type];
  const buf = Buffer.from(await file.arrayBuffer());
  if (!type || !type.magic(buf)) throw new HttpError(400, "יש להעלות JPG או PNG");
  await mkdir(UPLOAD_DIR, { recursive: true });
  const name = `${randomBytes(16).toString("hex")}.${type.ext}`;
  await writeFile(path.join(UPLOAD_DIR, name), buf);
  await audit("settings.image_uploaded", { actor: "admin", details: { bytes: buf.length } });
  return NextResponse.json({ url: `/api/media/${name}` });
}, { limit: 20 });
