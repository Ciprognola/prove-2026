-- 0.6-T6: what an account keeps (ADR-014, D208–D210, D220). Written only by
-- the same-origin Worker endpoints under /api/account/ with the project's
-- secret key; nothing for anon or authenticated.
--
-- `profili.chiuso_il`: "Elimina il mio account" closes the account at once;
-- signing in within 30 days reopens it; after that the daily Action
-- (`.github/workflows/account-purge.yml`, `supabase/scripts/elimina-account-chiusi.sql`)
-- deletes the auth user, and the cascades below do the rest.
--
-- `preferenze`: ♡, cart, the paintings seen and the white-wall hint, one row
-- per account, by painting slug. The Worker keeps only known slugs and caps
-- the lists; the CHECKs are the backstop.
--
-- `utente_id` on the three request tables: the account a request belongs to,
-- set when it is sent signed in or linked later by the confirmed email (D210).
-- When the account is deleted the request stays with its content and loses
-- the link.

alter table public.profili add column chiuso_il timestamptz;

-- Replaces 0.6-T5's `update (nome)`; still nothing on `ruolo`, no delete.
revoke update on public.profili from service_role;
grant update (nome, chiuso_il) on public.profili to service_role;

create table public.preferenze (
  id uuid primary key references public.profili (id) on delete cascade,
  piace jsonb not null default '[]' check (jsonb_typeof(piace) = 'array' and pg_column_size(piace) <= 65536),
  carrello jsonb not null default '[]' check (jsonb_typeof(carrello) = 'array' and pg_column_size(carrello) <= 65536),
  visti jsonb not null default '[]' check (jsonb_typeof(visti) = 'array' and pg_column_size(visti) <= 65536),
  aiuto_muro boolean not null default false,
  aggiornato_il timestamptz not null default now()
);

alter table public.preferenze enable row level security;
alter table public.preferenze force row level security;

-- service_role too: Supabase's default privileges grant it everything on new tables.
revoke all on public.preferenze from anon, authenticated, service_role;

-- No delete: the row goes with its profile.
grant select on public.preferenze to service_role;
grant insert (id, piace, carrello, visti, aiuto_muro, aggiornato_il) on public.preferenze to service_role;
grant update (piace, carrello, visti, aiuto_muro, aggiornato_il) on public.preferenze to service_role;

alter table public.contact_messages add column utente_id uuid references public.profili (id) on delete set null;
alter table public.purchase_requests add column utente_id uuid references public.profili (id) on delete set null;
alter table public.commission_requests add column utente_id uuid references public.profili (id) on delete set null;

create index contact_messages_utente_id_idx on public.contact_messages (utente_id);
create index purchase_requests_utente_id_idx on public.purchase_requests (utente_id);
create index commission_requests_utente_id_idx on public.commission_requests (utente_id);

-- These three revoked only from anon and authenticated, so on Supabase
-- service_role may still hold everything from the default privileges (the
-- 0.6-T5 finding). Back to their documented `select, insert`, plus the link
-- only: the Worker sets `utente_id` at insert or later by email; no other
-- column changes.
revoke all on public.contact_messages, public.purchase_requests, public.commission_requests from service_role;
grant select, insert on public.contact_messages, public.purchase_requests, public.commission_requests to service_role;
grant update (utente_id) on public.contact_messages to service_role;
grant update (utente_id) on public.purchase_requests to service_role;
grant update (utente_id) on public.commission_requests to service_role;
