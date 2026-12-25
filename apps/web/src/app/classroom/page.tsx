"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { newTurnId, type ServerEvent } from "@classroom/shared";
import AvatarStage from "@/components/AvatarStage";
import AuthGate from "@/components/AuthGate";
import AuthMenu from "@/components/AuthMenu";
import ChatPanel, { type ChatActions } from "@/components/ChatPanel";
import Whiteboard from "@/components/Whiteboard";
import ThemeToggle from "@/components/ThemeToggle";
import { ClassroomSocket, classroomWsUrl } from "@/lib/ws";
import { SpeechPipeline, recognitionSupported } from "@/lib/speech";
import { getSessionToken } from "@/lib/supabase";
import { useSessionStore } from "@/stores/sessionStore";
import { useConversationStore } from "@/stores/conversationStore";
import { useBoardStore } from "@/stores/boardStore";
import { useAvatarStore } from "@/stores/avatarStore";

export default function ClassroomPage() {
  return (
    <AuthGate>
      <ClassroomRoom />
    </AuthGate>
  );
}

function ClassroomRoom() {
  const router = useRouter();
  const {
    mode,
    personality,
    subjectCode,
    context,
    connection,
    sessionInfo,
    setConnection,
    setContext,
    setSessionInfo,
    setServerError,
  } = useSessionStore();

  const conv = useConversationStore;
  const convStatus = useConversationStore((s) => s.status);
  const applyBoard = useBoardStore((s) => s.apply);
  const fireGesture = useAvatarStore((s) => s.fire);
  const setLookAt = useAvatarStore((s) => s.setLookAt);
  const lookAt = useAvatarStore((s) => s.lookAt);

  const socketRef = useRef<ClassroomSocket | null>(null);
  const pipelineRef = useRef<SpeechPipeline | null>(null);
  const [lipSync, setLipSync] = useState<import("@classroom/avatar").LipSyncDriver | null>(null);
  const [micActive, setMicActive] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [socketReady, setSocketReady] = useState(false);
  const lookTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const micSupported = useMemo(() => recognitionSupported(), []);

  // board attention: the teacher turns to the board when she writes, and
  // back to the student a few seconds later
  const glanceAtBoard = useCallback(() => {
    setLookAt("board");
    if (lookTimerRef.current) clearTimeout(lookTimerRef.current);
    lookTimerRef.current = setTimeout(() => setLookAt("camera"), 5000);
  }, [setLookAt]);

  // ---------------------------------------------------------------------
  // speech pipeline (created once; callbacks read latest stores)
  // ---------------------------------------------------------------------
  useEffect(() => {
    const pipeline = new SpeechPipeline({
      onInterim: (text) => conv.getState().setInterim(text),
      onFinal: (text) => {
        if (!text) return;
        // barge-in: final transcript while the teacher speaks cancels her audio
        sendRef.current.interrupt();
        sendRef.current.sendText(text);
      },
      onRecognitionError: (_code, message) => {
        setMicError(message);
        setMicActive(false);
      },
      onSpeechStart: () => setMicActive(true),
      onSpeechEnd: () => setMicActive(false),
      onSpeakingChange: (isSpeaking) => {
        setSpeaking(isSpeaking);
        conv.getState().setStatus(isSpeaking ? "speaking" : "idle");
      },
    });
    pipelineRef.current = pipeline;
    setLipSync(pipeline.lipSync);
    return () => {
      pipeline.dispose();
      pipelineRef.current = null;
      setLipSync(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------------------------------------------------------------
  // server event routing
  // ---------------------------------------------------------------------
  const handleEvent = useCallback(
    (event: ServerEvent) => {
      const conversation = conv.getState();
      switch (event.type) {
        case "session_ready": {
          setSessionInfo(event);
          conversation.loadHistory(event.history);
          setSocketReady(true);
          setServerError(null);
          break;
        }
        case "assistant_delta": {
          conversation.beginAssistantTurn(event.turn_id);
          conversation.appendDelta(event.turn_id, event.text);
          pipelineRef.current?.pushDelta(event.text);
          break;
        }
        case "assistant_message": {
          conversation.finalizeAssistant(event.turn_id, event.text);
          pipelineRef.current?.finishTurn(event.text);
          break;
        }
        case "whiteboard": {
          applyBoard(event.command);
          glanceAtBoard();
          break;
        }
        case "gesture": {
          fireGesture(event.name, event.intensity);
          if (event.name === "point_to_board" || event.name === "write_on_board") {
            setLookAt("board");
            setTimeout(() => setLookAt("camera"), 4500);
          }
          break;
        }
        case "context_update":
          setContext(event.context);
          break;
        case "turn_cancelled":
          conversation.finalizeAssistant(event.turn_id, conversation.streamingText);
          break;
        case "error":
          conversation.setError(event.code, event.message);
          if (!event.recoverable) setServerError(event.message);
          break;
        case "pong":
          break;
      }
    },
    [applyBoard, conv, fireGesture, glanceAtBoard, setContext, setServerError, setLookAt, setSessionInfo],
  );

  // ---------------------------------------------------------------------
  // socket lifecycle
  // ---------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    let socket: ClassroomSocket | null = null;

    const connect = async () => {
      const token = await getSessionToken();
      if (cancelled) return;
      socket = new ClassroomSocket(
        classroomWsUrl(),
        { mode, personality, subjectCode, token },
        {
          onEvent: handleEvent,
          onStatus: (status) => {
            if (status === "connected") setConnection("connected");
            else if (status === "reconnecting") setConnection("reconnecting");
            else if (status === "connecting") setConnection("connecting");
            else if (status === "closed") setConnection("closed");
            else setConnection("error");
          },
        },
      );
      socketRef.current = socket;
      socket.connect();
    };

    void connect();

    // heartbeat keeps proxies from dropping the idle classroom socket
    const heartbeat = setInterval(() => {
      socketRef.current?.send({ type: "ping" });
    }, 25_000);

    return () => {
      cancelled = true;
      clearInterval(heartbeat);
      socket?.close();
      socketRef.current = null;
      setSocketReady(false);
    };
    // reconnect only when the room setup changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, personality, subjectCode]);

  // exam rooms belong on /exam — redirect if someone lands here in exam mode
  useEffect(() => {
    if (mode === "exam") router.replace("/exam");
  }, [mode, router]);

  // ---------------------------------------------------------------------
  // actions
  // ---------------------------------------------------------------------
  const sendText = useCallback(
    (text: string) => {
      const conversation = conv.getState();
      conversation.pushUser(text);
      conversation.setStatus("thinking");
      const turnId = newTurnId();
      const sent = socketRef.current?.send({ type: "user_message", turn_id: turnId, text }) ?? false;
      if (!sent) {
        conversation.setError("offline", "Not connected to the classroom server — your message was not sent.");
        conversation.setStatus("idle");
      }
    },
    [conv],
  );

  const interrupt = useCallback(() => {
    pipelineRef.current?.cancelSpeech();
    const { streamingTurnId, streamingText } = conv.getState();
    if (streamingTurnId) {
      socketRef.current?.send({ type: "interrupt", turn_id: streamingTurnId, reason: "barge_in" });
      conv.getState().finalizeAssistant(streamingTurnId, streamingText);
    }
  }, [conv]);

  const toggleMic = useCallback(() => {
    const pipeline = pipelineRef.current;
    if (!pipeline) return;
    setMicError(null);
    if (pipeline.micActive) {
      pipeline.stopListening();
      setMicActive(false);
    } else {
      // starting to speak is itself an interruption of any ongoing answer
      if (pipeline.speaking) interrupt();
      const started = pipeline.startListening();
      setMicActive(started);
      if (started) conv.getState().setStatus("listening");
    }
  }, [conv, interrupt]);

  // keep a stable ref for the recognition callback (avoids stale closures)
  const sendRef = useRef({ sendText, interrupt });
  useEffect(() => {
    sendRef.current = { sendText, interrupt };
  }, [sendText, interrupt]);

  // ---------------------------------------------------------------------
  // status label
  // ---------------------------------------------------------------------
  const statusLabel = (() => {
    if (speaking) return "Teacher is speaking — press Stop or talk to interrupt";
    if (micActive) return "Listening… speak naturally";
    if (convStatus === "thinking") return "Teacher is thinking…";
    if (convStatus === "connecting") return "Connecting…";
    if (!socketReady) return "Waiting for the classroom server…";
    if (micError) return micError;
    return micSupported ? "Mic off" : "Speech recognition unavailable — type your message";
  })();

  const actions: ChatActions = {
    sendText,
    interrupt,
    toggleMic,
    micActive,
    micSupported,
    speaking,
    statusLabel,
  };

  return (
    <main className="flex h-dvh flex-col overflow-hidden">
      {/* top bar */}
      <header
        className="flex shrink-0 items-center justify-between gap-4 border-b px-4 py-2.5 sm:px-6"
        style={{ borderColor: "var(--line)", background: "var(--bg-raised)" }}
      >
        <div className="flex items-center gap-3">
          <Link href="/" className="btn" style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }}>
            ← Rooms
          </Link>
          <div>
            <p className="text-sm font-semibold">Study room</p>
            <p className="text-[0.72rem]" style={{ color: "var(--text-mute)" }}>
              {sessionInfo?.teacher_name ?? "…"} · {personality.replace("_", " ")}
              {subjectCode ? ` · ${subjectCode}` : ""}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="chip" aria-live="polite">
            <span
              aria-hidden
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                display: "inline-block",
                background: connection === "connected" ? "var(--good)" : "var(--warn)",
              }}
            />
            {connection}
          </span>
          <span className="chip">
            {context?.topic_name ?? (context?.weak_topics?.length ? `Review: ${context.weak_topics[0]}` : "no topic yet")}
          </span>
          <Link href="/progress" className="btn" style={{ padding: "0.3rem 0.7rem", fontSize: "0.78rem" }}>
            Your record
          </Link>
          <AuthMenu />
          <ThemeToggle />
        </div>
      </header>

      {micError && (
        <div
          className="flex items-center justify-between gap-3 px-4 py-2 text-xs sm:px-6"
          style={{ background: "color-mix(in srgb, var(--warn) 16%, transparent)", color: "var(--warn)" }}
          role="alert"
        >
          <span>{micError}</span>
          <button type="button" className="btn" style={{ padding: "0.15rem 0.55rem", fontSize: "0.72rem" }} onClick={() => setMicError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* stage + board + conversation */}
      <div className="grid min-h-0 flex-1 gap-4 p-4 sm:px-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,0.9fr)]">
        <div className="panel min-h-0 overflow-hidden">
          <AvatarStage lipSync={lipSync} lookAt={lookAt} />
        </div>
        <div className="min-h-0">
          <Whiteboard />
        </div>
        <div className="min-h-0">
          <ChatPanel actions={actions} />
        </div>
      </div>
    </main>
  );
}
