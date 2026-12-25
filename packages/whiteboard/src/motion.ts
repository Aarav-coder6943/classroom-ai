/**
 * Motion planning for whiteboard commands.
 *
 * Every content command carries an `animate` flag (default true). The client
 * honours it together with the user's reduced-motion preference; the timing
 * lives here so it can be unit-tested without a browser.
 */
import type { WhiteboardCommand } from "./commands";

export type ContentCommand = Extract<
  WhiteboardCommand,
  { kind: "write_equation" | "plot_graph" | "draw_diagram" }
>;

export const REVEAL_MIN_MS = 450;
export const REVEAL_MAX_MS = 1400;
/** How long a removed board item stays mounted for its exit animation. */
export const EXIT_DURATION_MS = 220;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Entrance motion plays only when requested by the teacher (animate !== false)
 * AND allowed by the user's reduced-motion preference.
 */
export function shouldAnimate(
  command: { animate?: boolean } | null | undefined,
  reducedMotion: boolean,
): boolean {
  return !reducedMotion && command?.animate !== false;
}

/**
 * Total entrance duration in milliseconds. `0` means "render immediately"
 * (animate=false or reduced motion).
 */
export function revealDurationMs(
  command: ContentCommand,
  reducedMotion: boolean,
): number {
  if (!shouldAnimate(command, reducedMotion)) return 0;
  switch (command.kind) {
    case "write_equation":
      // longer formulas take longer to "write", within a readable bound
      return Math.round(
        clamp(420 + command.latex.length * 24, REVEAL_MIN_MS, REVEAL_MAX_MS),
      );
    case "plot_graph":
      return 720;
    case "draw_diagram":
      return Math.round(
        clamp(300 + command.shapes.length * 95, REVEAL_MIN_MS, REVEAL_MAX_MS),
      );
  }
}

export type ShapeTiming = { delayMs: number; durationMs: number };

/**
 * Staggered timing for one shape of a diagram: shapes appear in order across
 * the reveal window, each fading in over its own slot.
 */
export function shapeTiming(
  index: number,
  total: number,
  revealMs: number,
): ShapeTiming {
  if (revealMs <= 0 || total <= 0) return { delayMs: 0, durationMs: 0 };
  const safeIndex = clamp(index, 0, total - 1);
  const slot = revealMs / total;
  return {
    delayMs: Math.round(safeIndex * slot),
    durationMs: Math.round(clamp(slot * 1.3, 120, revealMs)),
  };
}
