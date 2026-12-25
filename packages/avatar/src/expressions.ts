/**
 * Facial expressions for the procedural teacher rig.
 *
 * Expressions are driven by real session events — the gesture that is playing
 * and whether the teacher is speaking — and are blended smoothly by
 * `TeacherAvatar`. Values are rig-level targets kept inside safe ranges for
 * the primitives (brows, eyelids, mouth).
 */

export type ExpressionName =
  | "attentive"
  | "engaged"
  | "warm"
  | "happy"
  | "thinking"
  | "focused"
  | "concerned";

export type ExpressionParams = {
  /** Extra brow lift, roughly -1..1 (added on top of gesture poses). */
  browRaise: number;
  /** Brow tilt: +1 lifts the inner ends (concern/sympathy), -1 lowers them (focus). */
  browTilt: number;
  /** Mouth curve: +1 smile, -1 worried downturn, 0 level. */
  smile: number;
  /** Eye openness multiplier around 1 (1 = neutral). */
  eyeOpen: number;
};

export const NEUTRAL_EXPRESSION: ExpressionParams = {
  browRaise: 0,
  browTilt: 0,
  smile: 0,
  eyeOpen: 1,
};

export const EXPRESSIONS: Record<ExpressionName, ExpressionParams> = {
  // listening quietly, a slight friendly smile
  attentive: { browRaise: 0.05, browTilt: 0.1, smile: 0.15, eyeOpen: 1 },
  // explaining aloud
  engaged: { browRaise: 0.2, browTilt: 0.1, smile: 0.35, eyeOpen: 1 },
  // greeting or encouraging
  warm: { browRaise: 0.2, browTilt: 0.2, smile: 0.6, eyeOpen: 0.96 },
  // praise (correct answer, applause)
  happy: { browRaise: 0.35, browTilt: 0.15, smile: 0.95, eyeOpen: 0.86 },
  // pondering a student's question
  thinking: { browRaise: 0.2, browTilt: -0.2, smile: 0, eyeOpen: 0.94 },
  // pointing at the board / writing / worked example
  focused: { browRaise: 0.1, browTilt: -0.55, smile: 0.05, eyeOpen: 1 },
  // warning about a common mistake
  concerned: { browRaise: 0.15, browTilt: 0.85, smile: -0.55, eyeOpen: 1.04 },
};

export const EXPRESSION_NAMES = Object.keys(EXPRESSIONS) as ExpressionName[];

/** Which expression each gesture holds while it plays. */
export const GESTURE_EXPRESSIONS: Record<string, ExpressionName> = {
  wave: "warm",
  nod: "happy",
  think: "thinking",
  point_to_board: "focused",
  write_on_board: "focused",
  explain: "engaged",
  applaud: "happy",
  caution: "concerned",
};

export type ExpressionInput = {
  /** Name of a gesture that is currently playing, if any. */
  gesture?: string | null;
  /** True while the teacher is speaking (lip-sync active). */
  speaking?: boolean;
  /** Explicit override from the host UI. */
  override?: ExpressionName | null;
};

/** Decide the expression target for the current moment. */
export function resolveExpression(input: ExpressionInput = {}): ExpressionName {
  if (input.override && input.override in EXPRESSIONS) return input.override;
  if (input.gesture && input.gesture in GESTURE_EXPRESSIONS) {
    return GESTURE_EXPRESSIONS[input.gesture];
  }
  return input.speaking ? "engaged" : "attentive";
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Blend two expression parameter sets (t=0 → a, t=1 → b). */
export function blendExpression(
  a: ExpressionParams,
  b: ExpressionParams,
  t: number,
): ExpressionParams {
  const k = clamp(t, 0, 1);
  return {
    browRaise: a.browRaise + (b.browRaise - a.browRaise) * k,
    browTilt: a.browTilt + (b.browTilt - a.browTilt) * k,
    smile: a.smile + (b.smile - a.smile) * k,
    eyeOpen: a.eyeOpen + (b.eyeOpen - a.eyeOpen) * k,
  };
}
