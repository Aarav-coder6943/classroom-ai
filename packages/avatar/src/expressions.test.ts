import { describe, expect, it } from "vitest";
import {
  EXPRESSIONS,
  EXPRESSION_NAMES,
  GESTURE_EXPRESSIONS,
  NEUTRAL_EXPRESSION,
  blendExpression,
  resolveExpression,
} from "./expressions";
import { GESTURE_NAMES } from "./gestures";

describe("facial expressions", () => {
  it("maps every gesture the teacher can play to a defined expression", () => {
    expect(new Set(Object.keys(GESTURE_EXPRESSIONS))).toEqual(
      new Set(GESTURE_NAMES),
    );
    for (const name of Object.values(GESTURE_EXPRESSIONS)) {
      expect(EXPRESSIONS[name]).toBeTruthy();
    }
  });

  it("keeps every expression inside safe rig ranges", () => {
    for (const name of EXPRESSION_NAMES) {
      const e = EXPRESSIONS[name];
      expect(e.browRaise).toBeGreaterThanOrEqual(-1);
      expect(e.browRaise).toBeLessThanOrEqual(1);
      expect(e.browTilt).toBeGreaterThanOrEqual(-1);
      expect(e.browTilt).toBeLessThanOrEqual(1);
      expect(e.smile).toBeGreaterThanOrEqual(-1);
      expect(e.smile).toBeLessThanOrEqual(1);
      expect(e.eyeOpen).toBeGreaterThanOrEqual(0.5);
      expect(e.eyeOpen).toBeLessThanOrEqual(1.2);
    }
  });

  it("gives happy a real smile and concerned a frown with raised inner brows", () => {
    expect(EXPRESSIONS.happy.smile).toBeGreaterThan(0.7);
    expect(EXPRESSIONS.concerned.smile).toBeLessThan(0);
    expect(EXPRESSIONS.concerned.browTilt).toBeGreaterThan(0.5);
    expect(EXPRESSIONS.focused.browTilt).toBeLessThan(0);
  });

  it("resolves gesture, speech and override in the right order", () => {
    expect(resolveExpression()).toBe("attentive");
    expect(resolveExpression({ speaking: true })).toBe("engaged");
    expect(resolveExpression({ gesture: "applaud", speaking: true })).toBe("happy");
    expect(resolveExpression({ gesture: "think" })).toBe("thinking");
    expect(resolveExpression({ gesture: "unknown_gesture", speaking: true })).toBe("engaged");
    expect(
      resolveExpression({ gesture: "applaud", speaking: true, override: "focused" }),
    ).toBe("focused");
  });

  it("blends between expressions with clamped t", () => {
    const a = EXPRESSIONS.attentive;
    const b = EXPRESSIONS.happy;
    expect(blendExpression(a, b, 0)).toEqual(a);
    expect(blendExpression(a, b, 1)).toEqual(b);
    const mid = blendExpression(a, b, 0.5);
    expect(mid.smile).toBeCloseTo((a.smile + b.smile) / 2, 6);
    expect(blendExpression(a, b, -1)).toEqual(a);
    expect(blendExpression(a, b, 2)).toEqual(b);
    expect(NEUTRAL_EXPRESSION).toEqual({
      browRaise: 0,
      browTilt: 0,
      smile: 0,
      eyeOpen: 1,
    });
  });
});
