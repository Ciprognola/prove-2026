-- 0.9.5-T6 (D512, ADR-016): a commission has a step of its own, before the delivery:
-- "Lo sto dipingendo". pittura → preparazione → spedita | pronta → consegnata.
-- A painting for sale is finished already, so it never has it.
alter table public.spedizioni
  drop constraint spedizioni_stato_check,
  add constraint spedizioni_stato_check check (stato in ('pittura', 'preparazione', 'spedita', 'pronta', 'consegnata')),
  add constraint spedizioni_pittura_check check (stato <> 'pittura' or commissione_id is not null);
alter table public.spedizioni_eventi
  drop constraint spedizioni_eventi_stato_check,
  add constraint spedizioni_eventi_stato_check check (stato in ('pittura', 'preparazione', 'spedita', 'pronta', 'consegnata'));

-- As in 20261228100000_annulla_pagamento.sql: a payment confirmed by mistake can be taken
-- back also while she is painting.
create or replace function public.annulla_pagamento(p_id uuid, p_autore uuid, p_tipo text, p_richiesta uuid, p_offerte uuid[], p_testo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_testo text := nullif(btrim(p_testo), '');
  v_offerta public.offerte;
  v_stato text;
  v_quadro text;
  v_quadri jsonb := '[]';
begin
  if p_id is null then raise exception 'risposta'; end if;
  if v_testo is null then raise exception 'testo'; end if;

  if p_tipo = 'acquisto' and cardinality(p_offerte) between 1 and 20 then
    perform 1 from public.purchase_requests where id = p_richiesta for no key update;
    if not found then raise exception 'non_trovata'; end if;
    if (select count(*) from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte)) <> cardinality(p_offerte) then
      raise exception 'non_trovata';
    end if;
  elsif p_tipo = 'commissione' and p_offerte is null then
    select stato into v_stato from public.commission_requests where id = p_richiesta for update;
    if not found then raise exception 'non_trovata'; end if;
  else
    raise exception 'risposta';
  end if;

  -- After the lock, so two sends of the same press wait for each other.
  if exists (select 1 from public.risposte where id = p_id) then
    if not exists (select 1 from public.risposte where id = p_id and p_richiesta in (richiesta_id, commissione_id)) then raise exception 'risposta'; end if;
    return jsonb_build_object('gia', true, 'risposte', jsonb_build_array(p_id),
      'quadri', (select coalesce(jsonb_agg(quadro order by quadro), '[]') from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte)));
  end if;

  if p_tipo = 'acquisto' then
    -- The same locks, in the same order, as the answers.
    for v_quadro in select quadro from public.offerte where id = any (p_offerte) order by quadro loop
      perform pg_advisory_xact_lock(hashtextextended('offerte:' || v_quadro, 0));
    end loop;
    for v_offerta in select * from public.offerte where id = any (p_offerte) order by quadro for update loop
      if v_offerta.stato <> 'pagata' or exists (select 1 from public.spedizioni where offerta_id = v_offerta.id and stato <> 'preparazione') then
        raise exception 'stato' using detail = v_offerta.quadro;
      end if;
      -- What she had decided before: her last answer about this painting that gave a price.
      select e ->> 'risposta' into v_stato
      from public.risposte r, jsonb_array_elements(r.esiti) e
      where r.richiesta_id = p_richiesta and r.tipo = 'richiesta'
        and e ->> 'offerta' = v_offerta.id::text and e ->> 'risposta' in ('accettata', 'controproposta')
      order by r.creato_il desc limit 1;
      update public.offerte
      set stato = coalesce(v_stato, 'accettata'), pagata_il = null, regalo_aperto_il = null,
        riservata_fino = greatest(riservata_fino, now() + interval '72 hours'),
        pagabile_fino = greatest(pagabile_fino, now() + interval '72 hours')
      where id = v_offerta.id;
      delete from public.spedizioni where offerta_id = v_offerta.id;
      v_quadri := v_quadri || to_jsonb(v_offerta.quadro);
    end loop;
  else
    if v_stato <> 'pagata' or exists (select 1 from public.spedizioni where commissione_id = p_richiesta and stato not in ('pittura', 'preparazione')) then
      raise exception 'stato';
    end if;
    select tipo into v_stato from public.risposte
    where commissione_id = p_richiesta and tipo in ('accettata', 'controproposta') order by creato_il desc limit 1;
    update public.commission_requests
    set stato = coalesce(v_stato, 'accettata'), pagata_il = null, regalo_aperto_il = null
    where id = p_richiesta;
    delete from public.spedizioni where commissione_id = p_richiesta;
  end if;

  -- The message reopens the request in the inbox, also from the archive.
  return public.rispondi_testo(p_id, p_tipo, p_richiesta, p_autore, v_testo) || jsonb_build_object('quadri', v_quadri);
end $$;
