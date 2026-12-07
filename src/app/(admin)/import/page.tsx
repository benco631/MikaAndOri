"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, Button, Card, Field, Input, Select, Textarea, cx } from "@/components/ui";

type Report = { created: number; updated: number; duplicates: number; errors: { row: number; error: string }[] };

export default function ImportPage() {
  const [tab, setTab] = useState<"file" | "paste">("file");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [consentForAll, setConsent] = useState(false);
  const [defaultGroup, setGroup] = useState("");
  const [onDuplicate, setOnDup] = useState("skip");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ report: Report; rows: number } | null>(null);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setResult(null);
    const fd = new FormData();
    if (tab === "file" && file) fd.set("file", file);
    if (tab === "paste") fd.set("text", text);
    fd.set("consentForAll", String(consentForAll));
    fd.set("defaultGroup", defaultGroup);
    fd.set("onDuplicate", onDuplicate);
    const res = await fetch("/api/guests/import", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(data.error ?? "שגיאה בייבוא");
    else setResult(data);
  }

  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-2xl font-bold">ייבוא אורחים</h1>
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <div className="flex gap-1 rounded-lg bg-stone-100 p-1 text-sm">
            {(
              [
                ["file", "📄 קובץ Excel / CSV"],
                ["paste", "📋 הדבקת רשימה"],
              ] as const
            ).map(([k, l]) => (
              <button type="button" key={k} onClick={() => setTab(k)} className={cx("flex-1 rounded-md py-2", tab === k ? "bg-white font-semibold shadow-sm" : "text-stone-600")}>
                {l}
              </button>
            ))}
          </div>

          {tab === "file" ? (
            <Field
              label="קובץ"
              hint={
                <>
                  עמודות מזוהות: שם מלא, טלפון, קבוצה, מספר מוזמנים, הערות, הסכמה (בעברית או באנגלית). דוגמה:{" "}
                  <a className="text-brand-600 underline" href="/sample-guests.csv" download>
                    guests-sample.csv
                  </a>
                </>
              }
            >
              <Input type="file" accept=".csv,.xlsx,.txt" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="import-file" />
            </Field>
          ) : (
            <Field label="רשימה" hint='שורה לכל אורח/ת: "שם, טלפון" או רק מספר טלפון. אפשר להדביק עמודות מגיליון.'>
              <Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={"דנה כהן, 050-1234567\n052-7654321 יוסי לוי\n054-1112222"} data-testid="import-text" />
            </Field>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="קבוצת ברירת מחדל">
              <Input value={defaultGroup} onChange={(e) => setGroup(e.target.value)} placeholder="למשל: חברים" />
            </Field>
            <Field label="מספר שכבר קיים">
              <Select className="w-full" value={onDuplicate} onChange={(e) => setOnDup(e.target.value)}>
                <option value="skip">לדלג (ברירת מחדל)</option>
                <option value="update">לעדכן פרטים</option>
              </Select>
            </Field>
          </div>

          <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            <input type="checkbox" className="mt-1" checked={consentForAll} onChange={(e) => setConsent(e.target.checked)} data-testid="import-consent" />
            <span>
              אני מאשר/ת שכל האורחים ברשימה הסכימו לקבל הודעות וואטסאפ בנושא החתונה. <br />
              <span className="text-xs">ללא הסכמה לא יישלחו הזמנות ותזכורות (מדיניות WhatsApp). ניתן לסמן הסכמה גם בעמודה &quot;הסכמה&quot; בקובץ.</span>
            </span>
          </label>

          {error && <Alert kind="error">{error}</Alert>}
          <Button variant="primary" disabled={busy || (tab === "file" ? !file : !text.trim())} data-testid="import-submit">
            {busy ? "מייבא…" : "ייבוא"}
          </Button>
        </form>
      </Card>

      {result && (
        <Card title="תוצאות הייבוא">
          <div className="space-y-3" data-testid="import-result">
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              {[
                ["נוספו", result.report.created, "text-emerald-700"],
                ["עודכנו", result.report.updated, "text-sky-700"],
                ["כפולים (דולגו)", result.report.duplicates, "text-stone-700"],
                ["שגיאות", result.report.errors.length, "text-red-700"],
              ].map(([l, v, c]) => (
                <div key={l as string} className="rounded-xl bg-stone-50 p-3">
                  <div className={`ltr-num text-2xl font-bold ${c}`}>{v}</div>
                  <div className="text-xs text-stone-500">{l}</div>
                </div>
              ))}
            </div>
            {result.report.errors.length > 0 && (
              <ul className="max-h-48 overflow-y-auto rounded-lg bg-red-50 p-3 text-sm text-red-800">
                {result.report.errors.map((e, i) => (
                  <li key={i}>
                    שורה {e.row}: {e.error}
                  </li>
                ))}
              </ul>
            )}
            <Link href="/guests" className="inline-block text-brand-600 underline">
              לרשימת האורחים ←
            </Link>
          </div>
        </Card>
      )}
    </div>
  );
}
