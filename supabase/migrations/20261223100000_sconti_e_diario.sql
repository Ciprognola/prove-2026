-- 0.9-T0 (ADR-018, D354-D362): the three 5% discounts of every account and the
-- pages of Marina's diary a visitor has read. Same access model as every table
-- (ADR-002): nothing for the browser; the Worker reads, and changes a discount only
-- through the functions. The rules a reader needs are in src/lib/sconti.mjs.

-- ---- The diary's pages read (D242) ----
-- As `visti`: ids of pages, kept in the browser and joined to the account by the sync.
alter table public.preferenze
  add column diario jsonb not null default '[]' check (jsonb_typeof(diario) = 'array' and pg_column_size(diario) <= 65536);
grant insert (diario) on public.preferenze to service_role;
grant update (diario) on public.preferenze to service_role;

-- ---- The three codes of an account (D354) ----
-- Written with the profile, locked. A code is a name for the buyer to read, never a
-- key: what gives the discount is being signed in to its account, so knowing someone
-- else's code is worth nothing.
create table public.sconti (
  utente_id uuid not null references public.profili (id) on delete cascade,
  tipo text not null check (tipo in ('quadri', 'newsletter', 'diario')),
  codice text not null unique check (codice ~ '^MARINA-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$'),
  percento int not null default 5 check (percento between 1 and 5),
  -- Null: locked. Once unlocked it stays, whatever happens to what unlocked it.
  sbloccato_il timestamptz,
  primary key (utente_id, tipo)
);

create function public.codice_sconto() returns text
language sql volatile set search_path = '' as $$
  select 'MARINA-' || substr(c, 1, 4) || '-' || substr(c, 5, 4)
  from (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') as c from generate_series(1, 8)) x;
$$;

create function public.crea_sconti() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.sconti (utente_id, tipo, codice)
  select new.id, t, public.codice_sconto() from unnest(array['quadri', 'newsletter', 'diario']) t;
  return null;
end $$;
create trigger profili_crea_sconti after insert on public.profili
  for each row execute function public.crea_sconti();

-- The accounts that are already there.
insert into public.sconti (utente_id, tipo, codice)
select p.id, t, public.codice_sconto() from public.profili p cross join unnest(array['quadri', 'newsletter', 'diario']) t;

-- ---- Where they are used (D244) ----
-- One row for an offer that carries discounts: the only record of their use. Free,
-- held or used is read from the state of the offer, so a decline, an expiry or a sale
-- gives back or uses up a discount with nothing to keep in step.
-- `email`: the account's own when it was used. It stays after the account is deleted,
-- so the same person does not start again with a new one.
create table public.sconti_offerta (
  offerta_id uuid primary key references public.offerte (id) on delete cascade,
  creato_il timestamptz not null default now(),
  utente_id uuid references public.profili (id) on delete set null,
  email text not null check (char_length(email) <= 254 and email = lower(email)),
  tipi text[] not null check (cardinality(tipi) between 1 and 3 and tipi <@ array['quadri', 'newsletter', 'diario']),
  percento int not null check (percento between 1 and 15),
  -- The price it was taken from, and how much it took off.
  prezzo_eur numeric(10, 2) not null check (prezzo_eur > 0),
  sconto_eur numeric(10, 2) not null check (sconto_eur > 0 and sconto_eur < prezzo_eur),
  -- A keyed hash of the address (made by the Worker), only for the warning to Marina; 90 days.
  connessione text check (connessione ~ '^[0-9a-f]{64}$')
);
create index sconti_offerta_email_idx on public.sconti_offerta (email);
create index sconti_offerta_utente_idx on public.sconti_offerta (utente_id);
create index sconti_offerta_connessione_idx on public.sconti_offerta (connessione) where connessione is not null;

-- An offer that still holds its discounts: waiting for Marina, payable, or paid.
create function public.sconto_tenuto(p_stato text, p_pagabile_fino timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select p_stato in ('inviata', 'pagata') or (p_stato in ('accettata', 'controproposta') and p_pagabile_fino > now());
$$;

-- The account's three discounts, in the order they are shown:
-- [{ "tipo", "percento", "codice" (null while locked), "stato", "sbloccato_il", "quadro" }]
--   stato   bloccato → libero → impegnato (`quadro`: on which painting) → usato
create function public.leggi_sconti(p_utente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'tipo', s.tipo, 'percento', s.percento,
    'codice', case when s.sbloccato_il is not null then s.codice end,
    'stato', case when u.stato = 'pagata' then 'usato' when s.sbloccato_il is null then 'bloccato' when u.stato is not null then 'impegnato' else 'libero' end,
    'sbloccato_il', s.sbloccato_il, 'quadro', u.titolo
  ) order by array_position(array['quadri', 'newsletter', 'diario'], s.tipo)), '[]')
  from public.sconti s
  left join auth.users a on a.id = s.utente_id
  left join lateral (
    select o.stato, o.titolo from public.sconti_offerta x join public.offerte o on o.id = x.offerta_id
    where (x.utente_id = s.utente_id or x.email = lower(a.email)) and s.tipo = any (x.tipi)
      and public.sconto_tenuto(o.stato, o.pagabile_fino)
    order by (o.stato = 'pagata') desc, x.creato_il desc limit 1
  ) u on true
  where s.utente_id = p_utente);
end $$;

-- Unlocks what the account has earned and answers { "sconti": as above, "nuovi": [<tipo>, …] }.
-- `p_quadri`: every published painting; `p_pagine`: every published page of the diary.
--   quadri      10 of the paintings seen in "I miei quadri", or all if there are fewer
--   newsletter  signed up with the account's email, once that is confirmed
--   diario      every page read
-- Safe to call at any time and as often as wanted.
create function public.sblocca_sconti(p_utente uuid, p_quadri text[], p_pagine text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_pref public.preferenze;
  v_email text;
  v_guadagnati text[] := '{}';
  v_nuovi text[];
begin
  perform 1 from public.profili where id = p_utente and chiuso_il is null;
  if not found then raise exception 'non_trovata'; end if;
  select * into v_pref from public.preferenze where id = p_utente;
  select lower(email) into v_email from auth.users where id = p_utente and email_confirmed_at is not null;

  if cardinality(p_quadri) > 0 and (
    select count(distinct s) from jsonb_array_elements_text(v_pref.visti) s where s = any (p_quadri)
  ) >= least(10, cardinality(p_quadri)) then
    v_guadagnati := v_guadagnati || 'quadri'::text;
  end if;
  if exists (select 1 from public.iscrizioni where tipo = 'lettera' and email = v_email and stato = 'attiva') then
    v_guadagnati := v_guadagnati || 'newsletter'::text;
  end if;
  if cardinality(p_pagine) > 0 and v_pref.diario is not null and not exists (
    select 1 from unnest(p_pagine) p where not v_pref.diario ? p
  ) then
    v_guadagnati := v_guadagnati || 'diario'::text;
  end if;

  with fatti as (
    update public.sconti set sbloccato_il = now()
    where utente_id = p_utente and tipo = any (v_guadagnati) and sbloccato_il is null returning tipo
  )
  select coalesce(array_agg(tipo order by tipo), '{}') into v_nuovi from fatti;
  return jsonb_build_object('sconti', public.leggi_sconti(p_utente), 'nuovi', to_jsonb(v_nuovi));
end $$;

-- Puts the free discounts of an account on one painting of its request: the most
-- expensive among those asked for at their price and not answered yet (D243). What the
-- request already carried is taken off first, so a request that gets another
-- painting is worked out again. `p_usa` false: the buyer keeps them for later.
-- Returns null, or { "offerta", "quadro", "titolo", "tipi", "percento", "prezzo_eur", "sconto_eur", "totale_eur" }.
create function public.applica_sconti(p_richiesta uuid, p_utente uuid, p_connessione text, p_usa boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_offerta public.offerte;
  v_tipi text[];
  v_percento int;
  v_sconto numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('sconti:' || p_utente::text, 0));

  update public.offerte o set offerta_eur = o.prezzo_eur
  from public.sconti_offerta x
  where x.offerta_id = o.id and o.richiesta_id = p_richiesta and o.stato = 'inviata' and o.offerta_eur = x.prezzo_eur - x.sconto_eur;
  delete from public.sconti_offerta x using public.offerte o
  where x.offerta_id = o.id and o.richiesta_id = p_richiesta and o.stato = 'inviata';
  if p_usa is not true then return null; end if;

  select lower(a.email) into v_email from auth.users a join public.profili p on p.id = a.id
  where a.id = p_utente and a.email_confirmed_at is not null and p.chiuso_il is null;
  if v_email is null then return null; end if;
  -- Two accounts never share an email at once, but one can follow the other: the email is locked too.
  perform pg_advisory_xact_lock(hashtextextended('sconti:' || v_email, 0));

  select array_agg(s.tipo order by array_position(array['quadri', 'newsletter', 'diario'], s.tipo)), sum(s.percento)
  into v_tipi, v_percento
  from public.sconti s
  where s.utente_id = p_utente and s.sbloccato_il is not null and not exists (
    select 1 from public.sconti_offerta x join public.offerte o on o.id = x.offerta_id
    where (x.utente_id = p_utente or x.email = v_email) and s.tipo = any (x.tipi) and public.sconto_tenuto(o.stato, o.pagabile_fino));
  if v_tipi is null then return null; end if;

  select * into v_offerta from public.offerte
  where richiesta_id = p_richiesta and stato = 'inviata' and prezzo_eur > 0 and offerta_eur = prezzo_eur
  order by prezzo_eur desc, quadro collate "C" limit 1 for update;
  if not found then return null; end if;
  v_sconto := round(v_offerta.prezzo_eur * v_percento / 100, 2);
  if v_sconto <= 0 then return null; end if;

  insert into public.sconti_offerta (offerta_id, utente_id, email, tipi, percento, prezzo_eur, sconto_eur, connessione)
  values (v_offerta.id, p_utente, v_email, v_tipi, v_percento, v_offerta.prezzo_eur, v_sconto, p_connessione);
  update public.offerte set offerta_eur = prezzo_eur - v_sconto where id = v_offerta.id;
  return jsonb_build_object('offerta', v_offerta.id, 'quadro', v_offerta.quadro, 'titolo', v_offerta.titolo, 'tipi', to_jsonb(v_tipi),
    'percento', v_percento, 'prezzo_eur', v_offerta.prezzo_eur, 'sconto_eur', v_sconto, 'totale_eur', v_offerta.prezzo_eur - v_sconto);
end $$;

-- `invia_richiesta` and the discounts in one transaction: a request is never stored
-- at the full price because the second half failed. The same arguments and answer,
-- with "sconto" (as `applica_sconti`) added. Signed out there is no discount.
create function public.invia_richiesta_con_sconti(
  p_id_browser uuid, p_nome text, p_email text, p_items jsonb, p_messaggio text default null, p_pagina text default null,
  p_utente uuid default null, p_precedente uuid default null, p_connessione text default null, p_usa boolean default true
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_fatto jsonb := public.invia_richiesta(p_id_browser, p_nome, p_email, p_items, p_messaggio, p_pagina, p_utente, p_precedente);
begin
  return v_fatto || jsonb_build_object('sconto', case when p_utente is not null and not (v_fatto ->> 'gia')::boolean
    then public.applica_sconti((v_fatto ->> 'richiesta')::uuid, p_utente, p_connessione, p_usa) end);
end $$;

-- Among these offers, the ones whose discounts were also used from the same
-- connection by someone with another email: a word of warning for Marina, who decides (D244).
create function public.sconti_da_guardare(p_offerte uuid[]) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select x.offerta_id from public.sconti_offerta x
  where x.offerta_id = any (p_offerte) and exists (
    select 1 from public.sconti_offerta y join public.offerte o on o.id = y.offerta_id
    where y.connessione = x.connessione and y.email <> x.email and y.tipi && x.tipi and public.sconto_tenuto(o.stato, o.pagabile_fino));
$$;

-- Every night (pianifica-avvisi.sql): the hash of the address lives 90 days.
create function public.pulisci_connessioni() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_tolte int;
begin
  update public.sconti_offerta set connessione = null where connessione is not null and creato_il < now() - interval '90 days';
  get diagnostics v_tolte = row_count;
  return v_tolte;
end $$;

-- ---- Access ----

alter table public.sconti enable row level security;
alter table public.sconti force row level security;
alter table public.sconti_offerta enable row level security;
alter table public.sconti_offerta force row level security;
revoke all on public.sconti, public.sconti_offerta from anon, authenticated, service_role;
-- What the profile, the inbox and the emails show next to an offer; the email and the hash are for the functions only.
grant select (offerta_id, tipi, percento, prezzo_eur, sconto_eur) on public.sconti_offerta to service_role;

revoke all on function public.codice_sconto() from public, anon, authenticated, service_role;
revoke all on function public.crea_sconti() from public, anon, authenticated, service_role;
revoke all on function public.sconto_tenuto(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.leggi_sconti(uuid) from public, anon, authenticated, service_role;
revoke all on function public.sblocca_sconti(uuid, text[], text[]) from public, anon, authenticated, service_role;
revoke all on function public.applica_sconti(uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.invia_richiesta_con_sconti(uuid, text, text, jsonb, text, text, uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.sconti_da_guardare(uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.pulisci_connessioni() from public, anon, authenticated, service_role;
grant execute on function public.sblocca_sconti(uuid, text[], text[]) to service_role;
grant execute on function public.invia_richiesta_con_sconti(uuid, text, text, jsonb, text, text, uuid, uuid, text, boolean) to service_role;
grant execute on function public.sconti_da_guardare(uuid[]) to service_role;
