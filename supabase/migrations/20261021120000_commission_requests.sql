-- 0.5-T4: commission_requests table and the private photo bucket. Written by
-- the same-origin Worker endpoint /api/commissione using the project's secret
-- key (ADR-009, D140, D141) — same access model as purchase_requests: the
-- browser never talks to Supabase directly, so this table grants nothing to
-- anon or authenticated, only to service_role.
--
-- `stima_eur`, `stima`, `comune` and `entro` are computed by the Worker from
-- the configurator and the committed CAP data, never taken from the request
-- body (D141). No IP address or user agent is stored (GDPR data minimisation).

create table public.commission_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (
    char_length(email) <= 254
    and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  -- The journey's answers, as the Worker validated and cleaned them.
  risposte jsonb not null check (jsonb_typeof(risposte) = 'object' and pg_column_size(risposte) <= 16384),
  -- A card's id, or 'altra' with `tecnica_altra` holding the chosen method's id.
  tecnica text not null check (char_length(tecnica) between 1 and 40),
  tecnica_altra text,
  stima_eur numeric(10, 2) not null check (stima_eur >= 0),
  -- The breakdown: canvas, technique, total, `da`, `provvisorio`.
  stima jsonb not null check (jsonb_typeof(stima) = 'object'),
  -- 'estero' when the visitor lives outside Italy (no CAP, no delivery options).
  consegna text not null check (consegna in ('spedizione', 'ritiro', 'mano', 'mano-straordinaria', 'estero')),
  cap text check (cap is null or cap ~ '^[0-9]{5}$'),
  comune text check (comune is null or char_length(comune) <= 100),
  -- Within the hand-delivery limit; null when the CAP is abroad or unknown.
  entro boolean,
  -- Object path inside the private bucket `foto-commissioni`: <YYYY-MM>/<uuid>.jpg
  foto_path text not null check (foto_path ~ '^[0-9]{4}-[0-9]{2}/[0-9a-f-]{36}\.jpg$'),
  status text not null default 'new' check (status in ('new', 'read', 'answered', 'archived')),
  constraint commission_requests_tecnica_altra_check check (
    -- `is not null` is needed: a CHECK that evaluates to NULL passes.
    (tecnica = 'altra' and tecnica_altra is not null and char_length(tecnica_altra) between 1 and 60)
    or (tecnica <> 'altra' and tecnica_altra is null)
  )
);

create index commission_requests_created_at_idx on public.commission_requests (created_at);

alter table public.commission_requests enable row level security;
alter table public.commission_requests force row level security;

revoke all on public.commission_requests from anon, authenticated;

-- Only what the endpoint does. No update/delete: add them in a later
-- migration when the artist area (0.7) manages request status.
grant select, insert on public.commission_requests to service_role;

-- The reference photos (D140): a private bucket, no Storage policies, so only
-- the Worker's secret key can write or read it. Guarded because the CI database
-- tests run on plain Postgres, which has no `storage` schema.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('foto-commissioni', 'foto-commissioni', false, 2621440, '{image/jpeg}')
    on conflict (id) do nothing;
  end if;
end $$;
