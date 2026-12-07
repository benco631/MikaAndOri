import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/api";
import { setupStatus } from "@/lib/setup";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async () => NextResponse.json(await setupStatus()));
