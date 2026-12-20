/**
 * Public, read-only media:
 *  - the uploaded invitation image (WhatsApp must be able to fetch it);
 *  - web versions of the couple's photographs (`<id>-<width>.avif|webp`, metadata-free).
 * File names are random 128-bit tokens; no listing. Originals are never served.
 */
import { NextResponse, type NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PHOTO_DIR, PHOTO_FILE_RE } from "@/lib/photos";

const UPLOAD_DIR = path.join(process.cwd(), "data", "uploads");
const TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", avif: "image/avif", webp: "image/webp" };

export async function GET(_req: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const upload = /^([a-f0-9]{32})\.(jpg|png)$/.exec(name);
  const photo = PHOTO_FILE_RE.exec(name);
  if (!upload && !photo) return new NextResponse("Not found", { status: 404 });
  try {
    const buf = await readFile(path.join(photo ? PHOTO_DIR : UPLOAD_DIR, name));
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": TYPES[photo ? photo[3] : upload![2]],
        // Photo files never change (a replaced photo gets a new id), so they can be cached for good.
        "Cache-Control": photo ? "public, max-age=31536000, immutable" : "public, max-age=3600",
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
