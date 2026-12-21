# Changelog

All notable changes to Classroom AI are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/); versioning: [SemVer](https://semver.org/).

## [0.1.0] — 2026-12-21

First working release: Milestone 1 (foundation) + Milestone 2 (first working classroom).

### Added

**Foundation**
- Monorepo: npm workspaces (TypeScript) + uv workspace (Python 3.11).
- FastAPI `teacher-agent` service hosting classroom WebSocket plus exam and academic routers.
- `exam-engine` and `academic-engine` as separate installable Python packages with their own test suites.
- Environment configuration with cost/licensing notes (`.env.example`).

**Classroom (Study Mode)**
- WebSocket protocol with contract tests enforcing Python ↔ TypeScript parity
  (hello, user_message, user_interim, interrupt, ping → session_ready, assistant_delta,
  assistant_message, whiteboard, gesture, context_update, turn_cancelled, error, pong).
- Gemini streaming adapter over REST behind an `LLMProvider` protocol; honest
  `provider_not_configured` error when no key is set — no scripted AI replies.
- Tool-calling loop: structured whiteboard commands, gestures, academic memory.
- Persistent 3D teacher (procedural rig): speech-driven lip sync, blinking, breathing,
  gaze, 8 keyframe gestures; VRM-swappable behind the same props.
- Voice pipeline: Web Speech recognition, streamed SpeechSynthesis with sentence
  chunking, barge-in interruption, echo-loop prevention.
- Whiteboard: KaTeX equations, graphs sampled by a real expression engine
  (implicit multiplication, asymptote breaks), SVG diagrams, Excalidraw student
  scratch pad (lazy-loaded).

**Examination Mode**
- Server-authoritative monotonic timer with sync, warning zone, and
  break credit capped at `break_limit_seconds`.
- PDF question-paper upload with heuristic detection explicitly marked
  "requires student confirmation" (title, duration, question refs).
- Answers autosaved per question; event log visible to the student
  (fullscreen exits, paste attempts, time warnings, breaks).
- Opt-in webcam presence monitoring — frames never leave the device.
- Marking engine: point-matching against an uploaded mark scheme; without one,
  the report says so instead of estimating.
- Invigilator personality never teaches (tested).

**Academic**
- Subject registry limited to Cambridge IGCSE 0606, 0620, 0625.
- Mastery model (score, attempts, streaks) and weak-topic recommendations.
- Supabase schema + RLS migrations; private owner-scoped storage buckets.

**Web app**
- Landing room picker (mode, personality, subject) with honest connection,
  provider and auth status.
- Classroom page: 3D stage + whiteboard + transcript, streaming display,
  live interim speech, mic/stop controls, reconnecting socket.
- Exam page: setup (paper upload, conditions), invigilated runner, report.
- Dark/light design themes with pre-paint script (no flash), reduced-motion support.

**Docs**
- README, architecture decision record, external services/licensing/costs,
  local development & deployment guide.

### Testing
- 58 backend tests (pytest) — agent loop, timer, marking, PDF extraction, auth, HTTP+WS integration.
- 32 frontend tests (vitest) — protocol parity, whiteboard math, lip sync, gestures.
- `npm run typecheck` clean across four TypeScript projects; production build passes.

[0.1.0]: https://github.com/placeholder/classroom-ai/releases/tag/v0.1.0
