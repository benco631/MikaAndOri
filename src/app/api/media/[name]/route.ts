/**
 * Public, read-only access to the uploaded invitation image (WhatsApp must be
 * able to fetch it). File names are random 128-bit tokens; no listing.
 */
import { NextResponse, type NextRequest } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

const UPLOAD_DIR = path.join(process.cwd(), "data", "uploads");

export async function GET(_req: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const m = /^([a-f0-9]{32})\.(jpg|png)$/.exec(name);
  if (!m) return new NextResponse("Not found", { status: 404 });
  try {
    const buf = await readFile(path.join(UPLOAD_DIR, name));
    return new NextResponse(new Uint8Array(buf), {
      headers: { "Content-Type": m[2] === "png" ? "image/png" : "image/jpeg", "Cache-Control": "public, max-age=3600" },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
