-- 0.9.1-T2 (D386, ADR-018): a discount is no longer told as a code, and the newsletter's
-- first email leads to an account, as every other way to a first 5%. Only an email
-- without an account gets it: the Worker makes the account and the email brings the link
-- to choose the password.

-- The name typed in the form, for the account and the greeting, waits in the queue.
comment on column public.novita_invii.tipo is 'conferma: the first email, with an account made for it (0.9.1-T2), `cambi` { "nome" }; cuori; lettera';

-- Queues the first email of a sign-up just made, unless this email has an account or
-- already had its 5%.
drop function public.prepara_prima_email(uuid);
create function public.prepara_prima_email(p_iscrizione uuid, p_nome text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
begin
  select email into v_email from public.iscrizioni where id = p_iscrizione;
  if exists (select 1 from auth.users where lower(email) = v_email) or exists (
    select 1 from public.sconti_offerta x join public.offerte o on o.id = x.offerta_id
    where x.email = v_email and 'newsletter' = any (x.tipi) and public.sconto_tenuto(o.stato, o.pagabile_fino)
  ) then return; end if;
  insert into public.novita_invii (iscrizione_id, tipo, cambi)
  values (p_iscrizione, 'conferma', jsonb_build_object('nome', left(btrim(p_nome), 100)));
end $$;

-- As in 20261223140000, with the name.
drop function public.iscrivi(text);
create function public.iscrivi(p_email text, p_nome text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_nuova boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('iscrivi', 0));
  if (select count(*) from public.iscrizioni where origine = 'sito' and consenso_il > now() - interval '24 hours') >= 100 then
    raise exception 'limite';
  end if;
  insert into public.iscrizioni as i (tipo, email, stato, origine, attivata_il)
  values ('lettera', lower(btrim(p_email)), 'attiva', 'sito', now())
  on conflict (tipo, email) do update
    set stato = 'attiva', origine = 'sito', consenso_il = now(), attivata_il = now(), aggiornata_il = now()
    where i.stato <> 'attiva'
  returning i.id, i.xmax = 0 into v_id, v_nuova;
  if v_nuova then perform public.prepara_prima_email(v_id, p_nome); end if;
end $$;

-- No email names a code any more, so an account's codes are again only its own.
create or replace function public.crea_sconti() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.sconti (utente_id, tipo, codice)
  select new.id, t, public.codice_sconto() from unnest(array['quadri', 'newsletter', 'diario']) t;
  return null;
end $$;
alter table public.iscrizioni drop column codice;

revoke all on function public.prepara_prima_email(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.iscrivi(text, text) from public, anon, authenticated, service_role;
grant execute on function public.iscrivi(text, text) to service_role;
