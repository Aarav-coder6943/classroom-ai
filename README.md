# Classroom AI

A cloud-hosted, 24/7 AI teaching platform with a **persistent 3D teacher** who speaks, listens, writes on a live whiteboard, remembers your progress — plus **Study Mode** and **Examination Mode** for Cambridge IGCSE (0606, 0620, 0625).

## What problem it solves

Self-study outside school hours has no tutor: no one to explain a failed past-paper question at 11pm, no one who remembers that you struggled with mole calculations last week. Classroom AI provides a persistent teaching presence with real conversation (voice in, voice out, interruptible), a structured whiteboard, and long-term academic memory — and a separate invigilated room for timed practice papers where the teacher deliberately stops teaching.

## Status

Implemented and tested on the current tree (see [CHANGELOG.md](CHANGELOG.md)):

| Area | State |
| --- | --- |
| Accounts: Supabase email/password auth, auth gate on every room, auth menu, sign-out | ✅ working with a Supabase project |
| Your record (`/progress`): enrolled subjects, revision priorities, mastery bars with real topic names, mistakes (open/resolved), lesson notes | ✅ permission-scoped to the signed-in student and persisted in Supabase |
| Official syllabus ingestion: upload PDF → review heuristic candidates → confirm topics with provenance | ✅ working; topics can only come from an uploaded document owned by the student |
| Classroom WS protocol (streaming, tools, interruption, gestures, whiteboard) | ✅ working, 90 backend tests |
| Gemini streaming adapter (provider-agnostic interface) | ✅ working with a server-side `GEMINI_API_KEY`; honest `provider_not_configured` error without it |
| Browser voice: Web Speech STT + SpeechSynthesis TTS + barge-in | ✅ working in Chromium browsers (typed fallback elsewhere) |
| 3D teacher: lip-sync, blinking, gaze, 8 procedural gestures, 7 blended facial expressions | ✅ working, driven by real speech timing and gesture events |
| Whiteboard: KaTeX equations, real sampled graphs, diagrams, motion (reveal / curve draw / staggered shapes / highlight / erase), Excalidraw scratch pad | ✅ working; honours the teacher's `animate` flag and `prefers-reduced-motion` |
| Examination mode: server-authoritative timer, breaks, events, answers, fullscreen, opt-in webcam | ✅ working end-to-end |
| Marking engine + in-page mark-scheme editor (Contains / Number ± tolerance / Pattern, marks per point) | ✅ working; scoring requires your official mark scheme to be uploaded for the paper |
| Academic engine: mastery model, weak-topic recommendations | ✅ tested |
| Supabase schema + RLS migrations | ✅ applied (`supabase/migrations/0001…0004`); every table is protected by row-level security |
| LiveKit transports, VRM avatar models, Piper TTS | ⏳ optional, not installed; documented in [docs/external-services.md](docs/external-services.md) |

No AI response is ever faked. No API key is ever exposed to the browser. Syllabus
topics and mark schemes come only from documents the student uploads.

## Architecture

```
apps/web          Next.js 16 + React 19 + Tailwind 4 + Zustand (TypeScript)
                    /            landing room picker
                    /auth        sign in / sign up
                    /classroom   live lesson: 3D teacher, whiteboard, transcript, voice
                    /exam        invigilated paper: setup, runner, report, mark-scheme editor
                    /progress    record: subjects, syllabus upload, mastery, mistakes, notes
packages/shared     WebSocket protocol mirror (zod) + utilities  — contract-tested against Python
packages/whiteboard command schemas (Python-mirrored) + math engine + motion timing
packages/avatar     lip-sync driver, gesture engine, facial expressions, procedural 3D teacher
services/teacher-agent   FastAPI: WS classroom, Gemini adapter, exam + academic routers, auth, Supabase persistence
services/exam-engine     timer, PDF paper extraction, marking (pure library)
services/academic-engine subjects registry (0606/0620/0625), mastery, recommendations, syllabus PDF extraction
supabase/migrations      PostgreSQL schema + row-level security (0001_core … 0004_rls)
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
npm run test:web     # 78 tests: protocol parity, whiteboard math + motion, lip sync, gestures, expressions, exam, progress, syllabus, board store
npm run test:api     # 90 tests: agent loop, timer, marking, PDF + syllabus extraction, auth, persistence, HTTP+WS API
npm run typecheck    # strict TS across all four TS projects
npm run build        # production Next.js build
```

## Database

Apply `supabase/migrations/0001_core.sql` … `0004_rls.sql` in order (Supabase SQL editor or `supabase db push`). RLS default: a student sees only their own rows (`students`, `mistakes`, `topic_mastery`, `lesson_notes`, `student_enrolments`, exam sessions, `syllabus_documents`); syllabus topics are readable reference data writable only by the service role, because **topics come only from uploaded official documents** — the app never invents syllabus specs or mark schemes. Uploaded PDFs are stored under `UPLOAD_DIR` (default `var/uploads`), so mount persistent storage when deploying.

## Deployment

See [docs/local-development.md](docs/local-development.md) for local setup, database migrations and the deployment outline. External service licensing and costs: [docs/external-services.md](docs/external-services.md).

## License

MIT — see [LICENSE](LICENSE). Third-party dependency licenses were verified before installation and are listed in `docs/external-services.md`.
