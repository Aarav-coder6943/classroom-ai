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

Model selection (`MODEL_REASONING`, `MODEL_FAST` in `.env`) changes cost per token; defaults use `gemini-2.5-flash` for teaching and `gemini-2.5-flash-lite` for cheap tasks.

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
| framer-motion | MIT | motion (reserved for entrance/transition use) |
| three, @react-three/fiber, @react-three/drei | MIT | 3D stage |
| @pixiv/three-vrm | MIT | VRM avatar loading (future model swap) |
| @excalidraw/excalidraw | MIT | student scratch pad |
| katex | MIT | equation rendering |
| zod | MIT | protocol/command validation |
| @supabase/ssr, @supabase/supabase-js | Apache-2.0 | auth/db client |

## Backend dependencies

| Package | License | Use |
| --- | --- | --- |
| fastapi, pydantic | MIT | HTTP/WS API |
| uvicorn | BSD-3-Clause | ASGI server |
| httpx | BSD-3-Clause | Gemini REST calls |
| pypdf (via pdf extraction) | BSD-3-Clause | question-paper text extraction |
| PyJWT | MIT | Supabase JWT verification |
| pytest, ruff | MIT / MIT | tests, linting |

## What the platform will never do

- Send `GEMINI_API_KEY` (or any server secret) to the browser.
- Invent syllabus topics, mark schemes or marks — only uploaded official documents are used.
- Claim exam scores without an uploaded mark scheme.
- Upload webcam frames anywhere; presence events only, opt-in, student-readable log.
