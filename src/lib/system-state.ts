import { prisma, type Db } from "./db";
import type { Prisma } from "@/generated/prisma/client";

/** Small operational key/value store (never put personal data here). */
export async function recordSystemState(key: string, value: Prisma.InputJsonValue, db: Db = prisma) {
  await db.systemState.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export async function readSystemState<T = unknown>(key: string, db: Db = prisma): Promise<{ value: T; updatedAt: Date } | null> {
  const row = await db.systemState.findUnique({ where: { key } });
  return row ? { value: row.value as T, updatedAt: row.updatedAt } : null;
}
