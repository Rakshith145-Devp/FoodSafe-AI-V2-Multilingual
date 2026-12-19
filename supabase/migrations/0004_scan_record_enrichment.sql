-- FoodSafe AI V2 – Multilingual: Additive Scan Record Enrichment Migration
-- Purpose: Store external Open Food Facts reference snapshots and cross-check reports
-- separately from the user's physical-label `extracted` JSONB and historical `findings` JSONB.
-- Safe & idempotent to run in Supabase SQL Editor or via `supabase db push`.
-- NOTE: Do not store raw photos, thumbnails, raw OCR text dumps, access tokens, or private profile notes.

alter table public.scan_records
  add column if not exists open_food_facts jsonb,
  add column if not exists off_cross_check jsonb;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'scan_records_open_food_facts_is_object'
      and conrelid = 'public.scan_records'::regclass
  ) then
    alter table public.scan_records
      add constraint scan_records_open_food_facts_is_object
      check (open_food_facts is null or jsonb_typeof(open_food_facts) = 'object');
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'scan_records_off_cross_check_is_object'
      and conrelid = 'public.scan_records'::regclass
  ) then
    alter table public.scan_records
      add constraint scan_records_off_cross_check_is_object
      check (off_cross_check is null or jsonb_typeof(off_cross_check) = 'object');
  end if;
end
$$;

-- Existing RLS policies ("Users can view/insert/update/delete own scans" using auth.uid() = user_id)
-- and anon/authenticated grants from 0001_foodsafe_initial_schema.sql continue to apply automatically.
