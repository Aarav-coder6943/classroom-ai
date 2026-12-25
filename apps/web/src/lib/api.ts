import { asExamSession, type RawExamSession, type SchemeDraft } from "./exam";
import { getSessionToken } from "./supabase";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getSessionToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "network", "Cannot reach the Classroom AI backend.");
  }

  if (!response.ok) {
    let code = "http_error";
    let message = `Request failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: { code?: string; message?: string } | string };
      if (typeof body.detail === "object" && body.detail) {
        code = body.detail.code ?? code;
        message = body.detail.message ?? message;
      } else if (typeof body.detail === "string") {
        message = body.detail;
      }
    } catch {
      /* keep defaults */
    }
    throw new ApiError(response.status, code, message);
  }
  return (await response.json()) as T;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Health = {
  status: string;
  version: string;
  provider: { name: string; configured: boolean; model_reasoning: string };
  auth: { configured: boolean; dev_auth_bypass: boolean };
};

export type AcademicSubject = { code: string; board: string; title: string; description: string };

export type TopicRecord = {
  id: string;
  subject_code: string;
  name: string;
  parent_id: string | null;
  source_document_id: string | null;
};

export type MasteryRecord = {
  student_id: string;
  topic_id: string;
  score: number;
  attempts: number;
  correct_streak: number;
  last_practised_at: string | null;
  updated_at: string;
};

export type MistakeRecord = {
  id: string;
  student_id: string;
  subject_code: string;
  topic_id: string | null;
  source: string;
  source_id: string | null;
  question_ref: string | null;
  summary: string;
  diagnosis: string | null;
  occurred_at: string;
  resolved: boolean;
};

export type RevisionRecommendation = {
  topic_id: string;
  subject_code: string;
  topic_name: string;
  priority: number;
  reason: string;
};

export type AcademicProgress = {
  student_id: string;
  subjects: AcademicSubject[];
  topics: TopicRecord[];
  mastery: MasteryRecord[];
  mistakes: MistakeRecord[];
  notes: string[];
  recommendations: RevisionRecommendation[];
};

export type SyllabusCandidate = {
  number: string;
  name: string;
  id: string;
  parent_id: string | null;
};

export type SyllabusDocumentRecord = {
  id: string;
  subject_code: string;
  original_name: string;
  status: "uploaded" | "processing" | "topics_extracted" | "failed" | (string & {});
  topic_count: number;
  created_at: string;
};

export type SyllabusUploadResult = {
  document: SyllabusDocumentRecord;
  page_count: number;
  candidates: SyllabusCandidate[];
  verification_required: boolean;
  note: string;
};

export type ExamRestrictions = {
  require_fullscreen: boolean;
  webcam_monitoring: boolean;
  allow_copy_paste: boolean;
  allow_breaks: boolean;
  break_limit_seconds: number;
  warn_before_end_seconds: number;
};

export type ExamQuestionPayload = { ref: string; marks: number; text: string };

export type ExamSessionPayload = {
  id: string;
  title: string;
  subject_code: string;
  state: string;
  duration_seconds: number;
  restrictions: ExamRestrictions;
  started_at: string | null;
  ends_at: string | null;
  submitted_at: string | null;
  break_seconds_used: number;
  answers: Record<string, string>;
  questions: ExamQuestionPayload[];
  events: { type: string; detail: string; question_ref: string | null; at: string }[];
  timer?: {
    remaining_seconds: number;
    state: string;
    warning_due: boolean;
    ends_at: string | null;
  };
  report?: ExamReport | null;
};

export type ExamReport = {
  session_id: string;
  total_awarded: number;
  total_available: number;
  results: {
    question_ref: string;
    marks_awarded: number;
    marks_available: number;
    matched_point_ids: string[];
    feedback: string;
  }[];
  mistake_summaries: string[];
};

export type PaperUpload = {
  document_id: string;
  filename: string;
  page_count: number;
  detected: {
    title: string | null;
    duration_minutes: number | null;
    question_refs: string[];
  };
  verification_required: boolean;
  note: string;
};

// ---------------------------------------------------------------------------
// API surface
// ---------------------------------------------------------------------------

export const api = {
  health: () => request<Health>("/api/health"),

  subjects: () =>
    request<{ subjects: AcademicSubject[]; enrolled: string[]; note: string }>(
      "/api/academic/subjects",
    ),
  enrol: (subjectCode: string) =>
    request<{ ok: boolean; enrolled: string[] }>("/api/academic/enrol", {
      method: "POST",
      body: JSON.stringify({ subject_code: subjectCode }),
    }),
  progress: () => request<AcademicProgress>("/api/academic/progress"),
  topics: (subjectCode: string) =>
    request<{ subject_code: string; topics: TopicRecord[] }>(`/api/academic/topics/${subjectCode}`),
  resolveMistake: (mistakeId: string) =>
    request<{ ok: boolean }>("/api/academic/mistakes/resolve", {
      method: "POST",
      body: JSON.stringify({ mistake_id: mistakeId }),
    }),
  uploadSyllabus: (subjectCode: string, file: File) => {
    const form = new FormData();
    form.append("subject_code", subjectCode);
    form.append("file", file);
    return request<SyllabusUploadResult>("/api/academic/syllabus", { method: "POST", body: form });
  },
  syllabusDocuments: (subjectCode?: string) =>
    request<{ documents: SyllabusDocumentRecord[] }>(
      subjectCode
        ? `/api/academic/syllabus?subject_code=${encodeURIComponent(subjectCode)}`
        : "/api/academic/syllabus",
    ),
  confirmTopics: (subjectCode: string, topics: TopicRecord[]) =>
    request<{ ok: boolean; count: number }>(
      `/api/academic/topics/${encodeURIComponent(subjectCode)}`,
      { method: "PUT", body: JSON.stringify({ topics }) },
    ),

  uploadPaper: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<PaperUpload>("/api/exam/papers", { method: "POST", body: form });
  },
  createExamSession: async (payload: {
    title: string;
    subject_code: string;
    duration_seconds: number;
    restrictions: Partial<ExamRestrictions>;
    paper_document_id?: string | null;
    questions?: { ref: string; marks?: number; text?: string }[];
  }) =>
    asExamSession(
      await request<RawExamSession>("/api/exam/sessions", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    ),
  getExamSession: async (id: string) =>
    asExamSession(await request<RawExamSession>(`/api/exam/sessions/${id}`)),
  uploadMarkScheme: (id: string, schemes: SchemeDraft[]) =>
    request<{ ok: boolean; questions: number }>(`/api/exam/sessions/${id}/mark-scheme`, {
      method: "POST",
      body: JSON.stringify({ schemes }),
    }),
  startExamSession: (id: string) =>
    request<{ ok: boolean; state: string; remaining_seconds: number; ends_at: string | null }>(
      `/api/exam/sessions/${id}/start`,
      { method: "POST" },
    ),
  logExamEvent: (id: string, event: { type: string; detail?: string; question_ref?: string }) =>
    request<{ ok: boolean }>(`/api/exam/sessions/${id}/events`, {
      method: "POST",
      body: JSON.stringify(event),
    }),
  saveExamAnswer: (id: string, questionRef: string, text: string) =>
    request<{ ok: boolean; saved: number }>(`/api/exam/sessions/${id}/answers`, {
      method: "POST",
      body: JSON.stringify({ question_ref: questionRef, text }),
    }),
  startExamBreak: (id: string) =>
    request<{ ok: boolean; state: string; remaining_seconds: number }>(
      `/api/exam/sessions/${id}/break/start`,
      { method: "POST" },
    ),
  endExamBreak: (id: string) =>
    request<{ ok: boolean; state: string; remaining_seconds: number; break_seconds_used: number }>(
      `/api/exam/sessions/${id}/break/end`,
      { method: "POST" },
    ),
  submitExam: (id: string, answers: Record<string, string>) =>
    request<{
      ok: boolean;
      state: string;
      time_expired: boolean;
      submitted_at: string | null;
      answers_saved: number;
      report: ExamReport | null;
      report_note: string | null;
    }>(`/api/exam/sessions/${id}/submit`, {
      method: "POST",
      body: JSON.stringify({ answers }),
    }),
};
