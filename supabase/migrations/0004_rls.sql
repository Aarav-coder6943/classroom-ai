-- =====================================================================
-- 0004_rls.sql — private student records by default
-- Principle: a student sees only their own rows. `subjects` and `topics`
-- are curriculum reference data (read-only for clients; written by the
-- service role during syllabus ingestion). Storage buckets are private and
-- owner-only, keyed by folder: <auth.uid>/<filename>.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Reference data
-- ---------------------------------------------------------------------
alter table public.subjects enable row level security;
drop policy if exists "subjects readable by authenticated" on public.subjects;
create policy "subjects readable by authenticated"
  on public.subjects for select to authenticated using (true);

alter table public.topics enable row level security;
drop policy if exists "topics readable by authenticated" on public.topics;
create policy "topics readable by authenticated"
  on public.topics for select to authenticated using (true);
-- no insert/update/delete policy: clients cannot create syllabus topics.
-- The ingestion pipeline writes with the service role.

-- ---------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- ---------------------------------------------------------------------
-- Syllabus documents & lessons
-- ---------------------------------------------------------------------
alter table public.syllabus_documents enable row level security;
drop policy if exists "own syllabus documents" on public.syllabus_documents;
create policy "own syllabus documents" on public.syllabus_documents
  for all to authenticated
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

alter table public.lesson_sessions enable row level security;
drop policy if exists "own lessons" on public.lesson_sessions;
create policy "own lessons" on public.lesson_sessions
  for all to authenticated
  using (auth.uid() = student_id) with check (auth.uid() = student_id);

alter table public.lesson_messages enable row level security;
drop policy if exists "own lesson messages" on public.lesson_messages;
create policy "own lesson messages" on public.lesson_messages
  for all to authenticated
  using (exists (
    select 1 from public.lesson_sessions s
    where s.id = session_id and s.student_id = auth.uid()
  ));

-- ---------------------------------------------------------------------
-- Examinations
-- ---------------------------------------------------------------------
alter table public.exam_papers enable row level security;
drop policy if exists "own exam papers" on public.exam_papers;
create policy "own exam papers" on public.exam_papers
  for all to authenticated
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

alter table public.exam_sessions enable row level security;
drop policy if exists "own exam sessions" on public.exam_sessions;
create policy "own exam sessions" on public.exam_sessions
  for all to authenticated
  using (auth.uid() = student_id) with check (auth.uid() = student_id);

alter table public.exam_events enable row level security;
drop policy if exists "own exam events" on public.exam_events;
create policy "own exam events" on public.exam_events
  for all to authenticated
  using (exists (
    select 1 from public.exam_sessions s
    where s.id = session_id and s.student_id = auth.uid()
  ));

alter table public.exam_answers enable row level security;
drop policy if exists "own exam answers" on public.exam_answers;
create policy "own exam answers" on public.exam_answers
  for all to authenticated
  using (exists (
    select 1 from public.exam_sessions s
    where s.id = session_id and s.student_id = auth.uid()
  ));

alter table public.exam_mark_schemes enable row level security;
drop policy if exists "own mark schemes" on public.exam_mark_schemes;
create policy "own mark schemes" on public.exam_mark_schemes
  for all to authenticated
  using (exists (
    select 1 from public.exam_sessions s
    where s.id = session_id and s.student_id = auth.uid()
  ));

alter table public.exam_reports enable row level security;
drop policy if exists "own exam reports" on public.exam_reports;
create policy "own exam reports" on public.exam_reports
  for all to authenticated
  using (exists (
    select 1 from public.exam_sessions s
    where s.id = session_id and s.student_id = auth.uid()
  ));

-- ---------------------------------------------------------------------
-- Academic records
-- ---------------------------------------------------------------------
alter table public.topic_mastery enable row level security;
drop policy if exists "own mastery" on public.topic_mastery;
create policy "own mastery" on public.topic_mastery
  for all to authenticated
  using (auth.uid() = student_id) with check (auth.uid() = student_id);

alter table public.mistakes enable row level security;
drop policy if exists "own mistakes" on public.mistakes;
create policy "own mistakes" on public.mistakes
  for all to authenticated
  using (auth.uid() = student_id) with check (auth.uid() = student_id);

alter table public.lesson_notes enable row level security;
drop policy if exists "own lesson notes" on public.lesson_notes;
create policy "own lesson notes" on public.lesson_notes
  for all to authenticated
  using (auth.uid() = student_id) with check (auth.uid() = student_id);

-- ---------------------------------------------------------------------
-- Private file storage (owner-scoped folders: <uid>/<filename>)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('exam-papers', 'exam-papers', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('syllabus-documents', 'syllabus-documents', false)
on conflict (id) do nothing;

drop policy if exists "owner read exam papers" on storage.objects;
create policy "owner read exam papers" on storage.objects
  for select to authenticated
  using (
    bucket_id in ('exam-papers', 'syllabus-documents')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "owner write exam papers" on storage.objects;
create policy "owner write exam papers" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('exam-papers', 'syllabus-documents')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "owner delete exam papers" on storage.objects;
create policy "owner delete exam papers" on storage.objects
  for delete to authenticated
  using (
    bucket_id in ('exam-papers', 'syllabus-documents')
    and (storage.foldername(name))[1] = auth.uid()::text
  );
