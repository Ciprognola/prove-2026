-- 0.7-T14: leaves on the dev project a marked test request, accepted, whose 72 hours
-- ended a minute ago, so the database's timer and the site send the real email
-- (D296) to Resend's test address. Run by hand from the dev job of
-- supabase-migrate.yml, never on prod; `elimina-prove-dev.sql` deletes it at the next run.
--   quadro   the slug of a painting for sale that nobody holds
begin;
create temp table prova on commit drop as
select (public.invia_richiesta(gen_random_uuid(), 'TEST 72 ore', 'delivered@resend.dev',
  jsonb_build_array(jsonb_build_object('slug', :'quadro', 'numero', 1, 'titolo', :'quadro', 'prezzo_eur', 100)),
  'TEST, da ignorare') ->> 'richiesta')::uuid as richiesta;
select 'Test request accepted' from prova, lateral public.rispondi_richiesta(gen_random_uuid(), prova.richiesta, null,
  (select jsonb_agg(jsonb_build_object('offerta', o.id, 'risposta', 'accettata')) from public.offerte o where o.richiesta_id = prova.richiesta), 'TEST') r;
update public.offerte set riservata_fino = now() - interval '1 minute' where richiesta_id = (select richiesta from prova);
select format('Its 72 hours are over since %s; the timer runs every 15 minutes', to_char(riservata_fino, 'HH24:MI:SS'))
from public.offerte where richiesta_id = (select richiesta from prova);
commit;
