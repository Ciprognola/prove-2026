-- 0.9-T8 (D370, D371, ADR-015, ADR-016): what closing and deleting an account does
-- to the things its owner asked for. Two triggers, no new access for anyone.

-- ---- Closing: nothing stays held for someone who has left ----
-- Every painting of the account's requests that is not paid is free again at once:
-- the offer is `scaduta`, so its discounts are free too (`sconto_tenuto`), whoever
-- pressed "Avvisami" hears of it (`prendi_avvisi`), and no 72-hour email leaves.
-- A payment marked as sent keeps its painting: the money may be on its way. So does
-- a paid one. Commissions hold nothing, so they stay as they are and Marina reads
-- in the inbox that the account is closed. Reopening brings nothing back.
create function public.libera_quadri_account() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_quadro text;
begin
  -- The same locks, in the same order, as a send, an answer and "Ho pagato".
  perform pg_advisory_xact_lock(hashtextextended('richieste:' || new.id::text, 0));
  perform 1 from public.purchase_requests where utente_id = new.id order by id for no key update;
  for v_quadro in
    select distinct o.quadro
    from public.offerte o join public.purchase_requests r on r.id = o.richiesta_id
    where r.utente_id = new.id and o.stato in ('inviata', 'accettata', 'controproposta')
    order by 1
  loop
    perform pg_advisory_xact_lock(hashtextextended('offerte:' || v_quadro, 0));
  end loop;

  update public.offerte o set stato = 'scaduta'
  from public.purchase_requests r
  where r.id = o.richiesta_id and r.utente_id = new.id
    and (o.stato = 'inviata' or (o.stato in ('accettata', 'controproposta') and o.pagamento_il is null));

  -- Nor does the person get emails about paintings that come back.
  delete from public.avvisi_quadro where email = (select lower(u.email) from auth.users u where u.id = new.id);
  return null;
end $$;
revoke all on function public.libera_quadri_account() from public, anon, authenticated, service_role;

create trigger profili_libera_quadri after update of chiuso_il on public.profili
  for each row when (old.chiuso_il is null and new.chiuso_il is not null)
  execute function public.libera_quadri_account();

-- ---- Deleting: the address of a painting still to be delivered stays ----
-- 30 days after closing, the account's rows go with it (`on delete cascade`). The
-- address of something paid, or marked as paid, and not delivered yet is still
-- needed: it only loses the link to the account, and `pulisci_indirizzi` deletes it
-- by its usual rules, after a year at most.
alter table public.indirizzi alter column utente_id drop not null;

create function public.tieni_indirizzi_da_consegnare() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.indirizzi i set utente_id = null
  where i.utente_id = old.id and (
    exists (
      select 1 from public.offerte o left join public.spedizioni s on s.offerta_id = o.id
      where o.richiesta_id = i.richiesta_id and coalesce(s.stato, '') <> 'consegnata'
        and (o.stato = 'pagata' or (o.stato in ('accettata', 'controproposta') and o.pagamento_il is not null and o.pagabile_fino > now())))
    or exists (
      select 1 from public.commission_requests c left join public.spedizioni s on s.commissione_id = c.id
      where c.id = i.commissione_id and coalesce(s.stato, '') <> 'consegnata'
        and (c.stato = 'pagata' or (c.stato in ('accettata', 'controproposta') and c.pagamento_il is not null))));
  return old;
end $$;
revoke all on function public.tieni_indirizzi_da_consegnare() from public, anon, authenticated, service_role;

create trigger profili_tieni_indirizzi before delete on public.profili
  for each row execute function public.tieni_indirizzi_da_consegnare();
