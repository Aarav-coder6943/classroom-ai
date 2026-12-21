/**
 * Procedural gesture definitions for the teacher rig.
 *
 * A gesture is a timeline of poses interpolated from the neutral stance.
 * Poses are joint angles in radians for the character-space rig used by
 * `TeacherAvatar` (character faces +z; world +x is screen-right, where the
 * whiteboard sits — so `torsoYaw > 0` turns the teacher toward the board).
 */

export type Pose = {
  // arms — negative rShoulder swings the right arm outward (+screen right is -x side)
  rShoulder: number;
  rShoulderX: number;
  rElbow: number;
  lShoulder: number;
  lShoulderX: number;
  lElbow: number;
  // head & torso
  headPitch: number;
  headYaw: number;
  torsoYaw: number;
  browRaise: number;
};

export const NEUTRAL_POSE: Pose = {
  rShoulder: -0.1,
  rShoulderX: 0,
  rElbow: -0.18,
  lShoulder: 0.1,
  lShoulderX: 0,
  lElbow: -0.18,
  headPitch: 0,
  headYaw: 0,
  torsoYaw: 0,
  browRaise: 0,
};

export type GestureKeyframe = { t: number; pose: Partial<Pose> };

export type GestureSpec = {
  /** seconds */
  duration: number;
  keyframes: GestureKeyframe[];
};

const k = (t: number, pose: Partial<Pose>): GestureKeyframe => ({ t, pose });

export const GESTURES: Record<string, GestureSpec> = {
  wave: {
    duration: 1.6,
    keyframes: [
      k(0, { rShoulder: -0.1 }),
      k(0.18, { rShoulder: -2.35, rElbow: -0.4, browRaise: 0.3 }),
      k(0.32, { rShoulder: -2.7 }),
      k(0.44, { rShoulder: -2.3 }),
      k(0.56, { rShoulder: -2.7 }),
      k(0.68, { rShoulder: -2.3 }),
      k(0.8, { rShoulder: -2.65 }),
      k(1, {}),
    ],
  },
  nod: {
    duration: 0.9,
    keyframes: [
      k(0, {}),
      k(0.2, { headPitch: 0.2 }),
      k(0.38, { headPitch: -0.05 }),
      k(0.55, { headPitch: 0.17 }),
      k(0.72, { headPitch: -0.03 }),
      k(1, {}),
    ],
  },
  think: {
    duration: 2.0,
    keyframes: [
      k(0, {}),
      k(0.25, { lShoulder: 0.75, lShoulderX: -1.5, lElbow: -1.6, headPitch: 0.09, browRaise: 0.35, headYaw: -0.08 }),
      k(0.75, { lShoulder: 0.75, lShoulderX: -1.5, lElbow: -1.6, headPitch: 0.09, browRaise: 0.35, headYaw: -0.08 }),
      k(1, {}),
    ],
  },
  point_to_board: {
    duration: 2.2,
    keyframes: [
      k(0, {}),
      k(0.2, { lShoulder: 1.25, lShoulderX: -0.35, lElbow: -0.1, torsoYaw: 0.3, headYaw: 0.3, browRaise: 0.15 }),
      k(0.75, { lShoulder: 1.25, lShoulderX: -0.35, lElbow: -0.1, torsoYaw: 0.3, headYaw: 0.3, browRaise: 0.15 }),
      k(1, {}),
    ],
  },
  write_on_board: {
    duration: 1.8,
    keyframes: [
      k(0, {}),
      k(0.15, { lShoulder: 1.15, lShoulderX: -1.0, torsoYaw: 0.32, headYaw: 0.32 }),
      k(0.3, { lShoulder: 1.25, lShoulderX: -1.15, torsoYaw: 0.32, headYaw: 0.32 }),
      k(0.45, { lShoulder: 1.05, lShoulderX: -0.95, torsoYaw: 0.32, headYaw: 0.32 }),
      k(0.6, { lShoulder: 1.25, lShoulderX: -1.15, torsoYaw: 0.32, headYaw: 0.32 }),
      k(0.75, { lShoulder: 1.05, lShoulderX: -1.0, torsoYaw: 0.32, headYaw: 0.32 }),
      k(1, {}),
    ],
  },
  explain: {
    duration: 1.5,
    keyframes: [
      k(0, {}),
      k(0.25, { rShoulder: -0.55, rElbow: -0.7, lShoulder: 0.55, lElbow: -0.7, browRaise: 0.25 }),
      k(0.6, { rShoulder: -0.45, rElbow: -0.5, lShoulder: 0.45, lElbow: -0.5, browRaise: 0.2 }),
      k(1, {}),
    ],
  },
  applaud: {
    duration: 1.4,
    keyframes: [
      k(0, {}),
      k(0.15, { rShoulder: -1.15, rShoulderX: -1.25, lShoulder: 1.15, lShoulderX: -1.25, browRaise: 0.25 }),
      k(0.3, { rShoulderX: -1.05, lShoulderX: -1.05 }),
      k(0.42, { rShoulderX: -1.3, lShoulderX: -1.3 }),
      k(0.54, { rShoulderX: -1.05, lShoulderX: -1.05 }),
      k(0.66, { rShoulderX: -1.3, lShoulderX: -1.3 }),
      k(0.78, { rShoulderX: -1.08, lShoulderX: -1.08 }),
      k(1, {}),
    ],
  },
  caution: {
    duration: 1.6,
    keyframes: [
      k(0, {}),
      k(0.2, { rShoulder: -0.7, rElbow: -0.9, browRaise: -0.2, headYaw: -0.1 }),
      k(0.7, { rShoulder: -0.7, rElbow: -0.9, browRaise: -0.2, headYaw: -0.1 }),
      k(1, {}),
    ],
  },
};

export const GESTURE_NAMES = Object.keys(GESTURES);

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smoothstep between keyframes so poses never snap. */
function ease(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Sample a gesture at normalised time u ∈ [0, 1].
 * Returns absolute pose values (unspecified fields fall back to the previous
 * keyframe, then to NEUTRAL_POSE).
 */
export function sampleGesture(spec: GestureSpec, u: number): Pose {
  const clamped = Math.min(1, Math.max(0, u));
  const frames = spec.keyframes;
  if (frames.length === 0) return { ...NEUTRAL_POSE };

  // Resolve keyframes cumulatively: each non-empty pose merges over the
  // running pose; an EMPTY pose ({}) explicitly resets to NEUTRAL_POSE, which
  // is how gestures return the rig to its resting stance.
  const resolved: Pose[] = [];
  let accumulated: Pose = { ...NEUTRAL_POSE };
  for (const frame of frames) {
    const isEmpty = Object.keys(frame.pose).length === 0;
    accumulated = isEmpty ? { ...NEUTRAL_POSE } : { ...accumulated, ...frame.pose };
    resolved.push({ ...accumulated });
  }

  let index = 0;
  while (index < frames.length - 1 && frames[index + 1].t < clamped) index++;
  const from = resolved[index];
  const to = resolved[Math.min(index + 1, resolved.length - 1)];
  const span = (frames[Math.min(index + 1, frames.length - 1)].t - frames[index].t) || 1;
  const local = ease(Math.min(1, Math.max(0, (clamped - frames[index].t) / span)));

  return {
    rShoulder: lerp(from.rShoulder, to.rShoulder, local),
    rShoulderX: lerp(from.rShoulderX, to.rShoulderX, local),
    rElbow: lerp(from.rElbow, to.rElbow, local),
    lShoulder: lerp(from.lShoulder, to.lShoulder, local),
    lShoulderX: lerp(from.lShoulderX, to.lShoulderX, local),
    lElbow: lerp(from.lElbow, to.lElbow, local),
    headPitch: lerp(from.headPitch, to.headPitch, local),
    headYaw: lerp(from.headYaw, to.headYaw, local),
    torsoYaw: lerp(from.torsoYaw, to.torsoYaw, local),
    browRaise: lerp(from.browRaise, to.browRaise, local),
  };
}
