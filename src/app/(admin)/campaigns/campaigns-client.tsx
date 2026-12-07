"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Field, Input, Select, api, cx } from "@/components/ui";
import { CAMPAIGN_KIND, CONSENT, RSVP, STD, formatTime } from "@/components/labels";

type Kind = "SAVE_THE_DATE" | "INVITATION" | "FINAL_CONFIRMATION" | "REMINDER";
const KINDS: Kind[] = ["SAVE_THE_DATE", "INVITATION", "FINAL_CONFIRMATION", "REMINDER"];

type AudienceGuest = {
  id: string;
  fullName: string;
  group: string | null;
  rsvpStatus: string;
  stdStatus: string;
  consentStatus: string;
  inviteStatus: string;
  hasLink: boolean;
  received: Partial<Record<Kind, number>>;
};

type CampaignRow = {
  id: string;
  kind: Kind;
  name: string;
  templateName: string;
  createdAt: string;
  recipients: number;
  skipped: number;
  statuses: Record<string, number>;
  opened: number;
  responded: number;
};

type Report = { campaignId: string | null; queued: number; alreadySent: number; noConsent: number; optedOut: number; noLink: number; notFound: number };

/** Sensible default audience for each kind. */
const DEFAULT_STATUS: Record<Kind, string> = {
  SAVE_THE_DATE: "",
  INVITATION: "",
  FINAL_CONFIRMATION: "CONFIRMED",
  REMINDER: "OPEN",
};

export function CampaignsClient({
  cloudMode,
  sendingEnabled,
  templates,
  language,
  urlButton,
}: {
  cloudMode: boolean;
  sendingEnabled: boolean;
  templates: Record<string, { name: string; body: string; image: boolean }>;
  language: string;
  urlButton: { title: string; url: string } | null;
}) {
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [audience, setAudience] = useState<AudienceGuest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [kind, setKind] = useState<Kind>("INVITATION");
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [status, setStatus] = useState(DEFAULT_STATUS.INVITATION);
  const [std, setStd] = useState("");
  const [notYet, setNotYet] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [flash, setFlash] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [c, a] = await Promise.all([api<{ campaigns: CampaignRow[] }>("/api/campaigns"), api<{ guests: AudienceGuest[] }>("/api/campaigns/audience")]);
    setCampaigns(c.campaigns);
    setAudience(a.guests);
    setLoaded(true);
  }, []);

  useEffect(() => {
    load().catch((e) => setFlash({ kind: "error", text: (e as Error).message }));
    const t = setInterval(() => document.visibilityState === "visible" && load().catch(() => {}), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const groups = useMemo(() => [...new Set(audience.map((g) => g.group).filter(Boolean) as string[])].sort(), [audience]);

  const eligible = (g: AudienceGuest) => g.consentStatus === "GRANTED" && g.hasLink;
  const filtered = useMemo(
    () =>
      audience.filter((g) => {
        if (group && (group === "__none__" ? g.group : g.group !== group)) return false;
        if (status === "OPEN" ? !["PENDING", "UNDECIDED"].includes(g.rsvpStatus) : status && g.rsvpStatus !== status) return false;
        if (std && g.stdStatus !== std) return false;
        if (notYet && (g.received[kind] ?? 0) > 0) return false;
        return true;
      }),
    [audience, group, status, std, notYet, kind],
  );

  // Select every eligible guest when the filters change or the audience first arrives. Background
  // refreshes never re-add guests the admin unselected; they only drop guests who are no longer eligible.
  const audienceKey = filtered
    .filter(eligible)
    .map((g) => g.id)
    .join(",");
  const latestKey = useRef(audienceKey);
  latestKey.current = audienceKey;
  const filterKey = `${kind}|${group}|${status}|${std}|${notYet}|${loaded}`;
  useEffect(() => {
    setSelected(new Set(latestKey.current ? latestKey.current.split(",") : []));
  }, [filterKey]);
  useEffect(() => {
    const ok = new Set(audienceKey ? audienceKey.split(",") : []);
    setSelected((s) => {
      const kept = [...s].filter((id) => ok.has(id));
      return kept.length === s.size ? s : new Set(kept);
    });
  }, [audienceKey]);

  function chooseKind(k: Kind) {
    setKind(k);
    setStatus(DEFAULT_STATUS[k]);
    setFlash(null);
  }

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function send() {
    const ids = [...selected];
    if (ids.length === 0) return;
    const label = CAMPAIGN_KIND[kind].label;
    let liveConfirmation: string | undefined;
    if (cloudMode) {
      const answer = prompt(`⚠️ שליחה אמיתית בוואטסאפ: "${label}" ל-${ids.length} אורחים.\nלאישור הקלידו: שלח ${ids.length}`);
      if (answer === null) return;
      liveConfirmation = answer.trim();
    } else if (!confirm(`לשלוח "${label}" ל-${ids.length} אורחים? (סימולציה – שום הודעה לא יוצאת)`)) return;
    setBusy(true);
    setFlash(null);
    try {
      const { report } = await api<{ report: Report }>("/api/campaigns", { method: "POST", json: { kind, guestIds: ids, name: name || undefined, liveConfirmation } });
      const parts = [`נכנסו לתור: ${report.queued}`];
      if (report.alreadySent) parts.push(`כבר קיבלו: ${report.alreadySent}`);
      if (report.noConsent) parts.push(`ללא הסכמה: ${report.noConsent}`);
      if (report.optedOut) parts.push(`הוסרו: ${report.optedOut}`);
      if (report.noLink) parts.push(`ללא קישור: ${report.noLink}`);
      setFlash({ kind: report.queued ? "success" : "info", text: parts.join(" · ") });
      setName("");
      await load();
    } catch (e) {
      setFlash({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const t = templates[kind];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">קמפיינים</h1>
        <p className="text-sm text-stone-500">כל קמפיין שולח לאורחים שבחרתם הודעת תבנית מאושרת עם הקישור האישי לאתר אישורי ההגעה. תשובות &quot;שמרו את התאריך&quot; נשמרות בנפרד ואינן נספרות כאישור הגעה.</p>
      </div>
      {!sendingEnabled && <Alert kind="warn">שליחת וואטסאפ כבויה בשרת (WHATSAPP_SENDING=disabled). אתר אישורי ההגעה פעיל, אבל אי אפשר לשלוח קמפיינים.</Alert>}

      <Card title="קמפיין חדש">
        <div className="space-y-5">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label="סוג הקמפיין">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => chooseKind(k)}
                className={cx("rounded-xl border p-3 text-start transition", kind === k ? "border-brand-500 bg-brand-50 ring-2 ring-brand-200" : "border-stone-200 hover:bg-stone-50")}
                data-testid={`kind-${k}`}
              >
                <div className="text-lg">{CAMPAIGN_KIND[k].icon}</div>
                <div className="font-semibold">{CAMPAIGN_KIND[k].label}</div>
                <div className="text-xs text-stone-500" dir="ltr">
                  {templates[k].name}
                </div>
              </button>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <Field label="שם הקמפיין (לא חובה)">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`${CAMPAIGN_KIND[kind].label} – ${new Date().toLocaleDateString("he-IL")}`} maxLength={120} />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="קבוצה">
                  <Select className="w-full" value={group} onChange={(e) => setGroup(e.target.value)}>
                    <option value="">כל הקבוצות</option>
                    <option value="__none__">ללא קבוצה</option>
                    {groups.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="אישור הגעה">
                  <Select className="w-full" value={status} onChange={(e) => setStatus(e.target.value)} data-testid="audience-status">
                    <option value="">כולם</option>
                    <option value="OPEN">טרם אישרו סופית (ללא תשובה / לא בטוחים)</option>
                    {Object.entries(RSVP).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="שמרו את התאריך">
                  <Select className="w-full" value={std} onChange={(e) => setStd(e.target.value)}>
                    <option value="">כולם</option>
                    {Object.entries(STD).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <label className="flex items-center gap-2 pt-6 text-sm">
                  <input type="checkbox" checked={notYet} onChange={(e) => setNotYet(e.target.checked)} data-testid="audience-not-yet" />
                  רק מי שעוד לא קיבל/ה קמפיין מסוג זה
                </label>
              </div>
            </div>

            <div className="rounded-xl bg-[#efeae2] p-3">
              <div className="mb-1 text-xs text-stone-500">
                תבנית <span dir="ltr">{t.name}</span> ({language}){t.image ? " · כותרת תמונה" : ""}
              </div>
              <div className="whitespace-pre-wrap rounded-lg bg-white p-3 text-sm shadow-sm" data-testid="template-preview">
                {t.body}
              </div>
              {urlButton && (
                <div className="mt-1 rounded-lg bg-white p-2 text-center text-sm font-medium text-sky-700 shadow-sm">
                  ↗ {urlButton.title}
                  <div className="text-[11px] font-normal text-stone-400" dir="ltr">
                    {urlButton.url}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-stone-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-4 py-2 text-sm">
              <span>
                נמענים: <b data-testid="audience-selected">{selected.size}</b> מתוך {filtered.length} מתאימים לסינון
              </span>
              <span className="flex gap-2">
                <Button type="button" variant="ghost" onClick={() => setSelected(new Set(filtered.filter(eligible).map((g) => g.id)))}>
                  בחירת כל הזמינים
                </Button>
                <Button type="button" variant="ghost" onClick={() => setSelected(new Set())}>
                  ניקוי
                </Button>
              </span>
            </div>
            <ul className="max-h-72 divide-y divide-stone-100 overflow-y-auto text-sm" data-testid="audience-list">
              {filtered.map((g) => {
                const ok = eligible(g);
                return (
                  <li key={g.id} className={cx("flex items-center gap-3 px-4 py-2", !ok && "opacity-60")}>
                    <input type="checkbox" checked={selected.has(g.id)} disabled={!ok} onChange={() => toggle(g.id)} aria-label={`בחירת ${g.fullName}`} />
                    <span className="min-w-0 flex-1 truncate font-medium">{g.fullName}</span>
                    {g.group && <span className="hidden text-stone-500 sm:inline">{g.group}</span>}
                    <Badge color={RSVP[g.rsvpStatus].color}>{RSVP[g.rsvpStatus].label}</Badge>
                    {(g.received[kind] ?? 0) > 0 && <Badge color="blue">קיבל/ה</Badge>}
                    {g.consentStatus !== "GRANTED" && <Badge color={CONSENT[g.consentStatus].color}>{CONSENT[g.consentStatus].label}</Badge>}
                    {!g.hasLink && <Badge color="red">אין קישור</Badge>}
                  </li>
                );
              })}
              {filtered.length === 0 && <li className="px-4 py-6 text-center text-stone-500">אין אורחים שמתאימים לסינון</li>}
            </ul>
          </div>

          {flash && <Alert kind={flash.kind}>{flash.text}</Alert>}
          <div className="flex justify-end">
            <Button variant="primary" onClick={send} disabled={busy || selected.size === 0 || !sendingEnabled} data-testid="campaign-send">
              {busy ? "שולח…" : `📨 שליחה ל-${selected.size} אורחים`}
            </Button>
          </div>
        </div>
      </Card>

      <Card title="היסטוריה">
        <div className="-m-5 overflow-x-auto">
          <table className="w-full text-sm" data-testid="campaign-table">
            <thead className="bg-stone-50 text-stone-600">
              <tr>
                {["קמפיין", "סוג", "נשלח", "נמענים", "נמסרו", "נקראו", "נכשלו", "פתחו את הקישור", "ענו אחרי השליחה", "דולגו"].map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-2 text-start font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <tr key={c.id} className="border-t border-stone-100">
                  <td className="px-3 py-2 font-medium">{c.name}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {CAMPAIGN_KIND[c.kind].icon} {CAMPAIGN_KIND[c.kind].label}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{formatTime(c.createdAt)}</td>
                  <td className="ltr-num px-3 py-2 text-start">{c.recipients}</td>
                  <td className="ltr-num px-3 py-2 text-start">{(c.statuses.DELIVERED ?? 0) + (c.statuses.READ ?? 0)}</td>
                  <td className="ltr-num px-3 py-2 text-start">{c.statuses.READ ?? 0}</td>
                  <td className="ltr-num px-3 py-2 text-start">{(c.statuses.FAILED ?? 0) + (c.statuses.SKIPPED ?? 0)}</td>
                  <td className="ltr-num px-3 py-2 text-start">{c.opened}</td>
                  <td className="ltr-num px-3 py-2 text-start font-semibold">{c.responded}</td>
                  <td className="ltr-num px-3 py-2 text-start">{c.skipped}</td>
                </tr>
              ))}
              {campaigns.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-3 py-8 text-center text-stone-500">
                    עדיין לא נשלחו קמפיינים
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
