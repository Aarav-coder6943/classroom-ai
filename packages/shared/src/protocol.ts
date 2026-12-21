/**
 * Classroom WebSocket protocol — TypeScript mirror of
 * services/teacher-agent/src/teacher_agent/protocol.py
 *
 * The parity test (src/protocol.parity.test.ts) reads the Python file and
 * fails if an event name exists on one side only.
 */
import { z } from "zod";

export const PROTOCOL_VERSION = 1;

export const RoomMode = z.enum(["study", "exam"]);
export type RoomMode = z.infer<typeof RoomMode>;

export const Personality = z.enum([
  "friendly_tutor",
  "schoolteacher",
  "strict_professor",
  "invigilator",
]);
export type Personality = z.infer<typeof Personality>;

// ---------------------------------------------------------------------------
// Client → server
// ---------------------------------------------------------------------------

export const Hello = z.object({
  type: z.literal("hello"),
  token: z.string().default(""),
  mode: RoomMode.default("study"),
  personality: Personality.default("friendly_tutor"),
  subject_code: z.string().nullish(),
  topic_id: z.string().nullish(),
  student_id: z.string().nullish(),
  protocol_version: z.number().default(PROTOCOL_VERSION),
});

export const UserMessage = z.object({
  type: z.literal("user_message"),
  turn_id: z.string().min(1),
  text: z.string().min(1).max(8000),
});

export const UserInterim = z.object({
  type: z.literal("user_interim"),
  turn_id: z.string().min(1),
  text: z.string().max(8000),
});

export const Interrupt = z.object({
  type: z.literal("interrupt"),
  turn_id: z.string().min(1),
  reason: z.string().default("barge_in"),
});

export const Ping = z.object({ type: z.literal("ping") });

export const ClientEvent = z.discriminatedUnion("type", [
  Hello,
  UserMessage,
  UserInterim,
  Interrupt,
  Ping,
]);
export type ClientEvent = z.infer<typeof ClientEvent>;

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

export const SessionContext = z.object({
  subject_code: z.string().nullable().default(null),
  topic_id: z.string().nullable().default(null),
  topic_name: z.string().nullable().default(null),
  weak_topics: z.array(z.string()).default([]),
  provider_configured: z.boolean().default(false),
});
export type SessionContext = z.infer<typeof SessionContext>;

export const SessionReady = z.object({
  type: z.literal("session_ready"),
  session_id: z.string(),
  mode: RoomMode,
  personality: Personality,
  teacher_name: z.string(),
  provider_configured: z.boolean(),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string() }))
    .default([]),
  context: SessionContext,
});
export type SessionReady = z.infer<typeof SessionReady>;

export const AssistantDelta = z.object({
  type: z.literal("assistant_delta"),
  turn_id: z.string(),
  text: z.string(),
});

export const AssistantMessage = z.object({
  type: z.literal("assistant_message"),
  turn_id: z.string(),
  text: z.string(),
});

export const WhiteboardEvent = z.object({
  type: z.literal("whiteboard"),
  turn_id: z.string(),
  command: z.record(z.string(), z.unknown()),
});

export const GestureEvent = z.object({
  type: z.literal("gesture"),
  turn_id: z.string(),
  name: z.string(),
  intensity: z.number().default(0.6),
});

export const ContextUpdate = z.object({
  type: z.literal("context_update"),
  context: SessionContext,
});

export const TurnCancelled = z.object({
  type: z.literal("turn_cancelled"),
  turn_id: z.string(),
});

export const ErrorEvent = z.object({
  type: z.literal("error"),
  code: z.string(),
  message: z.string(),
  recoverable: z.boolean().default(true),
  turn_id: z.string().nullish(),
});

export const Pong = z.object({ type: z.literal("pong") });

export const ServerEvent = z.discriminatedUnion("type", [
  SessionReady,
  AssistantDelta,
  AssistantMessage,
  WhiteboardEvent,
  GestureEvent,
  ContextUpdate,
  TurnCancelled,
  ErrorEvent,
  Pong,
]);
export type ServerEvent = z.infer<typeof ServerEvent>;

/** Parse an incoming raw frame; returns null for invalid/unknown frames. */
export function parseServerEvent(raw: string): ServerEvent | null {
  try {
    const data: unknown = JSON.parse(raw);
    const parsed = ServerEvent.safeParse(data);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Stable frame names, asserted against the Python implementation in tests. */
export const CLIENT_EVENT_TYPES = [
  "hello",
  "user_message",
  "user_interim",
  "interrupt",
  "ping",
] as const;

export const SERVER_EVENT_TYPES = [
  "session_ready",
  "assistant_delta",
  "assistant_message",
  "whiteboard",
  "gesture",
  "context_update",
  "turn_cancelled",
  "error",
  "pong",
] as const;
