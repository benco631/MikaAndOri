"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Input, api } from "@/components/ui";
import { photoUrl, splitHero, type Photo } from "@/lib/photos-shared";

type State = { photos: Photo[]; heroPhotoId: string };

/**
 * The couple's photographs on the guest website: upload, replace, reorder, choose the hero photo,
 * set its focus point and write alt texts. Web versions (AVIF/WebP, no metadata) are made on upload.
 */
export default function PhotosPage() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const uploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<State>("/api/photos").then(setState, (e: Error) => setError(e.message));
  }, []);

  async function run(label: string, fn: () => Promise<State>, done?: string) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      setState(await fn());
      if (done) setNotice(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const send = (file: File, replace?: string) => {
    const body = new FormData();
    body.append("file", file);
    if (replace) body.append("replace", replace);
    return api<State>("/api/photos", { method: "POST", body });
  };

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files);
    await run(
      "upload",
      async () => {
        let last: State | null = null;
        for (const [i, f] of list.entries()) {
          setBusy(`מעבדים תמונה ${i + 1} מתוך ${list.length}…`);
          last = await send(f);
          setState(last);
        }
        return last!;
      },
      list.length === 1 ? "התמונה נוספה" : `${list.length} תמונות נוספו`,
    );
    if (uploadRef.current) uploadRef.current.value = "";
  }

  const patch = (json: object, done?: string) => run("save", () => api<State>("/api/photos", { method: "PATCH", json }), done);

  function move(i: number, d: -1 | 1) {
    if (!state) return;
    const ids = state.photos.map((p) => p.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    setState({ ...state, photos: ids.map((id) => state.photos.find((p) => p.id === id)!) });
    patch({ order: ids });
  }

  if (!state) return <div className="text-stone-500">{error || "טוען…"}</div>;
  const { hero } = splitHero(state.photos, state.heroPhotoId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">תמונות באתר</h1>
          <p className="mt-1 text-sm text-stone-500">
            התמונה הראשית מופיעה בראש האתר, והשאר בגלריה &quot;רגעים שלנו&quot; לפי הסדר כאן. התמונות המקוריות נשמרות כמו שהן; לאתר נוצרות גרסאות קלות (AVIF/WebP) ללא מידע
            מוסתר כמו מיקום GPS.
          </p>
        </div>
        <a href="/rsvp/preview" target="_blank" rel="noreferrer" className="text-sm text-brand-700 underline">
          תצוגה מקדימה של האתר
        </a>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
            הוספת תמונות
            <input
              ref={uploadRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              multiple
              className="sr-only"
              onChange={(e) => upload(e.target.files)}
              disabled={!!busy}
              data-testid="photos-upload"
            />
          </label>
          <span className="text-sm text-stone-500" data-testid="photos-count">
            {state.photos.length} תמונות · JPG, PNG, WebP או AVIF עד 25MB
          </span>
          {busy && <span className="text-sm text-stone-600" role="status">{busy.startsWith("מעבדים") ? busy : "שומרים…"}</span>}
        </div>
        <div className="mt-3 space-y-2">
          {error && <Alert kind="error">{error}</Alert>}
          {notice && <Alert kind="success">{notice}</Alert>}
        </div>
      </Card>

      {state.photos.length === 0 && <Alert kind="info">עדיין אין תמונות. בלי תמונות, ראש האתר מוצג עם עיטורים בוטניים בלבד.</Alert>}

      <ol className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="photos-list">
        {state.photos.map((p, i) => {
          const isHero = hero?.id === p.id;
          return (
            <li key={p.id} className={`rounded-2xl border bg-white p-3 ${isHero ? "border-brand-500 ring-2 ring-brand-200" : "border-stone-200"}`} data-testid={`photo-card-${i}`} data-photo-id={p.id}>
              <div
                className="relative cursor-crosshair overflow-hidden rounded-xl bg-stone-100"
                style={{ aspectRatio: `${p.width} / ${p.height}` }}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  const focusX = Math.round(((e.clientX - r.left) / r.width) * 100);
                  const focusY = Math.round(((e.clientY - r.top) / r.height) * 100);
                  setState({ ...state, photos: state.photos.map((x) => (x.id === p.id ? { ...x, focusX, focusY } : x)) });
                  patch({ updates: [{ id: p.id, focusX, focusY }] });
                }}
                title="לחיצה על התמונה מסמנת את מרכז העניין – החלק שלא ייחתך בתמונה הראשית"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrl(p.id, p.widths[Math.min(1, p.widths.length - 1)], "webp")} alt={p.alt} className="h-full w-full object-contain" loading="lazy" />
                <span
                  className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow ring-1 ring-black/30"
                  style={{ left: `${p.focusX}%`, top: `${p.focusY}%` }}
                  aria-hidden
                />
                {isHero && <span className="absolute right-2 top-2 rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white">תמונה ראשית</span>}
              </div>
              <div className="mt-2 text-xs text-stone-500">
                <bdi dir="ltr">{`${p.width}×${p.height}`}</bdi>{" "}
                · {i + 1} מתוך {state.photos.length}
              </div>
              <label className="mt-2 block text-sm">
                <span className="text-stone-600">תיאור התמונה (לנגישות)</span>
                <Input
                  defaultValue={p.alt}
                  maxLength={200}
                  onBlur={(e) => e.target.value.trim() !== p.alt && patch({ updates: [{ id: p.id, alt: e.target.value }] }, "התיאור נשמר")}
                  data-testid={`photo-alt-${i}`}
                />
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" onClick={() => patch({ heroPhotoId: p.id }, "התמונה הראשית עודכנה")} disabled={isHero || !!busy} data-testid={`photo-hero-${i}`}>
                  {isHero ? "ראשית" : "קביעה כראשית"}
                </Button>
                <Button type="button" onClick={() => move(i, -1)} disabled={i === 0 || !!busy} aria-label="הזזה קדימה" data-testid={`photo-up-${i}`}>
                  →
                </Button>
                <Button type="button" onClick={() => move(i, 1)} disabled={i === state.photos.length - 1 || !!busy} aria-label="הזזה אחורה" data-testid={`photo-down-${i}`}>
                  ←
                </Button>
                <label className="inline-flex cursor-pointer items-center rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm hover:bg-stone-50">
                  החלפה
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/avif"
                    className="sr-only"
                    disabled={!!busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) run("replace", () => send(f, p.id), "התמונה הוחלפה");
                      e.target.value = "";
                    }}
                    data-testid={`photo-replace-${i}`}
                  />
                </label>
                <Button
                  type="button"
                  variant="danger"
                  disabled={!!busy}
                  onClick={() => confirm("למחוק את התמונה מהאתר?") && run("delete", () => api<State>(`/api/photos/${p.id}`, { method: "DELETE" }), "התמונה נמחקה")}
                  data-testid={`photo-delete-${i}`}
                >
                  מחיקה
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
