# Classroom AI

A cloud-hosted, 24/7 AI teaching platform with a **persistent 3D teacher** who speaks, listens, writes on a live whiteboard, remembers your progress — plus **Study Mode** and **Examination Mode** for Cambridge IGCSE (0606, 0620, 0625).

## What problem it solves

Self-study outside school hours has no tutor: no one to explain a failed past-paper question at 11pm, no one who remembers that you struggled with mole calculations last week. Classroom AI provides a persistent teaching presence with real conversation (voice in, voice out, interruptible), a structured whiteboard, and long-term academic memory — and a separate invigilated room for timed practice papers where the teacher deliberately stops teaching.

## Status

Implemented and tested today (see [CHANGELOG.md](CHANGELOG.md)):

| Area | State |
| --- | --- |
| Classroom WS protocol (streaming, tools, interruption, gestures, whiteboard) | ✅ working, 58 backend tests |
| Gemini streaming adapter (provider-agnostic interface) | ✅ working with `GEMINI_API_KEY`; honest `provider_not_configured` error without it |
| Browser voice: Web Speech STT + SpeechSynthesis TTS + barge-in | ✅ working in Chromium browsers (typed fallback elsewhere) |
| 3D teacher: lip-sync, blinking, gaze, 8 procedural gestures | ✅ working, driven by real speech timing |
| Whiteboard: KaTeX equations, real sampled graphs, diagrams, Excalidraw scratch pad | ✅ working |
| Examination mode: server-authoritative timer, breaks, events, answers, fullscreen, opt-in webcam | ✅ working end-to-end |
| Marking engine (point matching against an uploaded mark scheme) | ✅ tested; needs your official mark scheme PDF/JSON to score |
| Academic engine: mastery model, weak-topic recommendations | ✅ tested |
| Supabase schema + RLS migrations | ✅ written (`supabase/migrations/`); needs a Supabase project to apply |
| Real AI replies | ⏳ needs `GEMINI_API_KEY` (server-side only) |
| Persistent accounts / cross-device history | ⏳ needs a Supabase project |
| LiveKit transports, VRM avatar models, Piper TTS | ⏳ optional; documented in [docs/external-services.md](docs/external-services.md) |

No AI response is ever faked. No API key is ever exposed to the browser.

## Architecture

```
apps/web          Next.js 16 + React 19 + Tailwind 4 + Zustand (TypeScript)
packages/shared     WebSocket protocol mirror (zod) + utilities  — contract-tested against Python
packages/whiteboard command schemas + math engine (expression compiler, graph sampling)
packages/avatar     lip-sync driver, gesture engine, procedural 3D teacher (three.js / R3F)
services/teacher-agent   FastAPI: WS classroom, Gemini adapter, exam + academic routers
services/exam-engine     timer, PDF paper extraction, marking (pure library)
services/academic-engine subjects registry (0606/0620/0625), mastery, recommendations
supabase/migrations      PostgreSQL schema + row-level security
```

Design decisions (and rejected alternatives) are recorded in [docs/architecture.md](docs/architecture.md).

## Local development

Prerequisites: Node 22+, Python 3.11, [uv](https://docs.astral.sh/uv/).

```bash
# 1. Frontend dependencies
npm install

# 2. Backend dependencies (uv workspace)
uv sync --all-packages

# 3. Configuration
copy .env.example .env            # PowerShell
cp .env.example .env              # bash — then set GEMINI_API_KEY for real lessons

# 4. Run the backend (http://127.0.0.1:8000)
uv run --directory services/teacher-agent uvicorn teacher_agent.main:app --reload

# 5. Run the frontend (http://localhost:3000)
npm run dev
```

For a keyless local demo, set `DEV_AUTH_BYPASS=1` and `NEXT_PUBLIC_DEV_AUTH_BYPASS=1` — the classroom connects, and the teacher states honestly that she has no AI key instead of pretending.

### Tests

```bash
npm run test:web     # 32 tests: protocol parity, whiteboard math, lip sync, gestures
npm run test:api     # 58 tests: agent loop, timer, marking, PDF, auth, HTTP+WS API
npm run typecheck    # strict TS across all four TS projects
npm run build        # production Next.js build
```

## Database

Apply `supabase/migrations/0001_core.sql` … `0004_rls.sql` in order (Supabase SQL editor or `supabase db push`). RLS default: a student sees only their own rows; syllabus topics are writable only by the service role, because **topics come only from uploaded official documents** — the app never invents syllabus specs or mark schemes.

## Deployment

See [docs/local-development.md](docs/local-development.md) for local setup, database migrations and the deployment outline. External service licensing and costs: [docs/external-services.md](docs/external-services.md).

## License

MIT — see [LICENSE](LICENSE). Third-party dependency licenses were verified before installation and are listed in `docs/external-services.md`.
