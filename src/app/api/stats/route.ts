import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { computeStats } from "@/lib/stats";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async () => NextResponse.json({ stats: await computeStats() }));
