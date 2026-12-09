-- Jj. read — run once in Supabase (SQL editor) on the jotjot project.
-- Tables are prefixed read_ so they sit beside jotjot's own tables.

create table if not exists public.read_docs (
  id         text primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null,
  pages      int,
  file_path  text,
  last       int default 1,
  opened     bigint,
  added      bigint,
  updated    bigint not null default 0,
  deleted    boolean not null default false
);

create table if not exists public.read_highlights (
  id       text primary key,
  user_id  uuid not null default auth.uid() references auth.users on delete cascade,
  doc      text not null,
  page     int not null,
  y        real default 0,
  rects    jsonb not null default '[]',
  text     text not null default '',
  c        text default 'y',
  note     text default '',
  t        bigint,
  updated  bigint not null default 0,
  deleted  boolean not null default false
);
create index if not exists read_highlights_user_doc on public.read_highlights (user_id, doc);

-- each person only ever sees and changes their own rows
alter table public.read_docs enable row level security;
alter table public.read_highlights enable row level security;

drop policy if exists "own docs" on public.read_docs;
create policy "own docs" on public.read_docs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own highlights" on public.read_highlights;
create policy "own highlights" on public.read_highlights
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- private bucket for the PDFs, one folder per person: <user id>/<doc id>.pdf
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('read-pdfs', 'read-pdfs', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;

drop policy if exists "read-pdfs own select" on storage.objects;
drop policy if exists "read-pdfs own insert" on storage.objects;
drop policy if exists "read-pdfs own update" on storage.objects;
drop policy if exists "read-pdfs own delete" on storage.objects;
create policy "read-pdfs own select" on storage.objects for select
  using (bucket_id = 'read-pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "read-pdfs own insert" on storage.objects for insert
  with check (bucket_id = 'read-pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "read-pdfs own update" on storage.objects for update
  using (bucket_id = 'read-pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "read-pdfs own delete" on storage.objects for delete
  using (bucket_id = 'read-pdfs' and (storage.foldername(name))[1] = auth.uid()::text);
