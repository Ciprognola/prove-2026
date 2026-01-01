-- 0.9.1-T12 (D410–D414, ADR-023): the customer and Marina write to each other on the site.
-- A conversation is a request that is already here: a purchase, a commission, or a
-- message from "Contatti", which is a support ticket. Its lines stay where they were,
-- `messaggi_cliente` and `risposte`, so what was written before is part of it.
-- Same access model as every table (ADR-002): nothing for the browser; the Worker
-- reads, and writes only through the functions.

-- A line of the chat is announced by `prendi_avvisi_chat`, not by an email of its own.
alter table public.messaggi_cliente add column chat boolean not null default false;
alter table public.risposte drop constraint risposte_email_stato_check;
alter table public.risposte add constraint risposte_email_stato_check check (email_stato in ('da-inviare', 'inviata', 'errore', 'chat'));
create index messaggi_cliente_chat_idx on public.messaggi_cliente (creato_il) where chat;
create index risposte_chat_idx on public.risposte (creato_il) where email_stato = 'chat';
drop index public.risposte_da_inviare_idx;
create index risposte_da_inviare_idx on public.risposte (creato_il) where email_stato in ('da-inviare', 'errore');

-- When each side last had the conversation open, for the notices and "new message".
create table public.conversazioni (
  -- The id of its request.
  id uuid primary key,
  messaggio_id uuid unique references public.contact_messages (id) on delete cascade,
  richiesta_id uuid unique references public.purchase_requests (id) on delete cascade,
  commissione_id uuid unique references public.commission_requests (id) on delete cascade,
  visto_cliente timestamptz,
  visto_marina timestamptz,
  -- Marina said that what the customer wrote needs no answer ("Grazie!").
  gestita_il timestamptz,
  constraint conversazioni_una_richiesta_check check (num_nonnulls(messaggio_id, richiesta_id, commissione_id) = 1),
  constraint conversazioni_id_check check (id = coalesce(messaggio_id, richiesta_id, commissione_id))
);

-- One row per email that says "there is a message for you"; also what is still to send.
create table public.avvisi_chat (
  id uuid primary key default gen_random_uuid(),
  creato_il timestamptz not null default now(),
  conversazione_id uuid not null references public.conversazioni (id) on delete cascade,
  per text not null check (per in ('cliente', 'marina')),
  preso_il timestamptz,
  tentativi int not null default 0,
  inviato_il timestamptz
);
create index avvisi_chat_conversazione_idx on public.avvisi_chat (conversazione_id, per, creato_il);
create index avvisi_chat_creato_idx on public.avvisi_chat (creato_il);

alter table public.conversazioni enable row level security;
alter table public.conversazioni force row level security;
alter table public.avvisi_chat enable row level security;
alter table public.avvisi_chat force row level security;
revoke all on public.conversazioni, public.avvisi_chat from anon, authenticated, service_role;
grant select on public.conversazioni to service_role;

-- The row of a conversation, made the first time it is needed. Inner function.
create function public.apri_conversazione(p_tipo text, p_richiesta uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.conversazioni (id, messaggio_id, richiesta_id, commissione_id)
  values (p_richiesta,
    case when p_tipo = 'messaggio' then p_richiesta end,
    case when p_tipo = 'acquisto' then p_richiesta end,
    case when p_tipo = 'commissione' then p_richiesta end)
  on conflict (id) do nothing;
$$;

-- What was said in one conversation, the oldest first, and that this side has it open.
-- `p_chi`: `cliente` reads only a request of the account `p_utente`; `marina` any.
-- `p_dopo`: only the lines after this moment.
-- Returns { "righe": [{ id, creato_il, chi, tipo, testo, scelta, esiti, importo_eur, corpo,
-- email_stato, autore }], "chiusa", "impronta" }. The request's own words come first, with
-- its id and `tipo` `apertura`. `chiusa`: filed away. `impronta` changes when anything else
-- of the request does, so an open page knows that it is old. Error: non_trovata.
create function public.leggi_chat(p_chi text, p_utente uuid, p_tipo text, p_richiesta uuid, p_dopo timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_utente uuid;
  v_status text;
  v_creata timestamptz;
  v_parole text;
  v_stato jsonb;
  v_righe jsonb;
  v_visto timestamptz;
  v_ultima timestamptz;
begin
  if p_chi is null or p_chi not in ('cliente', 'marina') or p_tipo is null then raise exception 'risposta'; end if;
  case p_tipo
    when 'messaggio' then
      select utente_id, status, created_at, message, '{}'::jsonb into v_utente, v_status, v_creata, v_parole, v_stato from public.contact_messages where id = p_richiesta;
    when 'acquisto' then
      select utente_id, status, created_at, message, to_jsonb(r) - 'status' into v_utente, v_status, v_creata, v_parole, v_stato from public.purchase_requests r where id = p_richiesta;
    when 'commissione' then
      select utente_id, status, created_at, null, to_jsonb(r) - 'status' into v_utente, v_status, v_creata, v_parole, v_stato from public.commission_requests r where id = p_richiesta;
    else raise exception 'risposta';
  end case;
  if not found or (p_chi = 'cliente' and v_utente is distinct from p_utente) or (p_chi = 'cliente' and p_utente is null) then raise exception 'non_trovata'; end if;

  -- Written only when it says something new: every open page asks every few seconds.
  select case p_chi when 'cliente' then visto_cliente else visto_marina end into v_visto from public.conversazioni where id = p_richiesta;
  if p_chi = 'cliente' then
    select max(creato_il) into v_ultima from public.risposte where p_richiesta in (messaggio_id, richiesta_id, commissione_id);
  else
    select max(creato_il) into v_ultima from public.messaggi_cliente where p_richiesta in (messaggio_id, richiesta_id, commissione_id);
  end if;
  if v_visto is null or v_visto < now() - interval '30 seconds' or v_ultima >= v_visto then
    perform public.apri_conversazione(p_tipo, p_richiesta);
    update public.conversazioni
    set visto_cliente = case when p_chi = 'cliente' then now() else visto_cliente end,
      visto_marina = case when p_chi = 'marina' then now() else visto_marina end
    where id = p_richiesta;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.creato_il, x.id), '[]') into v_righe
  from (
    select p_richiesta as id, v_creata as creato_il, 'cliente' as chi, 'apertura' as tipo, v_parole as testo, null as scelta, null::jsonb as esiti,
      null::numeric as importo_eur, null as corpo, null as email_stato, null as autore
    where v_parole is not null
    union all
    select s.id, s.creato_il, 'cliente', 'messaggio', s.testo, s.scelta, null, null, null, null, null
    from public.messaggi_cliente s where p_richiesta in (s.messaggio_id, s.richiesta_id, s.commissione_id)
    union all
    select r.id, r.creato_il, 'marina', r.tipo, r.testo, null, r.esiti, r.importo_eur, r.corpo, r.email_stato, p.nome
    from public.risposte r left join public.profili p on p.id = r.autore_id where p_richiesta in (r.messaggio_id, r.richiesta_id, r.commissione_id)
  ) x
  where p_dopo is null or x.creato_il > p_dopo;

  return jsonb_build_object('righe', v_righe, 'chiusa', v_status = 'archived', 'impronta', md5(concat(
    v_stato,
    (select string_agg(to_jsonb(o)::text, '' order by o.id) from public.offerte o where o.richiesta_id = p_richiesta),
    (select string_agg(to_jsonb(s)::text, '' order by s.id) from public.spedizioni s left join public.offerte o on o.id = s.offerta_id where p_richiesta in (s.commissione_id, o.richiesta_id)),
    (select string_agg(to_jsonb(i)::text, '' order by i.id) from public.indirizzi i where p_richiesta in (i.richiesta_id, i.commissione_id)))));
end $$;

-- A line of the customer. The rules are those of `scrivi_da_cliente`.
create function public.scrivi_chat_cliente(p_id uuid, p_utente uuid, p_tipo text, p_richiesta uuid, p_testo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_fatto jsonb := public.scrivi_da_cliente(p_id, p_utente, p_tipo, p_richiesta, p_testo, null);
begin
  if not (v_fatto ->> 'gia')::boolean then
    update public.messaggi_cliente set chat = true where id = p_id;
    perform public.apri_conversazione(p_tipo, p_richiesta);
    update public.conversazioni set visto_cliente = now() where id = p_richiesta;
  end if;
  return jsonb_build_object('gia', v_fatto -> 'gia', 'creato_il', (select creato_il from public.messaggi_cliente where id = p_id));
end $$;

-- A line of Marina. The rules are those of `rispondi_testo`. Error too: risposta, when the
-- id belongs to another conversation.
create function public.scrivi_chat_marina(p_id uuid, p_autore uuid, p_tipo text, p_richiesta uuid, p_testo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_fatto jsonb := public.rispondi_testo(p_id, p_tipo, p_richiesta, p_autore, p_testo);
  v_creato timestamptz;
begin
  if not (v_fatto ->> 'gia')::boolean then
    update public.risposte set email_stato = 'chat' where id = p_id;
    perform public.apri_conversazione(p_tipo, p_richiesta);
    update public.conversazioni set visto_marina = now() where id = p_richiesta;
  end if;
  select creato_il into v_creato from public.risposte where id = p_id and p_richiesta in (messaggio_id, richiesta_id, commissione_id);
  if not found then raise exception 'risposta'; end if;
  return jsonb_build_object('gia', v_fatto -> 'gia', 'creato_il', v_creato);
end $$;

-- "Non serve rispondere": the request stops waiting for her, and nobody is told.
create function public.segna_gestita(p_tipo text, p_richiesta uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_tipo is null or p_tipo not in ('messaggio', 'acquisto', 'commissione') then raise exception 'risposta'; end if;
  case p_tipo
    when 'messaggio' then update public.contact_messages set status = 'answered' where id = p_richiesta and status <> 'archived';
    when 'acquisto' then update public.purchase_requests set status = 'answered' where id = p_richiesta and status <> 'archived';
    else update public.commission_requests set status = 'answered' where id = p_richiesta and status <> 'archived';
  end case;
  if not found then raise exception 'non_trovata'; end if;
  perform public.apri_conversazione(p_tipo, p_richiesta);
  update public.conversazioni set gestita_il = now() where id = p_richiesta;
end $$;

-- The notices to send now, each given to one caller only. One is due when a line is
-- unread and its reader has not had the conversation open in the last two minutes:
--   one for all that is unread, not one for each line;
--   at most one every 30 minutes for a conversation and a side;
--   another one, for lines written since, when a day passes and nobody came.
-- At most 40 a day in all (UTC): the free plan sends 100 emails a day for the whole site.
-- Beyond that they wait for the next day. Older than a week is not worth an email.
create function public.prendi_avvisi_chat()
returns table (id uuid, per text, tipo text, richiesta uuid, messaggio uuid, nome text, email text)
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('prendi_avvisi_chat', 0));
  delete from public.avvisi_chat a where a.creato_il < now() - interval '30 days';

  insert into public.avvisi_chat (conversazione_id, per)
  select d.conversazione, d.per
  from (
    select r.conversazione, r.per, min(r.creato_il) as prima, max(r.creato_il) as ultima
    from (
      select coalesce(s.messaggio_id, s.richiesta_id, s.commissione_id) as conversazione, 'marina' as per, s.creato_il
      from public.messaggi_cliente s where s.chat and s.creato_il > now() - interval '7 days'
      union all
      select coalesce(s.messaggio_id, s.richiesta_id, s.commissione_id), 'cliente', s.creato_il
      from public.risposte s where s.email_stato = 'chat' and s.creato_il > now() - interval '7 days'
    ) r
    join public.conversazioni c on c.id = r.conversazione
    where r.creato_il > coalesce(case r.per when 'cliente' then c.visto_cliente else c.visto_marina end, '-infinity')
    group by r.conversazione, r.per
  ) d
  join public.conversazioni c on c.id = d.conversazione
  cross join lateral (select case d.per when 'cliente' then c.visto_cliente else c.visto_marina end as visto) v
  cross join lateral (select max(a.creato_il) as avvisato from public.avvisi_chat a where a.conversazione_id = d.conversazione and a.per = d.per) a
  where (v.visto is null or v.visto < now() - interval '2 minutes')
    and (a.avvisato is null
      or (d.ultima > a.avvisato and (a.avvisato < now() - interval '1 day' or (a.avvisato < v.visto and a.avvisato < now() - interval '30 minutes'))))
  order by d.prima
  limit greatest(0, 40 - (select count(*) from public.avvisi_chat x where x.creato_il >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'));

  return query
  with presi as (
    update public.avvisi_chat a set preso_il = now(), tentativi = a.tentativi + 1
    from public.conversazioni c
    where c.id = a.conversazione_id and a.inviato_il is null and a.tentativi < 5
      and (a.preso_il is null or a.preso_il < now() - interval '10 minutes')
      -- Read meanwhile: nothing left to say.
      and coalesce(case a.per when 'cliente' then c.visto_cliente else c.visto_marina end, '-infinity') < a.creato_il
    returning a.id, a.per, c.id as conversazione, c.messaggio_id, c.richiesta_id, c.commissione_id,
      coalesce(case a.per when 'cliente' then c.visto_cliente else c.visto_marina end, '-infinity') as visto
  )
  select p.id, p.per,
    case when p.messaggio_id is not null then 'messaggio' when p.richiesta_id is not null then 'acquisto' else 'commissione' end,
    p.conversazione,
    -- The first unread line: the email opens the page there.
    case p.per
      when 'cliente' then (select s.id from public.risposte s where s.email_stato = 'chat' and p.conversazione in (s.messaggio_id, s.richiesta_id, s.commissione_id) and s.creato_il > p.visto order by s.creato_il limit 1)
      else (select s.id from public.messaggi_cliente s where s.chat and p.conversazione in (s.messaggio_id, s.richiesta_id, s.commissione_id) and s.creato_il > p.visto order by s.creato_il limit 1)
    end,
    coalesce(m.name, r.name, k.name), coalesce(m.email, r.email, k.email)
  from presi p
  left join public.contact_messages m on m.id = p.messaggio_id
  left join public.purchase_requests r on r.id = p.richiesta_id
  left join public.commission_requests k on k.id = p.commissione_id;
end $$;

-- These notices left.
create function public.segna_avvisi_chat(p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  update public.avvisi_chat set inviato_il = now() where id = any (p_ids);
$$;

-- ---- How long it is kept (D414, ADR-020) ----
-- `pulisci_richieste` already deletes a request, with all that was said in it, a year
-- after the last line. A sale stays ten years for the tax records; its chat does not:
-- a year after the last line between them it goes, and the decisions stay with the sale.
-- Returns how many lines. With `p_prova` it only counts.
create function public.pulisci_chat(p_prova boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_vecchie uuid[];
  v_quante int;
begin
  if p_prova is null then raise exception 'prova'; end if;
  select coalesce(array_agg(x.conversazione), '{}') into v_vecchie from (
    select r.conversazione from (
      select coalesce(s.messaggio_id, s.richiesta_id, s.commissione_id) as conversazione, s.creato_il from public.messaggi_cliente s
      union all
      select coalesce(s.messaggio_id, s.richiesta_id, s.commissione_id), s.creato_il from public.risposte s
    ) r group by r.conversazione having max(r.creato_il) < now() - interval '1 year'
  ) x;
  select (select count(*) from public.messaggi_cliente s where s.chat and coalesce(s.messaggio_id, s.richiesta_id, s.commissione_id) = any (v_vecchie))
    + (select count(*) from public.risposte s where s.email_stato = 'chat' and coalesce(s.messaggio_id, s.richiesta_id, s.commissione_id) = any (v_vecchie))
  into v_quante;
  if not p_prova then
    delete from public.messaggi_cliente s where s.chat and coalesce(s.messaggio_id, s.richiesta_id, s.commissione_id) = any (v_vecchie);
    delete from public.risposte s where s.email_stato = 'chat' and coalesce(s.messaggio_id, s.richiesta_id, s.commissione_id) = any (v_vecchie);
  end if;
  return v_quante;
end $$;

revoke all on function public.apri_conversazione(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.leggi_chat(text, uuid, text, uuid, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.scrivi_chat_cliente(uuid, uuid, text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.scrivi_chat_marina(uuid, uuid, text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.segna_gestita(text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.prendi_avvisi_chat() from public, anon, authenticated, service_role;
revoke all on function public.segna_avvisi_chat(uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.pulisci_chat(boolean) from public, anon, authenticated, service_role;
grant execute on function public.leggi_chat(text, uuid, text, uuid, timestamptz) to service_role;
grant execute on function public.scrivi_chat_cliente(uuid, uuid, text, uuid, text) to service_role;
grant execute on function public.scrivi_chat_marina(uuid, uuid, text, uuid, text) to service_role;
grant execute on function public.segna_gestita(text, uuid) to service_role;
grant execute on function public.prendi_avvisi_chat() to service_role;
grant execute on function public.segna_avvisi_chat(uuid[]) to service_role;

-- ---- A chat has more lines than a form ----
-- As in 20261224200000_messaggi_cliente.sql; only the limit is new: 100 lines in 24 hours
-- for an account, not 20.
create or replace function public.scrivi_da_cliente(p_id uuid, p_utente uuid, p_tipo text, p_richiesta uuid, p_testo text default null, p_scelta text default null) returns jsonb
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
  ) >= 100 then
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
