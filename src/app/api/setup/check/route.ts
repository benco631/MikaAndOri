import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { audit } from "@/lib/audit";
import { checkConnection } from "@/lib/setup";

/** Read-only GET calls to the Graph API: no message is sent and nothing is billed. */
export const POST = adminRoute(async () => {
  const result = await checkConnection();
  await audit("setup.connection_checked", { actor: "admin", details: { ok: result.ok } });
  return NextResponse.json(result);
}, { limit: 10 });
