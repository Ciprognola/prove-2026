-- 0.4-T4: purchase_requests table. Written by the same-origin Worker endpoint
-- /api/richiesta using the project's secret key (ADR-009, D90) — same access
-- model as contact_messages: the browser never talks to Supabase directly, so
-- this table grants nothing to anon or authenticated, only to service_role.
--
-- `items` is built by the Worker from the build-time catalogue (title and
-- price as published on the site), never from the request body. No IP address
-- or user agent is stored (GDPR data minimisation).

create table public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (
    char_length(email) <= 254
    and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  message text check (message is null or char_length(message) between 1 and 4000),
  -- Each item: { "slug", "numero", "titolo", "prezzo_eur" } (prezzo_eur may be null).
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 20),
  -- Null when any item has no published price.
  total_eur numeric(10, 2),
  page text check (page is null or char_length(page) <= 200),
  status text not null default 'new' check (status in ('new', 'read', 'answered', 'archived'))
);

create index purchase_requests_created_at_idx on public.purchase_requests (created_at);

alter table public.purchase_requests enable row level security;
alter table public.purchase_requests force row level security;

revoke all on public.purchase_requests from anon, authenticated;

-- Only what the endpoint does. No update/delete: add them in a later
-- migration when the artist area (0.7) manages request status.
grant select, insert on public.purchase_requests to service_role;
