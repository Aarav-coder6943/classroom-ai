# External services, licenses and costs

Everything the platform depends on, what it costs, and what happens when it is absent.
**Verify current pricing before relying on any figure** — vendor pricing changes.

## AI provider (required for real lessons)

| | |
| --- | --- |
| Service | Google Gemini API (`AI_PROVIDER=gemini`) |
| Key | `GEMINI_API_KEY`, **server-side only** — never sent to the browser |
| License of our code | MIT; Gemini API covered by Google's terms, not an OSS license |
| Cost | Free tier available for hobby use (rate-limited); pay-as-you-go beyond it. Check current limits at https://ai.google.dev/pricing |
| Without it | The teacher replies with an explicit `provider_not_configured` error (tested). Nothing is faked. |

Model selection (`MODEL_REASONING` in `.env`) changes cost per token; the default is `gemini-2.5-flash` for teaching. Voice recognition/synthesis happens in the browser (Web Speech API) at no cloud cost to this project; optional Piper TTS runs locally. There is no server-side transcription or classification call, so no fast-model tier is configured.

## Database & auth (optional — needed for accounts and persistence)

| | |
| --- | --- |
| Service | Supabase (PostgreSQL, Auth, private Storage) |
| Key split | `NEXT_PUBLIC_SUPABASE_*` are browser-safe; `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_JWT_SECRET` are server-only |
| License | Apache-2.0 (supabase-js) |
| Cost | Free tier sufficient for development; verify current allowances at https://supabase.com/pricing |
| Without it | `DEV_AUTH_BYPASS=1` runs the whole app locally; history is per-session, not persisted |

Migrations: `supabase/migrations/0001…0004` (schema, exam, academic, RLS + private buckets).

## Realtime voice transport (optional)

| | |
| --- | --- |
| Service | LiveKit (WebSocket/WebRTC voice rooms) |
| Keys | `LIVEKIT_URL/API_KEY/API_SECRET` — server-side only |
| License | livekit-server-sdk: **Apache-2.0**; components-react: **Apache-2.0** |
| Cost | LiveKit Cloud free tier — verify at https://livekit.io/pricing |
| Without it | The built-in WebSocket voice channel (Web Speech STT + SpeechSynthesis TTS) is fully functional — this is the v1 default |

## Speech

| | |
| --- | --- |
| In-browser | Web Speech API recognition + SpeechSynthesis — **no key, no cost** (Chromium browsers; typed fallback elsewhere) |
| Optional self-hosted | Piper TTS (`PIPER_BIN`, `PIPER_VOICE`) — MIT licensed, runs locally, zero cloud cost |

## Frontend dependencies (all license-verified before install)

| Package | License | Use |
| --- | --- | --- |
| next, react, react-dom | MIT | app framework |
| tailwindcss, @tailwindcss/postcss | MIT | styling |
| zustand | MIT | state |
| three, @react-three/fiber | MIT | 3D stage (procedural teacher rig) |
| @excalidraw/excalidraw | MIT | student scratch pad |
| katex | MIT | equation rendering |
| zod | MIT | protocol/command validation |
| @supabase/ssr, @supabase/supabase-js | Apache-2.0 | auth/db client |

Whiteboard and avatar motion (equations, graphs, diagrams, expressions) is
implemented with CSS transitions and three.js primitives — no animation library
is bundled. A VRM avatar loader (e.g. `@pixiv/three-vrm`, MIT) is an optional
future swap and is **not installed**; add it with its license note if adopted.

## Backend dependencies

| Package | License | Use |
| --- | --- | --- |
| fastapi, pydantic, pydantic-settings | MIT | HTTP/WS API and configuration |
| uvicorn | BSD-3-Clause | ASGI server |
| httpx | BSD-3-Clause | Gemini REST calls and Supabase REST (persistence/auth admin) |
| pyjwt, cryptography | MIT / Apache-2.0 OR BSD-3-Clause | Supabase JWT verification (HS256 / ES256 JWKS) |
| python-multipart | Apache-2.0 | PDF upload forms (exam papers, syllabi) |
| pypdf | BSD-3-Clause | question-paper and syllabus PDF text extraction |
| pytest, ruff | MIT / MIT | tests, linting |

## What the platform will never do

- Send `GEMINI_API_KEY` (or any server secret) to the browser.
- Invent syllabus topics, mark schemes or marks — only uploaded official documents are used.
- Claim exam scores without an uploaded mark scheme.
- Upload webcam frames anywhere; presence events only, opt-in, student-readable log.
