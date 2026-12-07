import { prisma } from "@/lib/db";
import { getUsage } from "@/lib/usage";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

const JOB_LABEL: Record<string, string> = { PENDING: "ממתינות", RUNNING: "בריצה", FAILED: "ינוסו שוב", DEAD: "נכשלו סופית", DONE: "הושלמו" };

export default async function ActivityPage() {
  const [logs, jobGroups, dead, settings, msgsToday, aiToday, repliesToday] = await Promise.all([
    prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 200 }),
    prisma.job.groupBy({ by: ["status"], _count: true }),
    prisma.job.findMany({ where: { status: { in: ["DEAD", "FAILED"] } }, orderBy: { updatedAt: "desc" }, take: 20 }),
    getSettings(),
    getUsage("messages"),
    getUsage("ai_calls"),
    getUsage("replies"),
  ]);
  const guestIds = [...new Set(logs.filter((l) => l.entityType === "Guest" && l.entityId).map((l) => l.entityId!))];
  const names = new Map((await prisma.guest.findMany({ where: { id: { in: guestIds } }, select: { id: true, fullName: true } })).map((g) => [g.id, g.fullName]));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">יומן פעולות ותור הודעות</h1>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="text-sm text-stone-500">הזמנות ותזכורות היום</div>
          <div className="ltr-num text-2xl font-bold">
            {msgsToday} / {settings.dailyMessageLimit}
          </div>
          <div className="mt-1 text-xs text-stone-500">
            תשובות בשיחה: <span className="ltr-num">{repliesToday} / {settings.dailyReplyLimit}</span>
          </div>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="text-sm text-stone-500">פניות AI היום</div>
          <div className="ltr-num text-2xl font-bold">
            {aiToday} / {settings.dailyAiCallLimit}
          </div>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4 sm:col-span-2">
          <div className="text-sm text-stone-500">משימות בתור</div>
          <div className="mt-1 flex flex-wrap gap-3 text-sm">
            {jobGroups.map((j) => (
              <span key={j.status}>
                {JOB_LABEL[j.status] ?? j.status}: <b className="ltr-num">{j._count}</b>
              </span>
            ))}
            {jobGroups.length === 0 && <span className="text-stone-500">אין</span>}
          </div>
        </div>
      </div>

      {dead.length > 0 && (
        <section className="rounded-2xl border border-red-200 bg-white">
          <h2 className="border-b border-red-100 px-5 py-3 font-semibold text-red-800">משימות שנכשלו</h2>
          <table className="w-full text-sm">
            <tbody>
              {dead.map((j) => (
                <tr key={j.id} className="border-t border-stone-100">
                  <td className="px-4 py-2">{j.type}</td>
                  <td className="px-4 py-2">{JOB_LABEL[j.status]}</td>
                  <td className="ltr-num px-4 py-2 text-start">{j.attempts}/{j.maxAttempts}</td>
                  <td className="px-4 py-2 text-stone-600">{j.lastError}</td>
                  <td className="px-4 py-2 text-stone-500">{j.updatedAt.toLocaleString("he-IL")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="rounded-2xl border border-stone-200 bg-white">
        <h2 className="border-b border-stone-100 px-5 py-3 font-semibold">יומן פעולות (200 אחרונות)</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-stone-600">
              <tr>
                {["זמן", "גורם", "פעולה", "אורח/ת", "פרטים"].map((h) => (
                  <th key={h} className="px-4 py-2 text-start font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {logs.map((l) => (
                <tr key={l.id} className="border-t border-stone-100 align-top">
                  <td className="whitespace-nowrap px-4 py-2 text-stone-500">{l.createdAt.toLocaleString("he-IL")}</td>
                  <td className="px-4 py-2">{l.actor}</td>
                  <td className="px-4 py-2 font-mono text-xs" dir="ltr">
                    {l.action}
                  </td>
                  <td className="px-4 py-2">
                    {l.entityType === "Guest" && l.entityId ? (
                      <a className="text-brand-600 hover:underline" href={`/guests/${l.entityId}`}>
                        {names.get(l.entityId) ?? "(נמחק)"}
                      </a>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-2 font-mono text-xs text-stone-600" dir="ltr">
                    {l.details ? JSON.stringify(l.details) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
