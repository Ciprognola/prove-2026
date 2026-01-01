-- 0.9.1-T10 (ADR-016, ADR-018, D400-D404): what the delivery costs and how it is done is
-- part of Marina's answer; the address comes with the offer; every offer has an order
-- number; a discount she may raise, and that closes with the first order.
-- Same access model as every table (ADR-002): the Worker writes only through the functions.

-- ---- The order number (D403) ----
-- Six letters and digits by chance, so it says nothing of how many orders there are.
-- No vowels (no words by accident) and nothing that reads as something else (0, 1, I, O).
create function public.numero_ordine() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_numero text;
begin
  loop
    select string_agg(substr('BCDFGHJKLMNPQRSTVWXZ23456789', 1 + floor(random() * 28)::int, 1), '') into v_numero from generate_series(1, 6);
    -- One series for both kinds: in a bank transfer nothing else says which one it is.
    exit when not exists (select 1 from public.purchase_requests where numero = v_numero)
      and not exists (select 1 from public.commission_requests where numero = v_numero);
  end loop;
  return v_numero;
end $$;
create function public.metti_numero() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.numero := public.numero_ordine();
  return new;
end $$;

alter table public.purchase_requests add column numero text unique check (numero ~ '^[B-DF-HJ-NP-TV-XZ2-9]{6}$');
alter table public.commission_requests add column numero text unique check (numero ~ '^[B-DF-HJ-NP-TV-XZ2-9]{6}$');
-- One at a time: an UPDATE of all the rows would not see the numbers it is giving.
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.purchase_requests loop
    update public.purchase_requests set numero = public.numero_ordine() where id = v_id;
  end loop;
  for v_id in select id from public.commission_requests loop
    update public.commission_requests set numero = public.numero_ordine() where id = v_id;
  end loop;
end $$;
alter table public.purchase_requests alter column numero set not null;
alter table public.commission_requests alter column numero set not null;
create trigger purchase_requests_numero before insert on public.purchase_requests
  for each row execute function public.metti_numero();
create trigger commission_requests_numero before insert on public.commission_requests
  for each row execute function public.metti_numero();

-- ---- How it is delivered and what that costs (D401) ----
-- What Marina chose in her answer; null before it, and on the answers from before this.
-- `importo_eur` stays the price of the painting: the buyer pays the two together.
alter table public.offerte
  add column consegna_modo text check (consegna_modo in ('spedizione', 'ritiro', 'mano')),
  add column spedizione_eur numeric(10, 2) not null default 0 check (spedizione_eur between 0 and 9999.99),
  add constraint offerte_spedizione_check check (spedizione_eur = 0 or (consegna_modo is not null and consegna_modo = 'spedizione'));
alter table public.commission_requests
  add column consegna_modo text check (consegna_modo in ('spedizione', 'ritiro', 'mano')),
  add column spedizione_eur numeric(10, 2) not null default 0 check (spedizione_eur between 0 and 9999.99),
  add constraint commission_requests_spedizione_check check (spedizione_eur = 0 or (consegna_modo is not null and consegna_modo = 'spedizione'));
-- The same with the answer, as it was said: { "modo", "spedizione_eur" }, the cost of the whole answer.
alter table public.risposte add column consegna jsonb check (jsonb_typeof(consegna) = 'object');

-- ---- The discount she raises (D402) ----
-- `regalo`: how many of the `percento` are her gift; the others are the buyer's own (`tipi`).
alter table public.sconti_offerta
  add column regalo int not null default 0 check (regalo between 0 and 15),
  drop constraint sconti_offerta_tipi_check,
  add constraint sconti_offerta_tipi_check check (
    cardinality(tipi) between 0 and 3 and tipi <@ array['quadri', 'newsletter', 'diario'] and (cardinality(tipi) > 0 or regalo > 0)
  ),
  add constraint sconti_offerta_regalo_compreso_check check (regalo <= percento);
grant select (regalo) on public.sconti_offerta to service_role;

-- Raises to `p_percento` the discount of an offer not answered yet. One painting of a
-- request has a discount, and only at its published price (D243).
create function public.regala_sconto(p_richiesta uuid, p_offerta text, p_percento int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_offerta public.offerte;
  v_ha public.sconti_offerta;
  v_sconto numeric;
begin
  select * into v_offerta from public.offerte where id::text = p_offerta and richiesta_id = p_richiesta for update;
  if not found then raise exception 'non_trovata'; end if;
  if v_offerta.stato <> 'inviata' then raise exception 'stato' using detail = v_offerta.quadro; end if;
  select * into v_ha from public.sconti_offerta where offerta_id = v_offerta.id;
  if p_percento not in (5, 10, 15) or p_percento <= coalesce(v_ha.percento, 0)
    or v_offerta.prezzo_eur is null or v_offerta.offerta_eur is distinct from v_offerta.prezzo_eur - coalesce(v_ha.sconto_eur, 0)
    or exists (select 1 from public.sconti_offerta x join public.offerte o on o.id = x.offerta_id where o.richiesta_id = p_richiesta and o.id <> v_offerta.id) then
    raise exception 'sconto' using detail = v_offerta.quadro;
  end if;
  v_sconto := round(v_offerta.prezzo_eur * p_percento / 100, 2);
  if v_sconto <= 0 then raise exception 'sconto' using detail = v_offerta.quadro; end if;
  insert into public.sconti_offerta as x (offerta_id, utente_id, email, tipi, percento, prezzo_eur, sconto_eur, regalo)
  select v_offerta.id, r.utente_id, lower(r.email), '{}', p_percento, v_offerta.prezzo_eur, v_sconto, p_percento
  from public.purchase_requests r where r.id = p_richiesta
  on conflict (offerta_id) do update
    set percento = excluded.percento, sconto_eur = excluded.sconto_eur, regalo = excluded.percento - (x.percento - x.regalo);
  update public.offerte set offerta_eur = prezzo_eur - v_sconto where id = v_offerta.id;
end $$;

-- ---- Her answer, with the delivery (D401) ----
-- `rispondi_con_email`, and in the same transaction how it is delivered. `p_consegna`:
-- { "modo", "spedizione_eur" }, asked for when something is accepted or gets a price.
-- `spedizione_eur` is what the buyer pays for it: 0 when she includes it, and always 0 for
-- the other two ways. With several paintings it is one parcel's cost, shared among them to
-- the cent, so that who pays them one at a time pays the same.
-- In `p_esiti` an accepted painting may have "sconto": the percent she raises it to.
-- Errors: as before, consegna, sconto.
create function public.rispondi_con_consegna(
  p_id uuid, p_tipo text, p_richiesta uuid, p_autore uuid, p_testo text default null, p_esiti jsonb default null,
  p_risposta text default null, p_importo numeric default null, p_consegna jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_modo constant text := p_consegna ->> 'modo';
  v_costo numeric := 0;
  v_tenute text[] := '{}';
  v_sconto record;
  v_fatto jsonb;
begin
  if jsonb_typeof(p_esiti) = 'array' then
    select coalesce(array_agg(e ->> 'offerta'), '{}') into v_tenute
    from jsonb_array_elements(p_esiti) e where e ->> 'risposta' in ('accettata', 'controproposta');
  end if;
  if cardinality(v_tenute) > 0 or coalesce(p_risposta, '') in ('accettata', 'controproposta') then
    v_costo := round((p_consegna ->> 'spedizione_eur')::numeric, 2);
    if v_modo is null or v_modo not in ('spedizione', 'ritiro', 'mano') or v_costo is null or v_costo not between 0 and 9999.99
      or (v_modo <> 'spedizione' and v_costo <> 0) then
      raise exception 'consegna';
    end if;
  elsif p_consegna is not null then
    raise exception 'consegna';
  end if;

  -- The lock of the answer itself, so the same one sent twice finds the first stored.
  if p_esiti is not null then
    perform 1 from public.purchase_requests where id = p_richiesta for no key update;
    if not exists (select 1 from public.risposte where id = p_id) then
      for v_sconto in
        select e ->> 'offerta' as offerta, (e ->> 'sconto')::int as percento from jsonb_array_elements(p_esiti) e
        where e ->> 'risposta' = 'accettata' and e ->> 'sconto' is not null
      loop
        perform public.regala_sconto(p_richiesta, v_sconto.offerta, v_sconto.percento);
      end loop;
    end if;
  end if;

  v_fatto := public.rispondi_con_email(p_id, p_tipo, p_richiesta, p_autore, p_testo, p_esiti, p_risposta, p_importo);
  if (v_fatto ->> 'gia')::boolean or p_consegna is null then return v_fatto; end if;

  update public.risposte set consegna = jsonb_build_object('modo', v_modo, 'spedizione_eur', v_costo) where id = p_id;
  if p_tipo = 'commissione' then
    update public.commission_requests set consegna_modo = v_modo, spedizione_eur = v_costo where id = p_richiesta;
  else
    update public.offerte o
    set consegna_modo = v_modo,
      spedizione_eur = (div(v_costo * 100, q.quante) + case when q.n <= mod(v_costo * 100, q.quante) then 1 else 0 end) / 100
    from (select id, row_number() over (order by quadro collate "C") as n, count(*) over () as quante
      from public.offerte where richiesta_id = p_richiesta and id::text = any (v_tenute)) q
    where o.id = q.id;
  end if;
  return v_fatto;
end $$;

-- As in 20261222110000, and what they paid counts the shipping too.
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

-- ---- The address comes with the offer (D400) ----
-- As in 20261226100000, with the phone and the notes for the courier, and the order number in the answer.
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
  update public.purchase_requests set paese = p_luogo ->> 'paese', citta = btrim(p_luogo ->> 'citta') where id = v_id;
  delete from public.indirizzi
  where richiesta_id = v_id and (v_dove is not null or paese <> p_luogo ->> 'paese' or lower(citta) <> lower(btrim(p_luogo ->> 'citta')));
  if v_dove is not null then
    insert into public.indirizzi (utente_id, richiesta_id, destinatario, via, cap, citta, provincia, paese, telefono, note)
    values (p_utente, v_id, btrim(v_dove ->> 'destinatario'), btrim(v_dove ->> 'via'), btrim(v_dove ->> 'cap'), btrim(v_dove ->> 'citta'),
      nullif(btrim(v_dove ->> 'provincia'), ''), v_dove ->> 'paese', nullif(btrim(v_dove ->> 'telefono'), ''), nullif(btrim(v_dove ->> 'note'), ''));
  end if;
  return v_numero;
end $$;

-- A commission is stored by a plain insert: `recapito` brings its address in the same
-- one, and is empty again before anyone can read it. The address lives only in `indirizzi`.
alter table public.commission_requests add column recapito jsonb check (jsonb_typeof(recapito) = 'object');
create function public.sposta_recapito() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.indirizzi (utente_id, commissione_id, destinatario, via, cap, citta, provincia, paese, telefono, note)
  values (new.utente_id, new.id, btrim(new.recapito ->> 'destinatario'), btrim(new.recapito ->> 'via'), nullif(btrim(new.recapito ->> 'cap'), ''), btrim(new.recapito ->> 'citta'),
    nullif(btrim(new.recapito ->> 'provincia'), ''), new.recapito ->> 'paese', nullif(btrim(new.recapito ->> 'telefono'), ''), nullif(btrim(new.recapito ->> 'note'), ''));
  update public.commission_requests set recapito = null where id = new.id;
  return null;
end $$;
create trigger commission_requests_sposta_recapito after insert on public.commission_requests
  for each row when (new.recapito is not null) execute function public.sposta_recapito();

-- A guest's commission too gets its account later (D210).
create or replace function public.collega_indirizzo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.indirizzi set utente_id = new.utente_id where new.id in (richiesta_id, commissione_id) and utente_id is null;
  return null;
end $$;
create trigger commission_requests_collega_indirizzo after update of utente_id on public.commission_requests
  for each row when (old.utente_id is null and new.utente_id is not null)
  execute function public.collega_indirizzo();

-- As in 20261222190000, and it can be taken away only when nothing waits for it.
create or replace function public.salva_indirizzo(p_utente uuid, p_tipo text, p_richiesta uuid, p_dati jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_richiesta uuid;
  v_commissione uuid;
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
  delete from public.indirizzi where richiesta_id = v_richiesta or commissione_id = v_commissione;
  insert into public.indirizzi (utente_id, richiesta_id, commissione_id, destinatario, via, cap, citta, provincia, paese, telefono, note)
  values (p_utente, v_richiesta, v_commissione, btrim(p_dati ->> 'destinatario'), btrim(p_dati ->> 'via'), btrim(p_dati ->> 'cap'), btrim(p_dati ->> 'citta'),
    nullif(btrim(p_dati ->> 'provincia'), ''), coalesce(nullif(btrim(p_dati ->> 'paese'), ''), 'IT'), nullif(btrim(p_dati ->> 'telefono'), ''), nullif(btrim(p_dati ->> 'note'), ''));
exception
  when check_violation or not_null_violation then raise exception 'risposta';
end $$;

-- As before, and a commission's address too stays while Marina has not answered.
create or replace function public.pulisci_indirizzi() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_tolti int;
begin
  delete from public.indirizzi i
  where i.aggiornato_il < now() - interval '1 year'
    or (i.aggiornato_il < now() - interval '30 days'
      and not public.da_consegnare(i.richiesta_id, i.commissione_id)
      and not exists (select 1 from public.offerte o where o.richiesta_id = i.richiesta_id and o.stato = 'inviata')
      and not exists (select 1 from public.commission_requests c where c.id = i.commissione_id and c.stato = 'inviata')
      and not exists (
        select 1 from public.spedizioni s left join public.offerte o on o.id = s.offerta_id
        where (o.richiesta_id = i.richiesta_id or s.commissione_id = i.commissione_id)
          and (s.stato <> 'consegnata' or s.aggiornata_il > now() - interval '30 days')));
  get diagnostics v_tolti = row_count;
  return v_tolti;
end $$;

-- ---- After the first order there is nothing more to unlock (D402) ----
-- True once an order of this person is complete: all that they paid in it was delivered,
-- by carrier, picked up or by hand. Read from the shipments, so a wrong press corrected
-- opens it again. `p_email`: confirmed, for the orders that no account holds any more.
create function public.ordine_concluso(p_utente uuid, p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.purchase_requests r join public.offerte o on o.richiesta_id = r.id left join public.spedizioni s on s.offerta_id = o.id
    where (r.utente_id = p_utente or (r.utente_id is null and lower(r.email) = p_email)) and o.stato = 'pagata'
    group by r.id having bool_and(coalesce(s.stato, '') = 'consegnata')
  ) or exists (
    select 1 from public.commission_requests c join public.spedizioni s on s.commissione_id = c.id
    where (c.utente_id = p_utente or (c.utente_id is null and lower(c.email) = p_email)) and c.stato = 'pagata' and s.stato = 'consegnata'
  );
$$;

-- As in 20261223100000, with one more state: `chiuso`, never unlocked and too late now.
create or replace function public.leggi_sconti(p_utente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_concluso constant boolean := public.ordine_concluso(p_utente, (select lower(email) from auth.users where id = p_utente and email_confirmed_at is not null));
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'tipo', s.tipo, 'percento', s.percento,
    'codice', case when s.sbloccato_il is not null then s.codice end,
    'stato', case when u.stato = 'pagata' then 'usato' when s.sbloccato_il is null then case when v_concluso then 'chiuso' else 'bloccato' end when u.stato is not null then 'impegnato' else 'libero' end,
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

create or replace function public.sblocca_sconti(p_utente uuid, p_quadri text[], p_pagine text[]) returns jsonb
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

  if public.ordine_concluso(p_utente, v_email) then v_guadagnati := '{}'; end if;

  with fatti as (
    update public.sconti set sbloccato_il = now()
    where utente_id = p_utente and tipo = any (v_guadagnati) and sbloccato_il is null returning tipo
  )
  select coalesce(array_agg(tipo order by tipo), '{}') into v_nuovi from fatti;
  return jsonb_build_object('sconti', public.leggi_sconti(p_utente), 'nuovi', to_jsonb(v_nuovi));
end $$;

-- As in 20261225100000: no first 5% by email to who has already bought.
create or replace function public.prepara_prima_email(p_iscrizione uuid, p_nome text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
begin
  select email into v_email from public.iscrizioni where id = p_iscrizione;
  if exists (select 1 from auth.users where lower(email) = v_email) or exists (
    select 1 from public.sconti_offerta x join public.offerte o on o.id = x.offerta_id
    where x.email = v_email and 'newsletter' = any (x.tipi) and public.sconto_tenuto(o.stato, o.pagabile_fino)
  ) or public.ordine_concluso(null, v_email) then return; end if;
  insert into public.novita_invii (iscrizione_id, tipo, cambi)
  values (p_iscrizione, 'conferma', jsonb_build_object('nome', left(btrim(p_nome), 100)));
end $$;

-- ---- Access ----
revoke all on function public.numero_ordine() from public, anon, authenticated, service_role;
revoke all on function public.metti_numero() from public, anon, authenticated, service_role;
revoke all on function public.regala_sconto(uuid, text, int) from public, anon, authenticated, service_role;
revoke all on function public.rispondi_con_consegna(uuid, text, uuid, uuid, text, jsonb, text, numeric, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.sposta_recapito() from public, anon, authenticated, service_role;
revoke all on function public.ordine_concluso(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.rispondi_con_consegna(uuid, text, uuid, uuid, text, jsonb, text, numeric, jsonb) to service_role;
