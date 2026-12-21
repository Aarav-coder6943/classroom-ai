-- =====================================================================
-- 0001_core.sql — subjects, profiles, syllabus documents, lessons
-- Apply via Supabase dashboard (SQL editor) or `supabase db push`.
-- =====================================================================

create extension if not exists "pgcrypto";

-- Public board identifiers only. Topic-level syllabus data must be derived
-- from uploaded official documents (see syllabus_documents/topics below).
create table if not exists public.subjects (
  code        text primary key,
  board       text not null default 'cambridge_igcse',
  title       text not null,
  description text not null default ''
);

insert into public.subjects (code, title, description) values
  ('0606', 'Mathematics (Additional)', 'Cambridge IGCSE Additional Mathematics 0606.'),
  ('0620', 'Chemistry',                'Cambridge IGCSE Chemistry 0620.'),
  ('0625', 'Physics',                  'Cambridge IGCSE Physics 0625.')
on conflict (code) do nothing;

-- One row per authenticated user (created lazily or via trigger).
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at   timestamptz not null default now()
);

-- Official syllabus documents uploaded by the student. Topic extraction runs
-- asynchronously and writes into `topics` with source_document_id set, so
-- every topic traces back to a real document.
create table if not exists public.syllabus_documents (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users (id) on delete cascade,
  subject_code  text not null references public.subjects (code),
  storage_path  text not null,          -- private object-storage key (Supabase Storage)
  original_name text not null,
  status        text not null default 'uploaded'
                check (status in ('uploaded', 'processing', 'topics_extracted', 'failed')),
  topic_count   integer not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists public.topics (
  id                 text primary key,          -- e.g. '0620-01' or doc-scoped slug
  subject_code       text not null references public.subjects (code) on delete cascade,
  name               text not null,
  parent_id          text references public.topics (id) on delete cascade,
  source_document_id uuid references public.syllabus_documents (id) on delete set null
);

-- Conversation history across lessons (conversation state).
create table if not exists public.lesson_sessions (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references auth.users (id) on delete cascade,
  mode        text not null check (mode in ('study', 'exam')),
  personality text not null,
  subject_code text references public.subjects (code),
  topic_id    text references public.topics (id),
  summary     text,
  started_at  timestamptz not null default now(),
  ended_at    timestamptz
);

create table if not exists public.lesson_messages (
  id         bigserial primary key,
  session_id uuid not null references public.lesson_sessions (id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_lesson_messages_session
  on public.lesson_messages (session_id, created_at);
create index if not exists idx_lesson_sessions_student
  on public.lesson_sessions (student_id, started_at desc);
create index if not exists idx_topics_subject on public.topics (subject_code);
