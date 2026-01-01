-- 0.8-T6 (D352, ADR-017): who writes an email in the newsletter's form is signed up at
-- once. No confirmation email, no button to press again.

-- Who had not confirmed yet was told that nothing would come without it: they are
-- forgotten. No confirmation email still waiting leaves.
delete from public.novita_invii where tipo = 'conferma';
delete from public.iscrizioni where stato = 'attesa';

drop function public.conferma_iscrizione(uuid);

-- From the form. It answers the same for every email; `limite` depends on the whole
-- site, never on the email: no confirmation stops a robot any more, so at most 100 a day.
-- One that had stopped comes back, with a new moment of consent.
create or replace function public.iscrivi(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('iscrivi', 0));
  if (select count(*) from public.iscrizioni where origine = 'sito' and consenso_il > now() - interval '24 hours') >= 100 then
    raise exception 'limite';
  end if;
  insert into public.iscrizioni as i (tipo, email, stato, origine, attivata_il)
  values ('lettera', lower(btrim(p_email)), 'attiva', 'sito', now())
  on conflict (tipo, email) do update
    set stato = 'attiva', origine = 'sito', consenso_il = now(), attivata_il = now(), aggiornata_il = now()
    where i.stato <> 'attiva';
end $$;

create or replace function public.ferma_iscrizione(p_gettone uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.novita_invii where iscrizione_id = (select id from public.iscrizioni where gettone = p_gettone);
  update public.iscrizioni set stato = 'fermata', aggiornata_il = now() where gettone = p_gettone and stato <> 'fermata';
end $$;

-- As before, without what only the confirmation needed.
create or replace function public.scegli_novita(p_utente uuid, p_lettera boolean, p_cuori boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_confermata timestamptz;
  v record;
begin
  perform 1 from public.profili where id = p_utente and chiuso_il is null for share;
  if not found then raise exception 'non_trovata'; end if;
  select lower(email), email_confirmed_at into v_email, v_confermata from auth.users where id = p_utente;
  if v_email is null or v_confermata is null then raise exception 'email'; end if;
  for v in select * from (values ('lettera', p_lettera), ('cuori', p_cuori)) x (tipo, si) where si is not null loop
    if v.si then
      insert into public.iscrizioni as i (tipo, email, utente_id, stato, origine, attivata_il)
      values (v.tipo, v_email, p_utente, 'attiva', 'profilo', now())
      on conflict (tipo, email) do update
        set utente_id = p_utente, stato = 'attiva', origine = 'profilo', consenso_il = now(), attivata_il = now(), aggiornata_il = now()
        where i.stato <> 'attiva' or i.utente_id is distinct from p_utente;
    else
      perform public.ferma_iscrizione(gettone) from public.iscrizioni where tipo = v.tipo and email = v_email and stato <> 'fermata';
    end if;
  end loop;
  return public.leggi_novita(p_utente);
end $$;

alter table public.iscrizioni drop column conferme, drop column ultima_conferma_il;
alter table public.iscrizioni add constraint iscrizioni_senza_attesa check (stato <> 'attesa');

-- `novita_invii.tipo` 'conferma' and its 10 emails a day kept apart in `prendi_novita`
-- stay, unused: they are the place for a first email to who signs up, if one is wanted.
comment on column public.novita_invii.tipo is 'conferma: not used since D352, kept for a first email; cuori; lettera';
