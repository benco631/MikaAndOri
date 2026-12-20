/**
 * Logical backup and restore of all application data (plus uploaded images).
 *
 * A backup is one gzip-compressed JSON document. It needs no PostgreSQL client tools, so it
 * works the same on a laptop, in Docker and on a cheap host.
 *
 * Restore is all-or-nothing (one transaction) and refuses to overwrite a database that already
 * holds guests unless `replace` is explicitly requested. Restored data is made safe to resume:
 *  - queued jobs are not restored, and messages that were still waiting to be sent are marked
 *    SKIPPED – nothing from the past is sent after a restore;
 *  - reminders older than 48 hours are never sent (see reminders.ts), and stale queued messages
 *    are dropped by the worker (see outbound.ts).
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "./db";
import { PHOTO_DIR, PHOTO_FILE_RE } from "./photos";

export const BACKUP_FORMAT = 1;
const UPLOAD_DIR = path.join(process.cwd(), "data", "uploads");
const UPLOAD_NAME = /^[a-f0-9]{32}\.(jpg|png)$/;

export type BackupData = {
  format: number;
  createdAt: string;
  migrations: string[];
  counts: Record<string, number>;
  tables: {
    weddingSettings: unknown[];
    guests: unknown[];
    campaigns: unknown[];
    messages: unknown[];
    rsvpResponses: unknown[];
    campaignRecipients: unknown[];
    auditLogs: unknown[];
    usageCounters: unknown[];
    systemState: unknown[];
  };
  uploads: { name: string; base64: string }[];
};

export async function createBackup(opts: { includeUploads?: boolean } = {}): Promise<BackupData> {
  const [weddingSettings, guests, campaigns, messages, rsvpResponses, campaignRecipients, auditLogs, usageCounters, systemState] = await Promise.all([
    prisma.weddingSettings.findMany(),
    prisma.guest.findMany(),
    prisma.campaign.findMany(),
    prisma.message.findMany(),
    prisma.rsvpResponse.findMany(),
    prisma.campaignRecipient.findMany(),
    prisma.auditLog.findMany(),
    prisma.usageCounter.findMany(),
    prisma.systemState.findMany(),
  ]);
  const migrations = (
    await prisma.$queryRaw<{ migration_name: string }[]>`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY migration_name`.catch(() => [])
  ).map((m) => m.migration_name);

  const uploads: BackupData["uploads"] = [];
  if (opts.includeUploads !== false) {
    const names = await readdir(UPLOAD_DIR).catch(() => [] as string[]);
    for (const name of names.filter((n) => UPLOAD_NAME.test(n))) {
      uploads.push({ name, base64: (await readFile(path.join(UPLOAD_DIR, name))).toString("base64") });
    }
    // Web versions of the couple's photographs (the private originals are not part of a backup).
    for (const name of (await readdir(PHOTO_DIR).catch(() => [] as string[])).filter((n) => PHOTO_FILE_RE.test(n))) {
      uploads.push({ name: `photos/${name}`, base64: (await readFile(path.join(PHOTO_DIR, name))).toString("base64") });
    }
  }
  const tables = { weddingSettings, guests, campaigns, messages, rsvpResponses, campaignRecipients, auditLogs, usageCounters, systemState };
  return {
    format: BACKUP_FORMAT,
    createdAt: new Date().toISOString(),
    migrations,
    counts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
    tables,
    uploads,
  };
}

export function encodeBackup(data: BackupData): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(data), "utf8"));
}

export function decodeBackup(buf: Buffer): BackupData {
  const json = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
  const data = JSON.parse(json) as BackupData;
  if (data?.format !== BACKUP_FORMAT || !data.tables) throw new Error("Not a Wedding RSVP backup file (unknown format)");
  return data;
}

export async function writeBackupFile(dir = "backups", opts: { includeUploads?: boolean } = {}): Promise<{ file: string; counts: Record<string, number> }> {
  const data = await createBackup(opts);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `wedding-backup-${data.createdAt.replace(/[:.]/g, "-")}.json.gz`);
  await writeFile(file, encodeBackup(data), { mode: 0o600 });
  return { file, counts: data.counts };
}

type Row = Record<string, unknown>;

/** Nullable JSON columns need Prisma's DbNull marker instead of a plain null. */
function jsonNulls(rows: unknown[], fields: string[]): Row[] {
  return (rows as Row[]).map((r) => {
    const out = { ...r };
    for (const f of fields) if (out[f] === null) out[f] = Prisma.DbNull;
    return out;
  });
}

function chunks<T>(rows: T[], size = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

export class RestoreRefusedError extends Error {}

export async function restoreBackup(data: BackupData, opts: { replace?: boolean } = {}) {
  const existing = await prisma.guest.count();
  if (existing > 0 && !opts.replace) {
    throw new RestoreRefusedError(`The database already contains ${existing} guests. Restore refused – use --replace to overwrite everything with the backup.`);
  }
  const t = data.tables;
  // Messages that were still waiting are never sent after a restore.
  const messages = (t.messages as Row[]).map((m) =>
    m.status === "QUEUED" || m.status === "SENDING" ? { ...m, status: "SKIPPED", error: "restored_from_backup" } : m,
  );
  const guests = (t.guests as Row[]).map((g) => (g.inviteStatus === "QUEUED" ? { ...g, inviteStatus: "NOT_SENT", invitedAt: null } : g));

  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(
        `TRUNCATE "CampaignRecipient", "RsvpResponse", "Message", "Campaign", "Guest", "Job", "AuditLog", "UsageCounter", "WebhookEvent", "WeddingSettings", "SystemState" RESTART IDENTITY CASCADE`,
      );
      if (t.weddingSettings.length) await tx.weddingSettings.createMany({ data: t.weddingSettings as Prisma.WeddingSettingsCreateManyInput[] });
      for (const c of chunks(t.campaigns)) await tx.campaign.createMany({ data: c as Prisma.CampaignCreateManyInput[] });
      for (const c of chunks(jsonNulls(guests, ["conversationState"]))) await tx.guest.createMany({ data: c as Prisma.GuestCreateManyInput[] });
      for (const c of chunks(jsonNulls(messages, ["payload"]))) await tx.message.createMany({ data: c as Prisma.MessageCreateManyInput[] });
      for (const c of chunks(t.rsvpResponses)) await tx.rsvpResponse.createMany({ data: c as Prisma.RsvpResponseCreateManyInput[] });
      for (const c of chunks(t.campaignRecipients)) await tx.campaignRecipient.createMany({ data: c as Prisma.CampaignRecipientCreateManyInput[] });
      for (const c of chunks(jsonNulls(t.auditLogs, ["details"]))) await tx.auditLog.createMany({ data: c as Prisma.AuditLogCreateManyInput[] });
      if (t.usageCounters.length) await tx.usageCounter.createMany({ data: t.usageCounters as Prisma.UsageCounterCreateManyInput[] });
      if (t.systemState.length) await tx.systemState.createMany({ data: t.systemState as Prisma.SystemStateCreateManyInput[] });
      await tx.auditLog.create({ data: { actor: "system", action: "data.restored", details: { backupCreatedAt: data.createdAt, guests: guests.length } } });
    },
    { timeout: 120_000, maxWait: 10_000 },
  );

  let restoredUploads = 0;
  if (data.uploads?.length) {
    await mkdir(UPLOAD_DIR, { recursive: true });
    for (const u of data.uploads) {
      // Only known file name shapes: never write outside the upload folders.
      const photo = u.name.startsWith("photos/") ? u.name.slice("photos/".length) : null;
      if (photo !== null ? !PHOTO_FILE_RE.test(photo) : !UPLOAD_NAME.test(u.name)) continue;
      if (photo !== null) await mkdir(PHOTO_DIR, { recursive: true });
      await writeFile(photo !== null ? path.join(PHOTO_DIR, photo) : path.join(UPLOAD_DIR, u.name), Buffer.from(u.base64, "base64"));
      restoredUploads++;
    }
  }
  return { counts: data.counts, restoredUploads };
}
