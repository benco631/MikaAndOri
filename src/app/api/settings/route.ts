import { NextResponse } from "next/server";
import { adminRoute, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { getSettings, SettingsInputSchema, updateSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async () => NextResponse.json({ settings: await getSettings(), baseUrl: env().APP_BASE_URL.replace(/\/$/, "") }));

export const PUT = adminRoute(async (req) => {
  const input = SettingsInputSchema.parse(await readJson(req));
  const before = await getSettings();
  const settings = await updateSettings(input);
  const changed = Object.keys(input).filter((k) => JSON.stringify((before as Record<string, unknown>)[k]) !== JSON.stringify((input as Record<string, unknown>)[k]));
  await audit("settings.updated", { actor: "admin", details: { changed } });
  return NextResponse.json({ settings });
});
