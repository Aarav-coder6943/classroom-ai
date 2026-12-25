"use client";

import { useMemo, useState } from "react";
import {
  api,
  ApiError,
  type AcademicSubject,
  type SyllabusDocumentRecord,
  type SyllabusUploadResult,
} from "@/lib/api";
import { formatRecordDate } from "@/lib/progress";
import {
  addCustomDraft,
  buildTopics,
  candidateDrafts,
  documentStatusLabel,
  documentSummary,
  type TopicDraft,
} from "@/lib/syllabus";

const SMALL_BTN = { padding: "0.25rem 0.65rem", fontSize: "0.74rem" } as const;

/**
 * Upload an official syllabus PDF, review the heuristic candidate topics,
 * then confirm them as real syllabus topics. Nothing is saved before confirm.
 */
export default function SyllabusIngest({
  subjects,
  documents,
  onConfirmed,
}: {
  subjects: AcademicSubject[];
  documents: SyllabusDocumentRecord[];
  onConfirmed: () => void | Promise<void>;
}) {
  const [subject, setSubject] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<SyllabusUploadResult | null>(null);
  const [drafts, setDrafts] = useState<TopicDraft[]>([]);

  const selected = subject || subjects[0]?.code || "";
  const summary = useMemo(() => documentSummary(documents), [documents]);
  const includedCount = drafts.filter((d) => d.include).length;

  const submitUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) {
      setError("Choose a subject first.");
      return;
    }
    if (!file) {
      setError("Choose the official syllabus PDF to upload.");
      return;
    }
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.uploadSyllabus(selected, file);
      setUploadResult(result);
      setDrafts(candidateDrafts(result.candidates));
      setFile(null);
      setInputKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not upload the syllabus document.");
    } finally {
      setUploading(false);
    }
  };

  const updateDraft = (index: number, patch: Partial<TopicDraft>) => {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  };

  const discard = () => {
    setUploadResult(null);
    setDrafts([]);
    setError(null);
  };

  const confirm = async () => {
    if (!uploadResult) return;
    const { error: validationError, topics } = buildTopics(selected, uploadResult.document.id, drafts);
    if (validationError) {
      setError(validationError);
      return;
    }
    setConfirming(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.confirmTopics(selected, topics);
      setNotice(
        `Saved ${res.count} topic${res.count === 1 ? "" : "s"} from ${uploadResult.document.original_name}.`,
      );
      setUploadResult(null);
      setDrafts([]);
      await onConfirmed();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the topics.");
    } finally {
      setConfirming(false);
    }
  };

  return (
    <section className="mt-10" aria-labelledby="syllabus-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="syllabus-heading" className="display text-xl">
          Syllabus documents
        </h2>
        <p className="text-xs" style={{ color: "var(--text-mute)" }}>
          {summary.total === 0
            ? "Topics come only from official syllabuses you upload."
            : `${summary.total} document${summary.total === 1 ? "" : "s"} · ${summary.topics} topic${summary.topics === 1 ? "" : "s"} confirmed`}
        </p>
      </div>

      <div className="panel mt-3 p-5">
        {!uploadResult ? (
          <form onSubmit={submitUpload} className="flex flex-wrap items-end gap-3">
            <label className="block min-w-[12rem] flex-1">
              <span className="label">Subject</span>
              <select
                className="field"
                value={selected}
                onChange={(e) => setSubject(e.target.value)}
                disabled={subjects.length === 0}
              >
                {subjects.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.code} — {s.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block min-w-[13rem] flex-1">
              <span className="label">Official syllabus PDF</span>
              <input
                key={inputKey}
                type="file"
                accept="application/pdf,.pdf"
                className="field"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                aria-describedby="syllabus-upload-help"
              />
            </label>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={uploading || !file || !selected}
            >
              {uploading ? "Reading the PDF…" : "Extract candidate topics"}
            </button>
          </form>
        ) : (
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{uploadResult.document.original_name}</p>
                <p className="mt-0.5 text-xs" style={{ color: "var(--text-mute)" }}>
                  {uploadResult.document.subject_code} · {uploadResult.page_count} page
                  {uploadResult.page_count === 1 ? "" : "s"} · {uploadResult.candidates.length} candidate
                  {uploadResult.candidates.length === 1 ? "" : "s"} detected
                </p>
              </div>
              <button type="button" className="btn" style={SMALL_BTN} onClick={discard} disabled={confirming}>
                Discard
              </button>
            </div>
            <p className="mt-2 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
              {uploadResult.note}
            </p>

            {drafts.length === 0 ? (
              <p className="mt-3 text-sm leading-relaxed" style={{ color: "var(--text-soft)" }}>
                No numbered topic headings were detected in this PDF. If the syllabus uses a different
                layout, add its topics below — each one is still tied to this uploaded document.
              </p>
            ) : (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="btn"
                    style={SMALL_BTN}
                    onClick={() => setDrafts((prev) => prev.map((d) => ({ ...d, include: true })))}
                  >
                    Include all
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={SMALL_BTN}
                    onClick={() => setDrafts((prev) => prev.map((d) => ({ ...d, include: false })))}
                  >
                    Include none
                  </button>
                  <span className="text-xs" style={{ color: "var(--text-mute)" }}>
                    {includedCount} of {drafts.length} selected
                  </span>
                </div>
                <ul className="mt-3 space-y-2">
                  {drafts.map((draft, index) => (
                    <li key={draft.id} className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draft.include}
                        onChange={(e) => updateDraft(index, { include: e.target.checked })}
                        aria-label={`Include ${draft.name || "new topic"}`}
                        style={{ accentColor: "var(--accent)", width: "1rem", height: "1rem" }}
                      />
                      <input
                        className="field"
                        style={{
                          flex: "1 1 13rem",
                          minWidth: "9rem",
                          opacity: draft.include ? 1 : 0.55,
                        }}
                        value={draft.name}
                        placeholder="Topic name from the document"
                        aria-label={`Topic ${index + 1} name`}
                        maxLength={200}
                        onChange={(e) => updateDraft(index, { name: e.target.value })}
                      />
                      <span className="mono text-[0.7rem]" style={{ color: "var(--text-mute)" }}>
                        {draft.id}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        style={SMALL_BTN}
                        onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== index))}
                        aria-label={`Remove ${draft.name || "new topic"}`}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn"
                onClick={() => setDrafts((prev) => addCustomDraft(prev, selected))}
              >
                Add topic
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={confirming || includedCount === 0}
                onClick={() => void confirm()}
              >
                {confirming
                  ? "Saving…"
                  : `Confirm ${includedCount} topic${includedCount === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        )}

        <p
          id="syllabus-upload-help"
          className="mt-3 text-xs leading-relaxed"
          style={{ color: "var(--text-mute)" }}
        >
          Candidate topics are heuristic suggestions read from the PDF you upload. You review, edit
          and confirm every one before it is saved. The platform never invents syllabus content.
        </p>

        {error && (
          <p className="mt-2 text-sm" role="alert" style={{ color: "var(--bad)" }}>
            {error}
          </p>
        )}
        {notice && (
          <p className="mt-2 text-sm" role="status" style={{ color: "var(--good)" }}>
            {notice}
          </p>
        )}
      </div>

      {documents.length > 0 && (
        <ul className="mt-2" aria-label="Uploaded syllabus documents">
          {documents.map((doc) => (
            <li
              key={doc.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm first:border-t-0"
              style={{ borderColor: "var(--line)" }}
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="mono text-xs" style={{ color: "var(--accent)" }}>
                  {doc.subject_code}
                </span>
                <span className="truncate">{doc.original_name}</span>
                <span className="chip">{documentStatusLabel(doc.status)}</span>
              </div>
              <span className="text-xs" style={{ color: "var(--text-mute)" }}>
                {doc.topic_count} topic{doc.topic_count === 1 ? "" : "s"}
                {formatRecordDate(doc.created_at) ? ` · ${formatRecordDate(doc.created_at)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
