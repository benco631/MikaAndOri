"use client";

import { useEffect, useState } from "react";
import type { Settings, ReminderRule } from "@/lib/settings";
import { Alert, Button, Card, Field, Input, Select, Textarea, api } from "@/components/ui";

type Form = Omit<Settings, "id" | "updatedAt">;

export default function SettingsPage() {
  const [form, setForm] = useState<Form | null>(null);
  const [flash, setFlash] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ settings: Settings }>("/api/settings").then(({ settings }) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, updatedAt, ...rest } = settings;
      setForm(rest);
    });
  }, []);

  if (!form) return <div className="text-stone-500">טוען…</div>;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFlash(null);
    try {
      await api("/api/settings", { method: "PUT", json: form });
      setFlash({ kind: "success", text: "ההגדרות נשמרו" });
    } catch (err) {
      setFlash({ kind: "error", text: (err as Error).message });
    } finally {
      setSaving(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function upload(file: File) {
    const fd = new FormData();
    fd.set("file", file);
    const res = await fetch("/api/settings/image", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) setFlash({ kind: "error", text: data.error });
    else set("invitationImageUrl", data.url);
  }

  const setRule = (i: number, rule: ReminderRule) => set("reminderSchedule", form.reminderSchedule.map((r, j) => (i === j ? rule : r)));

  return (
    <form onSubmit={save} className="max-w-4xl space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">הגדרות החתונה</h1>
        <Button variant="primary" disabled={saving} data-testid="settings-save">
          {saving ? "שומר…" : "שמירה"}
        </Button>
      </div>
      {flash && <Alert kind={flash.kind}>{flash.text}</Alert>}

      <Card title="פרטי האירוע">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="שם הכלה">
            <Input value={form.brideName} onChange={(e) => set("brideName", e.target.value)} data-testid="bride" />
          </Field>
          <Field label="שם החתן">
            <Input value={form.groomName} onChange={(e) => set("groomName", e.target.value)} data-testid="groom" />
          </Field>
          <Field label="תאריך החתונה">
            <Input type="date" value={form.weddingDate} onChange={(e) => set("weddingDate", e.target.value)} />
          </Field>
          <Field label="שעה">
            <Input type="time" value={form.weddingTime} onChange={(e) => set("weddingTime", e.target.value)} />
          </Field>
          <Field label="שם המקום">
            <Input value={form.venueName} onChange={(e) => set("venueName", e.target.value)} />
          </Field>
          <Field label="כתובת">
            <Input value={form.venueAddress} onChange={(e) => set("venueAddress", e.target.value)} />
          </Field>
          <Field label="קישור Waze / Google Maps" className="sm:col-span-2">
            <Input dir="ltr" value={form.mapsLink} onChange={(e) => set("mapsLink", e.target.value)} placeholder="https://waze.com/ul?..." />
          </Field>
          <Field label="מועד אחרון לאישור הגעה">
            <Input type="date" value={form.rsvpDeadline} onChange={(e) => set("rsvpDeadline", e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 pt-6 text-sm">
            <input type="checkbox" checked={form.childrenInvited} onChange={(e) => set("childrenInvited", e.target.checked)} />
            ילדים מוזמנים לאירוע
          </label>
        </div>
      </Card>

      <Card title="ההזמנה">
        <div className="space-y-3">
          <Field label="הודעה אישית בהזמנה" hint="מופיעה בהזמנה (פרמטר {{6}} בתבנית). שורה אחת מומלצת.">
            <Textarea rows={2} value={form.customInviteMessage} onChange={(e) => set("customInviteMessage", e.target.value)} />
          </Field>
          <Field label="תמונת ההזמנה" hint="JPG או PNG עד 5MB. בעת שליחה אמיתית התמונה חייבת להיות נגישה מהאינטרנט (APP_BASE_URL).">
            <div className="flex flex-wrap items-center gap-3">
              <Input type="file" accept="image/jpeg,image/png" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} className="max-w-xs" />
              <Input dir="ltr" value={form.invitationImageUrl} onChange={(e) => set("invitationImageUrl", e.target.value)} placeholder="או קישור לתמונה https://..." className="max-w-sm" />
            </div>
          </Field>
          {form.invitationImageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={form.invitationImageUrl} alt="תצוגה מקדימה" className="max-h-48 rounded-lg border" />
          )}
        </div>
      </Card>

      <Card title="תזכורות">
        <div className="space-y-2">
          <p className="text-sm text-stone-500">נשלחות רק לאורחים שהוזמנו, לא ענו או לא בטוחים, ונתנו הסכמה. לא נשלחות בלילה ובשבת, ולא יותר מאחת ביום.</p>
          {form.reminderSchedule.map((r, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <span className="text-sm">תזכורת {i + 1}:</span>
              <Input type="number" min={0} max={120} value={r.days} onChange={(e) => setRule(i, { ...r, days: Number(e.target.value) })} className="w-20" />
              <span className="text-sm">ימים</span>
              <Select value={r.kind} onChange={(e) => setRule(i, { ...r, kind: e.target.value as ReminderRule["kind"] })}>
                <option value="after_invite">אחרי שליחת ההזמנה</option>
                <option value="before_deadline">לפני המועד האחרון</option>
              </Select>
              <Button type="button" variant="ghost" onClick={() => set("reminderSchedule", form.reminderSchedule.filter((_, j) => j !== i))}>
                הסרה
              </Button>
            </div>
          ))}
          {form.reminderSchedule.length < 10 && (
            <Button type="button" onClick={() => set("reminderSchedule", [...form.reminderSchedule, { kind: "after_invite", days: 5 }])}>
              ➕ הוספת תזכורת
            </Button>
          )}
        </div>
      </Card>

      <Card title="וואטסאפ ומגבלות">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="שם תבנית ההזמנה" hint="כפי שאושרה ב-Meta">
            <Input dir="ltr" value={form.inviteTemplateName} onChange={(e) => set("inviteTemplateName", e.target.value)} />
          </Field>
          <Field label="שם תבנית התזכורת">
            <Input dir="ltr" value={form.reminderTemplateName} onChange={(e) => set("reminderTemplateName", e.target.value)} />
          </Field>
          <Field label="שפת התבניות">
            <Input dir="ltr" value={form.templateLanguage} onChange={(e) => set("templateLanguage", e.target.value)} />
          </Field>
          <Field label="מקסימום הזמנות ותזכורות ביום" hint="מספר חדש ב-Meta מתחיל ב-250 נמענים ביממה – מה שמעבר יישלח למחרת אוטומטית">
            <Input type="number" min={0} value={form.dailyMessageLimit} onChange={(e) => set("dailyMessageLimit", Number(e.target.value))} />
          </Field>
          <Field label="מקסימום תשובות בשיחה ביום" hint="תשובות בתוך חלון 24 השעות. Meta: 1,000 ראשונות בחודש חינם">
            <Input type="number" min={0} value={form.dailyReplyLimit} onChange={(e) => set("dailyReplyLimit", Number(e.target.value))} />
          </Field>
          <Field label="מקסימום פניות ל-AI ביום">
            <Input type="number" min={0} value={form.dailyAiCallLimit} onChange={(e) => set("dailyAiCallLimit", Number(e.target.value))} />
          </Field>
          <Field label="מקסימום תשובות אוטומטיות לאורח ביום">
            <Input type="number" min={1} value={form.maxAutoRepliesPerDay} onChange={(e) => set("maxAutoRepliesPerDay", Number(e.target.value))} />
          </Field>
        </div>
      </Card>

      <PrivacyCard />
    </form>
  );
}

function PrivacyCard() {
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  async function deleteAll() {
    const c = prompt('מחיקה לצמיתות של כל האורחים וכל ההודעות. לאישור הקלידו: מחק הכל');
    if (c === null) return;
    try {
      const r = await api<{ guests: number; messages: number }>("/api/data", { method: "DELETE", json: { confirm: c.trim() } });
      setMsg({ kind: "success", text: `נמחקו ${r.guests} אורחים ו-${r.messages} הודעות` });
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
    }
  }
  return (
    <Card title="פרטיות ונתונים">
      <div className="space-y-3 text-sm">
        <p className="text-stone-600">ייצוא מלא של כל הנתונים (JSON) או מחיקה לצמיתות של כל המידע האישי של האורחים. פעולות אלו נרשמות ביומן.</p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/data">
            <Button type="button">⬇️ ייצוא כל הנתונים</Button>
          </a>
          <Button type="button" variant="danger" onClick={deleteAll}>
            🗑️ מחיקת כל נתוני האורחים
          </Button>
        </div>
        {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      </div>
    </Card>
  );
}
