-- 0.2-T16: contact_messages table. Written by a same-origin Cloudflare
-- Worker endpoint using the project's secret key (ADR-009, D35) — the
-- browser never talks to Supabase directly, so this table grants nothing to
-- anon or authenticated, only to service_role.
--
-- No IP addresses, user agents or other tracking data are stored (GDPR data
-- minimisation) — just what the contact form itself collects.

create table public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (
    char_length(email) <= 254
    and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  message text not null check (char_length(message) between 1 and 4000),
  page text check (page is null or char_length(page) <= 200),
  status text not null default 'new' check (status in ('new', 'read', 'archived'))
);

create index contact_messages_created_at_idx on public.contact_messages (created_at);

-- RLS enabled and forced: even the table owner gets no implicit access, and
-- with no policies granted to any role, anon/authenticated see and change
-- nothing. service_role has BYPASSRLS on every Supabase project, so this
-- line is belt-and-braces, not what actually stops it.
alter table public.contact_messages enable row level security;
alter table public.contact_messages force row level security;

-- Supabase grants default table privileges to anon/authenticated on new
-- public tables — revoke them explicitly rather than relying on RLS alone.
revoke all on public.contact_messages from anon, authenticated;

-- service_role bypasses RLS but still needs the base SQL privileges: only
-- what the contact endpoint actually does (ADR-009). No update/delete here —
-- add them in a later migration if message-status management needs them.
grant select, insert on public.contact_messages to service_role;
