-- 0.9.4-T3 (D486, D487, ADR-015): a buyer who gives up frees the paintings by themselves.
-- Until now "Rinuncio" was only a message, and Marina had to say no.

-- `rinunciata`: the buyer gave up. Final, like `rifiutata`; no reader counts it as held.
alter table public.offerte
  drop constraint offerte_stato_check,
  add constraint offerte_stato_check check (
    stato in ('inviata', 'accettata', 'controproposta', 'rifiutata', 'superata', 'scaduta', 'rinunciata', 'pagata')
  );

-- As in 20261231100000_chat.sql, and `rinuncia` on a purchase now frees every painting of
-- the request that is not paid or said to be paid. With a payment marked as sent the money
-- may be on its way: that painting stays, and Marina decides. A commission holds no
-- painting: there it is still a message.
create or replace function public.scrivi_da_cliente(p_id uuid, p_utente uuid, p_tipo text, p_richiesta uuid, p_testo text default null, p_scelta text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_testo text := nullif(btrim(p_testo), '');
  v_nome text;
  v_email text;
  v_aperte int := 0;
  v_quadro text;
  v_libera constant boolean := coalesce(p_tipo = 'acquisto' and p_scelta = 'rinuncia', false);
begin
  if p_id is null or p_utente is null or p_tipo is null or p_tipo not in ('messaggio', 'acquisto', 'commissione')
    or (v_testo is null and p_scelta is null) or p_scelta not in ('accetta', 'rinuncia') then
    raise exception 'risposta';
  end if;
  -- One at a time for an account, so the limit counts them all.
  perform pg_advisory_xact_lock(hashtextextended('messaggi_cliente:' || p_utente, 0));

  case p_tipo
    when 'messaggio' then
      select name, email into v_nome, v_email from public.contact_messages where id = p_richiesta and utente_id = p_utente for no key update;
    when 'acquisto' then
      select name, email into v_nome, v_email from public.purchase_requests where id = p_richiesta and utente_id = p_utente for no key update;
    else
      select name, email into v_nome, v_email from public.commission_requests where id = p_richiesta and utente_id = p_utente for no key update;
  end case;
  if not found then raise exception 'non_trovata'; end if;

  perform 1 from public.messaggi_cliente where id = p_id;
  if found then
    perform 1 from public.messaggi_cliente where id = p_id and p_richiesta in (messaggio_id, richiesta_id, commissione_id);
    if not found then raise exception 'risposta'; end if;
    return jsonb_build_object('gia', true, 'nome', v_nome, 'email', v_email);
  end if;

  if p_scelta is not null then
    if p_tipo = 'commissione' then
      select count(*) into v_aperte from public.commission_requests
      where id = p_richiesta and stato in ('accettata', 'controproposta') and pagamento_il is null;
    elsif p_tipo = 'acquisto' then
      -- The same locks, in the same order, as an answer and "Ho pagato": whoever comes
      -- second reads what the first one left.
      for v_quadro in select quadro from public.offerte where richiesta_id = p_richiesta and v_libera order by quadro loop
        perform pg_advisory_xact_lock(hashtextextended('offerte:' || v_quadro, 0));
      end loop;
      select count(*) into v_aperte from public.offerte
      where richiesta_id = p_richiesta and stato in ('accettata', 'controproposta') and pagabile_fino > now() and pagamento_il is null;
    end if;
    -- A yes is about one thing; giving up is about all of them.
    if v_aperte = 0 or (v_aperte > 1 and not v_libera) then raise exception 'stato'; end if;
  end if;

  if (
    select count(*) from public.messaggi_cliente s
    left join public.contact_messages m on m.id = s.messaggio_id
    left join public.purchase_requests p on p.id = s.richiesta_id
    left join public.commission_requests c on c.id = s.commissione_id
    where s.creato_il > now() - interval '24 hours' and p_utente in (m.utente_id, p.utente_id, c.utente_id)
  ) >= 100 then
    raise exception 'limite';
  end if;

  insert into public.messaggi_cliente (id, messaggio_id, richiesta_id, commissione_id, scelta, testo)
  values (p_id,
    case when p_tipo = 'messaggio' then p_richiesta end,
    case when p_tipo = 'acquisto' then p_richiesta end,
    case when p_tipo = 'commissione' then p_richiesta end,
    p_scelta, v_testo);

  if v_libera then
    -- What is not paid, also what still waits for her answer. The painting, its discount and
    -- the "Avvisami" list follow from the state.
    update public.offerte
    set stato = 'rinunciata', riservata_fino = null, pagabile_fino = null,
      domanda_chiusa_il = case when domanda is not null then coalesce(domanda_chiusa_il, now()) end
    where richiesta_id = p_richiesta and (stato = 'inviata' or (stato in ('accettata', 'controproposta') and pagabile_fino > now() and pagamento_il is null));
    -- Nobody is told that what they have just left is back.
    delete from public.avvisi_quadro
    where tipo = 'ritorno' and email = lower(v_email)
      and quadro in (select quadro from public.offerte where richiesta_id = p_richiesta and stato = 'rinunciata');
    -- Nothing for her to do, so the request stays where it is in the inbox.
    if v_testo is null then return jsonb_build_object('gia', false, 'nome', v_nome, 'email', v_email); end if;
  end if;

  case p_tipo
    when 'messaggio' then update public.contact_messages set status = 'read' where id = p_richiesta and status in ('answered', 'archived');
    when 'acquisto' then update public.purchase_requests set status = 'read' where id = p_richiesta and status in ('answered', 'archived');
    else update public.commission_requests set status = 'read' where id = p_richiesta and status in ('answered', 'archived');
  end case;
  return jsonb_build_object('gia', false, 'nome', v_nome, 'email', v_email);
end $$;
