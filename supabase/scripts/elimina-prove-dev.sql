-- 0.7-T13: deletes the marked test data of the dev project: requests, commissions and messages
-- named "TEST …" and sent from Resend's test addresses (`@resend.dev`, which
-- nobody can own), with what hangs from them, and those addresses' guest profiles,
-- accounts and notices. Both marks are needed, so a real person's request never
-- matches. Run by the dev job of supabase-migrate.yml, never on prod. Prints the counts.
with richieste as (
  delete from public.purchase_requests where name like 'TEST %' and email ilike '%@resend.dev' returning 1
), commissioni as (
  delete from public.commission_requests where name like 'TEST %' and email ilike '%@resend.dev' returning foto_path, anteprima_path
), foto as (
  -- The Worker takes these files out of the Storage (D369).
  insert into public.foto_da_togliere (percorso)
  select f from commissioni cross join lateral (values (foto_path), (anteprima_path)) x (f) where f is not null
  on conflict do nothing
), sospese as (
  delete from public.offerte_sospese where email like '%@resend.dev' returning foto_path, anteprima_path
), foto_sospese as (
  insert into public.foto_da_togliere (percorso)
  select f from sospese cross join lateral (values (foto_path), (anteprima_path)) x (f) where f is not null
  on conflict do nothing
), messaggi as (
  delete from public.contact_messages where name like 'TEST %' and email ilike '%@resend.dev' returning 1
), avvisi as (
  delete from public.avvisi_quadro where tipo = 'ritorno' and email like '%@resend.dev' returning 1
), ospiti as (
  delete from public.profili_ospite where nome like 'TEST %' and email like '%@resend.dev' returning 1
), account as (
  delete from auth.users where email ilike '%@resend.dev' returning 1
)
select format('Test data deleted: %s requests, %s commissions, %s messages, %s notices, %s guest profiles, %s accounts',
  (select count(*) from richieste), (select count(*) from commissioni), (select count(*) from messaggi), (select count(*) from avvisi),
  (select count(*) from ospiti), (select count(*) from account));
