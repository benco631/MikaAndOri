"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Field, Input, Modal, Textarea, api, cx } from "@/components/ui";

type CheckState = "ok" | "warn" | "todo" | "info";
type Status = {
  mode: "simulator" | "cloud";
  live: boolean;
  webhookUrl: string;
  apiVersion: string;
  hasBusinessAccountId: boolean;
  testMode: { enabled: boolean; recipients: string[] };
  checks: { id: string; state: CheckState; title: string; detail: string }[];
  stage: 1 | 2 | 3 | 4;
};
type Connection =
  | { ok: false; reason: string }
  | {
      ok: true;
      phone: { display: string | null; verifiedName: string | null; quality: string | null; verification: string | null };
      templates: { name: string; status: string; category: string; language: string }[] | null;
    };

const STEPS = ["פרטי חיבור", "בדיקת חיבור", "מצב בדיקה", "שליחה לכל האורחים"];
const ICON: Record<CheckState, string> = { ok: "✅", warn: "⚠️", todo: "⭕", info: "ℹ️" };
const QUALITY: Record<string, string> = { GREEN: "גבוהה", YELLOW: "בינונית", RED: "נמוכה", UNKNOWN: "לא ידועה" };
const TEMPLATE_STATUS: Record<string, string> = { APPROVED: "מאושרת", PENDING: "בבדיקה", REJECTED: "נדחתה", PAUSED: "מושהית", DISABLED: "מבוטלת" };

export default function SetupPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Status>("/api/setup").then(setStatus, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  if (error) return <Alert kind="error">{error}</Alert>;
  if (!status) return <div className="text-stone-500">טוען…</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">חיבור מספר וואטסאפ עסקי</h1>
        <p className="mt-1 text-sm text-stone-600">
          אשף זה מלווה אתכם בחיבור מספר WhatsApp Business אמיתי. שום הודעה לא נשלחת לאורחים בשלבים האלה – בדיקת החיבור רק קוראת נתונים מ-Meta,
          ומצב הבדיקה מאפשר שליחה רק למספרים שתבחרו.
        </p>
      </div>

      <ol className="grid gap-2 sm:grid-cols-4" aria-label="שלבי החיבור">
        {STEPS.map((s, i) => {
          const n = i + 1;
          const done = status.stage > n;
          const current = status.stage === n;
          return (
            <li
              key={s}
              aria-current={current ? "step" : undefined}
              className={cx(
                "flex items-center gap-2 rounded-xl border px-3 py-2 text-sm",
                done && "border-emerald-200 bg-emerald-50 text-emerald-900",
                current && "border-brand-300 bg-brand-50 font-semibold text-brand-800",
                !done && !current && "border-stone-200 bg-white text-stone-500",
              )}
            >
              <span className="ltr-num grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white text-xs ring-1 ring-current">{done ? "✓" : n}</span>
              {s}
            </li>
          );
        })}
      </ol>

      <ModeBanner status={status} />

      <Card title="1. פרטי חיבור והגדרות">
        <p className="mb-3 text-sm text-stone-600">
          הערכים נקבעים בקובץ ההגדרות של השרת (<code dir="ltr">.env</code>) ולא כאן, כדי שסודות לא יישמרו במסד הנתונים. אחרי שינוי יש להפעיל מחדש את השרת ואת ה-worker.
          הוראות מלאות: <code dir="ltr">docs/WHATSAPP_SETUP.md</code>.
        </p>
        <ul className="divide-y divide-stone-100" data-testid="setup-checks">
          {status.checks.map((c) => (
            <li key={c.id} className="flex gap-3 py-2.5">
              <span aria-hidden className="pt-0.5">
                {ICON[c.state]}
              </span>
              <div className="min-w-0">
                <div className="font-medium">
                  {c.title}
                  <span className="sr-only"> – {c.state === "ok" ? "תקין" : c.state === "todo" ? "דרוש טיפול" : "מידע"}</span>
                </div>
                <div className="break-words text-sm text-stone-600">
                  <Bidi text={c.detail} />
                </div>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-4 rounded-xl bg-stone-50 p-3 text-sm">
          <div className="font-medium">הגדרת ה-webhook ב-Meta (App Dashboard › WhatsApp › Configuration)</div>
          <div className="mt-2 grid gap-2 sm:grid-cols-[auto_1fr] sm:items-center">
            <span className="text-stone-600">Callback URL:</span>
            <CopyField value={status.webhookUrl} />
            <span className="text-stone-600">Verify token:</span>
            <span className="text-stone-700">הערך של WHATSAPP_VERIFY_TOKEN</span>
            <span className="text-stone-600">שדות להרשמה:</span>
            <code dir="ltr" className="text-start">messages</code>
          </div>
        </div>
      </Card>

      <ConnectionCard status={status} />
      <TestModeCard status={status} onChange={load} />
      <GoLiveCard status={status} />
    </div>
  );
}

/** Isolate Latin runs (env vars, URLs, product names) so they don't scramble the Hebrew sentence order. */
function Bidi({ text }: { text: string }) {
  const parts = text.split(/([A-Za-z][A-Za-z0-9_.:/='"›+ -]*[A-Za-z0-9_"'/])/);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <bdi key={i} dir="ltr">
            {p}
          </bdi>
        ) : (
          p
        ),
      )}
    </>
  );
}

function ModeBanner({ status }: { status: Status }) {
  if (status.mode === "simulator")
    return <Alert kind="info">המערכת במצב סימולציה: אין חיבור לוואטסאפ ושום הודעה לא יוצאת מהמחשב. הודעות שנוצרו בסימולציה לעולם לא יישלחו גם אחרי מעבר למצב אמיתי.</Alert>;
  if (!status.live) return <Alert kind="warn">מצב Cloud פעיל, אבל שליחה אמיתית עדיין חסומה (WHATSAPP_LIVE_SEND_APPROVED). אפשר לבדוק חיבור בבטחה.</Alert>;
  if (status.testMode.enabled)
    return <Alert kind="warn">שליחה אמיתית מאושרת, במצב בדיקה: הודעות יוצאות רק ל-{status.testMode.recipients.length} מספרי בדיקה. שאר האורחים לא יקבלו דבר.</Alert>;
  return <Alert kind="error">🔴 המערכת פעילה במלואה: הודעות נשלחות לכל האורחים שאושרו.</Alert>;
}

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <code dir="ltr" className="min-w-0 flex-1 truncate rounded-lg bg-white px-2 py-1 text-start ring-1 ring-stone-200">
        {value}
      </code>
      <Button
        type="button"
        onClick={() => {
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? "הועתק" : "העתקה"}
      </Button>
    </div>
  );
}

function ConnectionCard({ status }: { status: Status }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Connection | null>(null);
  async function check() {
    setBusy(true);
    try {
      setResult(await api<Connection>("/api/setup/check", { method: "POST" }));
    } catch (e) {
      setResult({ ok: false, reason: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title="2. בדיקת חיבור"
      actions={
        <Button variant="primary" onClick={check} disabled={busy || status.mode !== "cloud"} data-testid="check-connection">
          {busy ? "בודק…" : "בדיקת חיבור"}
        </Button>
      }
    >
      <p className="text-sm text-stone-600">
        קריאה בלבד מ-Meta (Graph API <span dir="ltr">{status.apiVersion}</span>): פרטי המספר, דירוג איכות
        {status.hasBusinessAccountId ? " וסטטוס התבניות" : ""}. לא נשלחת אף הודעה ואין חיוב.
        {!status.hasBusinessAccountId && " כדי לבדוק גם את התבניות הגדירו WHATSAPP_BUSINESS_ACCOUNT_ID."}
      </p>
      {status.mode !== "cloud" && <p className="mt-2 text-sm text-stone-500">זמין רק כש-WHATSAPP_MODE=cloud.</p>}
      {result && !result.ok && (
        <div className="mt-3">
          <Alert kind="error">החיבור נכשל: {result.reason}</Alert>
        </div>
      )}
      {result?.ok && (
        <div className="mt-3 space-y-3">
          <Alert kind="success">החיבור ל-Meta תקין.</Alert>
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <dt className="text-stone-500">מספר</dt>
            <dd dir="ltr" className="text-start">{result.phone.display ?? "—"}</dd>
            <dt className="text-stone-500">שם עסק מאומת</dt>
            <dd>{result.phone.verifiedName ?? "—"}</dd>
            <dt className="text-stone-500">דירוג איכות</dt>
            <dd>{result.phone.quality ? (QUALITY[result.phone.quality] ?? result.phone.quality) : "—"}</dd>
            <dt className="text-stone-500">אימות מספר</dt>
            <dd>{result.phone.verification === "VERIFIED" ? "מאומת" : (result.phone.verification ?? "—")}</dd>
          </dl>
          {result.templates && (
            <div>
              <div className="mb-1 text-sm font-medium">תבניות</div>
              {result.templates.length === 0 ? (
                <Alert kind="warn">לא נמצאו תבניות בשמות שהוגדרו בעמוד ההגדרות.</Alert>
              ) : (
                <ul className="space-y-1 text-sm">
                  {result.templates.map((t) => (
                    <li key={`${t.name}-${t.language}`} className="flex flex-wrap items-center gap-2">
                      <code dir="ltr">{t.name}</code> <span className="text-stone-500">({t.language})</span>
                      <Badge color={t.status === "APPROVED" ? "green" : t.status === "PENDING" ? "amber" : "red"}>{TEMPLATE_STATUS[t.status] ?? t.status}</Badge>
                      <Badge>{t.category === "MARKETING" ? "שיווקית" : t.category === "UTILITY" ? "שירות" : t.category}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function TestModeCard({ status, onChange }: { status: Status; onChange: () => void }) {
  const [recipients, setRecipients] = useState(status.testMode.recipients.join("\n"));
  const [flash, setFlash] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [testTo, setTestTo] = useState(status.testMode.recipients[0] ?? "");
  const [testConfirm, setTestConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const list = () =>
    recipients
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  async function save(enabled: boolean, confirm?: string) {
    setBusy(true);
    setFlash(null);
    try {
      const r = await api<{ enabled: boolean; recipients: string[] }>("/api/setup/test-mode", { method: "PUT", json: { enabled, recipients: list(), confirm } });
      setRecipients(r.recipients.join("\n"));
      if (!testTo && r.recipients[0]) setTestTo(r.recipients[0]);
      setFlash({ kind: "success", text: r.enabled ? "נשמר. מצב בדיקה פעיל." : "מצב בדיקה כובה – הודעות יישלחו לכל האורחים." });
      setConfirmOpen(false);
      setPhrase("");
      onChange();
    } catch (e) {
      setFlash({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setFlash(null);
    try {
      const r = await api<{ ok: boolean; reason?: string; mode?: string }>("/api/setup/test-message", { method: "POST", json: { phone: testTo, confirm: testConfirm } });
      setFlash(
        r.ok
          ? { kind: "success", text: r.mode === "cloud" ? "הודעת הבדיקה נשלחה. בדקו את הטלפון ואת סטטוס המסירה בעמוד היומן." : "הודעת בדיקה נשלחה לסימולטור (לא לוואטסאפ)." }
          : { kind: "error", text: `השליחה נכשלה: ${r.reason}` },
      );
    } catch (e) {
      setFlash({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          3. מצב בדיקה בטוח {status.testMode.enabled ? <Badge color="green">פעיל</Badge> : <Badge color="red">כבוי</Badge>}
        </span>
      }
    >
      <p className="text-sm text-stone-600">
        כשמצב הבדיקה פעיל (ברירת המחדל), במצב אמיתי הודעות נשלחות <b>רק</b> למספרים ברשימה הזו – גם אם תלחצו בטעות על &quot;שליחת הזמנות&quot; לכל האורחים. הוסיפו את
        הטלפונים שלכם, הוסיפו אותם גם כאורחים, ובדקו את כל השיחה מקצה לקצה.
      </p>
      {flash && (
        <div className="mt-3">
          <Alert kind={flash.kind}>{flash.text}</Alert>
        </div>
      )}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Field label="מספרי בדיקה (עד 10, אחד בכל שורה)">
          <Textarea dir="ltr" rows={4} value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="050-1234567" data-testid="test-recipients" />
        </Field>
        <div className="flex flex-col justify-end gap-2">
          <Button variant="primary" disabled={busy} onClick={() => save(true)} data-testid="save-test-mode">
            {status.testMode.enabled ? "שמירת רשימת הבדיקה" : "הפעלת מצב בדיקה"}
          </Button>
          {status.testMode.enabled && (
            <Button variant="danger" disabled={busy} onClick={() => setConfirmOpen(true)}>
              כיבוי מצב בדיקה (שליחה לכולם)
            </Button>
          )}
        </div>
      </div>

      <div className="mt-6 border-t border-stone-100 pt-4">
        <div className="font-medium">הודעת בדיקה</div>
        <p className="text-sm text-stone-600">שולחת את תבנית ההזמנה עם נתונים לדוגמה למספר בדיקה אחד – כך בודקים טוקן, שם תבנית, שפה ופרמטרים.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3 sm:items-end">
          <Field label="למספר">
            <select
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2"
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              disabled={status.testMode.recipients.length === 0}
            >
              {status.testMode.recipients.length === 0 && <option value="">הוסיפו מספר בדיקה ושמרו</option>}
              {status.testMode.recipients.map((r) => (
                <option key={r} value={r} dir="ltr">
                  {r}
                </option>
              ))}
            </select>
          </Field>
          {status.mode === "cloud" && (
            <Field label='לאישור הקלידו "שלח בדיקה"'>
              <Input value={testConfirm} onChange={(e) => setTestConfirm(e.target.value)} />
            </Field>
          )}
          <Button disabled={busy || !testTo || (status.mode === "cloud" && !status.live)} onClick={sendTest} data-testid="send-test-message">
            שליחת הודעת בדיקה
          </Button>
        </div>
        {status.mode === "cloud" && !status.live && <p className="mt-2 text-sm text-amber-800">שליחה אמיתית חסומה עד ש-WHATSAPP_LIVE_SEND_APPROVED=&quot;yes&quot;.</p>}
      </div>

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="כיבוי מצב בדיקה">
        <div className="space-y-3">
          <Alert kind="error">אחרי הכיבוי, הזמנות, תזכורות ותשובות יישלחו לכל האורחים שאישרו קבלת הודעות. ודאו שבדקתם את כל השיחה עם מספר בדיקה.</Alert>
          <Field label='להמשך הקלידו "הפעלה מלאה"'>
            <Input value={phrase} onChange={(e) => setPhrase(e.target.value)} autoFocus />
          </Field>
          <div className="flex gap-2">
            <Button variant="danger" disabled={busy || phrase.trim() !== "הפעלה מלאה"} onClick={() => save(false, phrase)}>
              כיבוי מצב בדיקה
            </Button>
            <Button onClick={() => setConfirmOpen(false)}>ביטול</Button>
          </div>
        </div>
      </Modal>
    </Card>
  );
}

function GoLiveCard({ status }: { status: Status }) {
  const items = [
    "התבניות אושרו ב-WhatsApp Manager (סביר שתבנית הזמנה תסווג כ'שיווקית' – כך גם תחויב)",
    "שלחתם הודעת בדיקה, עניתם עליה מהטלפון וראיתם את השיחה מתעדכנת במערכת",
    "יש הסכמה מתועדת לקבלת הודעות עבור כל אורח שיקבל הזמנה",
    "מכסת ההזמנות היומית בהגדרות תואמת למגבלת Meta (מספר חדש: 250 נמענים ביממה)",
    "המערכת רצה על שרת קבוע ב-HTTPS עם worker פעיל וגיבוי למסד הנתונים",
    "אחרי כיבוי מצב הבדיקה – שולחים קודם לקבוצה קטנה ובודקים לפני שליחה לכולם",
  ];
  return (
    <Card title="4. לפני שליחה לכל האורחים">
      <ul className="space-y-2 text-sm">
        {items.map((t) => (
          <li key={t} className="flex gap-2">
            <span aria-hidden>☐</span>
            {t}
          </li>
        ))}
      </ul>
      {status.stage === 4 && status.live && (
        <p className="mt-3 text-sm font-medium text-red-800">המערכת פעילה. אפשר להשהות את כל ההודעות האוטומטיות בכל רגע בכפתור ההשהיה למעלה.</p>
      )}
    </Card>
  );
}
