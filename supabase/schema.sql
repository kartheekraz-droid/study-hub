-- Study Hub database schema.
-- Run once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- Safe to re-run. Every table is private per user via Row Level Security.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tasks
create table if not exists public.tasks (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 300),
  description  text not null default '',
  subject      text not null default '',
  kind         text not null default 'todo'
               check (kind in ('assignment', 'homework', 'exam', 'project', 'todo')),
  status       text not null default 'todo'
               check (status in ('todo', 'in_progress', 'completed')),
  priority     text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  due_date     date,
  completed_at timestamptz,
  created_at   timestamptz not null default now()
);

-- ------------------------------------------------------- study sessions
create table if not exists public.study_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject    text not null default '',
  minutes    integer not null check (minutes between 1 and 1440),
  date       date not null,
  note       text not null default '',
  created_at timestamptz not null default now()
);

-- --------------------------------------------------------------- habits
create table if not exists public.habits (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 120),
  emoji      text not null default '✅',
  color      text not null default '#4f46e5',
  archived   boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.habit_logs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  habit_id   uuid not null references public.habits (id) on delete cascade,
  date       date not null,
  created_at timestamptz not null default now(),
  unique (habit_id, date)
);

-- ---------------------------------------------------------------- notes
create table if not exists public.notes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title      text not null default '',
  content    text not null default '',
  subject    text not null default '',
  pinned     boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ------------------------------------------- generated document history
create table if not exists public.documents (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title      text not null,
  topic      text not null default '',
  format     text not null check (format in ('pptx', 'docx', 'pdf')),
  source     text not null default 'offline' check (source in ('ai', 'offline')),
  outline    jsonb not null,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------ indexes and RLS
create index if not exists tasks_user_idx          on public.tasks (user_id);
create index if not exists study_sessions_user_idx on public.study_sessions (user_id, date);
create index if not exists habits_user_idx         on public.habits (user_id);
create index if not exists habit_logs_user_idx     on public.habit_logs (user_id, date);
create index if not exists notes_user_idx          on public.notes (user_id);
create index if not exists documents_user_idx      on public.documents (user_id);

do $$
declare t text;
begin
  foreach t in array array['tasks', 'study_sessions', 'habits', 'habit_logs', 'notes', 'documents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

-- A habit log may only point at one of the same user's habits.
create or replace function public.check_habit_owner() returns trigger
language plpgsql security invoker as $$
begin
  if not exists (select 1 from public.habits h where h.id = new.habit_id and h.user_id = new.user_id) then
    raise exception 'habit does not belong to this user';
  end if;
  return new;
end $$;

drop trigger if exists habit_logs_owner on public.habit_logs;
create trigger habit_logs_owner before insert or update on public.habit_logs
  for each row execute function public.check_habit_owner();
