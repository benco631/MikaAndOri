"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, cx } from "@/components/ui";

/** Re-renders the server component page periodically (dashboard numbers stay current). */
export function AutoRefresh({ intervalMs }: { intervalMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && router.refresh(), intervalMs);
    return () => clearInterval(t);
  }, [router, intervalMs]);
  return null;
}

export function NavLinks({ simulator }: { simulator: boolean }) {
  const path = usePathname();
  const links = [
    { href: "/", label: "לוח בקרה", icon: "📊" },
    { href: "/guests", label: "אורחים", icon: "👥" },
    { href: "/campaigns", label: "קמפיינים", icon: "📨" },
    { href: "/import", label: "ייבוא אורחים", icon: "📥" },
    ...(simulator ? [{ href: "/simulator", label: "סימולטור וואטסאפ", icon: "🧪" }] : []),
    { href: "/photos", label: "תמונות באתר", icon: "🖼️" },
    { href: "/settings", label: "הגדרות", icon: "⚙️" },
    { href: "/setup", label: "חיבור וואטסאפ", icon: "🔌" },
    { href: "/activity", label: "יומן ותור", icon: "📜" },
  ];
  return (
    <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:pb-0">
      {links.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            className={cx(
              "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm",
              active ? "bg-brand-50 font-semibold text-brand-700" : "text-stone-700 hover:bg-stone-100",
            )}
          >
            <span aria-hidden>{l.icon}</span>
            {l.label}
          </Link>
        );
      })}
      <a href="/rsvp/preview" target="_blank" rel="noreferrer" className="flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm text-stone-700 hover:bg-stone-100">
        <span aria-hidden>🌿</span>
        תצוגת האתר ↗
      </a>
    </nav>
  );
}

export function PauseToggle({ initialPaused }: { initialPaused: boolean }) {
  const [paused, setPaused] = useState(initialPaused);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function toggle() {
    const next = !paused;
    if (next === false && !confirm("להפעיל מחדש את ההודעות האוטומטיות?")) return;
    setBusy(true);
    try {
      await api("/api/settings/pause", { method: "POST", json: { paused: next } });
      setPaused(next);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      onClick={toggle}
      disabled={busy}
      data-testid="pause-toggle"
      className={cx(
        "rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition",
        paused ? "bg-amber-100 text-amber-900 ring-amber-300" : "bg-emerald-50 text-emerald-800 ring-emerald-200 hover:bg-emerald-100",
      )}
    >
      {paused ? "⏸️ הודעות אוטומטיות מושהות – לחצו להפעלה" : "▶️ הודעות אוטומטיות פעילות – לחצו להשהיה"}
    </button>
  );
}

export function LogoutButton() {
  return (
    <button
      className="text-sm text-stone-500 hover:text-stone-800"
      onClick={async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        window.location.href = "/login";
      }}
    >
      יציאה
    </button>
  );
}
