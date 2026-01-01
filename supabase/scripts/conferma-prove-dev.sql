-- 0.8-T9: confirms the test accounts of the dev project registered in the last two
-- hours, so a joint test can sign in as a buyer without an inbox. Only Resend's test
-- addresses (`@resend.dev`, which nobody can own) named "TEST …", and never a role:
-- they stay `utente`. Run by hand from the dev job of supabase-migrate.yml, never on
-- prod; `elimina-prove-dev.sql` deletes them at the next run. Prints the count.
with confermati as (
  update auth.users set email_confirmed_at = now(), confirmation_token = ''
  where email ilike '%@resend.dev' and raw_user_meta_data ->> 'nome' like 'TEST %'
    and email_confirmed_at is null and created_at > now() - interval '2 hours'
  returning 1
)
select format('Test accounts confirmed: %s', count(*)) from confermati;
