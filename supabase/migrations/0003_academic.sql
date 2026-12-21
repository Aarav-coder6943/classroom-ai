-- =====================================================================
-- 0003_academic.sql — mastery, mistakes, lesson notes, exam results
-- =====================================================================

create table if not exists public.topic_mastery (
  student_id       uuid not null references auth.users (id) on delete cascade,
  topic_id         text not null references public.topics (id) on delete cascade,
  score            numeric not null default 0 check (score between 0 and 1),
  attempts         integer not null default 0,
  correct_streak   integer not null default 0,
  last_practised_at timestamptz,
  updated_at       timestamptz not null default now(),
  primary key (student_id, topic_id)
);

create table if not exists public.mistakes (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references auth.users (id) on delete cascade,
  subject_code text references public.subjects (code),
  topic_id    text references public.topics (id) on delete set null,
  source      text not null check (source in ('lesson', 'exam', 'quiz')),
  source_id   text,
  question_ref text,
  summary     text not null,
  diagnosis   text,
  occurred_at timestamptz not null default now(),
  resolved    boolean not null default false
);

create table if not exists public.lesson_notes (
  id         bigserial primary key,
  student_id uuid not null references auth.users (id) on delete cascade,
  note       text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_mistakes_student on public.mistakes (student_id, resolved);
create index if not exists idx_topic_mastery_student on public.topic_mastery (student_id);
create index if not exists idx_lesson_notes_student on public.lesson_notes (student_id, created_at desc);
