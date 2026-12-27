"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Guest } from "@/generated/prisma/browser";
import { Alert, Badge, Button, Field, Input, Modal, Select, api } from "@/components/ui";
import { CAMPAIGN_KIND, CONSENT, INVITE, RSVP, copyText, formatPhone, formatTime, guestLink } from "@/components/labels";

type Filters = { q: string; status: string; invite: string; consent: string; group: string; attention: string; need: string };
type InviteReport = { queued: number; alreadyInvited: number; noConsent: number; optedOut: number; notFound: number; noLink?: number };
type CampaignReport = { queued: number; alreadySent: number; noConsent: number; optedOut: number; noLink: number };

function LinkActions({ guest, baseUrl, onCopied }: { guest: Guest; baseUrl: string; onCopied: (ok: boolean) => void }) {
  const url = guestLink(baseUrl, guest.rsvpToken);
  if (!url) return <span className="text-xs text-stone-400" title="הקישור בוטל – אפשר ליצור חדש בכרטיס האורח">בוטל</span>;
  return (
    <span className="inline-flex gap-1">
      <button type="button" className="rounded px-1.5 py-0.5 text-xs text-brand-700 hover:bg-brand-50" onClick={async () => onCopied(await copyText(url))} aria-label={`העתקת הקישור של ${guest.fullName}`} title="העתקת הקישור האישי">
        🔗 העתקה
      </button>
      <a className="rounded px-1.5 py-0.5 text-xs text-stone-600 hover:bg-stone-100" href={`/rsvp/${guest.rsvpToken}`} target="_blank" rel="noreferrer" aria-label={`פתיחת העמוד של ${guest.fullName}`} title="פתיחת עמוד האישור של האורח/ת">
        ↗
      </a>
    </span>
  );
}

export function GuestsClient({ initial, cloudMode, baseUrl }: { initial: Filters; cloudMode: boolean; baseUrl: string }) {
  const [filters, setFilters] = useState<Filters>(initial);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  const query = useMemo(() => new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString(), [filters]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<{ guests: Guest[]; groups: string[] }>(`/api/guests?${query}`);
      setGuests(data.guests);
      setGroups((prev) => [...new Set([...prev, ...data.groups])].sort());
    } catch (e) {
      setMessage({ kind: "error", text: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    window.history.replaceState(null, "", query ? `/guests?${query}` : "/guests");
    return () => clearTimeout(t);
  }, [load, query]);

  // Guests answer on the website at any time – keep the list current without a manual refresh.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const set = (k: keyof Filters) => (e: { target: { value: string } }) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const allSelected = guests.length > 0 && guests.every((g) => selected.has(g.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(guests.map((g) => g.id)));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function invite(resend = false) {
    const ids = [...selected];
    if (ids.length === 0) return;
    let liveConfirmation: string | undefined;
    if (cloudMode) {
      const answer = prompt(`⚠️ שליחה אמיתית בוואטסאפ ל-${ids.length} אורחים.\nלאישור הקלידו: שלח ${ids.length}`);
      if (answer === null) return;
      liveConfirmation = answer.trim();
    } else if (!confirm(`לשלוח הזמנה ל-${ids.length} אורחים? (סימולציה – שום הודעה לא יוצאת)`)) return;
    try {
      const { report } = await api<{ report: InviteReport }>("/api/invitations", { method: "POST", json: { guestIds: ids, resend, liveConfirmation } });
      const parts = [`נכנסו לתור: ${report.queued}`];
      if (report.alreadyInvited) parts.push(`כבר הוזמנו: ${report.alreadyInvited}`);
      if (report.noConsent) parts.push(`ללא הסכמה: ${report.noConsent}`);
      if (report.optedOut) parts.push(`הוסרו: ${report.optedOut}`);
      if (report.noLink) parts.push(`ללא קישור פעיל: ${report.noLink}`);
      setMessage({ kind: report.queued ? "success" : "info", text: parts.join(" · ") });
      setSelected(new Set());
      load();
    } catch (e) {
      setMessage({ kind: "error", text: (e as Error).message });
    }
  }

  async function campaign(kind: string) {
    const ids = [...selected];
    if (!kind || ids.length === 0) return;
    const label = CAMPAIGN_KIND[kind]?.label ?? kind;
    let liveConfirmation: string | undefined;
    if (cloudMode) {
      const answer = prompt(`⚠️ שליחה אמיתית בוואטסאפ (${label}) ל-${ids.length} אורחים.\nלאישור הקלידו: שלח ${ids.length}`);
      if (answer === null) return;
      liveConfirmation = answer.trim();
    } else if (!confirm(`לשלוח "${label}" ל-${ids.length} אורחים? (סימולציה – שום הודעה לא יוצאת)`)) return;
    try {
      const { report } = await api<{ report: CampaignReport }>("/api/campaigns", { method: "POST", json: { kind, guestIds: ids, liveConfirmation } });
      const parts = [`${label}: נכנסו לתור ${report.queued}`];
      if (report.alreadySent) parts.push(`כבר קיבלו: ${report.alreadySent}`);
      if (report.noConsent) parts.push(`ללא הסכמה: ${report.noConsent}`);
      if (report.optedOut) parts.push(`הוסרו: ${report.optedOut}`);
      if (report.noLink) parts.push(`ללא קישור פעיל: ${report.noLink}`);
      setMessage({ kind: report.queued ? "success" : "info", text: parts.join(" · ") });
      setSelected(new Set());
      load();
    } catch (e) {
      setMessage({ kind: "error", text: (e as Error).message });
    }
  }

  const onCopied = (ok: boolean) => setMessage(ok ? { kind: "success", text: "הקישור האישי הועתק" } : { kind: "error", text: "ההעתקה נכשלה" });

  const totals = useMemo(() => {
    const c = guests.filter((g) => g.rsvpStatus === "CONFIRMED");
    return {
      adults: c.reduce((a, g) => a + (g.adults ?? 0), 0),
      children: c.reduce((a, g) => a + (g.children ?? 0), 0),
      total: c.reduce((a, g) => a + (g.totalAttendees ?? 0), 0),
    };
  }, [guests]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">אורחים</h1>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setAddOpen(true)}>➕ הוספת אורח/ת</Button>
          <a href={`/api/guests/export?format=xlsx&${query}`}>
            <Button type="button">⬇️ Excel</Button>
          </a>
          <a href={`/api/guests/export?format=csv&${query}`}>
            <Button type="button">⬇️ CSV</Button>
          </a>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-stone-200 bg-white p-3">
        <Input placeholder="חיפוש לפי שם, טלפון או הערה…" value={filters.q} onChange={set("q")} className="max-w-xs" aria-label="חיפוש" />
        <Select value={filters.status} onChange={set("status")} aria-label="סטטוס">
          <option value="">כל הסטטוסים</option>
          <option value="CONFIRMED">מגיעים</option>
          <option value="DECLINED">לא מגיעים</option>
          <option value="UNDECIDED">לא בטוחים</option>
          <option value="PENDING">ללא תשובה</option>
          <option value="AWAITING">הוזמנו וממתינים</option>
        </Select>
        <Select value={filters.invite} onChange={set("invite")} aria-label="הזמנה">
          <option value="">כל מצבי ההזמנה</option>
          {Object.entries(INVITE).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </Select>
        <Select value={filters.group} onChange={set("group")} aria-label="קבוצה">
          <option value="">כל הקבוצות</option>
          <option value="__none__">ללא קבוצה</option>
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </Select>
        <Select value={filters.need} onChange={set("need")} aria-label="דרישות" data-testid="filter-need">
          <option value="">כל הדרישות</option>
          <option value="any">יש דרישה כלשהי</option>
          <option value="vegan">טבעוני</option>
          <option value="vegetarian">צמחוני</option>
          <option value="kids">מנות ילדים</option>
          <option value="allergy">אלרגיה למזון</option>
          <option value="transport">צריכים הסעה</option>
        </Select>
        <Select value={filters.consent} onChange={set("consent")} aria-label="הסכמה">
          <option value="">כל מצבי ההסכמה</option>
          {Object.entries(CONSENT).map(([k, v]) => (
            <option key={k} value={k}>
              {v.label}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-1.5 px-2 text-sm">
          <input type="checkbox" checked={filters.attention === "1"} onChange={(e) => setFilters((f) => ({ ...f, attention: e.target.checked ? "1" : "" }))} />
          דורשים טיפול
        </label>
        {Object.values(filters).some(Boolean) && (
          <Button variant="ghost" onClick={() => setFilters({ q: "", status: "", invite: "", consent: "", group: "", attention: "", need: "" })}>
            ניקוי
          </Button>
        )}
      </div>

      {message && <Alert kind={message.kind}>{message.text}</Alert>}

      {selected.size > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-ink px-4 py-2 text-white shadow-lg">
          <span className="text-sm">נבחרו {selected.size}</span>
          <Button variant="primary" onClick={() => invite(false)} data-testid="send-invites">
            📨 שליחת הזמנה
          </Button>
          <Button onClick={() => invite(true)}>שליחה חוזרת</Button>
          <Select
            value=""
            onChange={(e) => campaign(e.target.value)}
            className="text-ink"
            aria-label="שליחת קמפיין אחר"
            data-testid="bulk-campaign"
          >
            <option value="">שליחת קמפיין אחר…</option>
            {["SAVE_THE_DATE", "FINAL_CONFIRMATION", "REMINDER"].map((k) => (
              <option key={k} value={k}>
                {CAMPAIGN_KIND[k].icon} {CAMPAIGN_KIND[k].label}
              </option>
            ))}
          </Select>
          <Button variant="ghost" className="text-white hover:bg-white/10" onClick={() => setSelected(new Set())}>
            ביטול בחירה
          </Button>
        </div>
      )}

      {/* Phones: one card per guest instead of a 12-column table */}
      <div className="space-y-2 md:hidden" data-testid="guest-cards">
        {guests.length > 0 && (
          <label className="flex items-center gap-2 px-1 text-sm text-stone-600">
            <input type="checkbox" checked={allSelected} onChange={toggleAll} />
            בחירת הכל ({guests.length}) · מאושרים: <span className="ltr-num font-semibold">{totals.total}</span> (
            <span className="ltr-num">{totals.adults}</span> מבוגרים, <span className="ltr-num">{totals.children}</span> ילדים)
          </label>
        )}
        {guests.map((g) => (
          <div key={g.id} className="flex gap-3 rounded-xl border border-stone-200 bg-white p-3 shadow-sm">
            <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={selected.has(g.id)} onChange={() => toggle(g.id)} aria-label={`בחירת ${g.fullName}`} />
            <Link href={`/guests/${g.id}`} className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium">
                  {g.fullName}
                  {g.needsAttention && <span className="ms-1" title={g.attentionReason ?? ""}>⚠️</span>}
                  {g.humanTakeover && <span className="ms-1" title="בטיפול ידני">🙋</span>}
                </span>
                <Badge color={RSVP[g.rsvpStatus].color}>{RSVP[g.rsvpStatus].label}</Badge>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-stone-600">
                <span className="ltr-num">{formatPhone(g.phone)}</span>
                {g.group && <span>{g.group}</span>}
                {g.totalAttendees !== null && (
                  <span>
                    <b className="ltr-num text-stone-900">{g.totalAttendees}</b> מגיעים · <span className="ltr-num">{g.adults ?? 0}</span> מבוגרים, <span className="ltr-num">{g.children ?? 0}</span> ילדים
                  </span>
                )}
                <Badge color={INVITE[g.inviteStatus].color}>{INVITE[g.inviteStatus].label}</Badge>
              </div>
              <Requirements guest={g} />
              {g.needsAttention && g.attentionReason && <div className="mt-1 text-xs text-amber-800">{g.attentionReason}</div>}
              {g.rsvpLastSubmittedAt && <div className="mt-1 text-xs text-stone-500">עודכן באתר: {formatTime(g.rsvpLastSubmittedAt)}</div>}
            </Link>
            <div className="shrink-0 self-start">
              <LinkActions guest={g} baseUrl={baseUrl} onCopied={onCopied} />
            </div>
          </div>
        ))}
        {!loading && guests.length === 0 && (
          <div className="rounded-xl border border-stone-200 bg-white p-6 text-center text-stone-500">
            לא נמצאו אורחים. <Link className="text-brand-600 underline" href="/import">ייבוא אורחים</Link>
          </div>
        )}
      </div>

      <div className="hidden overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-sm md:block">
        <table className="w-full text-sm" data-testid="guest-table">
          <thead className="bg-stone-50 text-stone-600">
            <tr>
              <th className="w-10 px-3 py-2">
                <input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="בחירת הכל" />
              </th>
              {["שם", "טלפון", "קבוצה", "סטטוס", "מבוגרים", "ילדים", "סה״כ", "הזמנה", "תשובה אחרונה", "דרישות", "תזכורות", "הסכמה", "קישור אישי"].map((h) => (
                <th key={h} className="whitespace-nowrap px-3 py-2 text-start font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {guests.map((g) => (
              <tr key={g.id} className="border-t border-stone-100 hover:bg-stone-50">
                <td className="px-3 py-2">
                  <input type="checkbox" checked={selected.has(g.id)} onChange={() => toggle(g.id)} aria-label={`בחירת ${g.fullName}`} />
                </td>
                <td className="px-3 py-2 font-medium">
                  <Link href={`/guests/${g.id}`} className="hover:text-brand-600 hover:underline">
                    {g.fullName}
                  </Link>
                  {g.needsAttention && (
                    <span title={g.attentionReason ?? ""} className="ms-1">
                      ⚠️
                    </span>
                  )}
                  {g.humanTakeover && (
                    <span title="בטיפול ידני" className="ms-1">
                      🙋
                    </span>
                  )}
                </td>
                <td className="ltr-num whitespace-nowrap px-3 py-2 text-start">{formatPhone(g.phone)}</td>
                <td className="px-3 py-2">{g.group ?? "—"}</td>
                <td className="px-3 py-2">
                  <Badge color={RSVP[g.rsvpStatus].color}>{RSVP[g.rsvpStatus].label}</Badge>
                </td>
                <td className="ltr-num px-3 py-2 text-start">{g.adults ?? "—"}</td>
                <td className="ltr-num px-3 py-2 text-start">{g.children ?? "—"}</td>
                <td className="ltr-num px-3 py-2 text-start font-semibold">
                  {g.totalAttendees ?? "—"}
                  {g.maxGuests ? <span className="font-normal text-stone-400">/{g.maxGuests}</span> : null}
                </td>
                <td className="px-3 py-2">
                  <Badge color={INVITE[g.inviteStatus].color}>{INVITE[g.inviteStatus].label}</Badge>
                </td>
                <td className="max-w-48 px-3 py-2">
                  {g.lastResponseText ? (
                    <span className="block truncate" title={g.lastResponseText}>
                      {g.lastResponseText}
                    </span>
                  ) : (
                    "—"
                  )}
                  {g.lastResponseAt && <span className="block text-xs text-stone-400">{formatTime(g.lastResponseAt)}</span>}
                </td>
                <td className="px-3 py-2">
                  <Requirements guest={g} />
                </td>
                <td className="ltr-num px-3 py-2 text-start">{g.reminderCount}</td>
                <td className="px-3 py-2">
                  <Badge color={CONSENT[g.consentStatus].color}>{CONSENT[g.consentStatus].label}</Badge>
                </td>
                <td className="whitespace-nowrap px-3 py-2">
                  <LinkActions guest={g} baseUrl={baseUrl} onCopied={onCopied} />
                </td>
              </tr>
            ))}
            {!loading && guests.length === 0 && (
              <tr>
                <td colSpan={14} className="px-3 py-10 text-center text-stone-500">
                  לא נמצאו אורחים. <Link className="text-brand-600 underline" href="/import">ייבוא אורחים</Link>
                </td>
              </tr>
            )}
          </tbody>
          {guests.length > 0 && (
            <tfoot className="border-t border-stone-200 bg-stone-50 text-stone-700">
              <tr>
                <td />
                <td className="px-3 py-2 font-medium" colSpan={4}>
                  {guests.length} אנשי קשר בתצוגה · מאושרים:
                </td>
                <td className="ltr-num px-3 py-2 text-start">{totals.adults}</td>
                <td className="ltr-num px-3 py-2 text-start">{totals.children}</td>
                <td className="ltr-num px-3 py-2 text-start font-bold">{totals.total}</td>
                <td colSpan={5} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <AddGuestModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={() => {
          setAddOpen(false);
          setMessage({ kind: "success", text: "האורח/ת נוספ/ה" });
          load();
        }}
      />
    </div>
  );
}

function AddGuestModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({ fullName: "", phone: "", group: "", maxGuests: "", notes: "", consentGranted: false });
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api("/api/guests", {
        method: "POST",
        json: { ...form, maxGuests: form.maxGuests ? Number(form.maxGuests) : null, group: form.group || null, notes: form.notes || null },
      });
      setForm({ fullName: "", phone: "", group: "", maxGuests: "", notes: "", consentGranted: false });
      onCreated();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="הוספת אורח/ת">
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="שם מלא">
            <Input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          </Field>
          <Field label="טלפון" hint="למשל 050-1234567">
            <Input required dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label="קבוצה">
            <Input value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} placeholder="משפחה / חברים / עבודה" />
          </Field>
          <Field label="מספר מוזמנים (לא חובה)" hint="לתכנון בלבד – לא מגביל את אישור ההגעה">
            <Input type="number" min={1} max={20} value={form.maxGuests} onChange={(e) => setForm({ ...form, maxGuests: e.target.value })} />
          </Field>
        </div>
        <Field label="הערות">
          <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={form.consentGranted} onChange={(e) => setForm({ ...form, consentGranted: e.target.checked })} />
          <span>האורח/ת הסכימ/ה לקבל הודעות וואטסאפ בנושא החתונה (נדרש לשליחת הזמנה ותזכורות)</span>
        </label>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            ביטול
          </Button>
          <Button variant="primary">שמירה</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Compact catering / transportation badges for a confirmed guest. */
function Requirements({ guest: g }: { guest: Guest }) {
  if (g.rsvpStatus !== "CONFIRMED") return null;
  const items: { key: string; text: string; title?: string; color: "green" | "amber" | "blue" | "red" }[] = [];
  if (g.dietChoices.includes("vegan")) items.push({ key: "vegan", text: `🌱 טבעוני ×${g.veganMeals ?? 1}`, color: "green" });
  if (g.dietChoices.includes("vegetarian")) items.push({ key: "veg", text: `🥗 צמחוני ×${g.vegetarianMeals ?? 1}`, color: "green" });
  if (g.dietChoices.includes("kids")) items.push({ key: "kids", text: `🧒 מנות ילדים ×${g.kidsMeals ?? 1}`, color: "amber" });
  if (g.dietChoices.includes("allergy")) items.push({ key: "allergy", text: "⚠️ אלרגיה", title: g.allergyDetails ?? "", color: "red" });
  if (g.needsTransport) items.push({ key: "bus", text: `🚌 ${g.transportPickup ?? "הסעה"}`, title: "צריכים הסעה", color: "blue" });
  if (items.length === 0) return <span className="text-stone-400">—</span>;
  return (
    <span className="inline-flex flex-wrap gap-1" data-testid="requirements">
      {items.map((i) => (
        <span key={i.key} title={i.title}>
          <Badge color={i.color}>{i.text}</Badge>
        </span>
      ))}
    </span>
  );
}
