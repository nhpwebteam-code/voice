
-- Run this SQL in the Supabase SQL Editor (Dashboard -> SQL Editor -> New query)

-- 1. Tables
create table if not exists public.books (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  language text not null default 'en',
  status text not null default 'ready' check (status in ('processing', 'ready', 'error')),
  total_duration_ms integer not null default 0,
  audio_paths text[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists books_user_created_idx
  on public.books (user_id, created_at desc);

create table if not exists public.lines (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books(id) on delete cascade,
  "order" integer not null,
  speaker text not null,
  text text not null,
  emotion text not null,
  intensity real not null default 0.5,
  pace text not null default 'normal',
  pause_ms integer not null default 350,
  start_ms integer not null default 0,
  end_ms integer not null default 0,
  unique (book_id, "order")
);

create index if not exists lines_book_order_idx
  on public.lines (book_id, "order");

create table if not exists public.progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  book_id uuid not null references public.books(id) on delete cascade,
  position_ms integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, book_id)
);

-- 2. Enable Row Level Security
alter table public.books enable row level security;
alter table public.lines enable row level security;
alter table public.progress enable row level security;

-- 3. RLS Policies: books
drop policy if exists "books_select_own" on public.books;
create policy "books_select_own"
  on public.books for select
  using (auth.uid() = user_id);

drop policy if exists "books_insert_own" on public.books;
create policy "books_insert_own"
  on public.books for insert
  with check (auth.uid() = user_id);

drop policy if exists "books_update_own" on public.books;
create policy "books_update_own"
  on public.books for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "books_delete_own" on public.books;
create policy "books_delete_own"
  on public.books for delete
  using (auth.uid() = user_id);

-- 4. RLS Policies: lines (scoped via parent book ownership)
drop policy if exists "lines_select_own" on public.lines;
create policy "lines_select_own"
  on public.lines for select
  using (
    exists (
      select 1 from public.books
      where books.id = lines.book_id and books.user_id = auth.uid()
    )
  );

drop policy if exists "lines_insert_own" on public.lines;
create policy "lines_insert_own"
  on public.lines for insert
  with check (
    exists (
      select 1 from public.books
      where books.id = lines.book_id and books.user_id = auth.uid()
    )
  );

drop policy if exists "lines_update_own" on public.lines;
create policy "lines_update_own"
  on public.lines for update
  using (
    exists (
      select 1 from public.books
      where books.id = lines.book_id and books.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.books
      where books.id = lines.book_id and books.user_id = auth.uid()
    )
  );

drop policy if exists "lines_delete_own" on public.lines;
create policy "lines_delete_own"
  on public.lines for delete
  using (
    exists (
      select 1 from public.books
      where books.id = lines.book_id and books.user_id = auth.uid()
    )
  );

-- 5. RLS Policies: progress
drop policy if exists "progress_select_own" on public.progress;
create policy "progress_select_own"
  on public.progress for select
  using (auth.uid() = user_id);

drop policy if exists "progress_insert_own" on public.progress;
create policy "progress_insert_own"
  on public.progress for insert
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.books
      where books.id = progress.book_id and books.user_id = auth.uid()
    )
  );

drop policy if exists "progress_update_own" on public.progress;
create policy "progress_update_own"
  on public.progress for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "progress_delete_own" on public.progress;
create policy "progress_delete_own"
  on public.progress for delete
  using (auth.uid() = user_id);

-- 6. Storage Bucket: "narrations" (private, per-user folder prefix <user_id>/<book_id>/...)
insert into storage.buckets (id, name, public)
values ('narrations', 'narrations', false)
on conflict (id) do nothing;

drop policy if exists "narrations_select_own" on storage.objects;
create policy "narrations_select_own"
  on storage.objects for select
  using (
    bucket_id = 'narrations'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "narrations_insert_own" on storage.objects;
create policy "narrations_insert_own"
  on storage.objects for insert
  with check (
    bucket_id = 'narrations'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "narrations_update_own" on storage.objects;
create policy "narrations_update_own"
  on storage.objects for update
  using (
    bucket_id = 'narrations'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "narrations_delete_own" on storage.objects;
create policy "narrations_delete_own"
  on storage.objects for delete
  using (
    bucket_id = 'narrations'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 7. Listener feedback table (beta)
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  book_id uuid references public.books(id) on delete cascade,
  line_id integer not null,
  issue text not null check (issue in ('wrong_emotion', 'wrong_voice', 'mispronounced', 'too_fast_slow', 'other')),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists feedback_issue_created_idx
  on public.feedback (issue, created_at desc);

alter table public.feedback enable row level security;

drop policy if exists "feedback_insert_own" on public.feedback;
create policy "feedback_insert_own"
  on public.feedback for insert
  with check (user_id is null or auth.uid() = user_id);

drop policy if exists "feedback_select_own" on public.feedback;
create policy "feedback_select_own"
  on public.feedback for select
  using (auth.uid() = user_id);
