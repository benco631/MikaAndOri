/** Process due queue jobs now, so the simulator works even without a running worker. */
import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { assertSimulatorMode } from "@/lib/simulator-api";
import { drainQueue } from "@/lib/queue/handlers";

export const POST = adminRoute(async () => {
  assertSimulatorMode();
  const processed = await drainQueue("simulator", 5);
  return NextResponse.json({ processed });
}, { limit: 600 });
