import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { setMessagingPaused } from "@/lib/settings";

export const POST = adminRoute(async (req) => {
  const { paused } = z.object({ paused: z.boolean() }).parse(await readJson(req));
  await setMessagingPaused(paused);
  await audit(paused ? "messaging.paused" : "messaging.resumed", { actor: "admin" });
  return NextResponse.json({ paused });
});
