/**
 * Cross-language contract test: the TypeScript protocol must match the Python
 * protocol. If you add an event on one side, add it to the other.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLIENT_EVENT_TYPES,
  Hello,
  ServerEvent,
  SERVER_EVENT_TYPES,
  parseServerEvent,
} from "./protocol";

const PYTHON_PROTOCOL = resolve(
  __dirname,
  "../../../services/teacher-agent/src/teacher_agent/protocol.py",
);

function pythonSource(): string {
  return readFileSync(PYTHON_PROTOCOL, "utf8");
}

describe("protocol parity with Python", () => {
  it("client event names exist in both implementations", () => {
    const src = pythonSource();
    for (const name of CLIENT_EVENT_TYPES) {
      expect(src, `python missing client event ${name}`).toContain(`"${name}"`);
    }
  });

  it("server event names exist in both implementations", () => {
    const src = pythonSource();
    for (const name of SERVER_EVENT_TYPES) {
      expect(src, `python missing server event ${name}`).toContain(
        `Literal["${name}"]`,
      );
    }
  });

  it("protocol version matches", () => {
    expect(pythonSource()).toContain("PROTOCOL_VERSION = 1");
  });
});

describe("server event parsing", () => {
  it("accepts a valid session_ready frame", () => {
    const parsed = parseServerEvent(
      JSON.stringify({
        type: "session_ready",
        session_id: "abc",
        mode: "study",
        personality: "friendly_tutor",
        teacher_name: "Ms. Priya Sharma",
        provider_configured: true,
        history: [],
        context: {
          subject_code: null,
          topic_id: null,
          topic_name: null,
          weak_topics: [],
          provider_configured: true,
        },
      }),
    );
    expect(parsed?.type).toBe("session_ready");
  });

  it("rejects malformed and unknown frames", () => {
    expect(parseServerEvent("not json")).toBeNull();
    expect(parseServerEvent('{"type":"launch_missiles"}')).toBeNull();
    expect(parseServerEvent('{"type":"assistant_delta","turn_id":"t"}')).toBeNull(); // missing text
  });

  it("parses every server event discriminator", () => {
    const frame: Record<string, Record<string, unknown>> = {
      whiteboard: { turn_id: "t", command: { kind: "clear", id: "x" } },
      gesture: { turn_id: "t", name: "nod" },
      error: { code: "x", message: "y" },
      turn_cancelled: { turn_id: "t" },
      assistant_delta: { turn_id: "t", text: "hi" },
      assistant_message: { turn_id: "t", text: "hi" },
      context_update: { context: {} },
      pong: {},
    };
    for (const [type, rest] of Object.entries(frame)) {
      expect(parseServerEvent(JSON.stringify({ type, ...rest }))?.type).toBe(type);
    }
  });
});

describe("hello defaults", () => {
  it("fills defaults the same way the Python Hello model does", () => {
    const hello = Hello.parse({ type: "hello" });
    expect(hello.mode).toBe("study");
    expect(hello.personality).toBe("friendly_tutor");
    expect(hello.protocol_version).toBe(1);
  });

  it("ServerEvent union covers every declared server event type", () => {
    // guards against adding a name to SERVER_EVENT_TYPES without a schema
    expect(ServerEvent.options).toHaveLength(SERVER_EVENT_TYPES.length);
  });
});
