-- FoodSafe AI V2 – External Food Data Cache (Open Food Facts API v3)
-- Idempotent migration creating a shared, license-attributed product reference cache.
-- Safe to run repeatedly in Supabase SQL Editor or via `supabase db push`.

create table if not exists public.external_food_products (
  source text not null check (source in ('openfoodfacts')),
  external_id text not null check (external_id ~ '^[0-9]{8,14}$'),
  api_version text not null default 'v3',
  product_name text,
  brands text,
  categories text[] not null default '{}',
  serving_size text,
  payload jsonb not null,
  license text not null default 'Open Database License (ODbL)',
  attribution_url text,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_accessed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (source, external_id)
);

drop trigger if exists trg_external_food_products_updated_at on public.external_food_products;
create trigger trg_external_food_products_updated_at
  before update on public.external_food_products
  for each row execute function public.set_updated_at();

create index if not exists idx_external_food_products_expires_at
  on public.external_food_products (expires_at);

create index if not exists idx_external_food_products_fetched_at
  on public.external_food_products (fetched_at desc);

-- Row Level Security: public/anon access disabled; authenticated read-only access to shared cache.
-- Backend server writes cached entries using SUPABASE_SECRET_KEY.
alter table public.external_food_products enable row level security;

revoke all on public.external_food_products from anon;
revoke insert, update, delete on public.external_food_products from authenticated;
grant select on public.external_food_products to authenticated;

drop policy if exists "Authenticated users can view cached external food products" on public.external_food_products;
create policy "Authenticated users can view cached external food products"
  on public.external_food_products
  for select
  to authenticated
  using (true);
