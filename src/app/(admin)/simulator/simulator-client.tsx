"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Guest, Message } from "@/generated/prisma/browser";
import { Alert, Badge, Button, Card, Input, Select, api } from "@/components/ui";
import { ChatView } from "@/components/chat";
import { RSVP, STAGE, formatPhone } from "@/components/labels";

const SCRIPTS: { name: string; lines: string[] }[] = [
  { name: "זוג + 2 ילדים", lines: ["מגיעים זוג פלוס שני ילדים", "כן"] },
  { name: "מגיע לבד", lines: ["מגיע לבד", "נכון"] },
  { name: "סה״כ בלי פירוט", lines: ["אנחנו ארבעה", "2", "כן"] },
  { name: "שלב אחר שלב", lines: ["כן נגיע", "אני ואשתי", "בלי ילדים", "מאשר"] },
  { name: "לא בטוח", lines: ["עדיין לא יודע"] },
  { name: "ביטול", lines: ["בסוף לא נוכל להגיע"] },
  { name: "שינוי מספרים", lines: ["תשנה אותנו משלושה לשניים", "2", "כן"] },
  { name: "לא ברור", lines: ["בננה", "מה?", "אולי עם הדודה"] },
  { name: "שאלה על המקום", lines: ["איפה האולם?"] },
  { name: "הסרה", lines: ["תסירו אותי מהרשימה"] },
];

export function SimulatorClient({ imageUrl }: { imageUrl: string }) {
  const [guests, setGuests] = useState<Guest[]>([]);
  const [guestId, setGuestId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [guest, setGuest] = useState<Guest | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ guests: Guest[] }>("/api/guests").then(({ guests }) => {
      setGuests(guests);
      if (guests[0]) setGuestId((g) => g || guests[0].id);
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!guestId) return;
    await api("/api/simulator/tick", { method: "POST" }).catch(() => {});
    const data = await api<{ messages: Message[]; guest: Guest }>(`/api/guests/${guestId}/messages`);
    setMessages(data.messages);
    setGuest(data.guest);
  }, [guestId]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [refresh]);

  async function sendInbound(body: Record<string, unknown>) {
    // Use the selected guest from the list right away – don't wait for the polling refresh,
    // otherwise a quick click right after switching guests is silently ignored.
    const target = guest?.id === guestId ? guest : guests.find((g) => g.id === guestId);
    if (!target) {
      setError("בחרו אורח/ת");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const r = await api<{ results: { inbound: number; duplicates: number }[] }>("/api/simulator/inbound", { method: "POST", json: { phone: target.phone, ...body } });
      if (body.duplicate) setInfo(`נשלח webhook כפול: התקבל ${r.results[0].inbound}, כפילויות שזוהו ${r.results[1]?.duplicates ?? 0}`);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runScript(lines: string[]) {
    for (const line of lines) {
      await sendInbound({ text: line });
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  async function invite() {
    if (!guest) return;
    try {
      const { report } = await api<{ report: { queued: number; noConsent: number; alreadyInvited: number } }>("/api/invitations", { method: "POST", json: { guestIds: [guest.id], resend: true } });
      setInfo(report.queued ? "ההזמנה נכנסה לתור" : report.noConsent ? "לאורח/ת אין הסכמה לקבלת הודעות – סמנו הסכמה בכרטיס האורח" : "לא נשלח");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const stage = (guest?.conversationState as { stage?: string } | null)?.stage;
  const selected = useMemo(() => guests.find((g) => g.id === guestId), [guests, guestId]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">סימולטור וואטסאפ</h1>
        <p className="text-sm text-stone-500">כתבו כאילו אתם האורח/ת. ההודעות עוברות באותו מסלול כמו webhook אמיתי (כולל חתימה), ושום דבר לא נשלח לוואטסאפ.</p>
      </div>

      {guests.length === 0 ? (
        <Alert kind="info">
          אין אורחים. <Link href="/import" className="underline">ייבאו אורחים</Link> או השתמשו בקובץ הדוגמה.
        </Alert>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
          <div className="space-y-4">
            <Card title="אורח/ת">
              <div className="space-y-3">
                <Select className="w-full" value={guestId} onChange={(e) => setGuestId(e.target.value)} data-testid="sim-guest">
                  {guests.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.fullName} · {formatPhone(g.phone)}
                    </option>
                  ))}
                </Select>
                {guest && (
                  <div className="space-y-2 text-sm">
                    <div className="flex flex-wrap gap-2">
                      <Badge color={RSVP[guest.rsvpStatus].color}>{RSVP[guest.rsvpStatus].label}</Badge>
                      {stage && <Badge color="blue">{STAGE[stage] ?? stage}</Badge>}
                      {guest.consentStatus !== "GRANTED" && <Badge color="amber">{guest.consentStatus === "OPTED_OUT" ? "הוסר/ה" : "אין הסכמה"}</Badge>}
                    </div>
                    <div data-testid="sim-numbers">
                      מבוגרים: <b>{guest.adults ?? "—"}</b> · ילדים: <b>{guest.children ?? "—"}</b> · סה״כ: <b>{guest.totalAttendees ?? "—"}</b>
                    </div>
                    <Link className="text-brand-600 underline" href={`/guests/${guest.id}`}>
                      לכרטיס האורח/ת
                    </Link>
                  </div>
                )}
                <Button onClick={invite} className="w-full" data-testid="sim-invite">
                  📨 שליחת הזמנה (סימולציה)
                </Button>
              </div>
            </Card>

            <Card title="תסריטים מוכנים">
              <div className="flex flex-wrap gap-2">
                {SCRIPTS.map((s) => (
                  <Button key={s.name} disabled={busy} onClick={() => runScript(s.lines)} className="text-xs">
                    {s.name}
                  </Button>
                ))}
              </div>
            </Card>

            <Card title="בדיקות תקלות">
              <div className="space-y-2 text-sm">
                <Button
                  className="w-full"
                  disabled={!text.trim()}
                  onClick={() => {
                    sendInbound({ text, duplicate: true });
                    setText("");
                  }}
                >
                  🔁 שליחת ההודעה כ-webhook כפול
                </Button>
                <p className="text-xs text-stone-500">לסימולציית כשל מסירה – לחצו על &quot;סימולציית כשל מסירה&quot; מתחת להודעה יוצאת.</p>
              </div>
            </Card>
          </div>

          <div className="lg:col-span-2">
            <div className="mx-auto flex h-[680px] max-w-md flex-col overflow-hidden rounded-[2rem] border-8 border-stone-800 bg-white shadow-xl">
              <div className="flex items-center gap-2 bg-[#008069] px-4 py-3 text-white">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/20">💍</div>
                <div>
                  <div className="text-sm font-semibold">אישורי הגעה לחתונה</div>
                  <div className="text-xs opacity-80">{selected ? `מדבר/ת בתור ${selected.fullName}` : ""}</div>
                </div>
              </div>
              <div className="min-h-0 flex-1">
                <ChatView
                  messages={messages}
                  perspective="guest"
                  imageUrl={imageUrl}
                  onButton={(b, template) => sendInbound({ buttonId: b.id, buttonTitle: b.title, templateButton: template })}
                  onFailMessage={async (m) => {
                    await api("/api/simulator/status", { method: "POST", json: { messageId: m.id, status: "failed" } });
                    await refresh();
                  }}
                />
              </div>
              <form
                className="flex gap-2 bg-[#f0f2f5] p-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!text.trim()) return;
                  sendInbound({ text });
                  setText("");
                }}
              >
                <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="הקלידו הודעה…" className="rounded-full" data-testid="sim-input" />
                <Button variant="primary" className="rounded-full bg-[#008069] hover:bg-[#006e5a]" disabled={busy} data-testid="sim-send">
                  ➤
                </Button>
              </form>
            </div>
            {error && <div className="mx-auto mt-2 max-w-md"><Alert kind="error">{error}</Alert></div>}
            {info && <div className="mx-auto mt-2 max-w-md"><Alert kind="info">{info}</Alert></div>}
          </div>
        </div>
      )}
    </div>
  );
}
