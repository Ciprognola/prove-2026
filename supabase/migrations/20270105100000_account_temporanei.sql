-- 0.9.6-T3 (D517, ADR-015): an account that still has its temporary password, made with
-- the newsletter or a discount, lasts 30 days. A week before one email says so and brings
-- a new link to choose the password. After that supabase/scripts/elimina-ospiti-scaduti.sql
-- deletes the account and its sign-up to the newsletter.

alter table public.profili_ospite
  -- Taken by a Worker to be sent; free again after ten minutes, in case it stopped halfway.
  add column promemoria_preso_il timestamptz,
  add column promemoria_tentativi int not null default 0,
  add column promemoria_il timestamptz;

-- True while something of this guest is open, as `offertaAperta()` in src/lib/offerte.mjs:
-- a request waiting for Marina, or accepted or counteroffered and still payable.
create function public.ospite_con_offerta(p_id uuid, p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.purchase_requests r join public.offerte o on o.richiesta_id = r.id
    where r.ospite_id = p_id
      and (o.stato = 'inviata' or (o.stato in ('accettata', 'controproposta') and o.pagabile_fino > now()))
  ) or exists (
    select 1 from public.commission_requests c
    where lower(c.email) = p_email and c.stato in ('inviata', 'accettata', 'controproposta')
  );
$$;

-- The reminders due now, each given to one caller. A guest who came back meanwhile
-- (`ultima_offerta_il`) starts again from 30 days and is told again.
create function public.prendi_promemoria_account()
returns table (id uuid, utente uuid, nome text, email text, scade_il timestamptz, lettera boolean)
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('prendi_promemoria_account', 0));
  return query
  with presi as (
    update public.profili_ospite p
    set promemoria_preso_il = now(),
        promemoria_tentativi = case when p.promemoria_preso_il > p.ultima_offerta_il then p.promemoria_tentativi + 1 else 1 end
    where p.id in (
      select o.id from public.profili_ospite o
      where o.ultima_offerta_il < now() - interval '23 days'
        and (o.promemoria_il is null or o.promemoria_il < o.ultima_offerta_il)
        and (o.promemoria_preso_il is null or o.promemoria_preso_il < now() - interval '10 minutes')
        and (o.promemoria_tentativi < 5 or o.promemoria_preso_il < o.ultima_offerta_il)
        and exists (select 1 from auth.users u where lower(u.email) = o.email and u.raw_app_meta_data ->> 'password_provvisoria' is not null)
        and not public.ospite_con_offerta(o.id, o.email)
      order by o.ultima_offerta_il
      limit 20
    )
    returning p.id, p.nome, p.email, p.ultima_offerta_il
  )
  select p.id, u.id, p.nome, p.email::text, greatest(p.ultima_offerta_il + interval '30 days', now() + interval '7 days'),
    exists (select 1 from public.iscrizioni i where i.email = p.email and i.tipo = 'lettera' and i.stato = 'attiva')
  from presi p join auth.users u on lower(u.email) = p.email;
end $$;

-- This reminder left.
create function public.segna_promemoria_account(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.profili_ospite set promemoria_il = now() where id = p_id;
$$;

revoke all on function public.ospite_con_offerta(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.prendi_promemoria_account() from public, anon, authenticated, service_role;
revoke all on function public.segna_promemoria_account(uuid) from public, anon, authenticated, service_role;
grant execute on function public.prendi_promemoria_account() to service_role;
grant execute on function public.segna_promemoria_account(uuid) to service_role;
