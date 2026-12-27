"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Guest, Message, RsvpResponse } from "@/generated/prisma/browser";
import { Alert, Badge, Button, Card, Field, Input, Select, Textarea, api } from "@/components/ui";
import { ChatView } from "@/components/chat";
import { dietSummary } from "@/lib/rsvp/questions";
import { CONSENT, INVITE, RESPONSE_SOURCE, RSVP, STAGE, STD, copyText, formatPhone, formatTime, guestLink } from "@/components/labels";

const WINDOW_MS = 24 * 3600 * 1000;

export function GuestDetail({ initialGuest, imageUrl, baseUrl, chatbot }: { initialGuest: Guest; imageUrl: string; baseUrl: string; chatbot: boolean }) {
  const [guest, setGuest] = useState(initialGuest);
  const [messages, setMessages] = useState<Message[]>([]);
  const [responses, setResponses] = useState<RsvpResponse[]>([]);
  const [flash, setFlash] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ messages: Message[]; guest: Guest; responses: RsvpResponse[] }>(`/api/guests/${guest.id}/messages`);
      setMessages(data.messages);
      setResponses(data.responses ?? []);
      if (data.guest) setGuest(data.guest);
    } catch {
      /* transient */
    }
  }, [guest.id]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [refresh]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setFlash(null);
    try {
      await fn();
      setFlash({ kind: "success", text: ok });
      refresh();
    } catch (e) {
      setFlash({ kind: "error", text: (e as Error).message });
    }
  };

  const stage = (guest.conversationState as { stage?: string } | null)?.stage;
  const windowOpen = !!guest.lastInboundAt && Date.now() - new Date(guest.lastInboundAt).getTime() < WINDOW_MS;
  const windowLeft = guest.lastInboundAt ? Math.max(0, WINDOW_MS - (Date.now() - new Date(guest.lastInboundAt).getTime())) : 0;

  return (
    <div className="space-y-4">
      <div className="text-sm">
        <Link href="/guests" className="text-stone-500 hover:underline">
          → חזרה לרשימת האורחים
        </Link>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold" data-testid="guest-name">
            {guest.fullName}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <span className="ltr-num text-stone-600">{formatPhone(guest.phone)}</span>
            <Badge color={RSVP[guest.rsvpStatus].color}>{RSVP[guest.rsvpStatus].label}</Badge>
            <Badge color={INVITE[guest.inviteStatus].color}>הזמנה: {INVITE[guest.inviteStatus].label}</Badge>
            <Badge color={CONSENT[guest.consentStatus].color}>{CONSENT[guest.consentStatus].label}</Badge>
            {chatbot && stage && <Badge color="blue">{STAGE[stage] ?? stage}</Badge>}
            {guest.humanTakeover && <Badge color="brand">🙋 בטיפול ידני</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={guest.humanTakeover ? "primary" : "secondary"}
            data-testid="takeover"
            onClick={() =>
              run(async () => {
                const { guest: g } = await api<{ guest: Guest }>(`/api/guests/${guest.id}/takeover`, { method: "POST", json: { on: !guest.humanTakeover } });
                setGuest(g);
              }, guest.humanTakeover ? "השיחה הוחזרה לבוט" : "השתלטות ידנית הופעלה – הבוט לא יענה")
            }
          >
            {guest.humanTakeover ? "🤖 החזרה לבוט" : "🙋 השתלטות ידנית"}
          </Button>
          <a href={`/api/guests/${guest.id}?export=1`}>
            <Button type="button">⬇️ ייצוא נתונים</Button>
          </a>
          <Button
            variant="danger"
            onClick={() => {
              if (!confirm(`למחוק לצמיתות את ${guest.fullName} ואת כל ההודעות? לא ניתן לשחזר.`)) return;
              run(async () => {
                await api(`/api/guests/${guest.id}`, { method: "DELETE" });
                window.location.href = "/guests";
              }, "נמחק");
            }}
          >
            🗑️ מחיקה
          </Button>
        </div>
      </div>

      {guest.needsAttention && (
        <Alert kind="warn">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>⚠️ {guest.attentionReason ?? "דורש בדיקה"}</span>
            <Button
              onClick={() =>
                run(async () => {
                  const { guest: g } = await api<{ guest: Guest }>(`/api/guests/${guest.id}`, { method: "PATCH", json: { needsAttention: false } });
                  setGuest(g);
                }, "סומן כטופל")
              }
            >
              סימון כטופל
            </Button>
          </div>
        </Alert>
      )}
      {flash && <Alert kind={flash.kind}>{flash.text}</Alert>}

      <div className="grid gap-4 xl:grid-cols-5 [&>*]:min-w-0">
        <div className="space-y-4 xl:col-span-2">
          <LinkCard guest={guest} baseUrl={baseUrl} onChange={setGuest} onFlash={setFlash} />
          <WebsiteAnswerCard guest={guest} />
          <RsvpEditor guest={guest} onSaved={(g) => (setGuest(g), setFlash({ kind: "success", text: "אישור ההגעה עודכן" }))} onError={(t) => setFlash({ kind: "error", text: t })} />
          <DetailsEditor guest={guest} onSaved={(g) => (setGuest(g), setFlash({ kind: "success", text: "הפרטים נשמרו" }))} onError={(t) => setFlash({ kind: "error", text: t })} />
          <Card title="מידע">
            <dl className="grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-stone-500">הוזמן/ה</dt>
              <dd>{guest.invitedAt ? formatTime(guest.invitedAt) : "—"}</dd>
              <dt className="text-stone-500">תזכורות</dt>
              <dd className="ltr-num text-start">{guest.reminderCount}</dd>
              <dt className="text-stone-500">תשובה אחרונה</dt>
              <dd>{guest.lastResponseAt ? formatTime(guest.lastResponseAt) : "—"}</dd>
              <dt className="text-stone-500">מקור הסכמה</dt>
              <dd>{guest.consentSource ?? "—"}</dd>
            </dl>
          </Card>
          <ResponsesCard responses={responses} />
        </div>

        <Card className="flex flex-col xl:col-span-3" title="שיחה">
          <div className="-m-5 flex h-[560px] flex-col">
            <div className="min-h-0 flex-1">
              <ChatView messages={messages} perspective="business" imageUrl={imageUrl} />
            </div>
            <ManualMessage guestId={guest.id} windowOpen={windowOpen} windowLeftMs={windowLeft} takeover={guest.humanTakeover} optedOut={guest.consentStatus === "OPTED_OUT"} onSent={refresh} />
          </div>
        </Card>
      </div>
    </div>
  );
}

function LinkCard({
  guest,
  baseUrl,
  onChange,
  onFlash,
}: {
  guest: Guest;
  baseUrl: string;
  onChange: (g: Guest) => void;
  onFlash: (f: { kind: "success" | "error"; text: string }) => void;
}) {
  const url = guestLink(baseUrl, guest.rsvpToken);
  async function act(action: "regenerate" | "revoke") {
    const q =
      action === "revoke"
        ? "לבטל את הקישור האישי? האורח/ת לא יוכל/תוכל להיכנס עד שתיצרו קישור חדש."
        : "ליצור קישור חדש? הקישור הקודם יפסיק לעבוד מיד (גם בהודעות שכבר נשלחו).";
    if (!confirm(q)) return;
    try {
      const { guest: g } = await api<{ guest: Guest }>(`/api/guests/${guest.id}/link`, { method: "POST", json: { action } });
      onChange(g);
      onFlash({ kind: "success", text: action === "revoke" ? "הקישור בוטל" : "נוצר קישור חדש" });
    } catch (e) {
      onFlash({ kind: "error", text: (e as Error).message });
    }
  }
  return (
    <Card title="קישור אישי לאישור הגעה">
      <div className="space-y-3 text-sm" data-testid="link-card">
        {url ? (
          <div className="truncate rounded-lg bg-stone-50 px-3 py-2 font-mono text-xs" dir="ltr" data-testid="guest-link" title={url}>
            {url}
          </div>
        ) : (
          <Alert kind="warn">הקישור בוטל. האורח/ת לא יכול/ה להיכנס לאתר, ולא יישלחו אליו/ה הודעות עם קישור.</Alert>
        )}
        <div className="flex flex-wrap gap-2">
          {url && (
            <>
              <Button type="button" onClick={async () => onFlash((await copyText(url)) ? { kind: "success", text: "הקישור הועתק" } : { kind: "error", text: "ההעתקה נכשלה" })} data-testid="copy-link">
                🔗 העתקה
              </Button>
              <a href={`/rsvp/${guest.rsvpToken}`} target="_blank" rel="noreferrer">
                <Button type="button">↗ פתיחת העמוד</Button>
              </a>
            </>
          )}
          <Button type="button" onClick={() => act("regenerate")} data-testid="regenerate-link">
            🔄 קישור חדש
          </Button>
          {url && (
            <Button type="button" variant="ghost" className="text-red-700" onClick={() => act("revoke")} data-testid="revoke-link">
              ביטול הקישור
            </Button>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-y-1.5 pt-1">
          <dt className="text-stone-500">נוצר</dt>
          <dd>{guest.rsvpTokenCreatedAt ? formatTime(guest.rsvpTokenCreatedAt) : "—"}</dd>
          <dt className="text-stone-500">נפתח לראשונה</dt>
          <dd data-testid="link-first-opened">{guest.linkFirstOpenedAt ? formatTime(guest.linkFirstOpenedAt) : "טרם נפתח"}</dd>
          <dt className="text-stone-500">נפתח לאחרונה</dt>
          <dd>{guest.linkLastOpenedAt ? formatTime(guest.linkLastOpenedAt) : "—"}</dd>
          <dt className="text-stone-500">אישור ראשון באתר</dt>
          <dd>{guest.rsvpFirstSubmittedAt ? formatTime(guest.rsvpFirstSubmittedAt) : "—"}</dd>
          <dt className="text-stone-500">עדכון אחרון</dt>
          <dd data-testid="last-submitted">
            {guest.rsvpLastSubmittedAt ? formatTime(guest.rsvpLastSubmittedAt) : "—"}
            {guest.rsvpSubmissionCount > 1 && <span className="text-stone-400"> ({guest.rsvpSubmissionCount} שליחות)</span>}
          </dd>
        </dl>
      </div>
    </Card>
  );
}

function WebsiteAnswerCard({ guest }: { guest: Guest }) {
  const diet = dietSummary({ ...guest, dietChoices: guest.dietChoices as never });
  if (!guest.dietary && !guest.guestMessage && guest.stdStatus === "PENDING" && !diet && guest.needsTransport === null) return null;
  return (
    <Card title="מהאתר">
      <dl className="space-y-2 text-sm">
        {guest.stdStatus !== "PENDING" && (
          <div className="flex flex-wrap items-center gap-2">
            <dt className="text-stone-500">שמרו את התאריך:</dt>
            <dd className="flex items-center gap-2">
              <Badge color={STD[guest.stdStatus].color}>{STD[guest.stdStatus].label}</Badge>
              {guest.stdAdults !== null && (
                <span className="text-stone-600">
                  הערכה: <span className="ltr-num">{guest.stdAdults + (guest.stdChildren ?? 0)}</span> אנשים
                </span>
              )}
              <span className="text-xs text-stone-400">(לא נספר כאישור סופי)</span>
            </dd>
          </div>
        )}
        {diet && (
          <div>
            <dt className="text-stone-500">דרישות אוכל</dt>
            <dd data-testid="guest-diet">{diet}</dd>
          </div>
        )}
        {guest.needsTransport !== null && (
          <div>
            <dt className="text-stone-500">הסעה</dt>
            <dd data-testid="guest-transport">{guest.needsTransport ? `צריכים הסעה · נקודת איסוף: ${guest.transportPickup ?? "—"}` : "לא צריכים הסעה"}</dd>
          </div>
        )}
        {guest.dietary && (
          <div>
            <dt className="text-stone-500">הערת תזונה (טקסט חופשי ישן)</dt>
            <dd data-testid="guest-dietary">{guest.dietary}</dd>
          </div>
        )}
        {guest.guestMessage && (
          <div>
            <dt className="text-stone-500">הערות ובקשות</dt>
            <dd className="whitespace-pre-wrap" data-testid="guest-message">
              {guest.guestMessage}
            </dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

function ResponsesCard({ responses }: { responses: RsvpResponse[] }) {
  return (
    <Card title="היסטוריית תשובות">
      {responses.length === 0 ? (
        <p className="text-sm text-stone-500">עדיין אין תשובות</p>
      ) : (
        <ul className="divide-y divide-stone-100 text-sm" data-testid="responses">
          {responses.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex flex-wrap items-center gap-2">
                <Badge color={r.phase === "SAVE_THE_DATE" ? STD[r.status].color : RSVP[r.status].color}>
                  {r.phase === "SAVE_THE_DATE" ? `שמרו את התאריך: ${STD[r.status].label}` : RSVP[r.status].label}
                </Badge>
                {r.adults !== null && (
                  <span className="text-stone-600">
                    <span className="ltr-num">{r.adults}</span> מבוגרים, <span className="ltr-num">{r.children ?? 0}</span> ילדים
                  </span>
                )}
                {r.dietChoices.length > 0 && <span className="text-stone-600">· {dietSummary({ ...r, dietChoices: r.dietChoices as never })}</span>}
                {r.needsTransport !== null && <span className="text-stone-600">· {r.needsTransport ? `הסעה מ${r.transportPickup ?? "—"}` : "בלי הסעה"}</span>}
              </span>
              <span className="text-xs text-stone-500">
                {RESPONSE_SOURCE[r.source] ?? r.source} · {formatTime(r.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function RsvpEditor({ guest, onSaved, onError }: { guest: Guest; onSaved: (g: Guest) => void; onError: (t: string) => void }) {
  const [status, setStatus] = useState(guest.rsvpStatus);
  const [adults, setAdults] = useState(guest.adults?.toString() ?? "");
  const [children, setChildren] = useState(guest.children?.toString() ?? "");
  useEffect(() => {
    setStatus(guest.rsvpStatus);
    setAdults(guest.adults?.toString() ?? "");
    setChildren(guest.children?.toString() ?? "");
  }, [guest.rsvpStatus, guest.adults, guest.children]);
  const total = (Number(adults) || 0) + (Number(children) || 0);
  async function save() {
    try {
      const { guest: g } = await api<{ guest: Guest }>(`/api/guests/${guest.id}`, {
        method: "PATCH",
        json: { rsvpStatus: status, adults: adults === "" ? null : Number(adults), children: children === "" ? null : Number(children) },
      });
      onSaved(g);
    } catch (e) {
      onError((e as Error).message);
    }
  }
  return (
    <Card title="עריכת אישור הגעה ידנית">
      <div className="space-y-3">
        <Field label="סטטוס">
          <Select value={status} onChange={(e) => setStatus(e.target.value as Guest["rsvpStatus"])} className="w-full" data-testid="rsvp-status">
            {Object.entries(RSVP).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
        {status === "CONFIRMED" && (
          <div className="grid grid-cols-3 items-end gap-2">
            <Field label="מבוגרים">
              <Input type="number" min={1} max={10} value={adults} onChange={(e) => setAdults(e.target.value)} data-testid="rsvp-adults" />
            </Field>
            <Field label="ילדים">
              <Input type="number" min={0} max={10} value={children} onChange={(e) => setChildren(e.target.value)} data-testid="rsvp-children" />
            </Field>
            <div className="pb-2 text-sm">
              סה״כ: <b className="ltr-num">{total}</b>
              {guest.maxGuests && total > guest.maxGuests && <div className="text-xs text-amber-700">מעל מספר המוזמנים ({guest.maxGuests})</div>}
            </div>
          </div>
        )}
        <Button variant="primary" onClick={save} data-testid="rsvp-save">
          שמירה
        </Button>
      </div>
    </Card>
  );
}

function DetailsEditor({ guest, onSaved, onError }: { guest: Guest; onSaved: (g: Guest) => void; onError: (t: string) => void }) {
  const [f, setF] = useState({
    fullName: guest.fullName,
    phone: formatPhone(guest.phone),
    group: guest.group ?? "",
    maxGuests: guest.maxGuests?.toString() ?? "",
    notes: guest.notes ?? "",
    consentStatus: guest.consentStatus,
  });
  async function save() {
    try {
      const { guest: g } = await api<{ guest: Guest }>(`/api/guests/${guest.id}`, {
        method: "PATCH",
        json: { ...f, group: f.group || null, notes: f.notes || null, maxGuests: f.maxGuests ? Number(f.maxGuests) : null },
      });
      onSaved(g);
    } catch (e) {
      onError((e as Error).message);
    }
  }
  return (
    <Card title="פרטי אורח/ת">
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="שם מלא">
            <Input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} />
          </Field>
          <Field label="טלפון">
            <Input dir="ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          </Field>
          <Field label="קבוצה">
            <Input value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} />
          </Field>
          <Field label="מספר מוזמנים" hint="לתכנון בלבד – לא מגביל את אישור ההגעה">
            <Input type="number" min={1} max={20} value={f.maxGuests} onChange={(e) => setF({ ...f, maxGuests: e.target.value })} />
          </Field>
        </div>
        <Field label="הסכמה לקבלת הודעות" hint="הזמנות ותזכורות נשלחות רק לאורחים שהסכימו. הסרה מכבדת בקשת אורח/ת.">
          <Select className="w-full" value={f.consentStatus} onChange={(e) => setF({ ...f, consentStatus: e.target.value as Guest["consentStatus"] })}>
            {Object.entries(CONSENT).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="הערות">
          <Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        <Button onClick={save}>שמירת פרטים</Button>
      </div>
    </Card>
  );
}

function ManualMessage({ guestId, windowOpen, windowLeftMs, takeover, optedOut, onSent }: { guestId: string; windowOpen: boolean; windowLeftMs: number; takeover: boolean; optedOut: boolean; onSent: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const hours = Math.floor(windowLeftMs / 3600_000);
  const disabled = !windowOpen || optedOut;
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api(`/api/guests/${guestId}/messages`, { method: "POST", json: { text } });
      setText("");
      onSent();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={send} className="space-y-2 border-t border-stone-200 bg-white p-3">
      <div className="text-xs text-stone-500">
        {optedOut
          ? "האורח/ת ביקש/ה לא לקבל הודעות."
          : windowOpen
            ? `חלון שירות פתוח (עוד כ-${hours} שעות) – אפשר לשלוח הודעה חופשית.${takeover ? "" : " טיפ: הפעילו השתלטות ידנית כדי שהבוט לא יענה במקביל."}`
            : "חלון 24 השעות סגור – וואטסאפ מאפשר רק הודעות תבנית (הזמנה/תזכורת). הודעה חופשית תתאפשר אחרי שהאורח/ת יכתבו."}
      </div>
      <div className="flex gap-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="הודעה ידנית לאורח/ת…" disabled={disabled} data-testid="manual-message" />
        <Button variant="primary" disabled={disabled || !text.trim()}>
          שליחה
        </Button>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
    </form>
  );
}
