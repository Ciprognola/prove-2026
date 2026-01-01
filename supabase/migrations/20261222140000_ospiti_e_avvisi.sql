-- 0.7-T13 (D295–D297, ADR-015): the guest's account with a temporary password,
-- the email when the 72 hours of a reservation are over, and the waiting list of
-- a reserved painting. Same access model as the other tables (ADR-002): nothing
-- for the browser, and the Worker changes the notices only through the functions.

-- ---- The guest's account (D295) ----
-- When the Worker made the guest an account with a temporary password; null: not yet.
alter table public.profili_ospite add column account_creato_il timestamptz;
grant update (account_creato_il) on public.profili_ospite to service_role;

-- ---- Emails that depend on time (D296, D297) ----
--   riserva  the 72 hours are over and the painting is on sale again: to the person
--            it was held for. One per reservation (`riserva_fino`); the row stays, so
--            it is never written twice. A new counteroffer starts another one.
--   ritorno  asked on the site for a reserved painting: "tell me if it comes back".
--            Deleted as soon as the email is sent, or when the painting is sold.
create table public.avvisi_quadro (
  id uuid primary key default gen_random_uuid(),
  creato_il timestamptz not null default now(),
  tipo text not null check (tipo in ('riserva', 'ritorno')),
  quadro text not null check (char_length(quadro) between 1 and 200),
  titolo text not null check (char_length(titolo) between 1 and 300),
  email text not null check (
    char_length(email) <= 254
    and email = lower(email)
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  nome text check (char_length(nome) between 1 and 100),
  offerta_id uuid references public.offerte (id) on delete cascade,
  riserva_fino timestamptz,
  -- Taken by a Worker to be sent; free again after ten minutes, in case it stopped halfway.
  preso_il timestamptz,
  tentativi int not null default 0,
  inviato_il timestamptz,
  constraint avvisi_quadro_riserva_check check ((tipo = 'riserva') = (offerta_id is not null and riserva_fino is not null))
);
create unique index avvisi_quadro_riserva_key on public.avvisi_quadro (offerta_id, riserva_fino) where tipo = 'riserva';
create unique index avvisi_quadro_ritorno_key on public.avvisi_quadro (quadro, email) where tipo = 'ritorno';

alter table public.avvisi_quadro enable row level security;
alter table public.avvisi_quadro force row level security;
revoke all on public.avvisi_quadro from anon, authenticated, service_role;

-- "Tell me if it comes back". Returns
--   ok       kept, or already there (the same word, so it does not say who asked)
--   tuo      it is held for this very person; only for a signed-in one (`p_accesso`)
--   libero   nobody holds it: it can be requested now
--   venduto  sold
-- Error `limite`: too many open notices for one email.
create function public.chiedi_avviso(p_quadro text, p_titolo text, p_email text, p_accesso boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(p_email));
  v_offerta record;
begin
  perform pg_advisory_xact_lock(hashtextextended('avvisi:' || v_email, 0));
  if exists (select 1 from public.offerte where quadro = p_quadro and stato = 'pagata') then return 'venduto'; end if;
  select lower(r.email) as email into v_offerta
  from public.offerte o join public.purchase_requests r on r.id = o.richiesta_id
  where o.quadro = p_quadro and o.stato in ('accettata', 'controproposta') and o.riservata_fino > now();
  if not found then return 'libero'; end if;
  if p_accesso and v_offerta.email = v_email then return 'tuo'; end if;
  if (select count(*) from public.avvisi_quadro where email = v_email and tipo = 'ritorno' and quadro <> p_quadro) >= 20 then
    raise exception 'limite';
  end if;
  insert into public.avvisi_quadro (tipo, quadro, titolo, email) values ('ritorno', p_quadro, p_titolo, v_email)
  on conflict do nothing;
  return 'ok';
end $$;

-- The emails to send now, each given to one caller only. `p_in_vendita`: the
-- paintings the published site sells; for any other nothing is sent. Whoever
-- marked the payment as sent (`pagamento_il`, 0.7-T12) is never told that the
-- time is over.
create function public.prendi_avvisi(p_in_vendita text[])
returns table (id uuid, tipo text, quadro text, titolo text, email text, nome text)
language plpgsql security definer set search_path = '' as $$
begin
  -- Two days at most: an old reservation found late is not worth an email.
  insert into public.avvisi_quadro (tipo, quadro, titolo, email, nome, offerta_id, riserva_fino)
  select 'riserva', o.quadro, o.titolo, lower(r.email), r.name, o.id, o.riservata_fino
  from public.offerte o join public.purchase_requests r on r.id = o.richiesta_id
  where o.stato in ('accettata', 'controproposta')
    and o.riservata_fino <= now() and o.riservata_fino > now() - interval '2 days'
    and o.pagamento_il is null
    and o.quadro = any (p_in_vendita)
  on conflict do nothing;

  -- Sold, or this person has just been told by the other email.
  delete from public.avvisi_quadro a
  where a.tipo = 'ritorno' and exists (
    select 1 from public.offerte o join public.purchase_requests r on r.id = o.richiesta_id
    where o.quadro = a.quadro
      and (o.stato = 'pagata'
        or (o.stato in ('accettata', 'controproposta') and o.riservata_fino <= now() and lower(r.email) = a.email))
  );

  return query
  update public.avvisi_quadro a set preso_il = now(), tentativi = a.tentativi + 1
  where a.id in (
    select b.id from public.avvisi_quadro b
    where b.inviato_il is null and b.tentativi < 5
      and (b.preso_il is null or b.preso_il < now() - interval '10 minutes')
      and b.quadro = any (p_in_vendita)
      and not exists (
        select 1 from public.offerte o
        where o.quadro = b.quadro and o.stato in ('accettata', 'controproposta', 'pagata')
          and (o.stato = 'pagata' or o.riservata_fino > now()))
      and (b.tipo = 'ritorno' or exists (
        select 1 from public.offerte o
        where o.id = b.offerta_id and o.stato in ('accettata', 'controproposta') and o.riservata_fino = b.riserva_fino
          and o.pagamento_il is null))
    order by b.creato_il limit 40
    for update skip locked
  )
  returning a.id, a.tipo, a.quadro, a.titolo, a.email, a.nome;
end $$;

-- These emails left.
create function public.segna_avvisi(p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  delete from public.avvisi_quadro where id = any (p_ids) and tipo = 'ritorno';
  update public.avvisi_quadro set inviato_il = now() where id = any (p_ids) and tipo = 'riserva';
$$;

revoke all on function public.chiedi_avviso(text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.prendi_avvisi(text[]) from public, anon, authenticated, service_role;
revoke all on function public.segna_avvisi(uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.chiedi_avviso(text, text, text, boolean) to service_role;
grant execute on function public.prendi_avvisi(text[]) to service_role;
grant execute on function public.segna_avvisi(uuid[]) to service_role;

-- ---- The same person asks again after the 72 hours ----
-- The new answer takes the painting from their own older request. That is no
-- "you missed it": no email for that painting, and the old offer is `scaduta`.
create function public.superata_stessa_persona() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_mie uuid[];
begin
  select array_agg(vecchia.id) into v_mie
  from public.offerte vecchia
    join public.purchase_requests r on r.id = vecchia.richiesta_id
    join public.offerte nuova on nuova.quadro = vecchia.quadro and nuova.id <> vecchia.id
      and nuova.stato in ('accettata', 'controproposta', 'pagata')
    join public.purchase_requests s on s.id = nuova.richiesta_id and lower(s.email) = lower(r.email)
  where vecchia.richiesta_id = new.richiesta_id and vecchia.stato = 'superata'
    and vecchia.id::text in (select e ->> 'offerta' from jsonb_array_elements(new.esiti) e);
  if v_mie is null then return new; end if;
  update public.offerte set stato = 'scaduta' where id = any (v_mie);
  select jsonb_agg(e) into new.esiti from jsonb_array_elements(new.esiti) e where (e ->> 'offerta')::uuid <> all (v_mie);
  if new.esiti is null then return null; end if;
  return new;
end $$;
revoke all on function public.superata_stessa_persona() from public, anon, authenticated, service_role;

create trigger risposte_superata_stessa_persona
  before insert on public.risposte
  for each row when (new.tipo = 'superata')
  execute function public.superata_stessa_persona();
