/**
 * Lip-sync driver.
 *
 * The mouth is driven by real speech timing, not a decorative wiggle:
 *
 *  - When the browser reports `boundary` events (word/char positions from
 *    SpeechSynthesis), each spoken character maps to a viseme openness value
 *    (vowels open the mouth, labials such as m/b/p close it).
 *  - When a browser emits no boundary events, a syllable-rate cadence
 *    (~4.5 Hz) keeps the mouth moving while speaking; it stops the moment
 *    speech stops.
 *
 * Smoothing happens in `tick(dt)`, called once per animation frame.
 */

const VOWEL_OPENNESS: Record<string, number> = {
  a: 1.0, e: 0.85, i: 0.7, o: 0.9, u: 0.6,
  y: 0.5,
};

const CLOSED_SET = new Set(["m", "b", "p", "f", "v"]);

/** Target mouth openness for a spoken character (0..1). */
export function visemeOpenness(ch: string): number {
  const c = ch.toLowerCase();
  if (VOWEL_OPENNESS[c] !== undefined) return VOWEL_OPENNESS[c];
  if (CLOSED_SET.has(c)) return 0.06;
  if (/[0-9]/.test(c)) return 0.45;
  if (/\s|[,.;:!?'"]/.test(c)) return 0.0;
  return 0.4; // consonant mid-open
}

export type LipSyncDriver = {
  /** Call when a utterance starts being spoken. */
  start(): void;
  /** Call when speech ends or is interrupted. */
  stop(): void;
  /** Call from SpeechSynthesis onboundary(charIndex). */
  onBoundary(charIndex: number, text: string): void;
  /** Call once per animation frame; returns smoothed openness 0..1. */
  tick(dtSeconds: number, nowSeconds: number): number;
  readonly speaking: boolean;
  readonly openness: number;
};

const SMOOTHING = 16; // per-second approach rate
const SYLLABLE_HZ = 4.5;

export function createLipSyncDriver(): LipSyncDriver {
  let speaking = false;
  let target = 0;
  let value = 0;
  let phase = 0;
  let currentNow = 0; // advanced by tick(); keeps every clock consistent
  let lastChar = "";
  let boundarySeen = false; // true once the browser has emitted any boundary

  return {
    start() {
      speaking = true;
      phase = 0;
      boundarySeen = false;
      lastChar = "";
    },
    stop() {
      speaking = false;
      target = 0;
    },
    onBoundary(charIndex, text) {
      boundarySeen = true;
      const ch = text[charIndex] ?? " ";
      lastChar = ch;
      target = visemeOpenness(ch);
    },
    tick(dt, now) {
      currentNow = now;
      dt = Math.min(Math.max(dt, 0), 0.1); // clamp after tab switches
      if (speaking) {
        phase += dt * SYLLABLE_HZ * Math.PI * 2;
        if (boundarySeen) {
          // The browser drives us: hold the current viseme and let a light
          // syllable-rate breath modulate around it (a held vowel stays open;
          // a labial stays nearly shut) until the next boundary re-targets.
          const base = lastChar ? visemeOpenness(lastChar) : 0.5;
          target = base * (0.78 + 0.22 * Math.sin(phase));
        } else {
          // No boundary stream at all: synthesise a syllable-rate cadence.
          const cadence = 0.5 + 0.45 * Math.sin(phase);
          const consonantDip = lastChar && CLOSED_SET.has(lastChar.toLowerCase()) ? 0.3 : 1;
          target = cadence * consonantDip;
        }
      } else {
        target = 0;
      }
      value += (target - value) * Math.min(1, dt * SMOOTHING);
      if (value < 0.001) value = 0;
      return value;
    },
    get speaking() {
      return speaking;
    },
    get openness() {
      return value;
    },
  };
}
