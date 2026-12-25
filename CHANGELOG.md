# Changelog

All notable changes to Classroom AI are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/); versioning: [SemVer](https://semver.org/).

## [Unreleased]

Post-0.1.0 work: accounts and persistence, the academic record, official syllabus
ingestion, exam mark-scheme authoring, and classroom motion.

### Added

**Accounts & persistence**
- Supabase email/password sign-in and sign-up (`/auth`), an auth gate around the
  classroom, exam and record pages, an auth menu with sign-out, and route links in
  every room header.
- Server-side verification of Supabase access tokens (ES256 via JWKS, legacy HS256
  secret) with `DEV_AUTH_BYPASS=1` for keyless local runs.
- `SupabaseDB` (httpx + service role) with hydrated, write-through repositories for
  students, sessions, mistakes, mastery, notes, enrolments, exam sessions and
  syllabus documents — state survives a backend restart. Exam timers re-anchor on
  hydrate; a new study session is seeded with the last six messages of the previous
  study lesson.

**Academic record (`/progress`)**
- Enrolled subjects, revision priorities, topic mastery bars with real topic names,
  open/resolved mistakes with mark-resolved, and lesson notes, with loading, error
  and empty states. Header links from the landing page, classroom and exam pages.
- `GET /api/academic/progress` now carries the topics for enrolled subjects and
  `GET /api/academic/topics/{code}` lists a subject's confirmed topics.

**Official syllabus ingestion**
- `POST /api/academic/syllabus` stores an uploaded official PDF under
  `UPLOAD_DIR/syllabus/` and returns heuristic candidate topics explicitly marked
  for review (nothing is saved before confirmation); `GET /api/academic/syllabus`
  lists the caller's documents.
- The record page's syllabus editor lets the student include/untick, edit, add and
  remove candidates and confirm them.
- `PUT /api/academic/topics/{code}` enforces provenance: every topic must carry a
  `source_document_id` owned by the caller for the same subject; parents are
  ordered before children, dangling/cyclic parents dropped, and the document marked
  `topics_extracted` with its topic count.
- `academic_engine.syllabus`: conservative PDF heading extraction (`pypdf`) that
  rejects sentences, rubric lines and table-of-contents leaders, and links parent
  topics.

**Examination**
- In-page mark-scheme editor (per-question points: Contains / Number with absolute
  tolerance / Pattern, and marks) and `uploadMarkScheme` client call.
- Exam payloads are normalised in `lib/exam.ts` (flattening the nested `config`),
  the subject registry loads on direct `/exam`, and dead error state was removed.

**Classroom motion**
- Whiteboard `animate` flag on `write_equation`, `plot_graph` and `draw_diagram`
  (defaults identical in the Python and TypeScript schemas): equation wipe reveal,
  graph curve draw-in, staggered diagram shapes, highlight ring + scroll-into-view,
  and erase/clear fade-out. All motion is skipped under `prefers-reduced-motion`
  and entrance motion only plays for fresh commands. Timing helpers live in
  `packages/whiteboard/src/motion.ts`.
- Teacher facial expressions: seven blended expressions (attentive, engaged, warm,
  happy, thinking, focused, concerned) driven by the active gesture and speech,
  with brow lift/tilt, eye openness and a curved smile/frown mouth arc; an optional
  explicit `expression` prop is available.

### Changed

- Removed unused configuration (`MODEL_FAST`, `SESSION_TOKEN_SECRET`) and unused
  frontend dependencies (`framer-motion`, `@pixiv/three-vrm`, `@react-three/drei`).
- Board-store highlights carry a timestamp so repeated highlights re-trigger the
  pulse animation.
- Documentation refreshed: README status table, external services/costs, local
  development and deployment notes, test counts.

### Testing

- 78 frontend tests (vitest) and 90 backend tests (pytest); `npm run typecheck`
  clean across four TypeScript projects; production build passes.
- Live-verified against Supabase: accounts, persistence across backend restart,
  exam flow, and syllabus upload → confirm → hydrate → cleanup.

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
