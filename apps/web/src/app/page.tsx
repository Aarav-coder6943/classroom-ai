"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Personality, RoomMode } from "@classroom/shared";
import { api, type Health } from "@/lib/api";
import { devAuthBypass, supabaseEnabled } from "@/lib/supabase";
import { useSessionStore } from "@/stores/sessionStore";
import ThemeToggle from "@/components/ThemeToggle";
import AuthMenu from "@/components/AuthMenu";

const MODES: { id: RoomMode; name: string; blurb: string }[] = [
  {
    id: "study",
    name: "Study Mode",
    blurb:
      "Learn with the teacher: ask questions out loud, watch the whiteboard, interrupt any time. She remembers what you found hard last week.",
  },
  {
    id: "exam",
    name: "Examination Mode",
    blurb:
      "A timed, invigilated paper. The teacher does not teach here — she keeps time, logs events and marks your answers afterwards.",
  },
];

const PERSONALITIES: { id: Personality; name: string; blurb: string }[] = [
  { id: "friendly_tutor", name: "Friendly tutor", blurb: "Warm, patient, encouraging — learns alongside you." },
  { id: "schoolteacher", name: "Schoolteacher", blurb: "Structured lessons, checks understanding, keeps pace." },
  { id: "strict_professor", name: "Strict professor", blurb: "Direct, rigorous, expects precise answers." },
  { id: "invigilator", name: "Invigilator", blurb: "Quiet during the paper; speaks only to keep order and time." },
];

export default function HomePage() {
  const router = useRouter();
  const { mode, personality, subjectCode, subjects, enrolled, setMode, setPersonality, setSubject, setSubjects } =
    useSessionStore();
  const [health, setHealth] = useState<Health | null>(null);
  const [backendDown, setBackendDown] = useState(false);

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => setBackendDown(true));
    api
      .subjects()
      .then((res) => setSubjects(res.subjects, res.enrolled))
      .catch(() => setSubjects([], []));
  }, [setSubjects]);

  const ready = Boolean(health) && !backendDown;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-5 py-8 sm:px-8">
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="label" style={{ marginBottom: "0.4rem" }}>
            Cambridge IGCSE · 0606 · 0620 · 0625
          </p>
          <h1 className="display text-4xl leading-tight sm:text-5xl">Classroom AI</h1>
          <p className="mt-3 max-w-xl text-[0.98rem] leading-relaxed" style={{ color: "var(--text-soft)" }}>
            A persistent 3D teacher who talks, listens, writes on the board and remembers your progress —
            available whenever you are.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link href="/progress" className="btn" style={{ padding: "0.35rem 0.85rem", fontSize: "0.8rem" }}>
            Your record
          </Link>
          <AuthMenu />
          <ThemeToggle />
        </div>
      </header>

      {/* connection status — honest about what is and is not configured */}
      <div className="mt-6 flex flex-wrap items-center gap-2" role="status">
        <span className="chip">
          Backend:{" "}
          <strong style={{ color: backendDown ? "var(--bad)" : ready ? "var(--good)" : "var(--warn)" }}>
            {backendDown ? "unreachable" : ready ? "connected" : "checking…"}
          </strong>
        </span>
        <span className="chip">
          AI provider:{" "}
          <strong style={{ color: health?.provider.configured ? "var(--good)" : "var(--warn)" }}>
            {health ? (health.provider.configured ? "configured" : "not configured") : "…"}
          </strong>
        </span>
        <span className="chip">
          Auth:{" "}
          <strong style={{ color: supabaseEnabled ? "var(--good)" : devAuthBypass ? "var(--warn)" : "var(--bad)" }}>
            {supabaseEnabled ? "supabase" : devAuthBypass ? "dev bypass" : "none"}
          </strong>
        </span>
      </div>

      {backendDown && (
        <p className="mt-3 text-sm" style={{ color: "var(--bad)" }}>
          The classroom server is not running. Start it with{" "}
          <code className="mono">uv run --directory services/teacher-agent uvicorn teacher_agent.main:app --reload</code>.
        </p>
      )}
      {health && !health.provider.configured && (
        <p className="mt-3 text-sm" style={{ color: "var(--warn)" }}>
          No Gemini key is set, so the teacher will say she cannot think rather than pretending. Set{" "}
          <code className="mono">GEMINI_API_KEY</code> in <code className="mono">.env</code> to enable real lessons.
        </p>
      )}

      {/* ---------------------------------------------------------------- */}
      {/* mode */}
      {/* ---------------------------------------------------------------- */}
      <section className="mt-10" aria-labelledby="mode-heading">
        <h2 id="mode-heading" className="display text-xl">
          Choose the room
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {MODES.map((m) => {
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                className="panel cursor-pointer p-5 text-left transition-colors"
                style={{
                  borderColor: active ? "var(--accent)" : undefined,
                  background: active ? "var(--accent-soft)" : undefined,
                }}
                aria-pressed={active}
                onClick={() => setMode(m.id)}
              >
                <span className="flex items-center justify-between gap-3">
                  <strong className="text-[1.02rem]">{m.name}</strong>
                  {active && (
                    <span className="chip chip-accent" aria-hidden>
                      selected
                    </span>
                  )}
                </span>
                <span className="mt-2 block text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
                  {m.blurb}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* personality (study mode only — exams always use the invigilator) */}
      {/* ---------------------------------------------------------------- */}
      <section className="mt-10" aria-labelledby="persona-heading">
        <h2 id="persona-heading" className="display text-xl">
          Who is teaching?
        </h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {PERSONALITIES.map((p) => {
            const active = personality === p.id;
            const locked = mode === "exam" && p.id !== "invigilator";
            return (
              <button
                key={p.id}
                type="button"
                className="panel cursor-pointer p-4 text-left disabled:cursor-not-allowed disabled:opacity-45"
                style={{
                  borderColor: active ? "var(--accent)" : undefined,
                  background: active ? "var(--accent-soft)" : undefined,
                }}
                aria-pressed={active}
                disabled={locked}
                onClick={() => setPersonality(p.id)}
              >
                <strong className="text-sm">{p.name}</strong>
                <span className="mt-1.5 block text-[0.8rem] leading-relaxed" style={{ color: "var(--text-mute)" }}>
                  {p.blurb}
                </span>
              </button>
            );
          })}
        </div>
        {mode === "exam" && (
          <p className="mt-3 text-sm" style={{ color: "var(--text-mute)" }}>
            Examination Mode always runs the invigilator personality — the teacher never teaches during a paper.
          </p>
        )}
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* subject */}
      {/* ---------------------------------------------------------------- */}
      <section className="mt-10" aria-labelledby="subject-heading">
        <h2 id="subject-heading" className="display text-xl">
          Subject
        </h2>
        <div className="mt-4 flex flex-wrap gap-3">
          {subjects.map((s) => {
            const active = subjectCode === s.code;
            return (
              <button
                key={s.code}
                type="button"
                className="panel cursor-pointer px-5 py-3 text-left"
                style={{ borderColor: active ? "var(--accent)" : undefined }}
                aria-pressed={active}
                onClick={() => setSubject(active ? null : s.code)}
              >
                <span className="mono text-xs" style={{ color: "var(--accent)" }}>
                  {s.code}
                </span>
                <span className="mt-0.5 block text-sm font-semibold">{s.title}</span>
                <span className="mt-0.5 block text-[0.75rem]" style={{ color: "var(--text-mute)" }}>
                  {enrolled.includes(s.code) ? "enrolled" : "available"}
                </span>
              </button>
            );
          })}
          {subjects.length === 0 && (
            <p className="text-sm" style={{ color: "var(--text-mute)" }}>
              Subjects unavailable — the backend is not responding.
            </p>
          )}
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* enter */}
      {/* ---------------------------------------------------------------- */}
      <footer className="mt-12 flex items-center gap-4 border-t pt-6" style={{ borderColor: "var(--line)" }}>
        <Link
          href={mode === "exam" ? "/exam" : "/classroom"}
          className="btn btn-primary"
          style={{ padding: "0.7rem 1.6rem" }}
        >
          {mode === "exam" ? "Set up examination →" : "Enter classroom →"}
        </Link>
        <p className="text-xs" style={{ color: "var(--text-mute)" }}>
          Voice input uses your browser's speech recognition. Webcam monitoring in exams is opt-in.
        </p>
      </footer>
    </main>
  );
}
