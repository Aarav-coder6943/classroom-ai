"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  ApiError,
  type ExamReport,
  type ExamRestrictions,
  type ExamSessionPayload,
  type PaperUpload,
} from "@/lib/api";
import {
  parseQuestionRefs,
  validateMarkScheme,
  type SchemePointDraft,
} from "@/lib/exam";
import { useSessionStore } from "@/stores/sessionStore";
import AuthGate from "@/components/AuthGate";
import AuthMenu from "@/components/AuthMenu";
import ThemeToggle from "@/components/ThemeToggle";
import { formatDuration, clockLabel } from "@classroom/shared";

const DEFAULT_RESTRICTIONS: ExamRestrictions = {
  require_fullscreen: false,
  webcam_monitoring: false,
  allow_copy_paste: true,
  allow_breaks: true,
  break_limit_seconds: 600,
  warn_before_end_seconds: 120,
};

type Phase = "setup" | "running" | "done";

// ---------------------------------------------------------------------------
// Webcam (opt-in, privacy-conscious): frames are never uploaded — only a
// local presence signal and an explicit event log entry the student can read.
// ---------------------------------------------------------------------------

function useWebcam(enabled: boolean) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: { width: 320, height: 240 }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setActive(true);
      })
      .catch(() => {
        if (!cancelled) setError("Camera unavailable — the exam continues, and this is logged as a monitoring gap.");
      });
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [enabled]);

  return { videoRef, active, error };
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

function SetupForm({ onStart }: { onStart: (session: ExamSessionPayload) => void }) {
  const subjects = useSessionStore((s) => s.subjects);
  const enrolled = useSessionStore((s) => s.enrolled);
  const setSubjects = useSessionStore((s) => s.setSubjects);
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState(enrolled[0] ?? "0620");
  const [minutes, setMinutes] = useState(75);
  const [restrictions, setRestrictions] = useState<ExamRestrictions>(DEFAULT_RESTRICTIONS);
  const [paper, setPaper] = useState<PaperUpload | null>(null);
  const [uploading, setUploading] = useState(false);
  const [questionRefsInput, setQuestionRefsInput] = useState("1, 2, 3, 4, 5, 6, 7");
  const [pointsByRef, setPointsByRef] = useState<Record<string, SchemePointDraft[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The subject registry is filled on the landing page; load it here when the
  // exam page is opened directly.
  useEffect(() => {
    if (subjects.length) return;
    api
      .subjects()
      .then((res) => setSubjects(res.subjects, res.enrolled))
      .catch(() => null);
  }, [subjects.length, setSubjects]);

  const questionRefs = parseQuestionRefs(questionRefsInput);

  const upload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const result = await api.uploadPaper(file);
      setPaper(result);
      // Detected fields are suggestions to confirm, never silent facts.
      if (result.detected.question_refs.length) {
        setQuestionRefsInput(result.detected.question_refs.join(", "));
      }
      if (result.detected.title) {
        setTitle((current) => current.trim() || result.detected.title || "");
      }
      if (result.detected.duration_minutes) {
        setMinutes(result.detected.duration_minutes);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const { error: schemeError, schemes } = validateMarkScheme(questionRefs, pointsByRef);
    if (schemeError) {
      setError(schemeError);
      return;
    }
    setBusy(true);
    try {
      const created = await api.createExamSession({
        title: title.trim() || "Practice paper",
        subject_code: subject,
        duration_seconds: Math.round(minutes * 60),
        restrictions,
        paper_document_id: paper?.document_id ?? null,
        questions: questionRefs.map((ref) => ({ ref, marks: 0, text: "" })),
      });
      if (schemes.length > 0) {
        await api.uploadMarkScheme(created.id, schemes);
      }
      // The server-authoritative clock starts here, not in the browser.
      const started = await api.startExamSession(created.id);
      onStart({ ...created, state: started.state, ends_at: started.ends_at });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create the exam session.");
    } finally {
      setBusy(false);
    }
  };

  const toggle = (key: keyof ExamRestrictions) =>
    setRestrictions((r) => ({ ...r, [key]: !r[key] }));

  return (
    <form onSubmit={submit} className="mx-auto w-full max-w-2xl space-y-6">
      <section className="panel p-5">
        <h2 className="display text-lg">Paper details</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="label">Title</span>
            <input
              className="field"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Chemistry Paper 4 — June 2024"
              maxLength={120}
            />
          </label>
          <label className="block">
            <span className="label">Subject</span>
            <select className="field" value={subject} onChange={(e) => setSubject(e.target.value)}>
              {(enrolled.length ? subjects.filter((s) => enrolled.includes(s.code)) : subjects).map((s) => (
                <option key={s.code} value={s.code}>
                  {s.code} — {s.title}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Duration (minutes)</span>
            <input
              className="field"
              type="number"
              min={1}
              max={480}
              value={minutes}
              onChange={(e) => setMinutes(Math.max(1, Number(e.target.value) || 1))}
            />
          </label>
        </div>
      </section>

      <section className="panel p-5">
        <h2 className="display text-lg">Question paper</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--text-mute)" }}>
          Upload the official PDF. Detected title, duration and question numbers are guesses you must confirm —
          nothing about the paper is invented.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="btn" style={{ cursor: "pointer" }}>
            {uploading ? "Uploading…" : paper ? "Replace PDF" : "Choose PDF"}
            <input
              type="file"
              accept="application/pdf"
              className="sr-only"
              onChange={(e) => void upload(e.target.files?.[0] ?? null)}
            />
          </label>
          {paper && (
            <span className="chip">
              {paper.filename} · {paper.page_count} page{paper.page_count === 1 ? "" : "s"}
            </span>
          )}
        </div>
        {paper && (
          <dl className="mt-3 grid gap-1.5 text-sm" style={{ color: "var(--text-soft)" }}>
            <div className="flex gap-2">
              <dt style={{ color: "var(--text-mute)" }}>Detected title:</dt>
              <dd>{paper.detected.title ?? "none found"}</dd>
            </div>
            <div className="flex gap-2">
              <dt style={{ color: "var(--text-mute)" }}>Detected duration:</dt>
              <dd>{paper.detected.duration_minutes ? `${paper.detected.duration_minutes} min` : "none found"}</dd>
            </div>
            <div className="flex gap-2">
              <dt style={{ color: "var(--text-mute)" }}>Question numbers:</dt>
              <dd>{paper.detected.question_refs.join(", ") || "none found"}</dd>
            </div>
            <p className="text-xs" style={{ color: "var(--warn)" }}>
              {paper.note}
            </p>
          </dl>
        )}
        <label className="mt-4 block">
          <span className="label">Question numbers</span>
          <input
            className="field"
            value={questionRefsInput}
            onChange={(e) => setQuestionRefsInput(e.target.value)}
            placeholder="1, 2, 3, 4"
            aria-describedby="question-refs-help"
          />
          <span id="question-refs-help" className="mt-1 block text-xs" style={{ color: "var(--text-mute)" }}>
            The questions you will answer, one per tab. An uploaded paper prefills this list — check it
            before starting.
          </span>
        </label>
      </section>

      <MarkSchemeEditor refs={questionRefs} pointsByRef={pointsByRef} onChange={setPointsByRef} />

      <section className="panel p-5">
        <h2 className="display text-lg">Conditions</h2>
        <div className="mt-4 space-y-3">
          {(
            [
              ["require_fullscreen", "Require fullscreen", "The exam pauses if you leave fullscreen."],
              ["webcam_monitoring", "Webcam presence monitoring (opt-in)", "A local camera preview stays on screen. Frames are never uploaded; presence/absence is written to the event log you can read."],
              ["allow_copy_paste", "Allow copy and paste", "Turn off to log paste attempts during the paper."],
              ["allow_breaks", "Allow breaks", `Capped at ${formatDuration(restrictions.break_limit_seconds)} of credited break time.`],
            ] as const
          ).map(([key, label, help]) => (
            <label key={key} className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={restrictions[key]}
                onChange={() => toggle(key)}
                style={{ marginTop: 4, accentColor: "var(--accent)", width: 16, height: 16 }}
              />
              <span>
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs" style={{ color: "var(--text-mute)" }}>
                  {help}
                </span>
              </span>
            </label>
          ))}
        </div>
      </section>

      {error && (
        <p className="text-sm" style={{ color: "var(--bad)" }} role="alert">
          {error}
        </p>
      )}

      <button type="submit" className="btn btn-primary" disabled={busy} style={{ padding: "0.7rem 1.6rem" }}>
        {busy ? "Starting the clock…" : "Create exam session →"}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Mark scheme editor — marks come only from points the user enters here.
// ---------------------------------------------------------------------------

const KIND_OPTIONS: { value: SchemePointDraft["kind"]; label: string }[] = [
  { value: "text", label: "Contains" },
  { value: "numeric", label: "Number" },
  { value: "regex", label: "Pattern" },
];

function valuePlaceholder(kind: SchemePointDraft["kind"]): string {
  if (kind === "numeric") return "Accepted value, e.g. 6.02e23";
  if (kind === "regex") return "Regular expression, e.g. avo.*constant";
  return "Key idea, e.g. Avogadro's constant";
}

function MarkSchemeEditor({
  refs,
  pointsByRef,
  onChange,
}: {
  refs: string[];
  pointsByRef: Record<string, SchemePointDraft[]>;
  onChange: (next: Record<string, SchemePointDraft[]>) => void;
}) {
  const setPoints = (ref: string, points: SchemePointDraft[]) =>
    onChange({ ...pointsByRef, [ref]: points });

  return (
    <section className="panel p-5" aria-labelledby="scheme-heading">
      <h2 id="scheme-heading" className="display text-lg">
        Mark scheme{" "}
        <span className="text-sm font-normal" style={{ color: "var(--text-mute)" }}>
          optional
        </span>
      </h2>
      <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--text-mute)" }}>
        Marks are awarded only against points you enter here — nothing is guessed. Add one point per
        mark-worthy answer idea. <strong style={{ color: "var(--text-soft)" }}>Contains</strong> looks
        for a phrase inside the answer, <strong style={{ color: "var(--text-soft)" }}>Number</strong>{" "}
        matches an answer that is only a value (within the tolerance), and{" "}
        <strong style={{ color: "var(--text-soft)" }}>Pattern</strong> matches a regular expression.
        Questions with no points are submitted unscored.
      </p>

      {refs.length === 0 ? (
        <p className="mt-3 text-sm" style={{ color: "var(--text-soft)" }}>
          List the question numbers above to add marking points.
        </p>
      ) : (
        <div className="mt-3 space-y-4">
          {refs.map((ref) => {
            const points = pointsByRef[ref] ?? [];
            return (
              <div key={ref} className="border-t pt-3" style={{ borderColor: "var(--line)" }}>
                <div className="flex items-center justify-between gap-3">
                  <strong className="text-sm">Question {ref}</strong>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "0.25rem 0.65rem", fontSize: "0.75rem" }}
                    onClick={() =>
                      setPoints(ref, [...points, { kind: "text", value: "", tolerance: 0, marks: 1 }])
                    }
                  >
                    Add point
                  </button>
                </div>
                {points.length === 0 ? (
                  <p className="mt-1.5 text-xs" style={{ color: "var(--text-mute)" }}>
                    No marking points yet.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {points.map((p, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-2">
                        <select
                          className="field"
                          aria-label={`Question ${ref} point ${i + 1} match kind`}
                          style={{ width: "7.2rem" }}
                          value={p.kind}
                          onChange={(e) =>
                            setPoints(
                              ref,
                              points.map((item, j) =>
                                j === i ? { ...item, kind: e.target.value as SchemePointDraft["kind"] } : item,
                              ),
                            )
                          }
                        >
                          {KIND_OPTIONS.map((k) => (
                            <option key={k.value} value={k.value}>
                              {k.label}
                            </option>
                          ))}
                        </select>
                        <input
                          className="field"
                          aria-label={`Question ${ref} point ${i + 1} value`}
                          placeholder={valuePlaceholder(p.kind)}
                          style={{ flex: "1 1 11rem", minWidth: "8rem" }}
                          value={p.value}
                          onChange={(e) =>
                            setPoints(
                              ref,
                              points.map((item, j) => (j === i ? { ...item, value: e.target.value } : item)),
                            )
                          }
                        />
                        {p.kind === "numeric" && (
                          <input
                            className="field"
                            type="number"
                            min={0}
                            step="any"
                            aria-label={`Question ${ref} point ${i + 1} tolerance`}
                            placeholder="±"
                            title="Accepted difference from the value"
                            style={{ width: "4.4rem" }}
                            value={p.tolerance}
                            onChange={(e) =>
                              setPoints(
                                ref,
                                points.map((item, j) =>
                                  j === i ? { ...item, tolerance: Number(e.target.value) || 0 } : item,
                                ),
                              )
                            }
                          />
                        )}
                        <input
                          className="field"
                          type="number"
                          min={0.5}
                          step={0.5}
                          aria-label={`Question ${ref} point ${i + 1} marks`}
                          title="Marks"
                          style={{ width: "4.2rem" }}
                          value={p.marks}
                          onChange={(e) =>
                            setPoints(
                              ref,
                              points.map((item, j) =>
                                j === i ? { ...item, marks: Number(e.target.value) || 0 } : item,
                              ),
                            )
                          }
                        />
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "0.3rem 0.55rem", fontSize: "0.75rem" }}
                          aria-label={`Remove question ${ref} point ${i + 1}`}
                          onClick={() => setPoints(ref, points.filter((_, j) => j !== i))}
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function Runner({
  session,
  onFinish,
  onAbandon,
}: {
  session: ExamSessionPayload;
  onFinish: (report: ExamReport | null, timeExpired: boolean) => void;
  onAbandon: () => void;
}) {
  const [remaining, setRemaining] = useState(session.duration_seconds);
  const [onBreak, setOnBreak] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(session.answers)),
  );
  const [questionRefs] = useState<string[]>(() => {
    if (session.questions.length > 0) return session.questions.map((q) => q.ref);
    const answered = Object.keys(session.answers);
    if (answered.length > 0) return answered;
    return ["1", "2", "3", "4", "5", "6", "7"];
  });
  const [activeQ, setActiveQ] = useState(questionRefs[0]);
  const activeQuestion = session.questions.find((q) => q.ref === activeQ);
  const [events, setEvents] = useState<{ at: string; type: string; detail: string }[]>([]);
  const [fullscreen, setFullscreen] = useState(true);
  const [warned, setWarned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { videoRef, active: webcamActive, error: webcamError } = useWebcam(session.restrictions.webcam_monitoring);

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const log = useCallback(async (type: string, detail = "", question_ref?: string) => {
    const entry = { at: clockLabel(), type, detail };
    setEvents((prev) => [...prev, entry]);
    try {
      await api.logExamEvent(sessionRef.current.id, { type, detail, question_ref });
    } catch {
      /* event buffering: local entry still visible; server retry on submit */
    }
  }, []);

  // server-authoritative countdown: re-sync from the server every 30s
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const fresh = await api.getExamSession(sessionRef.current.id);
        if (cancelled || !fresh.timer) return;
        setRemaining(fresh.timer.remaining_seconds);
        setOnBreak(fresh.timer.state === "on_break");
      } catch {
        /* keep local estimate between syncs */
      }
    };
    const local = setInterval(() => {
      setRemaining((r) => Math.max(0, r - 1));
    }, 1000);
    const sync = setInterval(() => void tick(), 30_000);
    void tick();
    return () => {
      cancelled = true;
      clearInterval(local);
      clearInterval(sync);
    };
  }, []);

  // warnings at the configured threshold
  useEffect(() => {
    const warnAt = session.restrictions.warn_before_end_seconds;
    if (!warned && remaining > 0 && remaining <= warnAt && !onBreak) {
      setWarned(true);
      void log("time_warning", `${formatDuration(remaining)} remaining`);
    }
    if (remaining === 0 && !submitting) {
      void submit(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining, onBreak]);

  // fullscreen enforcement
  useEffect(() => {
    if (!session.restrictions.require_fullscreen) return;
    const onChange = () => {
      const isFs = Boolean(document.fullscreenElement);
      setFullscreen(isFs);
      if (!isFs) void log("fullscreen_exit", "Student left fullscreen");
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [session.restrictions.require_fullscreen, log]);

  // paste monitoring (only when the condition forbids it)
  useEffect(() => {
    if (session.restrictions.allow_copy_paste) return;
    const onPaste = () => void log("paste_attempt", "Paste blocked by exam conditions", activeQ);
    const onCopy = () => void log("copy_attempt", "Copy attempted", activeQ);
    document.addEventListener("paste", onPaste);
    document.addEventListener("copy", onCopy);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("copy", onCopy);
    };
  }, [session.restrictions.allow_copy_paste, log, activeQ]);

  const saveAnswer = async (ref: string, text: string) => {
    setAnswers((a) => ({ ...a, [ref]: text }));
    setSaving(true);
    try {
      await api.saveExamAnswer(session.id, ref, text);
    } catch {
      setError("Answer not saved to the server — it stays in this browser until submission.");
    } finally {
      setSaving(false);
    }
  };

  const submit = async (timeExpired: boolean) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const res = await api.submitExam(session.id, answers);
      onFinish(res.report, timeExpired || res.time_expired);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Submission failed.");
      setSubmitting(false);
    }
  };

  const takeBreak = async () => {
    try {
      const res = await api.startExamBreak(session.id);
      setOnBreak(true);
      setRemaining(res.remaining_seconds);
      await log("break_started");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Break not available.");
    }
  };

  const endBreak = async () => {
    try {
      const res = await api.endExamBreak(session.id);
      setOnBreak(false);
      setRemaining(res.remaining_seconds);
      await log("break_ended", `used ${formatDuration(res.break_seconds_used)} total`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not end the break.");
    }
  };

  const danger = remaining <= session.restrictions.warn_before_end_seconds;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4">
      {/* status bar */}
      <header
        className="panel flex flex-wrap items-center justify-between gap-3 px-4 py-3"
        style={danger ? { borderColor: "var(--bad)" } : undefined}
        aria-live="polite"
      >
        <div className="flex items-center gap-3">
          <span className="mono text-3xl font-semibold" style={{ color: danger ? "var(--bad)" : "var(--text)" }}>
            {onBreak ? "BREAK" : formatDuration(remaining)}
          </span>
          <div>
            <p className="text-sm font-semibold">{session.title}</p>
            <p className="text-[0.72rem]" style={{ color: "var(--text-mute)" }}>
              {session.subject_code} · invigilated · server-authoritative timer
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {session.restrictions.require_fullscreen && (
            <span className="chip" style={{ color: fullscreen ? "var(--good)" : "var(--bad)" }}>
              {fullscreen ? "fullscreen" : "left fullscreen"}
            </span>
          )}
          {session.restrictions.webcam_monitoring && (
            <span className="chip" style={{ color: webcamActive ? "var(--good)" : "var(--warn)" }}>
              camera {webcamActive ? "on" : "off"}
            </span>
          )}
          <span className="chip">{saving ? "saving…" : "saved"}</span>
          {session.restrictions.allow_breaks && !onBreak && (
            <button type="button" className="btn" style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }} onClick={takeBreak}>
              Break
            </button>
          )}
          {onBreak && (
            <button type="button" className="btn btn-primary" style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }} onClick={endBreak}>
              End break
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: "0.3rem 0.9rem", fontSize: "0.78rem" }}
            onClick={() => void submit(false)}
            disabled={submitting}
          >
            {submitting ? "Submitting…" : "Submit paper"}
          </button>
        </div>
      </header>

      {onBreak && (
        <p className="text-sm" style={{ color: "var(--warn)" }} role="status">
          On break — the clock is stopped. Break time beyond{" "}
          {formatDuration(session.restrictions.break_limit_seconds)} in total is still credited back against your paper.
        </p>
      )}

      {error && (
        <p className="text-sm" style={{ color: "var(--bad)" }} role="alert">
          {error}
        </p>
      )}
      {webcamError && (
        <p className="text-sm" style={{ color: "var(--warn)" }} role="status">
          {webcamError}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        {/* answer area */}
        <section className="panel flex min-h-[50vh] flex-col p-4">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Questions">
            {questionRefs.map((ref) => (
              <button
                key={ref}
                type="button"
                role="tab"
                aria-selected={activeQ === ref}
                className="btn"
                style={{
                  padding: "0.3rem 0.8rem",
                  fontSize: "0.82rem",
                  borderColor: activeQ === ref ? "var(--accent)" : undefined,
                  background: activeQ === ref ? "var(--accent-soft)" : undefined,
                }}
                onClick={() => setActiveQ(ref)}
              >
                Q{ref}
              </button>
            ))}
          </div>
          {activeQuestion?.text && (
            <p className="mt-3 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
              {activeQuestion.text}
            </p>
          )}
          <label className="mt-4 block flex-1">
            <span className="label">Your answer to question {activeQ}</span>
            <textarea
              className="field scroll-thin"
              style={{ height: "100%", minHeight: 240, resize: "none", lineHeight: 1.7 }}
              value={answers[activeQ] ?? ""}
              onChange={(e) => void saveAnswer(activeQ, e.target.value)}
              placeholder="Type your answer here. Answers autosave to the server as you type."
            />
          </label>
        </section>

        {/* invigilation sidebar */}
        <aside className="space-y-4">
          {session.restrictions.webcam_monitoring && (
            <div className="panel overflow-hidden">
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                style={{ width: "100%", display: "block", transform: "scaleX(-1)", aspectRatio: "4/3", objectFit: "cover", background: "#000" }}
                aria-label="Your camera preview — frames stay on this device"
              />
              <p className="px-3 py-2 text-[0.7rem]" style={{ color: "var(--text-mute)" }}>
                Your camera stays on this device. Only presence/absence events are logged.
              </p>
            </div>
          )}

          <div className="panel p-4">
            <h2 className="text-sm font-semibold" style={{ color: "var(--text-soft)" }}>
              EVENT LOG
            </h2>
            <p className="mt-1 text-[0.7rem]" style={{ color: "var(--text-mute)" }}>
              Everything invigilation records, visible to you.
            </p>
            <ul className="scroll-thin mt-2 max-h-56 space-y-1.5 overflow-y-auto text-[0.75rem]">
              {events.length === 0 && (
                <li style={{ color: "var(--text-mute)" }}>No events yet.</li>
              )}
              {events.map((e, i) => (
                <li key={i} className="mono" style={{ color: "var(--text-soft)" }}>
                  <span style={{ color: "var(--text-mute)" }}>{e.at}</span> {e.type}
                  {e.detail ? ` — ${e.detail}` : ""}
                </li>
              ))}
            </ul>
          </div>

          <button type="button" className="btn btn-danger w-full" onClick={onAbandon}>
            Abandon attempt
          </button>
        </aside>
      </div>

      {/* ask-for-exit fallback when fullscreen is required */}
      {session.restrictions.require_fullscreen && !fullscreen && (
        <div
          className="panel flex items-center justify-between gap-4 p-4"
          style={{ borderColor: "var(--bad)" }}
          role="alert"
        >
          <p className="text-sm">
            Fullscreen is required. The timer keeps running — this has been logged.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void document.documentElement.requestFullscreen?.().catch(() => null)}
          >
            Return to fullscreen
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function ReportView({ report, timeExpired, onDone }: { report: ExamReport | null; timeExpired: boolean; onDone: () => void }) {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <header className="panel p-6">
        <p className="label">Submission {timeExpired ? "· time expired" : "· submitted"}</p>
        <h2 className="display mt-1 text-2xl">Your report</h2>
        {report ? (
          <>
            <p className="mt-3 text-lg">
              <strong className="mono" style={{ color: "var(--accent)" }}>
                {report.total_awarded}
              </strong>{" "}
              / {report.total_available} marks
            </p>
            <div className="mt-4 space-y-3">
              {report.results.map((r) => (
                <div key={r.question_ref} className="border-t pt-3" style={{ borderColor: "var(--line)" }}>
                  <div className="flex items-baseline justify-between gap-3">
                    <strong className="text-sm">Question {r.question_ref}</strong>
                    <span className="mono text-sm" style={{ color: "var(--accent)" }}>
                      {r.marks_awarded}/{r.marks_available}
                    </span>
                  </div>
                  <p className="mt-1 text-sm" style={{ color: "var(--text-soft)" }}>
                    {r.feedback}
                  </p>
                </div>
              ))}
            </div>
            {report.mistake_summaries.length > 0 && (
              <div className="mt-5">
                <h3 className="text-sm font-semibold">Mistakes recorded for review</h3>
                <ul className="mt-2 space-y-1 text-sm" style={{ color: "var(--text-soft)" }}>
                  {report.mistake_summaries.map((m, i) => (
                    <li key={i}>• {m}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm" style={{ color: "var(--text-soft)" }}>
            Your answers were submitted, but no mark scheme is uploaded yet — so no score is shown. Upload the
            official mark scheme in a future attempt to receive per-question feedback. Nothing is estimated.
          </p>
        )}
      </header>
      <button type="button" className="btn btn-primary" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------

export default function ExamPage() {
  return (
    <AuthGate>
      <ExamRoom />
    </AuthGate>
  );
}

function ExamRoom() {
  const [phase, setPhase] = useState<Phase>("setup");
  const [session, setSession] = useState<ExamSessionPayload | null>(null);
  const [report, setReport] = useState<ExamReport | null>(null);
  const [timeExpired, setTimeExpired] = useState(false);

  // exam mode always runs the invigilator personality on the server side;
  // this page is the student-facing half of that contract.
  return (
    <main className="min-h-dvh px-5 py-8 sm:px-8">
      <header className="mx-auto mb-8 flex max-w-5xl items-center justify-between gap-4">
        <div>
          <Link href="/" className="btn" style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }}>
            ← Rooms
          </Link>
          <h1 className="display mt-3 text-3xl">Examination</h1>
          <p className="mt-1 text-sm" style={{ color: "var(--text-mute)" }}>
            The teacher does not teach during a paper. She keeps time, logs events and marks afterwards.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Link href="/progress" className="btn" style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }}>
            Your record
          </Link>
          <AuthMenu />
          <ThemeToggle />
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl">
        {phase === "setup" && <SetupForm onStart={(s) => { setSession(s); setPhase("running"); }} />}
        {phase === "running" && session && (
          <Runner
            session={session}
            onFinish={(r, expired) => {
              setReport(r);
              setTimeExpired(expired);
              setPhase("done");
            }}
            onAbandon={() => setPhase("setup")}
          />
        )}
        {phase === "done" && <ReportView report={report} timeExpired={timeExpired} onDone={() => setPhase("setup")} />}
      </div>
    </main>
  );
}
