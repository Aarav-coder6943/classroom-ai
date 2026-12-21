import {
  PROTOCOL_VERSION,
  parseServerEvent,
  type ClientEvent,
  type Personality,
  type RoomMode,
  type ServerEvent,
} from "@classroom/shared";

export type SocketHandlers = {
  onEvent: (event: ServerEvent) => void;
  onStatus: (status: SocketStatus) => void;
};

export type SocketStatus = "connecting" | "connected" | "reconnecting" | "closed" | "error";

type HelloOptions = {
  mode: RoomMode;
  personality: Personality;
  subjectCode?: string | null;
  topicId?: string | null;
  token: string;
  studentId?: string | null;
};

/**
 * Classroom WebSocket client with bounded exponential reconnect.
 * The caller re-sends `hello` semantics through `connect()` — a reconnect
 * creates a fresh server session (history is restored from the server's
 * session-ready frame where available).
 */
export class ClassroomSocket {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly url: string,
    private readonly hello: HelloOptions,
    private readonly handlers: SocketHandlers,
  ) {}

  connect(): void {
    this.closedByUser = false;
    this.open();
  }

  private open(): void {
    this.handlers.onStatus(this.attempt === 0 ? "connecting" : "reconnecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.handlers.onStatus("error");
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      const hello: ClientEvent = {
        type: "hello",
        token: this.hello.token,
        mode: this.hello.mode,
        personality: this.hello.personality,
        subject_code: this.hello.subjectCode ?? null,
        topic_id: this.hello.topicId ?? null,
        student_id: this.hello.studentId ?? null,
        protocol_version: PROTOCOL_VERSION,
      };
      ws.send(JSON.stringify(hello));
      this.handlers.onStatus("connected");
    };

    ws.onmessage = (raw) => {
      const event = parseServerEvent(String(raw.data));
      if (event) this.handlers.onEvent(event);
    };

    ws.onerror = () => {
      this.handlers.onStatus("error");
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.closedByUser) {
        this.handlers.onStatus("closed");
        return;
      }
      this.handlers.onStatus("reconnecting");
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.closedByUser) return;
    this.attempt += 1;
    if (this.attempt > 6) {
      this.handlers.onStatus("error");
      return;
    }
    const delay = Math.min(8000, 500 * 2 ** (this.attempt - 1));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  send(event: ClientEvent): boolean {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(event));
      return true;
    }
    return false;
  }

  close(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}

export function classroomWsUrl(): string {
  const base =
    process.env.NEXT_PUBLIC_API_URL?.replace(/^http/, "ws") ?? "ws://127.0.0.1:8000";
  return `${base}/ws/classroom`;
}
