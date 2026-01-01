-- 0.6-T6 (D220, ADR-014): deletes every account closed more than 30 days ago.
-- Run daily by .github/workflows/account-purge.yml (psql, one statement). The
-- cascades do the rest: `profili` and `preferenze` go, the requests keep
-- their content and lose `utente_id`. Prints only the count.
-- 0.7-T3 (D219, D220): an account with a purchase offer still open leaves a guest
-- profile, which elimina-ospiti-scaduti.sql deletes once the offer is closed.
with scaduti as (
  select u.id, lower(u.email) as email, p.nome
  from auth.users u join public.profili p on p.id = u.id
  where p.chiuso_il < now() - interval '30 days'
), aperte as (
  select r.id, r.utente_id, coalesce(r.aggiornata_il, r.created_at) as inviata_il
  from public.purchase_requests r
  where r.utente_id in (select id from scaduti)
    and exists (
      select 1 from public.offerte o
      where o.richiesta_id = r.id
        and (o.stato = 'inviata' or (o.stato in ('accettata', 'controproposta') and o.pagabile_fino > now()))
    )
), ospiti as (
  insert into public.profili_ospite as o (email, nome, ultima_offerta_il)
  select s.email, s.nome, max(a.inviata_il)
  from scaduti s join aperte a on a.utente_id = s.id
  where s.email is not null
  group by s.email, s.nome
  on conflict (email) do update set ultima_offerta_il = greatest(o.ultima_offerta_il, excluded.ultima_offerta_il)
  returning o.id, o.email
), collegate as (
  update public.purchase_requests r set ospite_id = o.id, utente_id = null
  from aperte a join scaduti s on s.id = a.utente_id join ospiti o on o.email = s.email
  where r.id = a.id
  returning r.id
), eliminati as (
  delete from auth.users u using scaduti s where u.id = s.id returning u.id
)
select count(*) as eliminati from eliminati;
