-- 0.9.2-T3 (ADR-015, ADR-016, D445-D448): a lean checkout.
-- 1. An offer from someone without an account waits here until they choose the password
--    from the email; only then it becomes a request. It reserves nothing and Marina never
--    sees it. 2. The country alone is enough to ask; the address is needed before paying.
-- Same access model as every table (ADR-002): the Worker works only through the functions.

-- ---- The offers that wait for their email (D445) ----
create table public.offerte_sospese (
  id uuid primary key default gen_random_uuid(),
  -- The id the browser gave to the offer: the request will have the same, so it arrives once.
  id_browser uuid not null unique,
  tipo text not null check (tipo in ('acquisto', 'commissione')),
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  nome text not null check (char_length(nome) between 1 and 100),
  -- What the request will be made of; empty once it has left.
  dati jsonb not null check (jsonb_typeof(dati) = 'object'),
  foto_path text,
  anteprima_path text,
  creata_il timestamptz not null default now(),
  scade_il timestamptz not null default now() + interval '7 days',
  -- The last email, null when it did not leave, and how many there were.
  email_il timestamptz,
  email_inviate int not null default 0,
  inviata_il timestamptz,
  richiesta_id uuid
);
create index offerte_sospese_email on public.offerte_sospese (email);
alter table public.offerte_sospese enable row level security;
alter table public.offerte_sospese force row level security;
revoke all on public.offerte_sospese from anon, authenticated, service_role;

-- Fifty emails an hour for the whole site, as many as the requests.
create function public.tetto_sospese() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.offerte_sospese where email_il > now() - interval '1 hour') >= 50 then raise exception 'limite'; end if;
end $$;

-- Keeps an offer and counts its first email. `p_precedente`: the offer this browser sent
-- before, which this one replaces while it still waits, so the first email's link opens the
-- new one too. The same offer again (`p_id_browser`) is stored once.
-- Answer: { "id", "inviata", "email" }; `email`: one is to be sent now. Error: limite.
create function public.sospendi_offerta(
  p_id_browser uuid, p_tipo text, p_email text, p_nome text, p_dati jsonb,
  p_precedente uuid default null, p_foto text default null, p_anteprima text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email constant text := lower(btrim(p_email));
  v_riga public.offerte_sospese;
begin
  perform pg_advisory_xact_lock(hashtextextended('offerte_sospese', 0));
  select * into v_riga from public.offerte_sospese where id_browser = p_id_browser;
  if found then
    if v_riga.inviata_il is null and v_riga.email_il is null then
      update public.offerte_sospese set email_il = now() where id = v_riga.id;
      return jsonb_build_object('id', v_riga.id, 'gia', true, 'inviata', false, 'email', true);
    end if;
    return jsonb_build_object('id', v_riga.id, 'gia', true, 'inviata', v_riga.inviata_il is not null, 'email', false);
  end if;

  perform public.tetto_sospese();
  select * into v_riga from public.offerte_sospese
  where id_browser = p_precedente and tipo = p_tipo and inviata_il is null and scade_il > now();
  -- An email can be written by anyone: nobody gets more than a few because of it.
  if (select count(*) from public.offerte_sospese where email = v_email and inviata_il is null and scade_il > now() and id is distinct from v_riga.id) >= 3
    or v_riga.email_inviate >= 5 then
    raise exception 'limite';
  end if;
  if v_riga.id is not null then
    insert into public.foto_da_togliere (percorso)
    select f from (values (v_riga.foto_path), (v_riga.anteprima_path)) x (f) where f is not null on conflict do nothing;
    update public.offerte_sospese
    set id_browser = p_id_browser, email = v_email, nome = btrim(p_nome), dati = p_dati, foto_path = p_foto, anteprima_path = p_anteprima,
      scade_il = now() + interval '7 days', email_il = now(), email_inviate = email_inviate + 1
    where id = v_riga.id;
    return jsonb_build_object('id', v_riga.id, 'gia', false, 'inviata', false, 'email', true);
  end if;
  insert into public.offerte_sospese (id_browser, tipo, email, nome, dati, foto_path, anteprima_path, email_il, email_inviate)
  values (p_id_browser, p_tipo, v_email, btrim(p_nome), p_dati, p_foto, p_anteprima, now(), 1)
  returning * into v_riga;
  return jsonb_build_object('id', v_riga.id, 'gia', false, 'inviata', false, 'email', true);
end $$;

-- One of them, by its own id or by the browser's; null when there is none any more.
create function public.leggi_sospesa(p_id uuid default null, p_id_browser uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(s) from public.offerte_sospese s where (s.id = p_id or s.id_browser = p_id_browser) and s.scade_il > now();
$$;

-- The same email again: counts it and answers the offer, or null when nothing waits.
-- Errors: presto (less than a minute ago), limite.
create function public.rimanda_sospesa(p_id_browser uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_riga public.offerte_sospese;
begin
  perform pg_advisory_xact_lock(hashtextextended('offerte_sospese', 0));
  select * into v_riga from public.offerte_sospese where id_browser = p_id_browser and inviata_il is null and scade_il > now();
  if not found then return null; end if;
  if v_riga.email_il > now() - interval '1 minute' then raise exception 'presto'; end if;
  if v_riga.email_inviate >= 5 then raise exception 'limite'; end if;
  perform public.tetto_sospese();
  update public.offerte_sospese set email_il = now(), email_inviate = email_inviate + 1 where id = v_riga.id;
  return to_jsonb(v_riga);
end $$;

-- The email did not leave: the next try sends it.
create function public.email_sospesa_persa(p_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  update public.offerte_sospese set email_il = null where id = p_id;
$$;

-- It has become a request. What was in it goes; the row stays until its last day, so the
-- link pressed again says that all is done.
create function public.chiudi_sospesa(p_id uuid, p_richiesta uuid) returns void
language sql volatile security definer set search_path = '' as $$
  update public.offerte_sospese
  set inviata_il = now(), richiesta_id = p_richiesta, nome = '-', dati = '{}', foto_path = null, anteprima_path = null
  where id = p_id and inviata_il is null;
$$;

-- Every night (supabase/scripts/pianifica-avvisi.sql).
create function public.pulisci_sospese() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_tolte int;
begin
  with tolte as (
    delete from public.offerte_sospese where scade_il <= now() returning foto_path, anteprima_path
  ), foto as (
    -- The Worker takes these files out of the Storage (D369).
    insert into public.foto_da_togliere (percorso)
    select f from tolte cross join lateral (values (foto_path), (anteprima_path)) x (f) where f is not null
    on conflict do nothing
  )
  select count(*) into v_tolte from tolte;
  return v_tolte;
end $$;

-- Who has this email: null, or { "id", "password" }. `password`: they have chosen one. Not
-- so with the temporary one of the popup or the newsletter (D295), nor when nobody ever
-- opened the email of "Registrati": the link in the offer's email then chooses it.
-- plpgsql, because plain Postgres in the CI tests has no `auth` schema when it is made.
create function public.stato_account(p_email text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return (
    select jsonb_build_object('id', id, 'password', email_confirmed_at is not null and raw_app_meta_data ->> 'password_provvisoria' is null)
    from auth.users where email = lower(btrim(p_email))
  );
end $$;

-- ---- The country alone (D446) ----
alter table public.purchase_requests
  drop constraint purchase_requests_luogo_check,
  add constraint purchase_requests_luogo_check check (citta is null or paese is not null);

-- As in 20261229100000, and the town may be missing.
create or replace function public.invia_richiesta_dove(
  p_id_browser uuid, p_nome text, p_email text, p_items jsonb, p_messaggio text default null, p_pagina text default null,
  p_utente uuid default null, p_precedente uuid default null, p_connessione text default null, p_usa boolean default true,
  p_luogo jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_fatto jsonb := public.invia_richiesta_con_sconti(p_id_browser, p_nome, p_email, p_items, p_messaggio, p_pagina, p_utente, p_precedente, p_connessione, p_usa);
  v_id uuid := (v_fatto ->> 'richiesta')::uuid;
  v_numero jsonb := v_fatto || jsonb_build_object('numero', (select numero from public.purchase_requests where id = v_id));
  v_dove jsonb := nullif(p_luogo -> 'indirizzo', 'null');
begin
  if (v_fatto ->> 'gia')::boolean or p_luogo is null then return v_numero; end if;
  -- The same request again with the country alone keeps the town it had.
  update public.purchase_requests
  set paese = p_luogo ->> 'paese', citta = coalesce(btrim(p_luogo ->> 'citta'), case when paese = p_luogo ->> 'paese' then citta end)
  where id = v_id;
  delete from public.indirizzi
  where richiesta_id = v_id and (v_dove is not null or paese <> p_luogo ->> 'paese' or lower(citta) <> lower(btrim(p_luogo ->> 'citta')));
  if v_dove is not null then
    insert into public.indirizzi (utente_id, richiesta_id, destinatario, via, cap, citta, provincia, paese, telefono, note)
    values (p_utente, v_id, btrim(v_dove ->> 'destinatario'), btrim(v_dove ->> 'via'), btrim(v_dove ->> 'cap'), btrim(v_dove ->> 'citta'),
      nullif(btrim(v_dove ->> 'provincia'), ''), v_dove ->> 'paese', nullif(btrim(v_dove ->> 'telefono'), ''), nullif(btrim(v_dove ->> 'note'), ''));
  end if;
  return v_numero;
end $$;

-- ---- The address before paying (D447) ----
-- True when what is being paid has its address, or needs none because they come to get it.
-- `p_offerte`: the paintings, for a purchase. An answer from before D401 says no way, and is paid as it was.
create function public.ha_indirizzo(p_tipo text, p_richiesta uuid, p_offerte uuid[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.indirizzi where case when p_tipo = 'acquisto' then richiesta_id else commissione_id end = p_richiesta)
    or case when p_tipo = 'acquisto'
      then not exists (select 1 from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte) and consegna_modo in ('spedizione', 'mano'))
      else exists (select 1 from public.commission_requests where id = p_richiesta and coalesce(consegna_modo, 'ritiro') = 'ritiro')
    end;
$$;

-- As in 20261229100000, and nothing is paid before it is known where it goes. Error: indirizzo.
create or replace function public.dichiara_pagamento(p_utente uuid, p_tipo text, p_richiesta uuid, p_metodo text, p_offerte uuid[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_nome text;
  v_email text;
  v_quadri jsonb := '[]';
  v_importo numeric := 0;
  v_commissione public.commission_requests;
  v_offerta public.offerte;
  v_quadro text;
  v_gia boolean := true;
begin
  if p_utente is null or p_metodo is null or p_metodo not in ('iban', 'paypal') then raise exception 'risposta'; end if;

  if p_tipo = 'commissione' then
    select * into v_commissione from public.commission_requests where id = p_richiesta and utente_id = p_utente for update;
    if not found then raise exception 'non_trovata'; end if;
    if v_commissione.stato not in ('accettata', 'controproposta') then raise exception 'stato'; end if;
    if not public.ha_indirizzo('commissione', p_richiesta, null) then raise exception 'indirizzo'; end if;
    v_nome := v_commissione.name;
    v_email := v_commissione.email;
    if v_commissione.pagamento_il is null then
      v_gia := false;
      v_importo := v_commissione.importo_eur + v_commissione.spedizione_eur;
      update public.commission_requests
      set pagamento_il = now(), pagamento_metodo = p_metodo, status = case when status = 'archived' then 'answered' else status end
      where id = p_richiesta;
    end if;

  elsif p_tipo = 'acquisto' and cardinality(p_offerte) between 1 and 20 then
    select name, email into v_nome, v_email from public.purchase_requests
    where id = p_richiesta and utente_id = p_utente for no key update;
    if not found then raise exception 'non_trovata'; end if;
    if (select count(*) from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte)) <> cardinality(p_offerte) then
      raise exception 'non_trovata';
    end if;
    if not public.ha_indirizzo('acquisto', p_richiesta, p_offerte) then raise exception 'indirizzo'; end if;
    -- The same locks, in the same order, as the answers.
    for v_quadro in select quadro from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte) order by quadro loop
      perform pg_advisory_xact_lock(hashtextextended('offerte:' || v_quadro, 0));
    end loop;
    for v_offerta in select * from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte) order by quadro for update loop
      if v_offerta.stato not in ('accettata', 'controproposta') or v_offerta.pagabile_fino <= now() then
        raise exception 'stato' using detail = v_offerta.quadro;
      end if;
      continue when v_offerta.pagamento_il is not null;
      v_gia := false;
      v_importo := v_importo + v_offerta.importo_eur + v_offerta.spedizione_eur;
      v_quadri := v_quadri || to_jsonb(v_offerta.titolo);
      update public.offerte
      set pagamento_il = now(), pagamento_metodo = p_metodo,
        riservata_fino = now() + interval '14 days', pagabile_fino = now() + interval '14 days'
      where id = v_offerta.id;
    end loop;
    -- An archived request comes back to the inbox: she has something to check.
    if not v_gia then
      update public.purchase_requests set status = 'answered' where id = p_richiesta and status = 'archived';
    end if;

  else
    raise exception 'risposta';
  end if;

  return jsonb_build_object('gia', v_gia, 'nome', v_nome, 'email', v_email, 'importo_eur', v_importo, 'quadri', v_quadri);
end $$;

-- As in 20261229100000, and the country is the one of the request. Error: paese.
create or replace function public.salva_indirizzo(p_utente uuid, p_tipo text, p_richiesta uuid, p_dati jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_richiesta uuid;
  v_commissione uuid;
  v_paese text;
begin
  if p_tipo = 'acquisto' then
    select id into v_richiesta from public.purchase_requests where id = p_richiesta and utente_id = p_utente for no key update;
  elsif p_tipo = 'commissione' then
    select id into v_commissione from public.commission_requests where id = p_richiesta and utente_id = p_utente for no key update;
  else
    raise exception 'risposta';
  end if;
  if v_richiesta is null and v_commissione is null then raise exception 'non_trovata'; end if;

  if p_dati is null then
    -- Marina counts on it while she weighs the request and until it has left.
    if public.da_consegnare(v_richiesta, v_commissione)
      or exists (select 1 from public.offerte where richiesta_id = v_richiesta and stato = 'inviata')
      or exists (select 1 from public.commission_requests where id = v_commissione and stato = 'inviata') then
      raise exception 'stato';
    end if;
    delete from public.indirizzi where richiesta_id = v_richiesta or commissione_id = v_commissione;
    return;
  end if;
  if not public.da_consegnare(v_richiesta, v_commissione) then raise exception 'stato'; end if;
  -- Marina worked out the shipping for the country they gave.
  if p_tipo = 'acquisto' then
    select paese into v_paese from public.purchase_requests where id = v_richiesta;
  else
    select case when consegna = 'estero' then risposte ->> 'paese' else 'IT' end into v_paese from public.commission_requests where id = v_commissione;
  end if;
  if v_paese <> coalesce(nullif(btrim(p_dati ->> 'paese'), ''), 'IT') then raise exception 'paese'; end if;
  delete from public.indirizzi where richiesta_id = v_richiesta or commissione_id = v_commissione;
  insert into public.indirizzi (utente_id, richiesta_id, commissione_id, destinatario, via, cap, citta, provincia, paese, telefono, note)
  values (p_utente, v_richiesta, v_commissione, btrim(p_dati ->> 'destinatario'), btrim(p_dati ->> 'via'), btrim(p_dati ->> 'cap'), btrim(p_dati ->> 'citta'),
    nullif(btrim(p_dati ->> 'provincia'), ''), coalesce(nullif(btrim(p_dati ->> 'paese'), ''), 'IT'), nullif(btrim(p_dati ->> 'telefono'), ''), nullif(btrim(p_dati ->> 'note'), ''));
exception
  when check_violation or not_null_violation then raise exception 'risposta';
end $$;

-- ---- Access ----
revoke all on function public.tetto_sospese() from public, anon, authenticated, service_role;
revoke all on function public.sospendi_offerta(uuid, text, text, text, jsonb, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.leggi_sospesa(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.rimanda_sospesa(uuid) from public, anon, authenticated, service_role;
revoke all on function public.email_sospesa_persa(uuid) from public, anon, authenticated, service_role;
revoke all on function public.chiudi_sospesa(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.pulisci_sospese() from public, anon, authenticated, service_role;
revoke all on function public.stato_account(text) from public, anon, authenticated, service_role;
revoke all on function public.ha_indirizzo(text, uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.sospendi_offerta(uuid, text, text, text, jsonb, uuid, text, text) to service_role;
grant execute on function public.leggi_sospesa(uuid, uuid) to service_role;
grant execute on function public.rimanda_sospesa(uuid) to service_role;
grant execute on function public.email_sospesa_persa(uuid) to service_role;
grant execute on function public.chiudi_sospesa(uuid, uuid) to service_role;
grant execute on function public.stato_account(text) to service_role;
