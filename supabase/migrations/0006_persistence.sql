-- =====================================================================
-- 0006_persistence.sql — cross-session persistence support
--
-- * student_enrolments: which subjects a student is taking (was in-memory
--   only; progress/recommendations need it to survive a restart).
-- * exam_sessions gains the columns required to resume an examination
--   after a backend restart: the question list and the last known
--   remaining time (the timer itself is re-anchored server-side).
--
-- Grants for these tables come from 0005's `alter default privileges`.
-- =====================================================================

create table if not exists public.student_enrolments (
  student_id   uuid not null references auth.users (id) on delete cascade,
  subject_code text not null references public.subjects (code) on delete cascade,
  enrolled_at  timestamptz not null default now(),
  primary key (student_id, subject_code)
);

create index if not exists idx_student_enrolments_student
  on public.student_enrolments (student_id);

alter table public.exam_sessions
  add column if not exists questions jsonb not null default '[]'::jsonb;

alter table public.exam_sessions
  add column if not exists remaining_seconds numeric;

-- Students may read their own enrolments directly (PostgREST); all writes
-- go through the backend's service role so enrolment stays server-managed.
alter table public.student_enrolments enable row level security;

drop policy if exists "own enrolments" on public.student_enrolments;
create policy "own enrolments" on public.student_enrolments
  for select to authenticated
  using ((select auth.uid()) = student_id);
