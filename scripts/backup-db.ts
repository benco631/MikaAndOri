/**
 * Back up all application data (and uploaded images) to backups/wedding-backup-<time>.json.gz
 *   npm run db:backup                 # default folder ./backups
 *   npm run db:backup -- /path/to/dir
 *   npm run db:backup -- --no-uploads
 * The file contains guest personal data: store it privately.
 */
import "dotenv/config";
import { prisma } from "../src/lib/db";
import { writeBackupFile } from "../src/lib/backup";

async function main() {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--")) ?? "backups";
  const { file, counts } = await writeBackupFile(dir, { includeUploads: !args.includes("--no-uploads") });
  console.log(`Backup written: ${file}`);
  console.log(counts);
}

main()
  .catch((e) => {
    console.error((e as Error).message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
