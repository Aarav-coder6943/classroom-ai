import { create } from "zustand";
import type { GestureSignal } from "@classroom/avatar";

type AvatarState = {
  gesture: GestureSignal | null;
  lookAt: "camera" | "board";
  /** fire a gesture; `seq` guarantees repeats retrigger the animation */
  fire: (name: string, intensity?: number) => void;
  setLookAt: (target: "camera" | "board") => void;
};

let seq = 0;

export const useAvatarStore = create<AvatarState>((set) => ({
  gesture: null,
  lookAt: "camera",
  fire: (name, intensity = 0.6) => {
    seq += 1;
    set({ gesture: { name, intensity, seq } });
  },
  setLookAt: (lookAt) => set({ lookAt }),
}));
