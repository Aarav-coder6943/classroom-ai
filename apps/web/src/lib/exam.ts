import type { ExamReport, ExamRestrictions, ExamSessionPayload } from "./api";

/**
 * Defaults mirror the backend's `ExamRestrictions` model. They only fill gaps
 * when a payload omits a field, so the runner can always read `restrictions`
 * safely.
 */
export const DEFAULT_EXAM_RESTRICTIONS: ExamRestrictions = {
  require_fullscreen: true,
  webcam_monitoring: false,
  allow_copy_paste: false,
  allow_breaks: false,
  break_limit_seconds: 300,
  warn_before_end_seconds: 300,
};

export type ExamQuestion = { ref: string; marks: number; text: string };

/**
 * The backend returns the raw `ExamSession` model: title, subject and
 * restrictions live under `config`. The UI works with a flat payload.
 * This type accepts either shape so older and newer responses both normalise.
 */
export type RawExamSession = {
  id?: string;
  student_id?: string;
  state?: string;
  started_at?: string | null;
  ends_at?: string | null;
  submitted_at?: string | null;
  answers?: Record<string, string>;
  events?: { type: string; detail?: string; question_ref?: string | null; at: string }[];
  questions?: { ref: string; marks?: number; text?: string }[];
  break_seconds_used?: number;
  timer?: ExamSessionPayload["timer"];
  report?: ExamReport | null;
  // flat
  title?: string;
  subject_code?: string;
  duration_seconds?: number;
  restrictions?: Partial<ExamRestrictions>;
  // nested (model dump)
  config?: {
    title?: string;
    subject_code?: string;
    duration_seconds?: number;
    restrictions?: Partial<ExamRestrictions>;
  };
};

/** Flatten either API shape into the payload the exam UI consumes. */
export function asExamSession(raw: RawExamSession): ExamSessionPayload {
  const config = raw.config ?? {};
  const restrictions = config.restrictions ?? raw.restrictions ?? {};
  return {
    id: String(raw.id ?? ""),
    title: raw.title ?? config.title ?? "Exam paper",
    subject_code: raw.subject_code ?? config.subject_code ?? "",
    state: raw.state ?? "draft",
    duration_seconds: Number(raw.duration_seconds ?? config.duration_seconds ?? 0),
    restrictions: { ...DEFAULT_EXAM_RESTRICTIONS, ...restrictions },
    started_at: raw.started_at ?? null,
    ends_at: raw.ends_at ?? null,
    submitted_at: raw.submitted_at ?? null,
    break_seconds_used: Number(raw.break_seconds_used ?? 0),
    answers: raw.answers ?? {},
    questions: (raw.questions ?? []).map((q) => ({
      ref: String(q.ref),
      marks: Number(q.marks ?? 0),
      text: q.text ?? "",
    })),
    events: (raw.events ?? []).map((e) => ({
      type: e.type,
      detail: e.detail ?? "",
      question_ref: e.question_ref ?? null,
      at: e.at,
    })),
    timer: raw.timer,
    report: raw.report ?? null,
  };
}

/** Parse comma/newline separated question numbers, keeping order and removing blanks/dupes. */
export function parseQuestionRefs(input: string): string[] {
  const seen = new Set<string>();
  const refs: string[] = [];
  for (const part of input.split(/[\s,;]+/)) {
    const ref = part.trim();
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    refs.push(ref);
  }
  return refs.slice(0, 60);
}

export type MarkPointKind = "text" | "regex" | "numeric";

export type SchemePointDraft = {
  kind: MarkPointKind;
  value: string;
  tolerance: number;
  marks: number;
};

export type UploadPoint = SchemePointDraft & { id: string };

export type SchemeDraft = {
  question_ref: string;
  points: UploadPoint[];
};

/**
 * Validate the authored mark scheme before uploading. Returns a human error
 * message, or null when every question's points are usable.
 * Questions with no points are simply left out (they stay unscored).
 */
export function validateMarkScheme(
  refs: string[],
  pointsByRef: Record<string, SchemePointDraft[]>,
): { error: string | null; schemes: SchemeDraft[] } {
  const schemes: SchemeDraft[] = [];
  for (const ref of refs) {
    const draft = (pointsByRef[ref] ?? []).filter((p) => p.value.trim() !== "");
    if (draft.length === 0) continue;
    const points: UploadPoint[] = [];
    for (const [index, p] of draft.entries()) {
      const value = p.value.trim();
      const marks = Number(p.marks);
      if (!Number.isFinite(marks) || marks <= 0) {
        return { error: `Question ${ref}: point ${index + 1} needs a mark value greater than 0.`, schemes: [] };
      }
      if (p.kind === "numeric") {
        if (!Number.isFinite(Number(value))) {
          return { error: `Question ${ref}: "${value}" is not a number — use the text or regex kind instead.`, schemes: [] };
        }
        if (!Number.isFinite(p.tolerance) || p.tolerance < 0) {
          return { error: `Question ${ref}: tolerance must be 0 or more.`, schemes: [] };
        }
      }
      if (p.kind === "regex") {
        try {
          new RegExp(value, "i");
        } catch {
          return { error: `Question ${ref}: "${value}" is not a valid regular expression.`, schemes: [] };
        }
      }
      points.push({
        id: `${ref}-p${index + 1}`,
        kind: p.kind,
        value,
        tolerance: p.kind === "numeric" ? Number(p.tolerance) : 0,
        marks,
      });
    }
    schemes.push({ question_ref: ref, points });
  }
  return { error: null, schemes };
}
