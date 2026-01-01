-- 0.9-T18 (D377, ADR-015): the customer answers on the website, from their own request,
-- and no longer by replying to an email, which Marina's inbox never saw.
-- Same access model as every table (ADR-002): nothing for the browser; the Worker
-- reads, and writes only through the function.

create table public.messaggi_cliente (
  -- Made in the customer's browser, so a message sent twice is stored and emailed once (as D211).
  id uuid primary key,
  creato_il timestamptz not null default now(),
  -- The request it belongs to: exactly one. Its author is the request's account.
  messaggio_id uuid references public.contact_messages (id) on delete cascade,
  richiesta_id uuid references public.purchase_requests (id) on delete cascade,
  commissione_id uuid references public.commission_requests (id) on delete cascade,
  -- What they say about her yes or her price. It changes no state: she decides, as always.
  scelta text check (scelta in ('accetta', 'rinuncia')),
  testo text check (char_length(testo) between 1 and 2000),
  constraint messaggi_cliente_una_richiesta_check check (num_nonnulls(messaggio_id, richiesta_id, commissione_id) = 1),
  constraint messaggi_cliente_pieno_check check (scelta is not null or testo is not null)
);
create index messaggi_cliente_messaggio_id_idx on public.messaggi_cliente (messaggio_id);
create index messaggi_cliente_richiesta_id_idx on public.messaggi_cliente (richiesta_id);
create index messaggi_cliente_commissione_id_idx on public.messaggi_cliente (commissione_id);

alter table public.messaggi_cliente enable row level security;
alter table public.messaggi_cliente force row level security;
revoke all on public.messaggi_cliente from anon, authenticated, service_role;
grant select on public.messaggi_cliente to service_role;

-- Stores what the customer writes and brings the request back among those waiting for
-- her. One she has not opened yet stays new. `p_scelta` only while exactly one thing
-- of the request waits for the customer's payment.
-- Returns { "gia", "nome", "email" }. Errors: risposta, non_trovata, stato,
-- limite (20 messages in 24 hours for an account).
create function public.scrivi_da_cliente(p_id uuid, p_utente uuid, p_tipo text, p_richiesta uuid, p_testo text default null, p_scelta text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_testo text := nullif(btrim(p_testo), '');
  v_nome text;
  v_email text;
  v_aperte int := 0;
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
      select count(*) into v_aperte from public.offerte
      where richiesta_id = p_richiesta and stato in ('accettata', 'controproposta') and pagabile_fino > now() and pagamento_il is null;
    end if;
    if v_aperte <> 1 then raise exception 'stato'; end if;
  end if;

  if (
    select count(*) from public.messaggi_cliente s
    left join public.contact_messages m on m.id = s.messaggio_id
    left join public.purchase_requests p on p.id = s.richiesta_id
    left join public.commission_requests c on c.id = s.commissione_id
    where s.creato_il > now() - interval '24 hours' and p_utente in (m.utente_id, p.utente_id, c.utente_id)
  ) >= 20 then
    raise exception 'limite';
  end if;

  insert into public.messaggi_cliente (id, messaggio_id, richiesta_id, commissione_id, scelta, testo)
  values (p_id,
    case when p_tipo = 'messaggio' then p_richiesta end,
    case when p_tipo = 'acquisto' then p_richiesta end,
    case when p_tipo = 'commissione' then p_richiesta end,
    p_scelta, v_testo);
  case p_tipo
    when 'messaggio' then update public.contact_messages set status = 'read' where id = p_richiesta and status in ('answered', 'archived');
    when 'acquisto' then update public.purchase_requests set status = 'read' where id = p_richiesta and status in ('answered', 'archived');
    else update public.commission_requests set status = 'read' where id = p_richiesta and status in ('answered', 'archived');
  end case;
  return jsonb_build_object('gia', false, 'nome', v_nome, 'email', v_email);
end $$;
revoke all on function public.scrivi_da_cliente(uuid, uuid, text, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.scrivi_da_cliente(uuid, uuid, text, uuid, text, text) to service_role;

-- ---- How long it is kept (D369, ADR-020) ----
-- As in 20261223150000_conservazione.sql, and now a customer's message also counts as
-- the last thing that happened. The messages go with their request, by foreign key.
create or replace function public.pulisci_richieste(p_prova boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_anno constant timestamptz := now() - interval '1 year';
  v_vendite constant timestamptz := now() - interval '10 years';
  v_messaggi uuid[];
  v_acquisti uuid[];
  v_commissioni uuid[];
  v_foto uuid[];
begin
  if p_prova is null then raise exception 'prova'; end if;

  select coalesce(array_agg(m.id), '{}') into v_messaggi
  from public.contact_messages m
  where greatest(m.created_at, (select max(r.creato_il) from public.risposte r where r.messaggio_id = m.id),
    (select max(s.creato_il) from public.messaggi_cliente s where s.messaggio_id = m.id)) < v_anno;

  select coalesce(array_agg(p.id), '{}') into v_acquisti
  from public.purchase_requests p
  cross join lateral (
    select max(o.pagata_il) as pagata, max(o.risposta_il) as risposta, max(o.pagamento_il) as segnato,
      coalesce(bool_or(o.stato in ('accettata', 'controproposta') and o.pagabile_fino > now()), false) as aperta
    from public.offerte o where o.richiesta_id = p.id
  ) o
  where not o.aperta and case
    when o.pagata is not null then o.pagata < v_vendite
    else greatest(p.created_at, p.aggiornata_il, o.risposta, o.segnato, (select max(r.creato_il) from public.risposte r where r.richiesta_id = p.id),
      (select max(s.creato_il) from public.messaggi_cliente s where s.richiesta_id = p.id)) < v_anno
  end;

  with c as (
    select k.id, k.foto_path, k.anteprima_path, k.pagata_il,
      greatest(k.created_at, k.risposta_il, k.pagamento_il, k.pagata_il, (select max(r.creato_il) from public.risposte r where r.commissione_id = k.id),
        (select max(s.creato_il) from public.messaggi_cliente s where s.commissione_id = k.id)) as ultima
    from public.commission_requests k
  )
  select coalesce(array_agg(id) filter (where case when pagata_il is not null then pagata_il < v_vendite else ultima < v_anno end), '{}'),
    coalesce(array_agg(id) filter (where ultima < v_anno and (foto_path is not null or anteprima_path is not null)), '{}')
  into v_commissioni, v_foto from c;

  if not p_prova then
    insert into public.foto_da_togliere (percorso)
    select f from public.commission_requests k cross join lateral (values (k.foto_path), (k.anteprima_path)) x (f)
    where k.id = any (v_foto) and f is not null
    on conflict do nothing;
    update public.commission_requests set foto_path = null, anteprima_path = null where id = any (v_foto);
    delete from public.commission_requests where id = any (v_commissioni);
    delete from public.purchase_requests where id = any (v_acquisti);
    delete from public.contact_messages where id = any (v_messaggi);
  end if;
  return jsonb_build_object('messaggi', cardinality(v_messaggi), 'acquisti', cardinality(v_acquisti),
    'commissioni', cardinality(v_commissioni), 'foto', cardinality(v_foto));
end $$;
