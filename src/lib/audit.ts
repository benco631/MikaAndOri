import { prisma, type Db } from "./db";
import type { Prisma } from "@/generated/prisma/client";

export type AuditActor = "admin" | "system" | "guest" | "worker";

/**
 * Append an audit record. `details` must never contain names, phone
 * numbers or message text – use IDs and counts.
 */
export async function audit(
  action: string,
  opts: { actor?: AuditActor; entityType?: string; entityId?: string; details?: Prisma.InputJsonValue } = {},
  db: Db = prisma,
) {
  await db.auditLog.create({
    data: {
      actor: opts.actor ?? "system",
      action,
      entityType: opts.entityType,
      entityId: opts.entityId,
      details: opts.details,
    },
  });
}
