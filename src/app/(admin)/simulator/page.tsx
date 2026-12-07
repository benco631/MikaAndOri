import { notFound } from "next/navigation";
import { env } from "@/lib/env";
import { getSettings } from "@/lib/settings";
import { SimulatorClient } from "./simulator-client";

export const dynamic = "force-dynamic";

export default async function SimulatorPage() {
  if (env().WHATSAPP_MODE !== "simulator") notFound();
  const s = await getSettings();
  return <SimulatorClient imageUrl={s.invitationImageUrl} />;
}
