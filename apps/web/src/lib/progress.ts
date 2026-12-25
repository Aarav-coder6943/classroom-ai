import type { MasteryRecord, MistakeRecord, TopicRecord } from "./api";

/** Lookup from syllabus topic id to its human name. */
export function topicNames(topics: TopicRecord[]): Map<string, string> {
  return new Map(topics.map((t) => [t.id, t.name]));
}

/** Split mistakes into open and resolved, newest first in each group. */
export function splitMistakes(mistakes: MistakeRecord[]): {
  open: MistakeRecord[];
  resolved: MistakeRecord[];
} {
  const byNewest = [...mistakes].sort(
    (a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at),
  );
  return {
    open: byNewest.filter((m) => !m.resolved),
    resolved: byNewest.filter((m) => m.resolved),
  };
}

/** Weakest topics first; ties broken by topic id so ordering is stable. */
export function sortMastery(mastery: MasteryRecord[]): MasteryRecord[] {
  return [...mastery].sort((a, b) => a.score - b.score || a.topic_id.localeCompare(b.topic_id));
}

/** Highest priority recommendation first. */
export function sortRecommendations<T extends { priority: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => b.priority - a.priority);
}

/** Clamp a 0..1 mastery score into an integer percentage for display. */
export function masteryPercent(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.round(Math.min(1, Math.max(0, score)) * 100);
}

/** Where a mistake came from, in plain language. */
export function sourceLabel(source: string): string {
  switch (source) {
    case "exam":
      return "Exam";
    case "lesson":
      return "Lesson";
    case "quiz":
      return "Quiz";
    default:
      return source ? source.charAt(0).toUpperCase() + source.slice(1) : "Other";
  }
}

/** Short, locale-aware date for records; empty string for unparseable input. */
export function formatRecordDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
