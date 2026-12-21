import { create } from "zustand";
import type { Personality, RoomMode, SessionContext, SessionReady } from "@classroom/shared";

export type ConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "closed"
  | "error";

export type Subject = {
  code: string;
  board: string;
  title: string;
  description: string;
};

type SessionState = {
  mode: RoomMode;
  personality: Personality;
  subjectCode: string | null;
  context: SessionContext | null;
  sessionInfo: SessionReady | null;
  connection: ConnectionStatus;
  providerConfigured: boolean;
  serverError: string | null;
  subjects: Subject[];
  enrolled: string[];

  setMode: (mode: RoomMode) => void;
  setPersonality: (p: Personality) => void;
  setSubject: (code: string | null) => void;
  setSessionInfo: (info: SessionReady) => void;
  setContext: (ctx: SessionContext) => void;
  setConnection: (status: ConnectionStatus) => void;
  setServerError: (message: string | null) => void;
  setSubjects: (subjects: Subject[], enrolled: string[]) => void;
};

export const useSessionStore = create<SessionState>((set) => ({
  mode: "study",
  personality: "friendly_tutor",
  subjectCode: null,
  context: null,
  sessionInfo: null,
  connection: "idle",
  providerConfigured: false,
  serverError: null,
  subjects: [],
  enrolled: [],

  setMode: (mode) => set({ mode }),
  setPersonality: (personality) => set({ personality }),
  setSubject: (subjectCode) => set({ subjectCode }),
  setSessionInfo: (info) =>
    set({
      sessionInfo: info,
      context: info.context,
      providerConfigured: info.provider_configured,
      mode: info.mode,
      personality: info.personality,
    }),
  setContext: (context) => set({ context }),
  setConnection: (connection) => set({ connection }),
  setServerError: (serverError) => set({ serverError }),
  setSubjects: (subjects, enrolled) => set({ subjects, enrolled }),
}));
