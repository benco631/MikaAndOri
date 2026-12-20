import Link from "next/link";
import { computeStats } from "@/lib/stats";
import { getSettings, formatHebrewDate, coupleNames } from "@/lib/settings";
import { prisma } from "@/lib/db";
import { AutoRefresh } from "./shell";

export const dynamic = "force-dynamic";

function Stat({ label, value, sub, tone = "default", href, testId }: { label: string; value: number | string; sub?: string; tone?: "default" | "green" | "red" | "amber" | "brand"; href?: string; testId?: string }) {
  const tones = {
    default: "text-ink",
    green: "text-emerald-700",
    red: "text-red-700",
    amber: "text-amber-700",
    brand: "text-brand-700",
  };
  const body = (
    <div className="h-full rounded-2xl border border-stone-200 bg-white p-4 shadow-sm transition hover:shadow">
      <div className="text-sm text-stone-500">{label}</div>
      <div className={`ltr-num mt-1 text-3xl font-bold ${tones[tone]}`} data-testid={testId}>
        {value}
      </div>
      {sub && <div className="mt-1 text-xs text-stone-500">{sub}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function MiniStat({ label, value, testId }: { label: string; value: number; testId?: string }) {
  return (
    <div>
      <dt className="text-stone-500">{label}</dt>
      <dd className="ltr-num mt-1 text-start text-2xl font-bold" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

export default async function Dashboard() {
  const [s, settings] = await Promise.all([computeStats(), getSettings()]);
  const attention = await prisma.guest.findMany({ where: { needsAttention: true }, orderBy: { updatedAt: "desc" }, take: 8 });
  const daysLeft = settings.weddingDate ? Math.ceil((new Date(settings.weddingDate).getTime() - Date.now()) / 86_400_000) : null;

  return (
    <div className="space-y-6">
      <AutoRefresh intervalMs={15_000} />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">לוח בקרה</h1>
          <p className="text-stone-500">
            {settings.weddingDate ? `${coupleNames(settings)} · ${formatHebrewDate(settings.weddingDate)}` : "עדיין לא הוגדרו פרטי החתונה – "}
            {!settings.weddingDate && (
              <Link className="text-brand-600 underline" href="/settings">
                להגדרות
              </Link>
            )}
            {daysLeft !== null && daysLeft >= 0 && <span className="ms-2 rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700">עוד {daysLeft} ימים</span>}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        <Stat label="מאשרי הגעה (סה״כ אנשים)" value={s.confirmedAttendees} sub={`${s.confirmedContacts} אנשי קשר אישרו`} tone="brand" href="/guests?status=CONFIRMED" testId="stat-confirmed" />
        <Stat label="מבוגרים מאושרים" value={s.confirmedAdults} tone="green" testId="stat-adults" />
        <Stat label="ילדים מאושרים" value={s.confirmedChildren} tone="green" testId="stat-children" />
        <Stat label="אחוז מענה" value={`${s.responseRate}%`} sub="מתוך מי שקיבלו הזמנה" />
        <Stat label="אנשי קשר" value={s.totalContacts} sub={`${s.notInvited} טרם הוזמנו`} href="/guests" testId="stat-contacts" />
        <Stat label="קיבולת מוזמנים" value={s.capacityKnownFor ? s.invitedCapacity : "—"} sub={s.capacityKnownFor ? `ידוע עבור ${s.capacityKnownFor} אנשי קשר` : "לא הוזנו מקסימום מוזמנים"} />
        <Stat label="לא מגיעים" value={s.declined} tone="red" href="/guests?status=DECLINED" testId="stat-declined" />
        <Stat label="לא בטוחים" value={s.undecided} tone="amber" href="/guests?status=UNDECIDED" />
        <Stat label="ממתינים לתשובה" value={s.awaitingResponse} href="/guests?status=AWAITING" />
        <Stat label="שליחות שנכשלו" value={s.failedDeliveries} sub={`${s.failedMessages} הודעות שנכשלו בסה״כ`} tone={s.failedDeliveries ? "red" : "default"} href="/guests?invite=FAILED" />
        <Stat label="דורשים טיפול" value={s.needsAttention} tone={s.needsAttention ? "amber" : "default"} href="/guests?attention=1" />
        <Stat label="ללא הסכמה / הוסרו" value={`${s.noConsent} / ${s.optedOut}`} sub="לא יקבלו הזמנות ותזכורות" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <section className="rounded-2xl border border-stone-200 bg-white shadow-sm" data-testid="website-stats">
          <h2 className="border-b border-stone-100 px-5 py-3 font-semibold">אתר אישורי ההגעה</h2>
          <dl className="grid grid-cols-2 gap-4 p-5 text-sm sm:grid-cols-3">
            <MiniStat label="עם קישור פעיל" value={s.website.withLink} />
            <MiniStat label="פתחו את הקישור" value={s.website.opened} testId="stat-opened" />
            <MiniStat label="ענו באתר" value={s.website.answeredOnline} testId="stat-answered-online" />
            <MiniStat label="העדפות תזונתיות" value={s.website.dietaryRequests} />
            <MiniStat label="הערות ובקשות" value={s.website.guestMessages} />
            <div>
              <dt className="text-stone-500">עדכון אחרון</dt>
              <dd className="mt-1 font-medium">{s.website.lastSubmissionAt ? s.website.lastSubmissionAt.toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"}</dd>
            </div>
          </dl>
          <div className="flex flex-wrap items-center gap-3 border-t border-stone-100 px-5 py-3 text-sm">
            <a className="text-brand-600 underline" href="/rsvp/preview" target="_blank" rel="noreferrer">
              ↗ תצוגה מקדימה של האתר
            </a>
            <span className="text-stone-500">
              {settings.rsvpPhase === "SAVE_THE_DATE" ? "שלב: שמרו את התאריך" : "שלב: אישור הגעה"} · {settings.publicRsvpEnabled ? "פתוח לתשובות" : "סגור לתשובות"}
            </span>
          </div>
        </section>
        <section className="rounded-2xl border border-stone-200 bg-white shadow-sm" data-testid="std-stats">
          <h2 className="border-b border-stone-100 px-5 py-3 font-semibold">
            שמרו את התאריך <span className="text-xs font-normal text-stone-500">(הערכה בלבד – לא נספר באישורי ההגעה)</span>
          </h2>
          <dl className="grid grid-cols-2 gap-4 p-5 text-sm sm:grid-cols-3">
            <MiniStat label="משתדלים להגיע" value={s.saveTheDate.likely} testId="stat-std-likely" />
            <MiniStat label="אנשים (הערכה)" value={s.saveTheDate.likelyPeople} testId="stat-std-people" />
            <MiniStat label="כנראה שלא" value={s.saveTheDate.unlikely} />
            <MiniStat label="לא יודעים" value={s.saveTheDate.unsure} />
            <MiniStat label="לא ענו" value={s.saveTheDate.noAnswer} />
          </dl>
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <section className="rounded-2xl border border-stone-200 bg-white shadow-sm" data-testid="catering-stats">
          <h2 className="border-b border-stone-100 px-5 py-3 font-semibold">
            אוכל <span className="text-xs font-normal text-stone-500">(מאשרי הגעה בלבד)</span>
          </h2>
          <dl className="grid grid-cols-2 gap-4 p-5 text-sm sm:grid-cols-3">
            <MiniStat label="מבוגרים" value={s.confirmedAdults} testId="stat-catering-adults" />
            <MiniStat label="ילדים" value={s.confirmedChildren} testId="stat-catering-children" />
            <MiniStat label="מנות טבעוניות" value={s.requirements.veganMeals} testId="stat-vegan-meals" />
            <MiniStat label="מנות צמחוניות" value={s.requirements.vegetarianMeals} testId="stat-vegetarian-meals" />
            <MiniStat label="מנות ילדים" value={s.requirements.kidsMeals} testId="stat-kids-meals" />
            <MiniStat label="אורחים עם אלרגיה" value={s.requirements.allergyGuests} testId="stat-allergy" />
          </dl>
          {s.requirements.allergies.length > 0 && (
            <div className="border-t border-stone-100 px-5 py-3 text-sm" data-testid="allergy-list">
              <span className="text-stone-500">אלרגיות: </span>
              {s.requirements.allergies.join(" · ")}
            </div>
          )}
          <div className="flex flex-wrap gap-3 border-t border-stone-100 px-5 py-3 text-sm">
            <Link className="text-brand-600 underline" href="/guests?need=vegan">טבעוניים</Link>
            <Link className="text-brand-600 underline" href="/guests?need=vegetarian">צמחוניים</Link>
            <Link className="text-brand-600 underline" href="/guests?need=kids">מנות ילדים</Link>
            <Link className="text-brand-600 underline" href="/guests?need=allergy">אלרגיות</Link>
          </div>
        </section>
        <section className="rounded-2xl border border-stone-200 bg-white shadow-sm" data-testid="transport-stats">
          <h2 className="border-b border-stone-100 px-5 py-3 font-semibold">
            הסעות <span className="text-xs font-normal text-stone-500">(מאשרי הגעה בלבד)</span>
          </h2>
          <dl className="grid grid-cols-2 gap-4 p-5 text-sm sm:grid-cols-3">
            <MiniStat label="אורחים שצריכים הסעה" value={s.requirements.transportGuests} testId="stat-transport-guests" />
            <MiniStat label="אנשים בהסעה" value={s.requirements.transportPeople} testId="stat-transport-people" />
            <MiniStat label="לא צריכים" value={s.requirements.noTransport} />
          </dl>
          {s.requirements.pickupLocations.length > 0 && (
            <table className="w-full border-t border-stone-100 text-sm" data-testid="pickup-table">
              <thead className="bg-stone-50 text-stone-600">
                <tr>
                  <th className="px-5 py-2 text-start font-medium">נקודת איסוף</th>
                  <th className="px-3 py-2 text-start font-medium">אורחים</th>
                  <th className="px-3 py-2 text-start font-medium">אנשים</th>
                </tr>
              </thead>
              <tbody>
                {s.requirements.pickupLocations.map((p) => (
                  <tr key={p.location} className="border-t border-stone-100">
                    <td className="px-5 py-2">{p.location}</td>
                    <td className="ltr-num px-3 py-2 text-start">{p.guests}</td>
                    <td className="ltr-num px-3 py-2 text-start">{p.people}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="border-t border-stone-100 px-5 py-3 text-sm">
            <Link className="text-brand-600 underline" href="/guests?need=transport">רשימת הצריכים הסעה</Link>
          </div>
        </section>
      </div>

      <div className="grid gap-6 xl:grid-cols-5 [&>*]:min-w-0">
        <section className="rounded-2xl border border-stone-200 bg-white shadow-sm xl:col-span-3">
          <h2 className="border-b border-stone-100 px-5 py-3 font-semibold">לפי קבוצות</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 text-stone-600">
                <tr>
                  {["קבוצה", "אנשי קשר", "מגיעים (אנשים)", "מבוגרים", "ילדים", "לא מגיעים", "לא בטוחים", "ממתינים"].map((h) => (
                    <th key={h} className="px-3 py-2 text-start font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.groups.map((g) => (
                  <tr key={g.group} className="border-t border-stone-100">
                    <td className="px-3 py-2 font-medium">
                      <Link href={`/guests?group=${encodeURIComponent(g.group === "ללא קבוצה" ? "__none__" : g.group)}`}>{g.group}</Link>
                    </td>
                    <td className="ltr-num px-3 py-2 text-start">{g.contacts}</td>
                    <td className="ltr-num px-3 py-2 text-start font-semibold">{g.confirmedGuests}</td>
                    <td className="ltr-num px-3 py-2 text-start">{g.adults}</td>
                    <td className="ltr-num px-3 py-2 text-start">{g.children}</td>
                    <td className="ltr-num px-3 py-2 text-start">{g.declined}</td>
                    <td className="ltr-num px-3 py-2 text-start">{g.undecided}</td>
                    <td className="ltr-num px-3 py-2 text-start">{g.pending}</td>
                  </tr>
                ))}
                {s.groups.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-stone-500">
                      אין עדיין אורחים. <Link className="text-brand-600 underline" href="/import">ייבוא אורחים</Link>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white shadow-sm xl:col-span-2">
          <h2 className="border-b border-stone-100 px-5 py-3 font-semibold">דורשים טיפול</h2>
          <ul className="divide-y divide-stone-100">
            {attention.map((g) => (
              <li key={g.id}>
                <Link href={`/guests/${g.id}`} className="block px-5 py-3 hover:bg-stone-50">
                  <div className="font-medium">{g.fullName}</div>
                  <div className="text-sm text-amber-800">{g.attentionReason ?? "דורש בדיקה"}</div>
                </Link>
              </li>
            ))}
            {attention.length === 0 && <li className="px-5 py-6 text-center text-sm text-stone-500">אין פניות פתוחות 🎉</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
