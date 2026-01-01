-- 0.7-T13 (D296, ADR-015): every 15 minutes the database asks the site to send the
-- emails that depend on time (POST /api/avvisi). The request carries nothing and
-- needs no secret: the site sends only what is due, once. Run by
-- supabase-migrate.yml after the migrations, with the site's address in `sito`.
-- Safe to run again: a job with the same name is replaced.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('avvisi-quadri', '*/15 * * * *', format(
  'select net.http_post(url := %L, body := ''{}''::jsonb, timeout_milliseconds := 20000)', :'sito' || '/api/avvisi'
)) is not null as pianificato;
-- 0.8-T1 (D235): a signed-out visitor's ♡ is kept 24 hours, also when nobody presses another one.
select cron.schedule('cuori-ospiti-pulizia', '23 * * * *',
  $$delete from public.cuori_ospiti where creato_il <= now() - interval '24 hours'$$) is not null as pianificata_cuori;
-- 0.8-T1 (D343): a delivery address is kept only as long as it is needed.
select cron.schedule('indirizzi-pulizia', '53 3 * * *', $$select public.pulisci_indirizzi()$$) is not null as pianificati_indirizzi;
-- 0.9.2-T3 (D445): an offer nobody confirmed from its email is kept seven days.
select cron.schedule('offerte-sospese-pulizia', '47 3 * * *', $$select public.pulisci_sospese()$$) is not null as pianificate_sospese;
-- 0.9-T0 (D244): the hash of a buyer's address, kept with a discount for 90 days.
select cron.schedule('connessioni-pulizia', '7 4 * * *', $$select public.pulisci_connessioni()$$) is not null as pianificate_connessioni;
-- pg_cron keeps every run forever: a week is enough.
select cron.schedule('avvisi-quadri-pulizia', '41 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$) is not null as pianificata;
-- 0.9-T6 (D369, ADR-020): messages and requests are kept a year, sales ten. The first
-- time, it stops here if something is already past its time. With `cancella` false it
-- only counts.
\set cancella true
select public.pulisci_richieste(true) as oltre_il_tempo;
-- 0.9.1-T12 (D414): the chat of a sale is kept a year from its last line; the sale stays.
select public.pulisci_chat(true) as chat_oltre_il_tempo;
\if :cancella
do $$
begin
  if not exists (select 1 from cron.job where jobname = 'richieste-pulizia')
    and public.pulisci_richieste(true) <> '{"messaggi": 0, "acquisti": 0, "commissioni": 0, "foto": 0}'::jsonb then
    raise exception 'pulisci_richieste would delete something at its first run: look at it first (ADR-020)';
  end if;
end $$;
select cron.schedule('richieste-pulizia', '27 4 * * *', $$select public.pulisci_richieste(false)$$) is not null as pianificate_richieste;
select cron.schedule('chat-pulizia', '37 4 * * *', $$select public.pulisci_chat(false)$$) is not null as pianificata_chat;
\endif
