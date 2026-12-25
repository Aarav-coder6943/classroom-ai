/**
 * Structured whiteboard commands — mirror of
 * services/teacher-agent/src/teacher_agent/agent/whiteboard_commands.py
 *
 * The teacher never sends drawing prose; the client executes these commands
 * deterministically.
 */
import { z } from "zod";

const id = z.string().default(() => Math.random().toString(36).slice(2, 14));
const Position = z.object({ x: z.number().default(0), y: z.number().default(0) });

const DiagramShape = z.object({
  type: z.enum(["line", "arrow", "rect", "circle", "text"]),
  x: z.number(),
  y: z.number(),
  x2: z.number().nullish(),
  y2: z.number().nullish(),
  w: z.number().nullish(),
  h: z.number().nullish(),
  label: z.string().nullish(),
});
export type DiagramShape = z.infer<typeof DiagramShape>;

export const WhiteboardCommand = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("write_equation"),
    id,
    latex: z.string().min(1).max(2000),
    label: z.string().nullish(),
    animate: z.boolean().default(true),
    position: Position.default({ x: 0, y: 0 }),
  }),
  z.object({
    kind: z.literal("plot_graph"),
    id,
    expression: z.string().min(1).max(500),
    x_min: z.number(),
    x_max: z.number(),
    y_min: z.number().nullable().default(null),
    y_max: z.number().nullable().default(null),
    label: z.string().nullish(),
    animate: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal("draw_diagram"),
    id,
    description: z.string().default(""),
    shapes: z.array(DiagramShape).min(1).max(60),
    position: Position.default({ x: 0, y: 0 }),
    animate: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal("highlight"),
    id,
    target_id: z.string().nullish(),
    note: z.string().nullish(),
  }),
  z.object({
    kind: z.literal("erase"),
    id,
    target_id: z.string().nullish(),
  }),
  z.object({
    kind: z.literal("clear"),
    id,
    scope: z.enum(["all", "teacher"]).default("all"),
  }),
]);

export type WhiteboardCommand = z.infer<typeof WhiteboardCommand>;

export function parseWhiteboardCommand(
  data: unknown,
): WhiteboardCommand | null {
  const parsed = WhiteboardCommand.safeParse(data);
  return parsed.success ? parsed.data : null;
}
