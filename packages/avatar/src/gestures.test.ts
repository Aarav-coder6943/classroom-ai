import { describe, expect, it } from "vitest";
import { GESTURES, GESTURE_NAMES, NEUTRAL_POSE, sampleGesture } from "./gestures";

describe("gesture engine", () => {
  it("exposes the eight gestures the teacher tool advertises", () => {
    expect(new Set(GESTURE_NAMES)).toEqual(
      new Set([
        "wave", "nod", "think", "point_to_board",
        "write_on_board", "explain", "applaud", "caution",
      ]),
    );
  });

  it("starts from neutral at u=0 and returns to neutral at u=1", () => {
    for (const name of GESTURE_NAMES) {
      const spec = GESTURES[name];
      const start = sampleGesture(spec, 0);
      const end = sampleGesture(spec, 1);
      expect(start.rShoulder).toBeCloseTo(NEUTRAL_POSE.rShoulder, 5);
      expect(end.headPitch).toBeCloseTo(NEUTRAL_POSE.headPitch, 5);
      expect(end.rShoulder).toBeCloseTo(NEUTRAL_POSE.rShoulder, 5);
    }
  });

  it("the wave actually raises the right arm mid-gesture", () => {
    const mid = sampleGesture(GESTURES.wave, 0.4);
    expect(mid.rShoulder).toBeLessThan(-1.5); // raised above shoulder height
    const low = sampleGesture(GESTURES.wave, 0.0);
    expect(low.rShoulder).toBeGreaterThan(-0.5);
  });

  it("point_to_board turns the torso toward +x (the whiteboard side)", () => {
    const pose = sampleGesture(GESTURES.point_to_board, 0.5);
    expect(pose.torsoYaw).toBeGreaterThan(0.2);
    expect(pose.headYaw).toBeGreaterThan(0.2);
  });

  it("clamps out-of-range time instead of extrapolating", () => {
    const before = sampleGesture(GESTURES.nod, -1);
    const after = sampleGesture(GESTURES.nod, 2);
    expect(before.headPitch).toBeCloseTo(0, 5);
    expect(after.headPitch).toBeCloseTo(0, 5);
  });

  it("samples are continuous (no pose jumps between adjacent frames)", () => {
    const spec = GESTURES.applaud;
    let previous = sampleGesture(spec, 0);
    for (let u = 0.02; u <= 1; u += 0.02) {
      const current = sampleGesture(spec, u);
      for (const key of Object.keys(current) as (keyof typeof current)[]) {
        expect(Math.abs(current[key] - previous[key])).toBeLessThan(0.5);
      }
      previous = current;
    }
  });
});
