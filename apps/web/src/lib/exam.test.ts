import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXAM_RESTRICTIONS,
  asExamSession,
  parseQuestionRefs,
  validateMarkScheme,
  type RawExamSession,
} from "./exam";

describe("asExamSession", () => {
  it("flattens the backend's nested config payload", () => {
    const raw: RawExamSession = {
      id: "s1",
      student_id: "u1",
      state: "draft",
      config: {
        title: "Chemistry mock",
        subject_code: "0620",
        duration_seconds: 5400,
        restrictions: { webcam_monitoring: true, allow_breaks: true },
      },
      questions: [{ ref: "1", marks: 2, text: "Define a mole." }],
      answers: { "1": "six times ten to the twenty-three" },
      events: [{ type: "session_started", at: "2026-12-25T10:00:00Z", detail: "", question_ref: null }],
      break_seconds_used: 30,
    };
    const session = asExamSession(raw);
    expect(session.id).toBe("s1");
    expect(session.title).toBe("Chemistry mock");
    expect(session.subject_code).toBe("0620");
    expect(session.duration_seconds).toBe(5400);
    expect(session.restrictions.webcam_monitoring).toBe(true);
    expect(session.restrictions.allow_breaks).toBe(true);
    // Unspecified restrictions fall back to the backend defaults, never undefined.
    expect(session.restrictions.require_fullscreen).toBe(DEFAULT_EXAM_RESTRICTIONS.require_fullscreen);
    expect(session.restrictions.break_limit_seconds).toBe(300);
    expect(session.questions).toEqual([{ ref: "1", marks: 2, text: "Define a mole." }]);
    expect(session.answers).toEqual({ "1": "six times ten to the twenty-three" });
    expect(session.events).toHaveLength(1);
    expect(session.break_seconds_used).toBe(30);
  });

  it("accepts an already-flat payload and fills missing arrays", () => {
    const session = asExamSession({
      id: "s2",
      title: "Flat paper",
      subject_code: "0625",
      duration_seconds: 3600,
      state: "in_progress",
      restrictions: { require_fullscreen: false },
    });
    expect(session.title).toBe("Flat paper");
    expect(session.restrictions.require_fullscreen).toBe(false);
    expect(session.restrictions.webcam_monitoring).toBe(false);
    expect(session.questions).toEqual([]);
    expect(session.events).toEqual([]);
    expect(session.answers).toEqual({});
    expect(session.report).toBeNull();
    expect(session.timer).toBeUndefined();
  });

  it("keeps timer and report when present", () => {
    const session = asExamSession({
      id: "s3",
      timer: { remaining_seconds: 12, state: "in_progress", warning_due: true, ends_at: null },
      report: {
        session_id: "s3",
        total_awarded: 1,
        total_available: 2,
        results: [],
        mistake_summaries: [],
      },
    });
    expect(session.timer?.remaining_seconds).toBe(12);
    expect(session.report?.total_awarded).toBe(1);
  });
});

describe("parseQuestionRefs", () => {
  it("splits on commas and whitespace, drops duplicates and keeps order", () => {
    expect(parseQuestionRefs("1, 2;3 2\n4")).toEqual(["1", "2", "3", "4"]);
    expect(parseQuestionRefs("   ")).toEqual([]);
  });
});

describe("validateMarkScheme", () => {
  it("skips questions with no points and numbers points per question", () => {
    const { error, schemes } = validateMarkScheme(["1", "2"], {
      "1": [
        { kind: "text", value: " Avogadro's constant ", tolerance: 0, marks: 1 },
        { kind: "numeric", value: "6.02e23", tolerance: 0.01, marks: 1 },
      ],
    });
    expect(error).toBeNull();
    expect(schemes).toHaveLength(1);
    expect(schemes[0].question_ref).toBe("1");
    expect(schemes[0].points.map((p) => p.id)).toEqual(["1-p1", "1-p2"]);
    expect(schemes[0].points[0].value).toBe("Avogadro's constant");
    expect(schemes[0].points[1].tolerance).toBe(0.01);
  });

  it("rejects invalid numeric values, regexes and marks", () => {
    expect(
      validateMarkScheme(["1"], { "1": [{ kind: "numeric", value: "lots", tolerance: 0, marks: 1 }] }).error,
    ).toMatch(/not a number/);
    expect(
      validateMarkScheme(["1"], { "1": [{ kind: "regex", value: "(", tolerance: 0, marks: 1 }] }).error,
    ).toMatch(/not a valid regular expression/);
    expect(
      validateMarkScheme(["1"], { "1": [{ kind: "text", value: "mole", tolerance: 0, marks: 0 }] }).error,
    ).toMatch(/greater than 0/);
  });
});
