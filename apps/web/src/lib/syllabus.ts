import type { SyllabusCandidate, SyllabusDocumentRecord, TopicRecord } from "./api";

/** One editable row in the review list before topics are confirmed. */
export type TopicDraft = {
  id: string;
  name: string;
  parent_id: string | null;
  include: boolean;
};

export const MAX_TOPIC_NAME = 200;

/** Turn extracted candidates into editable drafts (all included by default). */
export function candidateDrafts(candidates: SyllabusCandidate[]): TopicDraft[] {
  return candidates.map((c) => ({
    id: c.id,
    name: c.name,
    parent_id: c.parent_id,
    include: true,
  }));
}

/** Append a blank custom topic with an id that cannot collide. */
export function addCustomDraft(drafts: TopicDraft[], subjectCode: string): TopicDraft[] {
  const used = new Set(drafts.map((d) => d.id));
  let n = 1;
  let id = `${subjectCode}-custom-${n}`;
  while (used.has(id)) {
    n += 1;
    id = `${subjectCode}-custom-${n}`;
  }
  return [...drafts, { id, name: "", parent_id: null, include: true }];
}

/**
 * Validate the reviewed drafts and build the payload for PUT /topics/{code}.
 * Only included rows are sent, every one attributed to the uploaded document.
 * Parent links pointing at rows that are not included are dropped.
 */
export function buildTopics(
  subjectCode: string,
  documentId: string,
  drafts: TopicDraft[],
): { error: string | null; topics: TopicRecord[] } {
  const included = drafts.filter((d) => d.include);
  if (included.length === 0) {
    return { error: "Select at least one topic to save, or discard this document.", topics: [] };
  }

  const seen = new Set<string>();
  const topics: TopicRecord[] = [];
  for (const draft of included) {
    const name = draft.name.trim().replace(/\s+/g, " ");
    if (!name) {
      return {
        error: "Every selected topic needs a name. Give it a name, untick it, or remove the empty row.",
        topics: [],
      };
    }
    if (name.length > MAX_TOPIC_NAME) {
      return { error: `“${name.slice(0, 32)}…” is longer than ${MAX_TOPIC_NAME} characters.`, topics: [] };
    }
    if (seen.has(draft.id)) {
      return { error: `Topic ${draft.id} appears more than once.`, topics: [] };
    }
    seen.add(draft.id);
    topics.push({
      id: draft.id,
      subject_code: subjectCode,
      name,
      parent_id: draft.parent_id,
      source_document_id: documentId,
    });
  }

  const includedIds = new Set(topics.map((t) => t.id));
  const normalised = topics.map((t) =>
    t.parent_id && !includedIds.has(t.parent_id) ? { ...t, parent_id: null } : t,
  );
  return { error: null, topics: normalised };
}

/** Human label for a syllabus document's processing status. */
export function documentStatusLabel(status: string): string {
  switch (status) {
    case "uploaded":
      return "Awaiting review";
    case "processing":
      return "Processing";
    case "topics_extracted":
      return "Topics confirmed";
    case "failed":
      return "Extraction failed";
    default:
      return status || "Uploaded";
  }
}

/** Count documents by status for the section summary. */
export function documentSummary(documents: SyllabusDocumentRecord[]): {
  total: number;
  confirmed: number;
  topics: number;
} {
  return {
    total: documents.length,
    confirmed: documents.filter((d) => d.status === "topics_extracted").length,
    topics: documents.reduce((sum, d) => sum + (Number(d.topic_count) || 0), 0),
  };
}
