"use client";

import { useEffect, useState } from "react";
import type { Settings, ReminderRule } from "@/lib/settings";
import { Alert, Button, Card, Field, Input, Select, Textarea, api } from "@/components/ui";

type Form = Omit<Settings, "id" | "updatedAt">;

export default function SettingsPage() {
  const [form, setForm] = useState<Form | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [flash, setFlash] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ settings: Settings; baseUrl: string }>("/api/settings").then(({ settings, baseUrl }) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id, updatedAt, ...rest } = settings;
      setForm(rest);
      setBaseUrl(baseUrl);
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

  async function upload(file: File, key: "invitationImageUrl" | "coverImageUrl" = "invitationImageUrl") {
    const fd = new FormData();
    fd.set("file", file);
    const res = await fetch("/api/settings/image", { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) setFlash({ kind: "error", text: data.error });
    else set(key, data.url);
  }
  const color = (k: "themeBackground" | "themeSurface" | "themePrimary" | "themeAccent", label: string) => (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="color" value={form[k]} onChange={(e) => set(k, e.target.value)} className="h-9 w-12 cursor-pointer rounded border border-stone-300" aria-label={label} />
        <Input dir="ltr" value={form[k]} onChange={(e) => set(k, e.target.value)} className="w-28" />
      </div>
    </Field>
  );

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
          <Field label="קישור Waze (לא חובה)" hint="ריק = חיפוש לפי הכתובת">
            <Input dir="ltr" value={form.wazeLink} onChange={(e) => set("wazeLink", e.target.value)} placeholder="https://waze.com/ul?..." />
          </Field>
          <Field label="קישור Google Maps (לא חובה)" hint="ריק = חיפוש לפי הכתובת">
            <Input dir="ltr" value={form.googleMapsLink} onChange={(e) => set("googleMapsLink", e.target.value)} placeholder="https://maps.app.goo.gl/..." />
          </Field>
          <Field label="מועד אחרון לאישור הגעה" hint="עד סוף היום הזה אורחים יכולים לאשר ולעדכן באתר">
            <Input type="date" value={form.rsvpDeadline} onChange={(e) => set("rsvpDeadline", e.target.value)} data-testid="deadline" />
          </Field>
          <label className="flex items-center gap-2 pt-6 text-sm">
            <input type="checkbox" checked={form.childrenInvited} onChange={(e) => set("childrenInvited", e.target.checked)} />
            ילדים מוזמנים לאירוע
          </label>
        </div>
      </Card>

      <Card
        title="אתר אישורי ההגעה"
        actions={
          <a href="/rsvp/preview" target="_blank" rel="noreferrer" data-testid="preview-link">
            <Button type="button">↗ תצוגה מקדימה</Button>
          </a>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="אופן אישור ההגעה" hint="ברירת המחדל: כל אורח/ת מקבל/ת קישור אישי לאתר. הבוט בוואטסאפ הוא אפשרות ישנה ואינו נדרש.">
            <Select className="w-full" value={form.guestFlow} onChange={(e) => set("guestFlow", e.target.value)} data-testid="guest-flow">
              <option value="website">קישור אישי לאתר (מומלץ)</option>
              <option value="chatbot">שיחה עם בוט בוואטסאפ (ישן)</option>
            </Select>
          </Field>
          <Field label="שלב" hint="&quot;שמרו את התאריך&quot; שואל שאלה לא מחייבת – התשובות נשמרות בנפרד ואינן נספרות כאישור הגעה.">
            <Select className="w-full" value={form.rsvpPhase} onChange={(e) => set("rsvpPhase", e.target.value)} data-testid="rsvp-phase">
              <option value="RSVP">אישור הגעה רשמי</option>
              <option value="SAVE_THE_DATE">שמרו את התאריך</option>
            </Select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.publicRsvpEnabled} onChange={(e) => set("publicRsvpEnabled", e.target.checked)} data-testid="public-rsvp-enabled" />
            אורחים יכולים לשלוח ולעדכן תשובות באתר
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.showCountdown} onChange={(e) => set("showCountdown", e.target.checked)} />
            הצגת ספירה לאחור
          </label>
          <div className="sm:col-span-2 rounded-xl border border-stone-200 p-3" data-testid="question-settings">
            <div className="mb-2 text-sm font-semibold">שאלות בטופס (למגיעים בלבד)</div>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.askDietary} onChange={(e) => set("askDietary", e.target.checked)} data-testid="ask-dietary" />
                שאלת דרישות אוכל (טבעוני / צמחוני / אלרגיה)
              </label>
              <label className={`flex items-center gap-2 ${form.askDietary ? "" : "opacity-50"}`}>
                <input type="checkbox" checked={form.dietaryRequired} disabled={!form.askDietary} onChange={(e) => set("dietaryRequired", e.target.checked)} data-testid="dietary-required" />
                חובה לענות
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.askTransport} onChange={(e) => set("askTransport", e.target.checked)} data-testid="ask-transport" />
                שאלת הסעה לחתונה
              </label>
              <label className={`flex items-center gap-2 ${form.askTransport ? "" : "opacity-50"}`}>
                <input type="checkbox" checked={form.transportRequired} disabled={!form.askTransport} onChange={(e) => set("transportRequired", e.target.checked)} data-testid="transport-required" />
                חובה לענות
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.askNotes} onChange={(e) => set("askNotes", e.target.checked)} data-testid="ask-notes" />
                שדה הערות וברכות (תמיד לא חובה)
              </label>
            </div>
            <p className="mt-2 text-xs text-stone-500">פירוט אלרגיה ונקודת איסוף להסעה הם תמיד חובה כשהאפשרות המתאימה נבחרה.</p>
          </div>
        </div>
      </Card>

      <Card title="תוכן ועיצוב האתר">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="כותרת עליונה" hint='ריק = "מתחתנים"'>
              <Input value={form.websiteHeadline} onChange={(e) => set("websiteHeadline", e.target.value)} maxLength={120} />
            </Field>
            <Field label="ברכה אישית" hint='{name} יוחלף בשם הפרטי של האורח/ת. ריק = "{name}, נשמח לחגוג איתך!"'>
              <Input value={form.websiteGreeting} onChange={(e) => set("websiteGreeting", e.target.value)} maxLength={300} data-testid="website-greeting" />
            </Field>
          </div>
          <Field label="טקסט פתיחה">
            <Textarea rows={3} value={form.websiteIntro} onChange={(e) => set("websiteIntro", e.target.value)} maxLength={1500} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="תודה למגיעים" hint='ריק = "מחכים לחגוג איתכם!"'>
              <Textarea rows={2} value={form.thankYouAttending} onChange={(e) => set("thankYouAttending", e.target.value)} maxLength={600} />
            </Field>
            <Field label="תודה למי שלא יגיעו">
              <Textarea rows={2} value={form.thankYouDeclined} onChange={(e) => set("thankYouDeclined", e.target.value)} maxLength={600} />
            </Field>
          </div>
          <Field label="טקסט תחתון">
            <Textarea rows={2} value={form.websiteFooter} onChange={(e) => set("websiteFooter", e.target.value)} maxLength={600} />
          </Field>
          <Field label="תמונת רקע עליונה (לא חובה)" hint="JPG או PNG עד 5MB">
            <div className="flex flex-wrap items-center gap-3">
              <Input type="file" accept="image/jpeg,image/png" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0], "coverImageUrl")} className="max-w-xs" />
              <Input dir="ltr" value={form.coverImageUrl} onChange={(e) => set("coverImageUrl", e.target.value)} placeholder="או קישור https://..." className="max-w-sm" />
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {color("themeBackground", "רקע (שנהב)")}
            {color("themeSurface", "כרטיסים (קרם)")}
            {color("themePrimary", "צבע ראשי (זית)")}
            {color("themeAccent", "הדגשה (זהב)")}
          </div>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setForm({ ...form, themeBackground: "#FBF8F1", themeSurface: "#F3EDE1", themePrimary: "#6B7353", themeAccent: "#B8975A" })}
          >
            איפוס לצבעי ברירת המחדל
          </Button>
        </div>
      </Card>

      <Card title="ההזמנה">
        <div className="space-y-3">
          <Field label="הודעה אישית בהזמנה (בוט ישן בלבד)" hint="מופיעה בתבנית הבוט הישנה (פרמטר {{6}}).">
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
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={form.remindersEnabled} onChange={(e) => set("remindersEnabled", e.target.checked)} data-testid="reminders-enabled" />
            תזכורות אוטומטיות פעילות
          </label>
          <p className="text-sm text-stone-500">נשלחות רק לאורחים שהוזמנו, לא ענו או לא בטוחים, ונתנו הסכמה – עם הקישור האישי. לא נשלחות בלילה ובשבת, לא יותר מאחת ביום, ותזכורת שהתאחרה ביותר מ-48 שעות (למשל אחרי שהשרת היה כבוי) מדולגת.</p>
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
          <Field label="שם תבנית &quot;שמרו את התאריך&quot;">
            <Input dir="ltr" value={form.saveTheDateTemplateName} onChange={(e) => set("saveTheDateTemplateName", e.target.value)} />
          </Field>
          <Field label="שם תבנית אישור סופי">
            <Input dir="ltr" value={form.finalTemplateName} onChange={(e) => set("finalTemplateName", e.target.value)} />
          </Field>
          <div className="space-y-2 sm:col-span-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.templateUrlButton} onChange={(e) => set("templateUrlButton", e.target.checked)} />
              לתבניות יש כפתור אתר דינמי (הכפתור הראשון בתבנית)
            </label>
            {form.templateUrlButton && (
              <p className="text-xs text-stone-500">
                בהגדרת התבנית ב-Meta: כפתור &quot;Visit website&quot; מסוג Dynamic עם הכתובת <span dir="ltr" className="font-mono">{baseUrl}/rsvp/{"{{1}}"}</span>
              </p>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.templateLinkInBody} onChange={(e) => set("templateLinkInBody", e.target.checked)} />
              הקישור האישי מופיע גם בגוף ההודעה (הפרמטר האחרון, {"{{4}}"})
            </label>
          </div>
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
        <p className="text-stone-600">
          גיבוי מלא (כולל תמונות) לשחזור עם <span dir="ltr" className="font-mono">npm run db:restore</span>, ייצוא נתונים (JSON) או מחיקה לצמיתות של כל המידע האישי של האורחים. פעולות אלו נרשמות ביומן.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/backup">
            <Button type="button" data-testid="download-backup">💾 הורדת גיבוי מלא</Button>
          </a>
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
