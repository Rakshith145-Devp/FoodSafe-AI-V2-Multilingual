-- FoodSafe AI V2 – Multilingual: Initial Supabase Schema & RLS Migration
-- Safe to run in Supabase SQL Editor or via `supabase db push`.

-- 1. Helper trigger function to maintain updated_at timestamps
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 2. User safety profiles & preferences (one row per authenticated user)
-- Keeps existing allergies, diets, health conditions, language, and sync consent,
-- plus an extensible `custom_preferences` jsonb column for future user-defined rules.
create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  allergies text[] not null default '{}',
  diets text[] not null default '{}',
  health_conditions text[] not null default '{}',
  custom_preferences jsonb not null default '{}'::jsonb,
  preferred_language text not null default 'en'
    check (preferred_language in ('en', 'kn', 'hi', 'ta')),
  sync_consent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_user_profiles_updated_at on public.user_profiles;
create trigger trg_user_profiles_updated_at
  before update on public.user_profiles
  for each row execute function public.set_updated_at();

-- Automatically provision an empty safety profile row when a new user registers
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_profiles (id, display_name)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Create profiles for users who registered before this migration
insert into public.user_profiles (id, display_name)
select
  id,
  coalesce(nullif(trim(raw_user_meta_data ->> 'full_name'), ''), '')
from auth.users
on conflict (id) do nothing;

-- 3. Privacy-safe food scan history records (NO raw photos or passwords)
create table if not exists public.scan_records (
  id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  product_name text not null,
  source text not null check (source in ('gemini', 'ocr', 'sample', 'openfoodfacts')),
  ocr_confidence double precision,
  verdict text not null check (verdict in ('safe', 'caution', 'danger')),
  corrected_manually boolean not null default false,
  extracted jsonb not null default '{}'::jsonb,
  findings jsonb not null default '[]'::jsonb,
  findings_count integer not null default 0,
  ai_explanations jsonb not null default '{}'::jsonb,
  client_created_at timestamptz not null,
  client_updated_at timestamptz not null,
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

drop trigger if exists trg_scan_records_updated_at on public.scan_records;
create trigger trg_scan_records_updated_at
  before update on public.scan_records
  for each row execute function public.set_updated_at();

create index if not exists idx_scan_records_user_created
  on public.scan_records (user_id, client_created_at desc);

create index if not exists idx_scan_records_user_updated
  on public.scan_records (user_id, client_updated_at desc);

-- 4. Row Level Security (RLS)
alter table public.user_profiles enable row level security;
alter table public.scan_records enable row level security;

-- Lock down anonymous access explicitly
revoke all on public.user_profiles from anon;
revoke all on public.scan_records from anon;
grant select, insert, update, delete on public.user_profiles to authenticated;
grant select, insert, update, delete on public.scan_records to authenticated;

-- user_profiles policies: strict self-access only
drop policy if exists "Users can view own profile" on public.user_profiles;
create policy "Users can view own profile"
  on public.user_profiles
  for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can insert own profile" on public.user_profiles;
create policy "Users can insert own profile"
  on public.user_profiles
  for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.user_profiles;
create policy "Users can update own profile"
  on public.user_profiles
  for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "Users can delete own profile" on public.user_profiles;
create policy "Users can delete own profile"
  on public.user_profiles
  for delete
  to authenticated
  using (auth.uid() = id);

-- scan_records policies: strict owner-only access
drop policy if exists "Users can view own scans" on public.scan_records;
create policy "Users can view own scans"
  on public.scan_records
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own scans" on public.scan_records;
create policy "Users can insert own scans"
  on public.scan_records
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own scans" on public.scan_records;
create policy "Users can update own scans"
  on public.scan_records
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users can delete own scans" on public.scan_records;
create policy "Users can delete own scans"
  on public.scan_records
  for delete
  to authenticated
  using (auth.uid() = user_id);
