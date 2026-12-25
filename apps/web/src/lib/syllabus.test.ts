import { describe, expect, it } from "vitest";
import type { SyllabusCandidate, SyllabusDocumentRecord } from "./api";
import {
  addCustomDraft,
  buildTopics,
  candidateDrafts,
  documentStatusLabel,
  documentSummary,
} from "./syllabus";

const candidates: SyllabusCandidate[] = [
  { number: "1", name: "The particulate nature of matter", id: "0620-1", parent_id: null },
  { number: "1.1", name: "Kinetic particle theory", id: "0620-1-1", parent_id: "0620-1" },
];

const doc = (over: Partial<SyllabusDocumentRecord> = {}): SyllabusDocumentRecord => ({
  id: "doc-1",
  subject_code: "0620",
  original_name: "chemistry_syllabus.pdf",
  status: "uploaded",
  topic_count: 0,
  created_at: "2026-12-25T10:00:00Z",
  ...over,
});

describe("syllabus drafts", () => {
  it("turns candidates into included drafts preserving parents", () => {
    const drafts = candidateDrafts(candidates);
    expect(drafts).toEqual([
      { id: "0620-1", name: "The particulate nature of matter", parent_id: null, include: true },
      { id: "0620-1-1", name: "Kinetic particle theory", parent_id: "0620-1", include: true },
    ]);
  });

  it("adds custom topics with non-colliding ids", () => {
    let drafts = addCustomDraft([], "0620");
    drafts = addCustomDraft(drafts, "0620");
    expect(drafts.map((d) => d.id)).toEqual(["0620-custom-1", "0620-custom-2"]);
    expect(drafts.every((d) => d.include && d.name === "" && d.parent_id === null)).toBe(true);
  });

  it("builds topics attributed to the document and drops dangled parents", () => {
    const drafts = candidateDrafts(candidates).map((d, i) => ({
      ...d,
      include: i === 1, // only the child is selected
      name: ` ${d.name}  `,
    }));
    const { error, topics } = buildTopics("0620", "doc-9", drafts);
    expect(error).toBeNull();
    expect(topics).toEqual([
      {
        id: "0620-1-1",
        subject_code: "0620",
        name: "Kinetic particle theory",
        parent_id: null, // parent not included, so link is dropped
        source_document_id: "doc-9",
      },
    ]);
  });

  it("keeps parents that are included", () => {
    const { error, topics } = buildTopics("0620", "doc-9", candidateDrafts(candidates));
    expect(error).toBeNull();
    expect(topics[1].parent_id).toBe("0620-1");
    expect(topics.every((t) => t.source_document_id === "doc-9" && t.subject_code === "0620")).toBe(true);
  });

  it("rejects empty selections, blank names and overlong names", () => {
    expect(buildTopics("0620", "d", []).error).toMatch(/at least one topic/);
    expect(
      buildTopics("0620", "d", [{ id: "a", name: "   ", parent_id: null, include: true }]).error,
    ).toMatch(/needs a name/);
    expect(
      buildTopics("0620", "d", [{ id: "a", name: "x".repeat(201), parent_id: null, include: true }]).error,
    ).toMatch(/longer than/);
    // Unticked blank rows are ignored.
    const ok = buildTopics("0620", "d", [
      { id: "a", name: "Moles", parent_id: null, include: true },
      { id: "b", name: "", parent_id: null, include: false },
    ]);
    expect(ok.error).toBeNull();
    expect(ok.topics).toHaveLength(1);
  });
});

describe("document helpers", () => {
  it("labels statuses", () => {
    expect(documentStatusLabel("uploaded")).toBe("Awaiting review");
    expect(documentStatusLabel("topics_extracted")).toBe("Topics confirmed");
    expect(documentStatusLabel("weird")).toBe("weird");
    expect(documentStatusLabel("")).toBe("Uploaded");
  });

  it("summarises documents", () => {
    expect(
      documentSummary([
        doc({ status: "topics_extracted", topic_count: 4 }),
        doc({ status: "uploaded", topic_count: 0 }),
      ]),
    ).toEqual({ total: 2, confirmed: 1, topics: 4 });
  });
});
