"use client";

import { useEffect, useRef } from "react";
import type { Message } from "@/generated/prisma/browser";
import { cx } from "./ui";
import { MSG_STATUS, SKIP_REASON, formatTime } from "./labels";

type Btn = { id: string; title: string };

function buttonsOf(m: Message): { buttons: Btn[]; template: boolean } {
  const p = (m.payload ?? {}) as { type?: string; buttons?: Btn[]; buttonPayloads?: string[]; renderedButtons?: string[] };
  if (p.type === "buttons" && p.buttons) return { buttons: p.buttons, template: false };
  if (p.type === "template" && p.buttonPayloads)
    return { buttons: p.buttonPayloads.map((id, i) => ({ id, title: p.renderedButtons?.[i] ?? id })), template: true };
  return { buttons: [], template: false };
}

const SOURCE_LABEL: Record<string, string> = { AUTO: "בוט", REMINDER: "תזכורת", INVITATION: "הזמנה", ADMIN: "מנהל/ת" };

export function ChatView({
  messages,
  perspective,
  onButton,
  onFailMessage,
  imageUrl,
}: {
  messages: Message[];
  /** "business": admin view (our messages are "own"); "guest": simulator phone view. */
  perspective: "business" | "guest";
  onButton?: (b: Btn, template: boolean) => void;
  onFailMessage?: (m: Message) => void;
  imageUrl?: string;
}) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  return (
    <div className="wa-bg h-full space-y-2 overflow-y-auto p-3" data-testid="chat">
      {messages.length === 0 && <div className="py-10 text-center text-sm text-stone-500">אין הודעות עדיין</div>}
      {messages.map((m) => {
        const outbound = m.direction === "OUTBOUND";
        const own = perspective === "business" ? outbound : !outbound;
        const { buttons, template } = outbound ? buttonsOf(m) : { buttons: [], template: false };
        const meta = (m.payload ?? {}) as { nlu?: string; intent?: string; skipped?: string; renderedLinks?: { title: string; url: string }[]; headerImageUrl?: string };
        const links = outbound && m.kind === "template" ? (meta.renderedLinks ?? []) : [];
        const isTemplateWithImage = outbound && m.kind === "template" && imageUrl && (m.source === "INVITATION" || !!meta.headerImageUrl);
        return (
          <div key={m.id} className={cx("flex", own ? "justify-end" : "justify-start")}>
            <div
              className={cx(
                "max-w-[85%] rounded-xl px-3 py-2 text-sm shadow-sm",
                own ? "bg-[#d9fdd3]" : "bg-white",
                m.status === "SKIPPED" && "opacity-60",
                m.status === "FAILED" && "ring-2 ring-red-300",
              )}
              data-testid={outbound ? "msg-out" : "msg-in"}
            >
              {outbound && perspective === "business" && (
                <div className="mb-0.5 text-[11px] font-medium text-stone-500">
                  {SOURCE_LABEL[m.source] ?? m.source}
                  {m.kind === "template" && " · תבנית"}
                </div>
              )}
              {isTemplateWithImage && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="הזמנה" className="mb-2 max-h-56 w-full rounded-lg object-cover" />
              )}
              <div className="whitespace-pre-wrap break-words">{m.body}</div>
              {links.length > 0 && (
                <div className="mt-2 flex flex-col gap-1 border-t border-black/5 pt-2">
                  {links.map((l) => (
                    <a
                      key={l.url}
                      href={new URL(l.url).pathname}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-md bg-white/70 py-1.5 text-center text-sm font-medium text-sky-700 hover:bg-white"
                      data-testid="chat-link"
                    >
                      ↗ {l.title}
                    </a>
                  ))}
                </div>
              )}
              {buttons.length > 0 && (
                <div className="mt-2 flex flex-col gap-1 border-t border-black/5 pt-2">
                  {buttons.map((b) => (
                    <button
                      key={b.id}
                      disabled={!onButton}
                      onClick={() => onButton?.(b, template)}
                      className="rounded-md bg-white/70 py-1.5 text-center text-sm font-medium text-sky-700 hover:bg-white disabled:cursor-default"
                    >
                      {b.title}
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-1 flex items-center justify-end gap-2 text-[11px] text-stone-500">
                {!outbound && meta.intent && perspective === "business" && (
                  <span title="פענוח ההודעה">
                    {meta.intent}
                    {meta.nlu && meta.nlu !== "button" ? ` · ${meta.nlu}` : ""}
                  </span>
                )}
                {!outbound && meta.skipped && <span>לא טופל אוטומטית</span>}
                <span>{formatTime(m.createdAt)}</span>
                {outbound && <span className={m.status === "READ" ? "text-sky-600" : ""}>{MSG_STATUS[m.status]}</span>}
              </div>
              {m.status === "SKIPPED" && <div className="mt-1 text-[11px] text-red-700">{SKIP_REASON[m.error ?? ""] ?? `לא נשלח (${m.error})`}</div>}
              {m.status === "FAILED" && <div className="mt-1 text-[11px] text-red-700">השליחה נכשלה{m.error ? `: ${m.error}` : ""}</div>}
              {onFailMessage && outbound && m.waMessageId && m.status !== "FAILED" && (
                <button onClick={() => onFailMessage(m)} className="mt-1 text-[11px] text-red-600 underline">
                  סימולציית כשל מסירה
                </button>
              )}
            </div>
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}
