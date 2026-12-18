-- FoodSafe AI V2 – Personalised Health & Dietary Profile Builder
-- Idempotent additive migration extending `public.user_profiles` without duplicating tables.
-- Safe to run repeatedly in Supabase SQL Editor or via `supabase db push`.

-- 1. Ensure existing rows always have a JSON object in custom_preferences
update public.user_profiles
set custom_preferences = '{}'::jsonb
where custom_preferences is null or jsonb_typeof(custom_preferences) <> 'object';

-- 2. Enforce structured JSONB object constraint idempotently
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'chk_user_profiles_custom_prefs_object'
      and conrelid = 'public.user_profiles'::regclass
  ) then
    alter table public.user_profiles
      add constraint chk_user_profiles_custom_prefs_object
      check (jsonb_typeof(custom_preferences) = 'object');
  end if;
end
$$;

-- 3. Optional GIN index on custom_preferences for fast profile queries
create index if not exists idx_user_profiles_custom_prefs_gin
  on public.user_profiles using gin (custom_preferences);

-- 4. Server-side database validation trigger for user_profiles inputs (supports unlimited custom entries)
create or replace function public.validate_user_profile_input()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.display_name := left(trim(coalesce(new.display_name, '')), 120);

  if new.custom_preferences is null then
    new.custom_preferences := '{}'::jsonb;
  end if;

  if jsonb_typeof(new.custom_preferences) <> 'object' then
    raise exception 'custom_preferences must be a JSON object';
  end if;

  if (new.custom_preferences ? 'customEntries')
     and jsonb_typeof(new.custom_preferences -> 'customEntries') <> 'array' then
    raise exception 'custom_preferences.customEntries must be a JSON array';
  end if;

  if (new.custom_preferences ? 'extendedAllergies')
     and jsonb_typeof(new.custom_preferences -> 'extendedAllergies') <> 'array' then
    raise exception 'custom_preferences.extendedAllergies must be a JSON array';
  end if;

  if (new.custom_preferences ? 'extendedDiets')
     and jsonb_typeof(new.custom_preferences -> 'extendedDiets') <> 'array' then
    raise exception 'custom_preferences.extendedDiets must be a JSON array';
  end if;

  if (new.custom_preferences ? 'extendedHealthConditions')
     and jsonb_typeof(new.custom_preferences -> 'extendedHealthConditions') <> 'array' then
    raise exception 'custom_preferences.extendedHealthConditions must be a JSON array';
  end if;

  if (new.custom_preferences ? 'nutritionGoals')
     and jsonb_typeof(new.custom_preferences -> 'nutritionGoals') <> 'array' then
    raise exception 'custom_preferences.nutritionGoals must be a JSON array';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_user_profiles_validate_input on public.user_profiles;
create trigger trg_user_profiles_validate_input
  before insert or update on public.user_profiles
  for each row execute function public.validate_user_profile_input();

-- 5. Confirm RLS & strict self-ownership policies remain intact
alter table public.user_profiles enable row level security;
revoke all on public.user_profiles from anon;
grant select, insert, update, delete on public.user_profiles to authenticated;
