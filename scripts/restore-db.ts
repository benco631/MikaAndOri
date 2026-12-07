/**
 * Restore a backup made with `npm run db:backup`.
 *   npm run db:restore -- backups/wedding-backup-....json.gz             # into an empty database
 *   npm run db:restore -- backups/wedding-backup-....json.gz --replace   # overwrite existing data
 *
 * Run `npx prisma migrate deploy` first so the schema is current. The restore is a single
 * transaction: it either completes or changes nothing. Messages that were waiting to be sent
 * at backup time are marked as skipped, so nothing old is sent after a restore.
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import { prisma } from "../src/lib/db";
import { decodeBackup, restoreBackup, RestoreRefusedError } from "../src/lib/backup";

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) throw new Error("Usage: npm run db:restore -- <backup-file> [--replace]");
  const data = decodeBackup(await readFile(file));
  console.log(`Backup from ${data.createdAt}:`, data.counts);
  const res = await restoreBackup(data, { replace: args.includes("--replace") });
  console.log(`Restored. Uploaded images restored: ${res.restoredUploads}`);
}

main()
  .catch((e) => {
    console.error(e instanceof RestoreRefusedError ? e.message : `Restore failed – nothing was changed. ${(e as Error).message}`);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
