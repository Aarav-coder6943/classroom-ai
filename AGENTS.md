# AGENTS.md — Classroom AI (project-level)

Parent policy: `../AGENTS.md` (Git, GitHub, documentation, communication rules).
This file covers only what is specific to this repository. Where the two overlap,
the parent policy's security and publishing rules win.

## What this project is

Cloud-hosted 24/7 AI teaching platform: persistent 3D teacher (voice, interruption,
lip-sync, whiteboard, academic memory), Study Mode, Examination Mode.
Status and roadmap live in `README.md` (status table) and `CHANGELOG.md`.

## Stack & commands

- **TypeScript:** npm workspaces — `apps/web` (Next.js 16/React 19/Tailwind 4/Zustand),
  `packages/{shared,whiteboard,avatar}` consumed as source via path aliases
  (no prebuild; `transpilePackages` in `next.config.ts`).
- **Python:** uv workspace, Python 3.11 — `services/{teacher-agent,exam-engine,academic-engine}`.

```bash
npm install                # never pnpm/yarn here (lockfile is package-lock.json)
uv sync --all-packages     # plain `uv sync` skips workspace members
npm run typecheck          # 4 TS projects, must stay clean
npm run test:web           # 78 vitest tests (protocol, math, motion, viseme, gestures, expressions, exam, progress, syllabus, board store)
npm run test:api           # 90 pytest tests
npm run build              # production build; turbopack.root must stay = repo root
uv run --directory services/teacher-agent uvicorn teacher_agent.main:app --reload
npm run dev
```

## Hard domain rules (never violate)

- **Subjects are Cambridge IGCSE 0606 / 0620 / 0625 only.** Never invent syllabus
  specs, topics, or mark schemes — topic data may only come from uploaded official
  documents (`topics.source_document_id`); marking requires an uploaded mark scheme
  or the report must say scoring is unavailable.
- **No fake AI.** Without `GEMINI_API_KEY` the server must return the tested
  `provider_not_configured` error — never a scripted reply in product code.
  (A scripted `FakeProvider` in tests is test infrastructure, not product behavior.)
- **No secrets in the frontend.** Only `NEXT_PUBLIC_*` values reach the browser;
  `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET` stay
  server-side. `.env` is gitignored; `.env.example` is not.
- **Exam timer is server-authoritative** (monotonic clock; breaks credit back only
  `break_limit_seconds` total). The invigilator personality must never teach.
- **Webcam monitoring is opt-in and local** — frames never upload; only
  presence/absence events enter the student-readable event log, and the system
  never claims gaze proves cheating.

## Contract discipline

The WebSocket protocol and whiteboard command schemas are mirrored between
`services/teacher-agent/src/teacher_agent/protocol.py` (and
`exam-engine`/`whiteboard_commands.py`) and `packages/shared/src/protocol.ts` /
`packages/whiteboard/src/commands.ts`.

- Adding/changing an event or command means changing **both** sides in the same
  commit, then running `npm run test:web` — `protocol.parity.test.ts` fails on drift.
- Keep defaults (`.default(...)` / `= ...` field values) identical on both sides.

## Design

UI follows the universal UI/UX design constitution in the global
`~/.config/opencode/AGENTS.md`: dark is the default classroom theme (CSS variables
in `globals.css`, pre-paint script in `layout.tsx`), ochre accent, serif display
headings, no generic AI aesthetics, all interaction states real
(loading/empty/error/success), reduced-motion respected.

## Tests before commits

Any change to the agent loop, timer, protocol, math engine, or lip sync must land
with its tests updated; run `npm run typecheck && npm run test:web && npm run test:api`
before committing (counts: 78 web + 90 backend as of the current tree; update this line when they change).
