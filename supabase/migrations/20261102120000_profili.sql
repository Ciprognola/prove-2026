-- 0.6-T5: one profile per account (ADR-014, D206, D207). Written only by the
-- same-origin Worker endpoint /api/account/profilo with the project's secret
-- key, which creates the row at the first call after sign-in (no trigger on
-- auth.users). The browser never reads it directly: nothing for anon or
-- authenticated.
--
-- The role is `utente` by default; only the table owner (the Supabase
-- dashboard) changes it. Column grants keep `ruolo` out of the Worker's reach:
-- service_role inserts `(id, nome)` and updates `nome`, nothing else.

create table public.profili (
  id uuid primary key,
  creato_il timestamptz not null default now(),
  nome text not null check (char_length(nome) between 1 and 100),
  ruolo text not null default 'utente' check (ruolo in ('utente', 'artista', 'gestore', 'sviluppatore'))
);

-- Guarded because the CI database tests run on plain Postgres, which has no
-- `auth` schema (as the Storage block of 20261021120000_commission_requests).
do $$
begin
  if to_regclass('auth.users') is not null then
    alter table public.profili
      add constraint profili_id_fkey foreign key (id) references auth.users (id) on delete cascade;
  end if;
end $$;

alter table public.profili enable row level security;
alter table public.profili force row level security;

-- service_role too: Supabase's default privileges grant it everything on new
-- tables, and a table-level UPDATE would cover `ruolo`.
revoke all on public.profili from anon, authenticated, service_role;

-- No delete yet: account deletion comes in 0.6-T6 (D220).
grant select on public.profili to service_role;
grant insert (id, nome) on public.profili to service_role;
grant update (nome) on public.profili to service_role;
