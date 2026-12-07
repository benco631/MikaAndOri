import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, readJson } from "@/lib/api";
import { regenerateLink, revokeLink } from "@/lib/rsvp/links";

export const dynamic = "force-dynamic";

const Body = z.object({ action: z.enum(["regenerate", "revoke"]) });

/** Revoke or regenerate a guest's personal RSVP link. The old link stops working immediately. */
export const POST = adminRoute<{ id: string }>(async (req, { id }) => {
  const { action } = Body.parse(await readJson(req));
  const guest = action === "regenerate" ? await regenerateLink(id) : await revokeLink(id);
  return NextResponse.json({ guest });
}, { limit: 60 });
