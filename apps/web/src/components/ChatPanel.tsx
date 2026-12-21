"use client";

import { useEffect, useRef, useState } from "react";
import { useConversationStore } from "@/stores/conversationStore";
import { useSessionStore } from "@/stores/sessionStore";

export type ChatActions = {
  sendText: (text: string) => void;
  interrupt: () => void;
  toggleMic: () => void;
  micActive: boolean;
  micSupported: boolean;
  speaking: boolean;
  statusLabel: string;
};

function StatusLine({ label, active }: { label: string; active: boolean }) {
  if (!label) return null;
  return (
    <p
      className="flex items-center gap-2 text-xs"
      style={{ color: active ? "var(--accent)" : "var(--text-mute)" }}
      aria-live="polite"
    >
      <span
        aria-hidden
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: active ? "var(--accent)" : "var(--line-strong)",
          display: "inline-block",
        }}
      />
      {label}
    </p>
  );
}

/**
 * Conversation transcript: streams assistant deltas as they arrive, shows
 * live speech interim text, and offers mic + interrupt controls.
 */
export default function ChatPanel({ actions }: { actions: ChatActions }) {
  const messages = useConversationStore((s) => s.messages);
  const streamingText = useConversationStore((s) => s.streamingText);
  const interim = useConversationStore((s) => s.interim);
  const lastError = useConversationStore((s) => s.lastError);
  const clearError = useConversationStore((s) => s.clearError);
  const providerConfigured = useSessionStore((s) => s.providerConfigured);
  const teacherName = useSessionStore((s) => s.sessionInfo?.teacher_name ?? "your teacher");

  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, streamingText, interim]);

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    actions.sendText(text);
    setDraft("");
  };

  return (
    <section className="panel flex h-full min-h-0 flex-col overflow-hidden" aria-label="Conversation">
      <header
        className="flex items-center justify-between gap-3 border-b px-4 py-2.5"
        style={{ borderColor: "var(--line)" }}
      >
        <h2 className="text-sm font-semibold tracking-wide" style={{ color: "var(--text-soft)" }}>
          LESSON WITH {teacherName.toUpperCase()}
        </h2>
        <span className="chip" aria-hidden>
          {providerConfigured ? "live" : "no AI key"}
        </span>
      </header>

      <div ref={listRef} className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 && !streamingText && (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-sm" style={{ color: "var(--text-mute)" }}>
              Say hello to {teacherName} — press the mic or type below.
            </p>
            <p className="text-xs" style={{ color: "var(--text-mute)" }}>
              You can interrupt her at any time; she stops talking immediately.
            </p>
          </div>
        )}

        {messages.map((m) => (
          <article key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[0.92rem] leading-relaxed"
              style={
                m.role === "user"
                  ? { background: "var(--surface-2)", border: "1px solid var(--line)" }
                  : { background: "var(--accent-soft)", border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)" }
              }
            >
              {m.text}
            </div>
          </article>
        ))}

        {streamingText && (
          <article className="flex justify-start">
            <div
              className="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[0.92rem] leading-relaxed"
              style={{
                background: "var(--accent-soft)",
                border: "1px solid color-mix(in srgb, var(--accent) 35%, transparent)",
              }}
            >
              {streamingText}
              <span aria-hidden style={{ opacity: 0.6 }}>
                ▍
              </span>
            </div>
          </article>
        )}

        {interim && (
          <article className="flex justify-end">
            <div
              className="max-w-[85%] rounded-2xl px-3.5 py-2 text-sm italic"
              style={{ border: "1px dashed var(--line-strong)", color: "var(--text-mute)" }}
            >
              {interim}
            </div>
          </article>
        )}
      </div>

      {lastError && (
        <div
          className="flex items-center justify-between gap-3 px-4 py-2 text-xs"
          style={{ background: "color-mix(in srgb, var(--bad) 14%, transparent)", color: "var(--bad)" }}
          role="alert"
        >
          <span>
            <strong>{lastError.code}:</strong> {lastError.message}
          </span>
          <button type="button" className="btn" style={{ padding: "0.15rem 0.55rem", fontSize: "0.72rem" }} onClick={clearError}>
            Dismiss
          </button>
        </div>
      )}

      <footer className="border-t p-3" style={{ borderColor: "var(--line)" }}>
        <div className="mb-2 flex items-center justify-between gap-3">
          <StatusLine label={actions.statusLabel} active={actions.micActive || actions.speaking} />
          <div className="flex items-center gap-2">
            {actions.speaking && (
              <button type="button" className="btn btn-danger" style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }} onClick={actions.interrupt}>
                Stop
              </button>
            )}
            <button
              type="button"
              className={`btn ${actions.micActive ? "btn-primary listening" : ""}`}
              style={{ padding: "0.3rem 0.75rem", fontSize: "0.78rem" }}
              onClick={actions.toggleMic}
              aria-pressed={actions.micActive}
              title={actions.micSupported ? "Talk to the teacher" : "Speech recognition unavailable in this browser"}
            >
              {actions.micActive ? "● Listening" : "Mic"}
            </button>
          </div>
        </div>
        <form onSubmit={submit} className="flex gap-2">
          <input
            className="field"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={actions.micSupported ? "Type instead of speaking…" : "Type your message…"}
            aria-label="Message to the teacher"
            maxLength={8000}
          />
          <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>
            Send
          </button>
        </form>
      </footer>
    </section>
  );
}
