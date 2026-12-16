-- Jj. read v2: citation details + synced settings. Run once in Supabase → SQL Editor.
alter table public.read_docs add column if not exists meta jsonb not null default '{}';

create table if not exists public.read_settings (
  user_id  uuid primary key default auth.uid() references auth.users on delete cascade,
  data     jsonb not null default '{}',
  updated  bigint not null default 0
);
alter table public.read_settings enable row level security;
drop policy if exists "own settings" on public.read_settings;
create policy "own settings" on public.read_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
