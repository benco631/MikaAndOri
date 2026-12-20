import { env } from "@/lib/env";
import { GuestsClient } from "./guests-client";

export const dynamic = "force-dynamic";

export default async function GuestsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const initial = {
    q: sp.q ?? "",
    status: sp.status ?? "",
    invite: sp.invite ?? "",
    consent: sp.consent ?? "",
    group: sp.group ?? "",
    attention: sp.attention ?? "",
    need: sp.need ?? "",
  };
  return <GuestsClient initial={initial} cloudMode={env().WHATSAPP_MODE === "cloud"} baseUrl={env().APP_BASE_URL} />;
}
