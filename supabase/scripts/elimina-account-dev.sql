-- 0.7-T14: deletes test accounts of the dev project, by email, with everything they
-- sent. Run by hand from the dev job of supabase-migrate.yml, never on prod.
--   account   emails, comma separated
--   quadri    slugs: the requests for these paintings sent from those emails go
--             also when the account stays
--   prova     true: only prints what would go, and deletes nothing
-- Only an account with the role `utente` goes: one that opens the artist area
-- stays, with its other requests. Prints roles and counts, never an email.
begin;
create temp table da_eliminare on commit drop as
select v.posto, v.email, u.id, p.ruolo, coalesce(p.ruolo, 'utente') = 'utente' as via
from (select ordinality as posto, lower(trim(e)) as email from unnest(string_to_array(:'account', ',')) with ordinality as x (e, ordinality)) v
  left join auth.users u on lower(u.email) = v.email
  left join public.profili p on p.id = u.id
where v.email <> '';

create temp table richieste_via on commit drop as
select r.id
from public.purchase_requests r join da_eliminare d on lower(r.email) = d.email or r.utente_id = d.id
where d.via or exists (
  select 1 from public.offerte o
  where o.richiesta_id = r.id and o.quadro in (select trim(s) from unnest(string_to_array(:'quadri', ',')) s)
);

select format('Account %s: %s', posto, case
  when id is null then 'no account with this email'
  when via then 'deleted'
  else format('kept, its role is %s', ruolo) end)
from da_eliminare order by posto;

with richieste as (
  delete from public.purchase_requests where id in (select id from richieste_via) returning 1
), commissioni as (
  delete from public.commission_requests c using da_eliminare d where d.via and (lower(c.email) = d.email or c.utente_id = d.id) returning c.foto_path, c.anteprima_path
), foto as (
  -- The Worker takes these files out of the Storage (D369).
  insert into public.foto_da_togliere (percorso)
  select f from commissioni cross join lateral (values (foto_path), (anteprima_path)) x (f) where f is not null
  on conflict do nothing
), sospese as (
  delete from public.offerte_sospese s using da_eliminare d where s.email = d.email returning s.foto_path, s.anteprima_path
), foto_sospese as (
  insert into public.foto_da_togliere (percorso)
  select f from sospese cross join lateral (values (foto_path), (anteprima_path)) x (f) where f is not null
  on conflict do nothing
), messaggi as (
  delete from public.contact_messages m using da_eliminare d where d.via and (lower(m.email) = d.email or m.utente_id = d.id) returning 1
), avvisi as (
  delete from public.avvisi_quadro a using da_eliminare d where d.via and a.tipo = 'ritorno' and a.email = d.email returning 1
), iscrizioni as (
  -- A newsletter sign-up made signed out hangs from the email, not from the account.
  delete from public.iscrizioni i using da_eliminare d where d.via and (i.email = d.email or i.utente_id = d.id) returning 1
), ospiti as (
  delete from public.profili_ospite o using da_eliminare d where d.via and o.email = d.email returning 1
)
select format('Deleted: %s purchase requests, %s commissions, %s messages, %s notices, %s newsletter sign-ups, %s guest profiles',
  (select count(*) from richieste), (select count(*) from commissioni), (select count(*) from messaggi),
  (select count(*) from avvisi), (select count(*) from iscrizioni), (select count(*) from ospiti));

delete from auth.users u using da_eliminare d where d.via and u.id = d.id;

select format('Left for %s: %s requests, of which reserved or sold: %s', trim(s), count(o.id),
  count(o.id) filter (where o.stato = 'pagata' or (o.stato in ('accettata', 'controproposta') and o.riservata_fino > now())))
from unnest(string_to_array(:'quadri', ',')) s left join public.offerte o on o.quadro = trim(s)
where trim(s) <> '' group by s order by s;
\if :prova
select 'Trial run: nothing was deleted';
rollback;
\else
commit;
\endif
