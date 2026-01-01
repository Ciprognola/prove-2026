-- 0.8-T6: deletes the test news of the dev project: sign-ups of Resend's test
-- addresses (`@resend.dev`, which nobody can own) and letters whose subject starts
-- with "TEST ". Run by the dev job of supabase-migrate.yml, never on prod. Prints the counts,
-- after what became of the news so far: counts and the test addresses only, nothing about a real person.
select format('News of the last 24 hours: %s emails left or leaving, %s waiting, %s paintings known; Resend counted %s today and %s this month',
  (select coalesce(sum(quante), 0) from public.novita_lotti where preso_il > now() - interval '24 hours'),
  (select count(*) from public.novita_invii), (select count(*) from public.quadri_noti),
  coalesce((select usate_giorno::text from public.novita_lotti where usate_giorno is not null order by preso_il desc limit 1), '?'),
  coalesce((select usate_mese::text from public.novita_lotti where usate_mese is not null order by preso_il desc limit 1), '?'));
select format('Test sign-up %s (%s): %s, %s waiting to leave', i.email, i.tipo, i.stato,
  (select count(*) from public.novita_invii n where n.iscrizione_id = i.id))
from public.iscrizioni i where i.email like '%@resend.dev' order by i.email, i.tipo;
select format('Test letter "%s": %s people, %s accepted by Resend, %s lost', oggetto, destinatari, consegnate, perse)
from public.lettere where oggetto like 'TEST %' order by creata_il;
with iscritti as (
  delete from public.iscrizioni where email like '%@resend.dev' returning 1
), lettere as (
  delete from public.lettere where oggetto like 'TEST %' returning 1
)
select format('Test news deleted: %s sign-ups, %s letters', (select count(*) from iscritti), (select count(*) from lettere));
