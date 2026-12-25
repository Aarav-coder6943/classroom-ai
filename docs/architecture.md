# Architecture decision record

Status: **accepted** (2026-12). Scope: Classroom AI v0.1.

## Context

A 24/7 AI teaching platform needs: a persistent 3D teacher with voice conversation and interruption, a live whiteboard, academic memory, Study and Examination modes, for Cambridge IGCSE 0606/0620/0625 only. It must run locally with no paid services, deploy to the cloud, never fake AI, and never expose server keys to the frontend.

## Decisions

### 1. Monorepo: npm workspaces (TS) + uv workspace (Python)

One repository, two package managers, each where it belongs. TypeScript projects (`apps/*`, `packages/*`) are consumed as **source** via tsconfig path aliases and Next `transpilePackages` — no build step between packages, so a protocol change is immediately type-checked end to end. Python services are a uv workspace with `tool.uv.sources` workspace entries; `uv sync --all-packages` installs all three.

- **Rejected:** pnpm (not available in this environment); a single polyglot build tool (Bazel/Nx — complexity with no payoff at this scale); publishing shared packages to a registry (source imports keep contract drift impossible to miss).

### 2. One FastAPI deployable (`teacher-agent`) hosting exam + academic routers

The exam and academic engines remain **separate installable packages** (`services/exam-engine`, `services/academic-engine`, src-layout, pure libraries with their own tests), but the HTTP/WS surface is one app: one port, one process, one auth middleware, one deployment target. The routers import the engines.

- **Rejected:** three separately deployed services — correct at large scale, but for v0.1 it triples deployment config, introduces inter-service auth, and makes local dev flaky. The package boundaries preserve the option to split later without rewriting.

### 3. Gemini over REST (httpx) behind an `LLMProvider` Protocol

The agent loop depends only on a `Protocol` with a streaming `chat(request) -> AsyncIterator[Event]`. The Gemini implementation speaks the public REST API directly — no vendor SDK dependency, no transitive license surface, and swapping providers (OpenAI, local model) means adding one module. Model names are configuration, not code.

- **Rejected:** vendor SDKs (heavier dependency tree for one endpoint); OpenAI-compatible shim (an extra translation layer that can subtly break tool calling).

### 4. Voice v1: browser Web Speech API + SpeechSynthesis over the existing WebSocket

Recognition is the browser's `SpeechRecognition` (cloud STT with no key of ours); synthesis is `SpeechSynthesis` streaming sentence-sized chunks as tokens arrive, so speech starts before the reply finishes. Lip sync is driven by real `boundary` events (syllable cadence as fallback). Interruption = `cancelSpeech()` + an `interrupt` frame; recognition pauses while the teacher speaks to prevent echo loops.

- **Rejected for v1:** LiveKit (kept as an optional, env-gated transport — see docs/external-services.md) because it requires credentials before anything can be demoed; server-side TTS/STT (adds latency, cost, and key management for parity of experience).
- **Trade-off accepted:** Web Speech API availability varies (Chromium best; typed-input fallback with an honest UI message elsewhere). This is documented in the UI itself, not hidden.

### 5. Avatars: procedural rig first, VRM loader later — same props

`TeacherAvatar` is built from three.js primitives (no external model asset): breathing, blinking, gaze, speech-driven mouth, 8 procedural gestures defined as keyframe timelines, and 7 blended facial expressions mapped from active gestures and speech (with an optional explicit `expression` prop). A VRM model can replace the mesh behind the same `lipSync`/`gesture`/`lookAt`/`expression` props without touching app code (the VRM loader is not installed; see docs/external-services.md).

- **Why:** works offline, zero license questions, no asset pipeline; the interesting behaviour (lip sync, gesture scheduling) is independent of the mesh.

### 6. Whiteboard: structured typed commands, not drawing prose

The model calls tools (`write_equation`, `plot_graph`, `draw_diagram`, `highlight`, `erase`, `clear`); the server validates them into a **discriminated union** mirrored in TypeScript (`packages/whiteboard`) and the client renders deterministically: KaTeX for equations, the shared expression engine for graphs (real sampled points, broken at asymptotes), SVG for diagrams. Content commands carry an `animate` flag (default `true`) that the client honours together with `prefers-reduced-motion`; reveal/draw/stagger timing lives in `packages/whiteboard/src/motion.ts` so it is unit-tested. A `protocol.parity.test.ts` fails if an event or default exists on one side only.

- **Rejected:** letting the model emit HTML/SVG/JSON blobs (unrenderable errors, injection surface, no testable contract); Excalidraw as the *teacher's* layer (it is the **student's scratch pad** — layered separately, lazy-loaded).

### 7. Auth: Supabase JWT verified server-side, `DEV_AUTH_BYPASS` for keyless local runs

FastAPI verifies Supabase access tokens (HS256 secret or JWKS). `DEV_AUTH_BYPASS=1` accepts unsigned dev sessions so the whole app runs before any Supabase project exists; the UI shows auth state honestly (`supabase` / `dev bypass` / `none`). Production docs require bypass = 0.

### 8. Exam integrity: server-authoritative clock, opt-in webcam, no teaching

The timer lives on the server (monotonic clock); the client only displays it and re-syncs every 30s. Breaks credit back only `break_limit_seconds` in total. The invigilation personality never teaches (tested). Webcam monitoring is opt-in, frames never leave the device — only presence/absence events enter a log **the student can read**. This system records observations; it never asserts that gaze proves cheating.

- **Rejected:** client-authoritative timers (trivially cheated); mandatory webcam (privacy); gaze-based cheating claims (ethically indefensible with current tech).

### 9. Syllabus data: only from uploaded official documents

The subject registry contains exactly 0606, 0620, 0625 (public identifiers). Topic rows must have `source_document_id` pointing at an uploaded official syllabus PDF; detection results (title, duration, question refs) are explicitly labelled heuristics the student must confirm. Marking requires an uploaded mark scheme; without one the report says so instead of estimating a score.

### 10. Test strategy: scripted `FakeProvider` is test infrastructure only

The agent loop is tested with a scripted fake provider (deterministic events, tool calls, multi-turn). The product code path never contains scripted replies; the only "canned" behaviour is the honest `provider_not_configured` error when no key exists — which is itself tested.

## Consequences

- Local dev needs zero external accounts; real AI needs exactly one key (`GEMINI_API_KEY`).
- Protocol drift is caught by tests in both languages, not in code review.
- Splitting exam/academic into separate services later is a router move, not a rewrite.
- Browser-dependent voice features degrade to typed input with visible messaging.
