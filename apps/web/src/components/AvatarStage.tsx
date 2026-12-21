"use client";

import { Canvas } from "@react-three/fiber";
import { Suspense, useEffect, useRef, useState } from "react";
import { TeacherAvatar, type GestureSignal, type LipSyncDriver } from "@classroom/avatar";
import { useAvatarStore } from "@/stores/avatarStore";

type Props = {
  lipSync: LipSyncDriver | null;
  lookAt: "camera" | "board";
};

function Scene({ lipSync, lookAt }: Props) {
  const gesture = useAvatarStore((s) => s.gesture);
  const activeGesture: GestureSignal | null = gesture;

  return (
    <>
      {/* key light from the board side, warm fill from the room */}
      <ambientLight intensity={0.55} />
      <directionalLight position={[3, 5, 4]} intensity={1.15} castShadow />
      <directionalLight position={[-4, 2, -2]} intensity={0.3} color="#8fb3c7" />
      <Suspense fallback={null}>
        <TeacherAvatar lipSync={lipSync} gesture={activeGesture} lookAt={lookAt} />
      </Suspense>
      {/* floor shadow-catcher keeps the figure grounded without a heavy scene */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[12, 12]} />
        <shadowMaterial opacity={0.35} />
      </mesh>
    </>
  );
}

/**
 * Persistent 3D teacher stage. The canvas is kept mounted for the life of
 * the classroom so the avatar never "blinks" out between turns.
 */
export default function AvatarStage({ lipSync, lookAt }: Props) {
  const [mounted, setMounted] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);

  return (
    <div
      ref={containerRef}
      className="relative h-full min-h-0 w-full"
      style={{ background: "var(--viewport-bg)", borderRadius: "inherit" }}
      aria-label="3D teacher"
      role="img"
    >
      {mounted && (
        <Canvas
          shadows
          dpr={[1, 1.8]}
          camera={{ position: [0, 1.5, 3.4], fov: 38 }}
          gl={{ antialias: true, alpha: true }}
          style={{ borderRadius: "inherit" }}
        >
          <Scene lipSync={lipSync} lookAt={lookAt} />
        </Canvas>
      )}
      {/* nameplate sits on the stage, not in the 3D scene */}
      <div className="pointer-events-none absolute bottom-3 left-4">
        <span className="chip chip-accent">Teacher</span>
      </div>
    </div>
  );
}
