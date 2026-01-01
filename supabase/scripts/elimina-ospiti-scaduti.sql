-- 0.7-T3 (D219, ADR-015): deletes the guest profiles whose last offer is more than
-- 30 days old and that have no open offer. Open, as `offertaAperta()` in
-- src/lib/offerte.mjs: waiting for Marina, or accepted or counteroffered and still
-- payable. The same for a painting asked for in "Dimmi il tuo quadro" (0.9-T15), which has
-- no term to pay; it goes by itself after a year (D369). The requests stay, without the link. Run daily by
-- .github/workflows/account-purge.yml, after elimina-account-chiusi.sql. Prints
-- only the count.
-- 0.7-T13 (D295): the guest's account goes too while it still has its temporary
-- password. Once its owner chose a password it is a normal account and stays.
with eliminati as (
  delete from public.profili_ospite p
  where p.ultima_offerta_il < now() - interval '30 days'
    and not exists (
      select 1
      from public.purchase_requests r join public.offerte o on o.richiesta_id = r.id
      where r.ospite_id = p.id
        and (o.stato = 'inviata' or (o.stato in ('accettata', 'controproposta') and o.pagabile_fino > now()))
    )
    and not exists (
      select 1 from public.commission_requests c
      where lower(c.email) = p.email and c.stato in ('inviata', 'accettata', 'controproposta')
    )
  returning p.id, p.email
), account as (
  delete from auth.users u using eliminati e
  where lower(u.email) = e.email and u.raw_app_meta_data ->> 'password_provvisoria' is not null
  returning u.id
)
select count(*) as eliminati from eliminati;
