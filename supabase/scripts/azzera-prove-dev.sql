-- 0.9.1-T9: empties the dev project of what the tests left, so the next test starts
-- clean: purchase requests, commissions and messages, with what hangs from them
-- (offers, reservations, sales, shipments, addresses, answers, notices), and the
-- accounts made for a test. Run by hand from the dev job of supabase-migrate.yml,
-- never on prod.
--   tutto     false: only what a tester sent. A tester is an account with a role, the
--             same address with a "+tag", or one of Resend's test addresses
--             (`@resend.dev`). What anybody else sent is counted and stays.
--             true: also what anybody else sent; their accounts stay.
--   prova     true: only prints what would go, and deletes nothing
-- The accounts with a role stay, with their hearts and settings. Prints counts and
-- slugs, never an email or a name.
begin;
create function pg_temp.base(p_email text) returns text language sql immutable as $$
  select split_part(split_part(lower(p_email), '@', 1), '+', 1) || '@' || split_part(lower(p_email), '@', 2)
$$;
create temp table con_ruolo on commit drop as
select pg_temp.base(u.email) as base from auth.users u join public.profili p on p.id = u.id where p.ruolo <> 'utente';
create function pg_temp.di_prova(p_email text) returns boolean language sql stable as $$
  select lower(p_email) like '%@resend.dev' or pg_temp.base(p_email) in (select base from pg_temp.con_ruolo)
$$;

create temp table account_via on commit drop as
select u.id, lower(u.email) as email from auth.users u left join public.profili p on p.id = u.id
where coalesce(p.ruolo, 'utente') = 'utente'
  and (lower(u.email) like '%@resend.dev' or (split_part(u.email, '@', 1) ilike '%+test%' and pg_temp.di_prova(u.email)));

create temp table righe on commit drop as
select 'purchase requests' as cosa, id, created_at, email, pg_temp.di_prova(email) as prova from public.purchase_requests
union all select 'commissions', id, created_at, email, pg_temp.di_prova(email) from public.commission_requests
union all select 'messages', id, created_at, email, pg_temp.di_prova(email) from public.contact_messages;

select format('Found: %s %s, %s of them from testers', count(r.id), c.cosa, count(r.id) filter (where r.prova))
from (values (1, 'purchase requests'), (2, 'commissions'), (3, 'messages')) c (n, cosa) left join righe r using (cosa)
group by c.n, c.cosa order by c.n;
select format('Not from a tester: %s on %s, person %s', cosa, to_char(created_at, 'YYYY-MM-DD'), dense_rank() over (order by lower(email)))
from righe where not prova order by created_at;
select format('Found: %s reserved or sold paintings (%s), %s shipments, %s notices',
  count(*), coalesce(string_agg(quadro || ' ' || stato, ', ' order by quadro), 'none'),
  (select count(*) from public.spedizioni), (select count(*) from public.avvisi_quadro))
from public.offerte where stato in ('accettata', 'controproposta', 'pagata');
select format('Accounts: %s with a role stay, %s other people stay, %s made for a test go',
  (select count(*) from con_ruolo), (select count(*) from auth.users) - (select count(*) from con_ruolo) - (select count(*) from account_via),
  (select count(*) from account_via));

with richieste as (
  delete from public.purchase_requests where id in (select id from righe where prova or :'tutto'::boolean) returning 1
), commissioni as (
  delete from public.commission_requests where id in (select id from righe where prova or :'tutto'::boolean) returning foto_path, anteprima_path
), foto as (
  -- The Worker takes these files out of the Storage (D369).
  insert into public.foto_da_togliere (percorso)
  select f from commissioni cross join lateral (values (foto_path), (anteprima_path)) x (f) where f is not null
  on conflict do nothing
), sospese as (
  -- Offers nobody confirmed (D445): their photos go the same way.
  delete from public.offerte_sospese where pg_temp.di_prova(email) or :'tutto'::boolean returning foto_path, anteprima_path
), foto_sospese as (
  insert into public.foto_da_togliere (percorso)
  select f from sospese cross join lateral (values (foto_path), (anteprima_path)) x (f) where f is not null
  on conflict do nothing
), messaggi as (
  delete from public.contact_messages where id in (select id from righe where prova or :'tutto'::boolean) returning 1
), avvisi as (
  delete from public.avvisi_quadro where tipo = 'ritorno' and (pg_temp.di_prova(email) or :'tutto'::boolean) returning 1
), ospiti as (
  delete from public.profili_ospite where pg_temp.di_prova(email) or :'tutto'::boolean returning 1
), iscrizioni as (
  -- A sign-up made signed out hangs from the email, not from the account.
  delete from public.iscrizioni where email in (select email from account_via) or utente_id in (select id from account_via) returning 1
)
select format('Deleted: %s purchase requests, %s commissions, %s messages, %s waiting-list notices, %s guest profiles, %s newsletter sign-ups, %s offers not confirmed',
  (select count(*) from richieste), (select count(*) from commissioni), (select count(*) from messaggi),
  (select count(*) from avvisi), (select count(*) from ospiti), (select count(*) from iscrizioni), (select count(*) from sospese));

with account as (delete from auth.users where id in (select id from account_via) returning 1)
select format('Deleted: %s accounts', count(*)) from account;

select format('Left: %s purchase requests, %s commissions, %s messages, %s reserved or sold paintings, %s shipments, %s notices',
  (select count(*) from public.purchase_requests), (select count(*) from public.commission_requests), (select count(*) from public.contact_messages),
  (select count(*) from public.offerte where stato in ('accettata', 'controproposta', 'pagata')),
  (select count(*) from public.spedizioni), (select count(*) from public.avvisi_quadro));
\if :prova
select 'Trial run: nothing was deleted';
rollback;
\else
commit;
\endif
