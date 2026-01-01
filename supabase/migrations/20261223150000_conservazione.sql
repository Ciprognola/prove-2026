-- 0.9-T6 (D369, ADR-020): how long what visitors send is kept.
--   messages and requests that did not become a sale   1 year after the last thing that happened
--   sales                                               10 years after the payment
--   the photo and the preview of a commission           1 year, also when it was sold
-- Same access model as every table (ADR-002): nothing for the browser; the Worker
-- gets the list of photos to delete, and nothing else, through two functions.

-- A sale stays without its photo.
alter table public.commission_requests alter column foto_path drop not null;

-- Files the database no longer names. SQL cannot delete a file of the Storage: the
-- Worker does, then takes the path off this list.
create table public.foto_da_togliere (
  percorso text primary key check (percorso ~ '^[0-9]{4}-[0-9]{2}/[0-9a-f-]{36}(-anteprima)?\.jpg$'),
  creato_il timestamptz not null default now()
);
alter table public.foto_da_togliere enable row level security;
alter table public.foto_da_togliere force row level security;
revoke all on public.foto_da_togliere from anon, authenticated, service_role;

-- Counts what is past its time and, unless `p_prova`, deletes it. What belongs to a
-- request (paintings, answers, shipment, address) goes with it by foreign key.
-- An offer that can still be paid keeps its request, whatever its age.
create function public.pulisci_richieste(p_prova boolean) returns jsonb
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
  where greatest(m.created_at, (select max(r.creato_il) from public.risposte r where r.messaggio_id = m.id)) < v_anno;

  select coalesce(array_agg(p.id), '{}') into v_acquisti
  from public.purchase_requests p
  cross join lateral (
    select max(o.pagata_il) as pagata, max(o.risposta_il) as risposta, max(o.pagamento_il) as segnato,
      coalesce(bool_or(o.stato in ('accettata', 'controproposta') and o.pagabile_fino > now()), false) as aperta
    from public.offerte o where o.richiesta_id = p.id
  ) o
  where not o.aperta and case
    when o.pagata is not null then o.pagata < v_vendite
    else greatest(p.created_at, p.aggiornata_il, o.risposta, o.segnato, (select max(r.creato_il) from public.risposte r where r.richiesta_id = p.id)) < v_anno
  end;

  with c as (
    select k.id, k.foto_path, k.anteprima_path, k.pagata_il,
      greatest(k.created_at, k.risposta_il, k.pagamento_il, k.pagata_il, (select max(r.creato_il) from public.risposte r where r.commissione_id = k.id)) as ultima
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

create function public.prendi_foto_da_togliere() returns setof text
language sql stable security definer set search_path = '' as $$
  select percorso from public.foto_da_togliere order by creato_il, percorso limit 100;
$$;

create function public.segna_foto_tolte(p_percorsi text[]) returns void
language sql security definer set search_path = '' as $$
  delete from public.foto_da_togliere where percorso = any (p_percorsi);
$$;

revoke all on function public.pulisci_richieste(boolean) from public, anon, authenticated, service_role;
revoke all on function public.prendi_foto_da_togliere(), public.segna_foto_tolte(text[]) from public, anon, authenticated;
grant execute on function public.prendi_foto_da_togliere(), public.segna_foto_tolte(text[]) to service_role;
