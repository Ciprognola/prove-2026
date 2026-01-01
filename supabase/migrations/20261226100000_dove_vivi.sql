-- 0.9.1-T6 (D390, ADR-016): a purchase request says where the buyer lives, so Marina can
-- weigh the shipping before she answers. The country and the town are on the request; the
-- whole address, when they already want to give it, goes in `indirizzi` as before. A
-- commission for abroad keeps the two among its answers (`risposte`), so it needs nothing here.

-- Null only on the requests from before, and on one a browser had kept to send later.
alter table public.purchase_requests
  add column paese text check (paese ~ '^[A-Z]{2}$'),
  add column citta text check (char_length(citta) between 1 and 100),
  add constraint purchase_requests_luogo_check check ((paese is null) = (citta is null));

-- Abroad an address may have no postcode. `cap is not null`: a CHECK that evaluates to NULL passes.
alter table public.indirizzi alter column cap drop not null;
alter table public.indirizzi drop constraint indirizzi_italia_check;
alter table public.indirizzi add constraint indirizzi_italia_check
  check (paese <> 'IT' or (cap is not null and cap ~ '^[0-9]{5}$' and provincia is not null));

-- `invia_richiesta_con_sconti`, with where the buyer lives.
-- `p_luogo`: { "paese", "citta", "indirizzo"? }, `indirizzo` as in `salva_indirizzo`; null when it is not known.
-- A send that joins a request Marina has not opened (D251) replaces the place; the address written
-- before stays only while it is in that same place.
create function public.invia_richiesta_dove(
  p_id_browser uuid, p_nome text, p_email text, p_items jsonb, p_messaggio text default null, p_pagina text default null,
  p_utente uuid default null, p_precedente uuid default null, p_connessione text default null, p_usa boolean default true,
  p_luogo jsonb default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_fatto jsonb := public.invia_richiesta_con_sconti(p_id_browser, p_nome, p_email, p_items, p_messaggio, p_pagina, p_utente, p_precedente, p_connessione, p_usa);
  v_id uuid := (v_fatto ->> 'richiesta')::uuid;
  v_dove jsonb := nullif(p_luogo -> 'indirizzo', 'null');
begin
  if (v_fatto ->> 'gia')::boolean or p_luogo is null then return v_fatto; end if;
  update public.purchase_requests set paese = p_luogo ->> 'paese', citta = btrim(p_luogo ->> 'citta') where id = v_id;
  delete from public.indirizzi
  where richiesta_id = v_id and (v_dove is not null or paese <> p_luogo ->> 'paese' or lower(citta) <> lower(btrim(p_luogo ->> 'citta')));
  if v_dove is not null then
    insert into public.indirizzi (utente_id, richiesta_id, destinatario, via, cap, citta, provincia, paese)
    values (p_utente, v_id, btrim(v_dove ->> 'destinatario'), btrim(v_dove ->> 'via'), btrim(v_dove ->> 'cap'), btrim(v_dove ->> 'citta'),
      nullif(btrim(v_dove ->> 'provincia'), ''), v_dove ->> 'paese');
  end if;
  return v_fatto;
end $$;
revoke all on function public.invia_richiesta_dove(uuid, text, text, jsonb, text, text, uuid, uuid, text, boolean, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.invia_richiesta_dove(uuid, text, text, jsonb, text, text, uuid, uuid, text, boolean, jsonb) to service_role;

-- A guest's address has no account yet: it gets the one its request is linked to (D210).
create function public.collega_indirizzo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.indirizzi set utente_id = new.utente_id where richiesta_id = new.id and utente_id is null;
  return null;
end $$;
revoke all on function public.collega_indirizzo() from public, anon, authenticated, service_role;
create trigger purchase_requests_collega_indirizzo after update of utente_id on public.purchase_requests
  for each row when (old.utente_id is null and new.utente_id is not null)
  execute function public.collega_indirizzo();

-- As before, and an address written with the request also stays while Marina has not answered.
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
      and not exists (
        select 1 from public.spedizioni s left join public.offerte o on o.id = s.offerta_id
        where (o.richiesta_id = i.richiesta_id or s.commissione_id = i.commissione_id)
          and (s.stato <> 'consegnata' or s.aggiornata_il > now() - interval '30 days')));
  get diagnostics v_tolti = row_count;
  return v_tolti;
end $$;
