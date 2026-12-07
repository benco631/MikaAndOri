import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { env } from "@/lib/env";
import { GuestDetail } from "./guest-detail";

export const dynamic = "force-dynamic";

export default async function GuestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const guest = await prisma.guest.findUnique({ where: { id } });
  if (!guest) notFound();
  const settings = await getSettings();
  return <GuestDetail initialGuest={guest} imageUrl={settings.invitationImageUrl} baseUrl={env().APP_BASE_URL} chatbot={settings.guestFlow === "chatbot"} />;
}
