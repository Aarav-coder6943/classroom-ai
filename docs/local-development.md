# Local development & deployment

## Local development

Prerequisites: **Node 22+**, **Python 3.11**, **uv** (https://docs.astral.sh/uv/), Windows/macOS/Linux.

```bash
npm install                 # TS workspace (apps/web, packages/*)
uv sync --all-packages      # Python workspace (services/*) — plain `uv sync` skips members

copy .env.example .env      # PowerShell (bash: cp .env.example .env)
```

Keyless demo (no accounts, no keys — honest "provider not configured" state):

```ini
# .env
DEV_AUTH_BYPASS=1
```

```ini
# apps/web/.env.local  (or export in the shell)
NEXT_PUBLIC_DEV_AUTH_BYPASS=1
```

Real lessons: get a key at https://aistudio.google.com/apikey and set `GEMINI_API_KEY=` in `.env`.

Run (two terminals):

```bash
# terminal 1 — API + WebSocket on :8000
uv run --directory services/teacher-agent uvicorn teacher_agent.main:app --reload

# terminal 2 — Next.js on :3000
npm run dev
```

Open http://localhost:3000 → choose room/personality/subject → enter the classroom.

### Verification checklist

```bash
npm run typecheck   # strict TS, 4 projects
npm run test:web    # 32 tests (protocol parity, whiteboard math, lip sync, gestures)
npm run test:api    # 58 tests (agent, timer, marking, PDF, auth, HTTP+WS)
npm run build       # production build
```

Backend health: `GET http://127.0.0.1:8000/api/health` → `provider.configured` tells you whether the AI key is live.

## Database

1. Create a Supabase project → copy URL, anon key, service-role key, JWT secret into `.env`.
2. Apply in order: `supabase/migrations/0001_core.sql` → `0004_rls.sql` (SQL editor, or `supabase db push` with the CLI).
3. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. Set `DEV_AUTH_BYPASS=0` and `NEXT_PUBLIC_DEV_AUTH_BYPASS=0` — **required for production**.

RLS summary: students read/write only their own rows; `subjects`/`topics` are readable reference data; topic writes happen only via the service role from uploaded official documents; storage buckets (`exam-papers`, `syllabus-documents`) are private, owner-scoped `<uid>/<filename>` folders.

## Deployment outline

- **Frontend** (`apps/web`): any Node host (Vercel, Fly, a VM). Build: `npm run build`; start: `npm run start`. Set `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SUPABASE_*`.
- **Backend** (`services/teacher-agent`): any container/VM running uvicorn:
  ```bash
  uv sync --all-packages --no-dev
  uv run --directory services/teacher-agent uvicorn teacher_agent.main:app --host 0.0.0.0 --port 8000
  ```
  Required env: `GEMINI_API_KEY`, `SUPABASE_JWT_SECRET` (or JWKS config), `SESSION_TOKEN_SECRET`, `CORS_ORIGINS`, `DEV_AUTH_BYPASS=0`.
- Serve both behind HTTPS — browsers require secure contexts for microphone access outside `localhost`.
- WebSocket affinity: a single backend instance needs none; multiple instances require sticky sessions (the classroom socket is in-memory per process).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `provider_not_configured` error in chat | Set `GEMINI_API_KEY` in `.env`, restart the API |
| `Could not find the Next.js package` during build | Stale install — `npm install` at the repo root |
| Mic button says unsupported | Use a Chromium browser, or type; HTTPS/localhost required for mic |
| `uv sync` skips services | Use `uv sync --all-packages` |
| WS connects then immediately errors `unauthorized` | Set `DEV_AUTH_BYPASS=1` locally, or a real Supabase token |
