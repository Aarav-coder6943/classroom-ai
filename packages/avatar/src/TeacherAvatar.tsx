import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { LipSyncDriver } from "./viseme";
import { NEUTRAL_POSE, GESTURES, sampleGesture, type Pose } from "./gestures";
import {
  EXPRESSIONS,
  NEUTRAL_EXPRESSION,
  resolveExpression,
  type ExpressionName,
  type ExpressionParams,
} from "./expressions";

export type GestureSignal = {
  name: string;
  intensity: number;
  /** increments on every gesture so repeats retrigger */
  seq: number;
};

export type TeacherAvatarProps = {
  /** Drives mouth openness from real speech timing (see viseme.ts). */
  lipSync?: LipSyncDriver | null;
  /** Current gesture request; a new `seq` restarts the animation. */
  gesture?: GestureSignal | null;
  /** Where the teacher looks: camera, or the whiteboard side (+x). */
  lookAt?: "camera" | "board";
  /** Yaw (radians) toward the whiteboard. */
  boardYaw?: number;
  /**
   * Explicit facial expression. When omitted, the expression follows the
   * active gesture and whether the teacher is speaking.
   */
  expression?: ExpressionName | null;
};

const SKIN = "#c08a63";
const SKIN_DARK = "#a9724d";
const HAIR = "#241a14";
const JACKET = "#31424a";
const SHIRT = "#e9e6dd";
const EYE_WHITE = "#f4f2ee";
const IRIS = "#33241a";
const MOUTH = "#7c3630";
const TEETH = "#f1efe8";

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * A persistent, rigged human teacher built from primitives — no external
 * model asset, so it works offline and inherits the repo's MIT license.
 * (A VRM model can replace this rig later behind the same props.)
 *
 * Behaviour: breathing, blinking, eye contact, board orientation, speech
 * lip-sync, procedural gestures and facial expressions.
 */
export default function TeacherAvatar({
  lipSync,
  gesture,
  lookAt = "camera",
  boardYaw = 0.55,
  expression = null,
}: TeacherAvatarProps) {
  const root = useRef<THREE.Group>(null);
  const torso = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const mouth = useRef<THREE.Group>(null);
  const mouthTeeth = useRef<THREE.Mesh>(null);
  const smileArc = useRef<THREE.Mesh>(null);
  const eyeL = useRef<THREE.Group>(null);
  const eyeR = useRef<THREE.Group>(null);
  const browL = useRef<THREE.Mesh>(null);
  const browR = useRef<THREE.Mesh>(null);
  const armR = useRef<THREE.Group>(null);
  const armRLower = useRef<THREE.Group>(null);
  const armL = useRef<THREE.Group>(null);
  const armLLower = useRef<THREE.Group>(null);

  const { camera } = useThree();

  const anim = useRef({
    gestureSeq: -1,
    gestureStartedAt: 0,
    blinkAt: 2 + Math.random() * 3,
    blinkStart: -1,
    smoothed: { ...NEUTRAL_POSE } as Pose,
    face: { ...NEUTRAL_EXPRESSION } as ExpressionParams,
    lookYaw: 0,
    lookPitch: 0,
    lastNow: 0,
  });

  // restart the gesture whenever the signal sequence changes
  useEffect(() => {
    if (gesture && gesture.seq !== anim.current.gestureSeq) {
      anim.current.gestureSeq = gesture.seq;
      anim.current.gestureStartedAt = -1; // stamped on next frame
    }
  }, [gesture]);

  const gazeTarget = useRef(new THREE.Vector3(0, 1.55, 4));

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const a = anim.current;
    const dt = Math.min(0.1, Math.max(0, t - a.lastNow || 0.016));
    a.lastNow = t;

    // -- gaze ------------------------------------------------------------
    const boardActive = lookAt === "board";
    const targetYaw = boardActive
      ? boardYaw
      : Math.sin(t * 0.35) * 0.05; // subtle idle scanning while facing camera
    a.lookYaw = lerp(a.lookYaw, targetYaw, dt * 3);
    const lookAtPoint = boardActive
      ? new THREE.Vector3(3, 1.5, 0.2)
      : camera.position;
    gazeTarget.current.lerp(lookAtPoint, dt * 3);

    // -- gesture ---------------------------------------------------------
    let pose: Pose = NEUTRAL_POSE;
    let activeGesture: string | null = null;
    if (gesture && GESTURES[gesture.name]) {
      const spec = GESTURES[gesture.name];
      if (a.gestureStartedAt < 0) a.gestureStartedAt = t;
      const u = (t - a.gestureStartedAt) / spec.duration;
      if (u <= 1) {
        activeGesture = gesture.name;
        const sampled = sampleGesture(spec, u);
        const s = clamp01(gesture.intensity);
        pose = {
          rShoulder: lerp(NEUTRAL_POSE.rShoulder, sampled.rShoulder, s),
          rShoulderX: lerp(NEUTRAL_POSE.rShoulderX, sampled.rShoulderX, s),
          rElbow: lerp(NEUTRAL_POSE.rElbow, sampled.rElbow, s),
          lShoulder: lerp(NEUTRAL_POSE.lShoulder, sampled.lShoulder, s),
          lShoulderX: lerp(NEUTRAL_POSE.lShoulderX, sampled.lShoulderX, s),
          lElbow: lerp(NEUTRAL_POSE.lElbow, sampled.lElbow, s),
          headPitch: lerp(NEUTRAL_POSE.headPitch, sampled.headPitch, s),
          headYaw: lerp(NEUTRAL_POSE.headYaw, sampled.headYaw, s),
          torsoYaw: lerp(NEUTRAL_POSE.torsoYaw, sampled.torsoYaw, s),
          browRaise: lerp(NEUTRAL_POSE.browRaise, sampled.browRaise, s),
        };
      }
    }

    // smooth every joint toward the target pose (natural motion, no snapping)
    const sm = a.smoothed;
    for (const key of Object.keys(sm) as (keyof Pose)[]) {
      sm[key] = lerp(sm[key], pose[key], dt * 7);
    }

    // -- breathing -------------------------------------------------------
    const breath = Math.sin(t * 1.6) * 0.006;
    const speaking = lipSync?.speaking ?? false;

    // -- lip sync --------------------------------------------------------
    const openness = lipSync ? lipSync.tick(dt, t) : 0;

    // -- facial expression ----------------------------------------------
    // follows the active gesture and speech, or an explicit host override
    const exprTarget =
      EXPRESSIONS[
        resolveExpression({
          gesture: activeGesture,
          speaking,
          override: expression,
        })
      ];
    const face = a.face;
    const faceRate = dt * 5;
    face.browRaise = lerp(face.browRaise, exprTarget.browRaise, faceRate);
    face.browTilt = lerp(face.browTilt, exprTarget.browTilt, faceRate);
    face.smile = lerp(face.smile, exprTarget.smile, faceRate);
    face.eyeOpen = lerp(face.eyeOpen, exprTarget.eyeOpen, faceRate);

    // -- blink -----------------------------------------------------------
    let eyeScale = 1;
    if (a.blinkStart > 0) {
      const u = (t - a.blinkStart) / 0.14;
      if (u >= 1) {
        a.blinkStart = -1;
      } else {
        eyeScale = 1 - Math.sin(Math.PI * u) * 0.96;
      }
    } else if (t > a.blinkAt) {
      a.blinkStart = t;
      a.blinkAt = t + 2.2 + Math.random() * 3.5;
    }

    // -- apply -----------------------------------------------------------
    if (root.current) {
      root.current.position.y = breath;
      root.current.rotation.y = sm.torsoYaw + a.lookYaw * 0.35;
    }
    if (torso.current) {
      torso.current.scale.y = 1 + Math.sin(t * 1.6) * 0.008;
    }
    if (head.current) {
      const headYawLocal = a.lookYaw * (boardActive ? 0.5 : 1);
      head.current.rotation.y = sm.headYaw + headYawLocal - sm.torsoYaw * 0.6;
      head.current.rotation.x = sm.headPitch + (speaking ? Math.sin(t * 1.3) * 0.012 : 0);
      head.current.rotation.z = Math.sin(t * 0.4) * 0.015;
    }
    if (mouth.current) {
      const open = openness;
      // closed mouth is drawn by the curved expression arc; the filled mouth
      // only appears while speaking
      mouth.current.visible = open > 0.015;
      const scale = 0.18 + open * 1.35;
      const width = (1 + open * 0.22) * (1 + Math.max(0, face.smile) * 0.18);
      mouth.current.scale.set(width, scale, 1);
      mouth.current.position.y = -0.062 - open * 0.012; // local to the head
      if (mouthTeeth.current) {
        const teethVisible = clamp01((open - 0.25) * 2.2);
        mouthTeeth.current.scale.set(1, Math.max(0.001, teethVisible), 1);
        mouthTeeth.current.position.y = 0.012 - open * 0.01; // local to the mouth
      }
    }
    if (smileArc.current) {
      const mat = smileArc.current.material as THREE.MeshStandardMaterial;
      // smile (+) curves down like a U, concern (-) flips to a frown arc
      const curve = Math.abs(face.smile);
      const opacity = clamp01(curve * 1.5) * clamp01(1 - openness * 4);
      mat.opacity = opacity;
      smileArc.current.visible = opacity > 0.02;
      smileArc.current.rotation.z =
        (face.smile >= 0 ? 1.17 : 0.17) * Math.PI;
    }
    const eyeOpenScale = eyeScale * face.eyeOpen;
    if (eyeL.current) eyeL.current.scale.y = eyeOpenScale;
    if (eyeR.current) eyeR.current.scale.y = eyeOpenScale;

    const browBase = 1.612 - 1.56; // local y inside the head group
    const speakingBrow = speaking ? 0.004 * (0.5 + 0.5 * Math.sin(t * 6)) : 0;
    const browLift =
      sm.browRaise * 0.014 + face.browRaise * 0.012 + speakingBrow;
    if (browL.current) {
      browL.current.position.y = browBase + browLift;
      browL.current.rotation.z = 0.1 + face.browTilt * 0.34;
    }
    if (browR.current) {
      browR.current.position.y = browBase + browLift;
      browR.current.rotation.z = -0.1 - face.browTilt * 0.34;
    }

    if (armR.current) {
      armR.current.rotation.z = sm.rShoulder;
      armR.current.rotation.x = sm.rShoulderX;
    }
    if (armRLower.current) armRLower.current.rotation.x = sm.rElbow;
    if (armL.current) {
      armL.current.rotation.z = sm.lShoulder;
      armL.current.rotation.x = sm.lShoulderX;
    }
    if (armLLower.current) armLLower.current.rotation.x = sm.lElbow;

    // subtle eye tracking toward the gaze target while facing the camera
    if (!boardActive && eyeL.current && eyeR.current && head.current) {
      const local = head.current.worldToLocal(gazeTarget.current.clone());
      const yaw = clamp01((Math.atan2(local.x, Math.max(0.2, local.z)) + 0.25) / 0.5);
      const pitch = clamp01((Math.atan2(local.y, Math.max(0.2, local.z)) + 0.2) / 0.4);
      for (const eye of [eyeL.current, eyeR.current]) {
        eye.rotation.y = (yaw - 0.5) * 0.3;
        eye.rotation.x = (pitch - 0.5) * 0.18;
      }
    }
  });

  return (
    <group ref={root} dispose={null}>
      {/* ---- torso -------------------------------------------------- */}
      <group ref={torso} position={[0, 0, 0]}>
        <mesh position={[0, 1.16, 0]} scale={[1.06, 1, 0.74]} castShadow>
          <capsuleGeometry args={[0.175, 0.3, 8, 24]} />
          <meshStandardMaterial color={JACKET} roughness={0.85} />
        </mesh>
        {/* shirt panel */}
        <mesh position={[0, 1.22, 0.128]} scale={[0.42, 0.95, 0.35]}>
          <capsuleGeometry args={[0.12, 0.24, 6, 18]} />
          <meshStandardMaterial color={SHIRT} roughness={0.9} />
        </mesh>
        {/* collar */}
        <mesh position={[0, 1.408, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.072, 0.016, 8, 24]} />
          <meshStandardMaterial color={SHIRT} roughness={0.9} />
        </mesh>
        {/* neck */}
        <mesh position={[0, 1.44, 0]}>
          <cylinderGeometry args={[0.052, 0.06, 0.09, 16]} />
          <meshStandardMaterial color={SKIN_DARK} roughness={0.8} />
        </mesh>
      </group>

      {/* ---- head --------------------------------------------------- */}
      <group ref={head} position={[0, 1.56, 0]}>
        <mesh castShadow scale={[0.95, 1.08, 0.97]}>
          <sphereGeometry args={[0.13, 32, 32]} />
          <meshStandardMaterial color={SKIN} roughness={0.72} />
        </mesh>
        {/* ears */}
        <mesh position={[-0.124, 0.0, -0.01]} scale={[0.5, 1, 0.7]}>
          <sphereGeometry args={[0.03, 12, 12]} />
          <meshStandardMaterial color={SKIN} roughness={0.72} />
        </mesh>
        <mesh position={[0.124, 0.0, -0.01]} scale={[0.5, 1, 0.7]}>
          <sphereGeometry args={[0.03, 12, 12]} />
          <meshStandardMaterial color={SKIN} roughness={0.72} />
        </mesh>
        {/* hair: top cap swept slightly back */}
        <mesh position={[0, 0.017, -0.022]} rotation={[-0.35, 0, 0]} scale={[1.03, 1, 1.05]}>
          <sphereGeometry args={[0.132, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.62]} />
          <meshStandardMaterial color={HAIR} roughness={0.55} />
        </mesh>
        {/* eyes */}
        <group ref={eyeL} position={[-0.05, 0.022, 0.107]}>
          <mesh scale={[1, 0.78, 0.75]}>
            <sphereGeometry args={[0.024, 16, 16]} />
            <meshStandardMaterial color={EYE_WHITE} roughness={0.35} />
          </mesh>
          <mesh position={[0, 0, 0.014]}>
            <sphereGeometry args={[0.0115, 14, 14]} />
            <meshStandardMaterial color={IRIS} roughness={0.25} />
          </mesh>
        </group>
        <group ref={eyeR} position={[0.05, 0.022, 0.107]}>
          <mesh scale={[1, 0.78, 0.75]}>
            <sphereGeometry args={[0.024, 16, 16]} />
            <meshStandardMaterial color={EYE_WHITE} roughness={0.35} />
          </mesh>
          <mesh position={[0, 0, 0.014]}>
            <sphereGeometry args={[0.0115, 14, 14]} />
            <meshStandardMaterial color={IRIS} roughness={0.25} />
          </mesh>
        </group>
        {/* brows */}
        <mesh ref={browL} position={[-0.05, 1.612 - 1.56, 0.117]} rotation={[0, 0, 0.1]}>
          <boxGeometry args={[0.042, 0.008, 0.012]} />
          <meshStandardMaterial color={HAIR} roughness={0.6} />
        </mesh>
        <mesh ref={browR} position={[0.05, 1.612 - 1.56, 0.117]} rotation={[0, 0, -0.1]}>
          <boxGeometry args={[0.042, 0.008, 0.012]} />
          <meshStandardMaterial color={HAIR} roughness={0.6} />
        </mesh>
        {/* nose */}
        <mesh position={[0, -0.017, 0.125]} scale={[0.75, 1.25, 0.9]}>
          <sphereGeometry args={[0.019, 14, 14]} />
          <meshStandardMaterial color={SKIN_DARK} roughness={0.7} />
        </mesh>
        {/* closed-mouth expression arc (smile / frown), faded out while speaking */}
        <mesh
          ref={smileArc}
          position={[0, -0.066, 0.124]}
          rotation={[0, 0, Math.PI * 1.17]}
          visible={false}
        >
          <torusGeometry args={[0.024, 0.0032, 6, 20, Math.PI * 0.66]} />
          <meshStandardMaterial
            color={MOUTH}
            roughness={0.55}
            transparent
            opacity={0}
          />
        </mesh>
        {/* mouth (group scale is driven by lip-sync each frame) */}
        <group ref={mouth} position={[0, -0.062, 0.113]} scale={[1, 0.18, 1]}>
          <mesh>
            <sphereGeometry args={[0.028, 18, 18]} />
            <meshStandardMaterial color={MOUTH} roughness={0.55} />
          </mesh>
          <mesh ref={mouthTeeth} position={[0, 0.012, 0.01]} scale={[0.8, 0.001, 0.6]}>
            <boxGeometry args={[0.04, 0.014, 0.012]} />
            <meshStandardMaterial color={TEETH} roughness={0.4} />
          </mesh>
        </group>
        {/* chin shading */}
        <mesh position={[0, -0.088, 0.098]} scale={[1, 0.6, 0.8]}>
          <sphereGeometry args={[0.028, 14, 14]} />
          <meshStandardMaterial color={SKIN} roughness={0.72} />
        </mesh>
      </group>

      {/* ---- arms ---------------------------------------------------- */}
      <group ref={armR} position={[-0.196, 1.33, 0]}>
        <mesh position={[-0.012, -0.012, 0]}>
          <sphereGeometry args={[0.066, 16, 16]} />
          <meshStandardMaterial color={JACKET} roughness={0.85} />
        </mesh>
        <mesh position={[0, -0.15, 0]} castShadow>
          <capsuleGeometry args={[0.045, 0.17, 6, 16]} />
          <meshStandardMaterial color={JACKET} roughness={0.85} />
        </mesh>
        <group ref={armRLower} position={[0, -0.29, 0]}>
          <mesh position={[0, -0.115, 0]} castShadow>
            <capsuleGeometry args={[0.04, 0.15, 6, 16]} />
            <meshStandardMaterial color={JACKET} roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.245, 0]} scale={[0.75, 1.05, 0.45]}>
            <sphereGeometry args={[0.05, 14, 14]} />
            <meshStandardMaterial color={SKIN} roughness={0.72} />
          </mesh>
        </group>
      </group>

      <group ref={armL} position={[0.196, 1.33, 0]}>
        <mesh position={[0.012, -0.012, 0]}>
          <sphereGeometry args={[0.066, 16, 16]} />
          <meshStandardMaterial color={JACKET} roughness={0.85} />
        </mesh>
        <mesh position={[0, -0.15, 0]} castShadow>
          <capsuleGeometry args={[0.045, 0.17, 6, 16]} />
          <meshStandardMaterial color={JACKET} roughness={0.85} />
        </mesh>
        <group ref={armLLower} position={[0, -0.29, 0]}>
          <mesh position={[0, -0.115, 0]} castShadow>
            <capsuleGeometry args={[0.04, 0.15, 6, 16]} />
            <meshStandardMaterial color={JACKET} roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.245, 0]} scale={[0.75, 1.05, 0.45]}>
            <sphereGeometry args={[0.05, 14, 14]} />
            <meshStandardMaterial color={SKIN} roughness={0.72} />
          </mesh>
        </group>
      </group>

      {/* ---- waist (clipped by the frame, keeps silhouette solid) ----- */}
      <mesh position={[0, 0.78, 0]} scale={[1.0, 1, 0.72]}>
        <capsuleGeometry args={[0.16, 0.28, 6, 20]} />
        <meshStandardMaterial color="#26333a" roughness={0.9} />
      </mesh>
    </group>
  );
}
