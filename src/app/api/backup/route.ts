import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { audit } from "@/lib/audit";
import { createBackup, encodeBackup } from "@/lib/backup";

export const dynamic = "force-dynamic";

/** Download a full backup (restore with `npm run db:restore`). */
export const GET = adminRoute(async () => {
  const data = await createBackup();
  await audit("data.backup_downloaded", { actor: "admin", details: data.counts });
  const name = `wedding-backup-${data.createdAt.replace(/[:.]/g, "-")}.json.gz`;
  return new NextResponse(new Uint8Array(encodeBackup(data)), {
    headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}, { limit: 10 });
