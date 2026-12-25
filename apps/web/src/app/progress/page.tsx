"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  ApiError,
  type AcademicProgress,
  type AcademicSubject,
  type MasteryRecord,
  type MistakeRecord,
  type RevisionRecommendation,
  type SyllabusDocumentRecord,
} from "@/lib/api";
import {
  formatRecordDate,
  masteryPercent,
  sortMastery,
  sortRecommendations,
  sourceLabel,
  splitMistakes,
  topicNames,
} from "@/lib/progress";
import AuthGate from "@/components/AuthGate";
import AuthMenu from "@/components/AuthMenu";
import SyllabusIngest from "@/components/SyllabusIngest";
import ThemeToggle from "@/components/ThemeToggle";

export default function ProgressPage() {
  return (
    <AuthGate>
      <RecordRoom />
    </AuthGate>
  );
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function RecordRoom() {
  const [progress, setProgress] = useState<AcademicProgress | null>(null);
  const [catalog, setCatalog] = useState<AcademicSubject[]>([]);
  const [documents, setDocuments] = useState<SyllabusDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [enrolling, setEnrolling] = useState<string | null>(null);
  const [resolving, setResolving] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [record, subjects, syllabus] = await Promise.all([
        api.progress(),
        api.subjects(),
        api.syllabusDocuments(),
      ]);
      setProgress(record);
      setCatalog(subjects.subjects);
      setDocuments(syllabus.documents);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load your record."));
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void refresh().finally(() => setLoading(false));
  }, [refresh]);

  const enrol = async (code: string) => {
    setEnrolling(code);
    setActionError(null);
    try {
      await api.enrol(code);
      await refresh();
    } catch (err) {
      setActionError(errorMessage(err, "Could not enrol in that subject."));
    } finally {
      setEnrolling(null);
    }
  };

  const resolve = async (id: string) => {
    setResolving(id);
    setActionError(null);
    try {
      await api.resolveMistake(id);
      setProgress((prev) =>
        prev
          ? { ...prev, mistakes: prev.mistakes.map((m) => (m.id === id ? { ...m, resolved: true } : m)) }
          : prev,
      );
      // Recommendations depend on open mistakes, so re-read the record quietly.
      void refresh();
    } catch (err) {
      setActionError(errorMessage(err, "Could not mark that mistake as resolved."));
    } finally {
      setResolving(null);
    }
  };

  return (
    <main className="mx-auto min-h-dvh w-full max-w-5xl px-5 py-8 sm:px-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/" className="btn" style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }}>
            ← Rooms
          </Link>
          <h1 className="display mt-3 text-3xl sm:text-4xl">Your record</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
            What you have studied, the mistakes worth revisiting and what to revise next. This record
            follows your account across lessons and papers.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AuthMenu />
          <ThemeToggle />
        </div>
      </header>

      {loading && !progress && (
        <div className="mt-10 space-y-4" aria-busy="true" role="status">
          <p className="text-sm" style={{ color: "var(--text-mute)" }}>
            Loading your record…
          </p>
          {[0, 1, 2].map((i) => (
            <div key={i} className="panel h-24 animate-pulse" style={{ background: "var(--bg-raised)" }} />
          ))}
        </div>
      )}

      {error && !progress && (
        <section className="panel mt-10 p-6" role="alert">
          <h2 className="display text-lg">Could not load your record</h2>
          <p className="mt-2 text-sm" style={{ color: "var(--text-soft)" }}>
            {error}
          </p>
          <button
            type="button"
            className="btn mt-4"
            onClick={() => {
              setLoading(true);
              void refresh().finally(() => setLoading(false));
            }}
          >
            Try again
          </button>
        </section>
      )}

      {progress && (
        <RecordBody
          progress={progress}
          catalog={catalog}
          documents={documents}
          actionError={actionError}
          enrolling={enrolling}
          resolving={resolving}
          onEnrol={enrol}
          onResolve={resolve}
          onSyllabusConfirmed={refresh}
        />
      )}
    </main>
  );
}

function RecordBody({
  progress,
  catalog,
  documents,
  actionError,
  enrolling,
  resolving,
  onEnrol,
  onResolve,
  onSyllabusConfirmed,
}: {
  progress: AcademicProgress;
  catalog: AcademicSubject[];
  documents: SyllabusDocumentRecord[];
  actionError: string | null;
  enrolling: string | null;
  resolving: string | null;
  onEnrol: (code: string) => void;
  onResolve: (id: string) => void;
  onSyllabusConfirmed: () => void | Promise<void>;
}) {
  const { open, resolved } = useMemo(() => splitMistakes(progress.mistakes), [progress.mistakes]);
  const mastery = useMemo(() => sortMastery(progress.mastery), [progress.mastery]);
  const recommendations = useMemo(
    () => sortRecommendations(progress.recommendations),
    [progress.recommendations],
  );
  const names = useMemo(() => topicNames(progress.topics), [progress.topics]);
  const enrolledCodes = useMemo(() => new Set(progress.subjects.map((s) => s.code)), [progress.subjects]);
  const hasActivity = progress.mastery.length + progress.mistakes.length + progress.notes.length > 0;

  // Prefer the full registry so subjects that are not enrolled yet can be added.
  const subjectChoices = catalog.length ? catalog : progress.subjects;

  return (
    <>
      <div className="mt-6 flex flex-wrap items-center gap-2" role="status">
        <span className="chip">
          Enrolled subjects <strong>{progress.subjects.length}</strong>
        </span>
        <span className="chip">
          Topics tracked <strong>{progress.mastery.length}</strong>
        </span>
        <span className="chip">
          Open mistakes{" "}
          <strong style={{ color: open.length ? "var(--warn)" : "var(--good)" }}>{open.length}</strong>
        </span>
        <span className="chip">
          Revision priorities <strong>{recommendations.length}</strong>
        </span>
      </div>

      {actionError && (
        <p className="mt-3 text-sm" role="alert" style={{ color: "var(--bad)" }}>
          {actionError}
        </p>
      )}

      {!hasActivity && (
        <div className="panel mt-8 flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <p className="text-sm font-semibold">Nothing recorded yet</p>
            <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
              Start a lesson or sit a paper — mistakes, notes and topic mastery build up here
              automatically. Add an official syllabus below first so mastery is tracked against
              real topics.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/classroom" className="btn btn-primary" style={{ padding: "0.45rem 0.95rem", fontSize: "0.82rem" }}>
              Enter classroom →
            </Link>
            <Link href="/exam" className="btn" style={{ padding: "0.45rem 0.95rem", fontSize: "0.82rem" }}>
              Take a paper
            </Link>
            <a href="#syllabus-heading" className="btn" style={{ padding: "0.45rem 0.95rem", fontSize: "0.82rem" }}>
              Add a syllabus
            </a>
          </div>
        </div>
      )}

      {/* subjects -------------------------------------------------------- */}
      <section className="mt-10" aria-labelledby="subjects-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="subjects-heading" className="display text-xl">
            Subjects
          </h2>
          <p className="text-xs" style={{ color: "var(--text-mute)" }}>
            Enrol so lessons, mistakes and mastery are tracked for a subject.
          </p>
        </div>
        <div className="mt-3 flex flex-wrap gap-3">
          {subjectChoices.map((s) => {
            const enrolled = enrolledCodes.has(s.code);
            return (
              <div
                key={s.code}
                className="panel flex items-center gap-4 px-4 py-3"
                style={enrolled ? { borderColor: "color-mix(in srgb, var(--accent) 45%, transparent)" } : undefined}
              >
                <div>
                  <span className="mono text-xs" style={{ color: "var(--accent)" }}>
                    {s.code}
                  </span>
                  <p className="text-sm font-semibold">{s.title}</p>
                </div>
                {enrolled ? (
                  <span className="chip chip-accent">enrolled</span>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "0.3rem 0.75rem", fontSize: "0.78rem" }}
                    disabled={enrolling === s.code}
                    onClick={() => onEnrol(s.code)}
                  >
                    {enrolling === s.code ? "Enrolling…" : "Enrol"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <SyllabusIngest
        subjects={subjectChoices}
        documents={documents}
        onConfirmed={onSyllabusConfirmed}
      />

      <div className="mt-10 grid gap-8 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <div className="space-y-10">
          {/* revision priorities ------------------------------------------ */}
          <section aria-labelledby="revision-heading">
            <h2 id="revision-heading" className="display text-xl">
              Revision priorities
            </h2>
            {recommendations.length === 0 ? (
              <p className="panel mt-3 p-4 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
                {progress.topics.length === 0
                  ? "No priorities yet. They are computed from real syllabus topics, so they appear once a subject's official syllabus document has been added."
                  : "Nothing is flagged as weak yet. Priorities appear as mastery is tracked against the syllabus topics."}
              </p>
            ) : (
              <ol className="mt-3 space-y-3">
                {recommendations.map((r, index) => (
                  <RecommendationItem key={r.topic_id} item={r} position={index + 1} />
                ))}
              </ol>
            )}
          </section>

          {/* topic mastery ------------------------------------------------ */}
          <section aria-labelledby="mastery-heading">
            <h2 id="mastery-heading" className="display text-xl">
              Topic mastery
            </h2>
            {mastery.length === 0 ? (
              <p className="panel mt-3 p-4 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
                No mastery recorded yet. Mastery is tracked per syllabus topic as you answer questions
                and sit marked papers.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {mastery.map((m) => (
                  <MasteryItem key={m.topic_id} record={m} name={names.get(m.topic_id) ?? m.topic_id} />
                ))}
              </ul>
            )}
          </section>

          {/* mistakes ----------------------------------------------------- */}
          <section aria-labelledby="mistakes-heading">
            <h2 id="mistakes-heading" className="display text-xl">
              Mistakes to review
            </h2>

            {open.length === 0 && resolved.length === 0 ? (
              <p className="panel mt-3 p-4 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
                No mistakes recorded yet. When the teacher diagnoses a slip in a lesson, or a marked
                paper misses a mark, it lands here for revision.
              </p>
            ) : (
              <>
                {open.length === 0 ? (
                  <p className="panel mt-3 p-4 text-sm" style={{ color: "var(--text-soft)" }}>
                    All caught up — nothing open.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-3">
                    {open.map((m) => (
                      <MistakeItem key={m.id} mistake={m} resolving={resolving === m.id} onResolve={onResolve} />
                    ))}
                  </ul>
                )}
                {resolved.length > 0 && (
                  <details className="mt-4">
                    <summary className="cursor-pointer text-sm" style={{ color: "var(--text-soft)" }}>
                      Resolved ({resolved.length})
                    </summary>
                    <ul className="mt-2 space-y-2">
                      {resolved.map((m) => (
                        <li key={m.id} className="panel p-3 text-sm" style={{ color: "var(--text-mute)" }}>
                          <span className="chip" style={{ marginRight: "0.5rem" }}>
                            {sourceLabel(m.source)}
                          </span>
                          {m.summary}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </>
            )}
          </section>
        </div>

        <aside className="space-y-10">
          {/* notes -------------------------------------------------------- */}
          <section aria-labelledby="notes-heading">
            <h2 id="notes-heading" className="display text-xl">
              Lesson notes
            </h2>
            {progress.notes.length === 0 ? (
              <p className="panel mt-3 p-4 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
                Notes your teacher saves during lessons will appear here.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {progress.notes.map((note, index) => (
                  <li key={index} className="panel px-4 py-3 text-sm leading-relaxed">
                    {note}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel p-4" aria-labelledby="about-heading">
            <h2 id="about-heading" className="text-sm font-semibold" style={{ color: "var(--text-soft)" }}>
              How this record is built
            </h2>
            <ul className="mt-2 space-y-2 text-[0.82rem] leading-relaxed" style={{ color: "var(--text-mute)" }}>
              <li>Mistakes come from lesson diagnoses and marked exam papers.</li>
              <li>Mastery is tracked only for real syllabus topics — never invented ones.</li>
              <li>Marks are awarded only against a mark scheme you upload.</li>
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}

function RecommendationItem({ item, position }: { item: RevisionRecommendation; position: number }) {
  return (
    <li className="panel flex gap-4 p-4">
      <span
        className="display text-2xl leading-none"
        style={{ color: "var(--accent)", minWidth: "1.5rem" }}
        aria-hidden
      >
        {position}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-[0.95rem]">{item.topic_name}</strong>
          <span className="chip mono">{item.subject_code}</span>
        </div>
        <p className="mt-1 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
          {item.reason}
        </p>
      </div>
    </li>
  );
}

function MasteryItem({ record, name }: { record: MasteryRecord; name: string }) {
  const pct = masteryPercent(record.score);
  const tone = pct < 40 ? "var(--bad)" : pct >= 70 ? "var(--good)" : "var(--warn)";
  return (
    <li className="panel p-4">
      <div className="flex items-baseline justify-between gap-3">
        <strong className="text-sm">{name}</strong>
        <span className="mono text-sm" style={{ color: tone }}>
          {pct}%
        </span>
      </div>
      <div
        className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: "var(--surface-2)" }}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={`${name} mastery`}
      >
        <div style={{ width: `${pct}%`, height: "100%", background: tone, borderRadius: 999 }} />
      </div>
      <p className="mt-1.5 text-xs" style={{ color: "var(--text-mute)" }}>
        {record.attempts} attempt{record.attempts === 1 ? "" : "s"}
        {record.last_practised_at ? ` · last practised ${formatRecordDate(record.last_practised_at)}` : ""}
      </p>
    </li>
  );
}

function MistakeItem({
  mistake,
  resolving,
  onResolve,
}: {
  mistake: MistakeRecord;
  resolving: boolean;
  onResolve: (id: string) => void;
}) {
  return (
    <li className="panel p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip">{sourceLabel(mistake.source)}</span>
          {mistake.subject_code && <span className="chip mono">{mistake.subject_code}</span>}
          {mistake.question_ref && <span className="chip mono">Q{mistake.question_ref}</span>}
          <span className="text-xs" style={{ color: "var(--text-mute)" }}>
            {formatRecordDate(mistake.occurred_at)}
          </span>
        </div>
        <button
          type="button"
          className="btn"
          style={{ padding: "0.25rem 0.7rem", fontSize: "0.75rem" }}
          disabled={resolving}
          onClick={() => onResolve(mistake.id)}
        >
          {resolving ? "Saving…" : "Mark resolved"}
        </button>
      </div>
      <p className="mt-2 text-sm leading-relaxed">{mistake.summary}</p>
      {mistake.diagnosis && (
        <p className="mt-1 text-[0.82rem]" style={{ color: "var(--text-soft)" }}>
          Diagnosis: {mistake.diagnosis}
        </p>
      )}
    </li>
  );
}
