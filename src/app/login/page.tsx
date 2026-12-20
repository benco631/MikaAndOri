"use client";

import { useState } from "react";
import { Gem } from "lucide-react";
import { Alert, Button, Input } from "@/components/ui";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
    setBusy(false);
    if (res.ok) window.location.href = "/";
    else setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "שגיאה");
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-stone-100 p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5 rounded-2xl bg-white p-8 shadow-lg">
        <div className="text-center">
          <Gem size={36} strokeWidth={1.5} absoluteStrokeWidth className="mx-auto text-brand-600" aria-hidden focusable={false} />
          <h1 className="mt-2 text-2xl font-bold">Wedding RSVP</h1>
          <p className="text-sm text-stone-500">כניסת מנהל/ת</p>
        </div>
        <label className="block space-y-1">
          <span className="text-sm font-medium">סיסמה</span>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="current-password" required />
        </label>
        {error && <Alert kind="error">{error}</Alert>}
        <Button variant="primary" className="w-full" disabled={busy || !password}>
          {busy ? "מתחבר…" : "כניסה"}
        </Button>
      </form>
    </main>
  );
}
