import { describe, expect, it } from "vitest";
import type { MasteryRecord, MistakeRecord, TopicRecord } from "./api";
import {
  formatRecordDate,
  masteryPercent,
  sortMastery,
  sortRecommendations,
  sourceLabel,
  splitMistakes,
  topicNames,
} from "./progress";

const mistake = (over: Partial<MistakeRecord>): MistakeRecord => ({
  id: "m1",
  student_id: "s1",
  subject_code: "0620",
  topic_id: null,
  source: "lesson",
  source_id: null,
  question_ref: null,
  summary: "Forgot units",
  diagnosis: null,
  occurred_at: "2026-12-01T10:00:00Z",
  resolved: false,
  ...over,
});

const mastery = (over: Partial<MasteryRecord>): MasteryRecord => ({
  student_id: "s1",
  topic_id: "0620-01",
  score: 0.5,
  attempts: 2,
  correct_streak: 1,
  last_practised_at: null,
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

describe("progress helpers", () => {
  it("maps topic ids to names", () => {
    const topics: TopicRecord[] = [{ id: "0620-01", subject_code: "0620", name: "Moles", parent_id: null, source_document_id: null }];
    expect(topicNames(topics).get("0620-01")).toBe("Moles");
    expect(topicNames(topics).get("missing")).toBeUndefined();
  });

  it("splits open and resolved mistakes, newest first", () => {
    const split = splitMistakes([
      mistake({ id: "old-open", occurred_at: "2026-01-01T00:00:00Z" }),
      mistake({ id: "new-resolved", resolved: true, occurred_at: "2026-03-01T00:00:00Z" }),
      mistake({ id: "new-open", occurred_at: "2026-02-01T00:00:00Z" }),
      mistake({ id: "old-resolved", resolved: true, occurred_at: "2026-01-15T00:00:00Z" }),
    ]);
    expect(split.open.map((m) => m.id)).toEqual(["new-open", "old-open"]);
    expect(split.resolved.map((m) => m.id)).toEqual(["new-resolved", "old-resolved"]);
  });

  it("sorts mastery weakest first with stable ties, and sorts recommendations by priority", () => {
    expect(
      sortMastery([
        mastery({ topic_id: "b", score: 0.7 }),
        mastery({ topic_id: "a", score: 0.2 }),
        mastery({ topic_id: "c", score: 0.7 }),
      ]).map((m) => m.topic_id),
    ).toEqual(["a", "b", "c"]);
    expect(
      sortRecommendations([
        { topic_id: "a", priority: 1 },
        { topic_id: "b", priority: 3 },
      ]).map((r) => r.topic_id),
    ).toEqual(["b", "a"]);
  });

  it("clamps mastery percentages into 0..100", () => {
    expect(masteryPercent(0.456)).toBe(46);
    expect(masteryPercent(-1)).toBe(0);
    expect(masteryPercent(3)).toBe(100);
    expect(masteryPercent(Number.NaN)).toBe(0);
  });

  it("labels mistake sources", () => {
    expect(sourceLabel("exam")).toBe("Exam");
    expect(sourceLabel("lesson")).toBe("Lesson");
    expect(sourceLabel("quiz")).toBe("Quiz");
    expect(sourceLabel("")).toBe("Other");
  });

  it("formats dates and tolerates bad input", () => {
    expect(formatRecordDate("not-a-date")).toBe("");
    expect(formatRecordDate("2026-12-01T10:00:00Z")).not.toBe("");
  });
});
