-- =====================================================================
-- 0002_exam.sql — papers, exam sessions, events, answers, marking
-- =====================================================================

create table if not exists public.exam_papers (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users (id) on delete cascade,
  subject_code  text not null references public.subjects (code),
  storage_path  text not null,          -- private bucket key; never publicly readable
  original_name text not null,
  page_count    integer not null default 0,
  -- heuristic detections; must be confirmed by the student before the exam
  detected      jsonb not null default '{}'::jsonb,
  requires_confirmation boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists public.exam_sessions (
  id               uuid primary key default gen_random_uuid(),
  student_id       uuid not null references auth.users (id) on delete cascade,
  title            text not null,
  subject_code     text not null references public.subjects (code),
  duration_seconds integer not null check (duration_seconds between 60 and 28800),
  -- restrictions: {require_fullscreen, webcam_monitoring, allow_copy_paste,
  --                allow_breaks, break_limit_seconds, warn_before_end_seconds}
  restrictions     jsonb not null default '{}'::jsonb,
  paper_id         uuid references public.exam_papers (id) on delete set null,
  state            text not null default 'draft'
                   check (state in ('draft', 'in_progress', 'on_break',
                                    'submitted', 'time_expired', 'abandoned')),
  started_at       timestamptz,
  ends_at          timestamptz,
  submitted_at     timestamptz,
  break_seconds_used integer not null default 0,
  created_at       timestamptz not null default now()
);

-- Full audit trail of invigilation observations. Webcam 'presence' rows are
-- observations only — this system never asserts that gaze proves cheating.
create table if not exists public.exam_events (
  id           bigserial primary key,
  session_id   uuid not null references public.exam_sessions (id) on delete cascade,
  type         text not null,
  detail       text not null default '',
  question_ref text,
  at           timestamptz not null default now()
);

create table if not exists public.exam_answers (
  session_id   uuid not null references public.exam_sessions (id) on delete cascade,
  question_ref text not null,
  answer       text not null,
  saved_at     timestamptz not null default now(),
  primary key (session_id, question_ref)
);

create table if not exists public.exam_mark_schemes (
  session_id  uuid primary key references public.exam_sessions (id) on delete cascade,
  data        jsonb not null,           -- [{question_ref, points:[...]}]
  uploaded_at timestamptz not null default now()
);

create table if not exists public.exam_reports (
  session_id       uuid primary key references public.exam_sessions (id) on delete cascade,
  total_awarded    numeric not null,
  total_available  numeric not null,
  results          jsonb not null,
  mistake_summaries jsonb not null default '[]'::jsonb,
  created_at       timestamptz not null default now()
);

create index if not exists idx_exam_sessions_student
  on public.exam_sessions (student_id, created_at desc);
create index if not exists idx_exam_events_session
  on public.exam_events (session_id, at);
