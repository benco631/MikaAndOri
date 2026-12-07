import Link from "next/link";
import { env, liveWhatsAppSendingEnabled, whatsappSendingEnabled } from "@/lib/env";
import { getSettings, coupleNames } from "@/lib/settings";
import { NavLinks, PauseToggle, LogoutButton } from "./shell";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const settings = await getSettings();
  const e = env();
  const simulator = e.WHATSAPP_MODE === "simulator";
  const live = liveWhatsAppSendingEnabled();

  return (
    <div className="min-h-screen lg:flex">
      <aside className="border-b border-stone-200 bg-white lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:shrink-0 lg:border-b-0 lg:border-l">
        <div className="flex items-center justify-between px-5 py-4 lg:block">
          <Link href="/" className="block">
            <div className="text-lg font-bold">💍 Wedding RSVP</div>
            <div className="truncate text-sm text-stone-500">{settings.brideName || settings.groomName ? coupleNames(settings) : "הגדירו את פרטי החתונה"}</div>
          </Link>
          <div className="lg:hidden">
            <LogoutButton />
          </div>
        </div>
        <NavLinks simulator={simulator} />
        <div className="hidden px-5 pt-6 lg:block">
          <LogoutButton />
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-3 border-b border-stone-200 bg-white/80 px-5 py-2.5 backdrop-blur">
          {simulator ? (
            <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-medium text-sky-900">🧪 מצב סימולציה – שום הודעה לא נשלחת לוואטסאפ</span>
          ) : live && settings.testModeEnabled ? (
            <Link href="/setup" className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
              🧪 וואטסאפ אמיתי במצב בדיקה – רק {settings.testRecipients.length} מספרי בדיקה מקבלים הודעות
            </Link>
          ) : live ? (
            <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-900">🔴 וואטסאפ אמיתי – הודעות נשלחות לאורחים</span>
          ) : (
            <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">⚠️ מצב Cloud ללא אישור שליחה – הודעות לא יישלחו</span>
          )}
          {settings.guestFlow === "chatbot" ? (
            <span className="rounded-full bg-stone-100 px-3 py-1 text-xs text-stone-700">בוט וואטסאפ (ישן) · הבנת שפה: {e.NLU_MODE === "claude" ? "Claude" : "חוקים מקומיים"}</span>
          ) : (
            <span className="rounded-full bg-stone-100 px-3 py-1 text-xs text-stone-700">🌿 אישור הגעה בקישור אישי לאתר</span>
          )}
          {!whatsappSendingEnabled() && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900">שליחת וואטסאפ כבויה – האתר פעיל</span>}
          <div className="ms-auto">
            <PauseToggle initialPaused={settings.messagingPaused} />
          </div>
        </div>
        <main className="mx-auto max-w-7xl p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
