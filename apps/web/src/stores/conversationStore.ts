import { create } from "zustand";

export type ChatRole = "user" | "assistant";

export type ChatMessage = {
  id: string;
  role: ChatRole;
  text: string;
  /** true while assistant deltas are still arriving */
  streaming?: boolean;
};

export type ConversationStatus =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking";

type ConversationState = {
  messages: ChatMessage[];
  /** text of the assistant turn currently streaming */
  streamingText: string;
  streamingTurnId: string | null;
  /** live speech-recognition interim transcript */
  interim: string | null;
  status: ConversationStatus;
  lastError: { code: string; message: string } | null;

  reset: () => void;
  loadHistory: (history: { role: ChatRole; text: string }[]) => void;
  pushUser: (text: string) => void;
  beginAssistantTurn: (turnId: string) => void;
  appendDelta: (turnId: string, text: string) => void;
  finalizeAssistant: (turnId: string, text: string) => void;
  setInterim: (text: string | null) => void;
  setStatus: (status: ConversationStatus) => void;
  setError: (code: string, message: string) => void;
  clearError: () => void;
};

let idCounter = 0;
const nextId = () => `m_${Date.now().toString(36)}_${idCounter++}`;

export const useConversationStore = create<ConversationState>((set) => ({
  messages: [],
  streamingText: "",
  streamingTurnId: null,
  interim: null,
  status: "idle",
  lastError: null,

  reset: () =>
    set({
      messages: [],
      streamingText: "",
      streamingTurnId: null,
      interim: null,
      status: "idle",
      lastError: null,
    }),

  loadHistory: (history) =>
    set({
      messages: history.map((m) => ({ id: nextId(), role: m.role, text: m.text })),
    }),

  pushUser: (text) =>
    set((s) => ({ messages: [...s.messages, { id: nextId(), role: "user", text }] })),

  beginAssistantTurn: (turnId) =>
    set(() => ({
      streamingTurnId: turnId,
      streamingText: "",
      status: "thinking",
    })),

  appendDelta: (turnId, text) =>
    set((s) => {
      if (s.streamingTurnId !== turnId) {
        return { streamingTurnId: turnId, streamingText: text, status: "thinking" };
      }
      return {
        streamingText: s.streamingText + text,
        status: s.status === "listening" ? "thinking" : s.status,
      };
    }),

  finalizeAssistant: (turnId, text) =>
    set((s) => {
      const body = text || s.streamingText;
      const messages: ChatMessage[] = [...s.messages];
      if (body) {
        messages.push({ id: nextId(), role: "assistant", text: body });
      }
      return {
        messages,
        streamingText: "",
        streamingTurnId: null,
        status: s.status === "thinking" ? "idle" : s.status,
      };
    }),

  setInterim: (interim) => set({ interim }),

  setStatus: (status) => set({ status }),

  setError: (code, message) => set({ lastError: { code, message } }),
  clearError: () => set({ lastError: null }),
}));
