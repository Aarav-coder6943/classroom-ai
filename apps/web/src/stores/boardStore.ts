import { create } from "zustand";
import {
  parseWhiteboardCommand,
  type WhiteboardCommand,
} from "@classroom/whiteboard";

export type BoardItem = {
  command: WhiteboardCommand;
  at: number;
};

export type HighlightState = {
  targetId: string | null;
  note: string | null;
  /** timestamp so repeated highlights of the same item re-trigger the pulse */
  at: number;
};

type BoardState = {
  items: BoardItem[];
  highlight: HighlightState | null;
  /** set when a command failed validation (surfaced in the UI, never silent) */
  rejected: string | null;

  apply: (raw: unknown) => void;
  clear: () => void;
  dismissRejected: () => void;
};

export const useBoardStore = create<BoardState>((set) => ({
  items: [],
  highlight: null,
  rejected: null,

  apply: (raw) => {
    const command = parseWhiteboardCommand(raw);
    if (!command) {
      set({ rejected: "The teacher sent a board command this client cannot draw." });
      return;
    }
    set((s) => {
      switch (command.kind) {
        case "clear":
          // Student annotations live in the Excalidraw layer, not in `items`,
          // so either scope only clears teacher-authored content.
          return {
            items: [],
            highlight: null,
            rejected: null,
          };
        case "erase": {
          const remaining = command.target_id
            ? s.items.filter((i) => i.command.id !== command.target_id)
            : s.items.slice(0, -1);
          return { items: remaining, rejected: null };
        }
        case "highlight":
          return {
            highlight: {
              targetId: command.target_id ?? null,
              note: command.note ?? null,
              at: Date.now(),
            },
            rejected: null,
          };
        default:
          return {
            items: [...s.items, { command, at: Date.now() }],
            highlight: null,
            rejected: null,
          };
      }
    });
  },

  clear: () => set({ items: [], highlight: null, rejected: null }),
  dismissRejected: () => set({ rejected: null }),
}));
