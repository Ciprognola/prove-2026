-- 0.9-T4 (D354, D361, ADR-017, ADR-018): who signs up for the newsletter for the first
-- time gets one email with the code of the 5% and the link to stop. Everyone else gets
-- none, and the sign-up answers the same in both cases.

-- The code told to someone who has no account yet: the account made later with the same
-- email takes it as its own, so the email always names the right one.
alter table public.iscrizioni add column codice text unique check (codice ~ '^MARINA-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$');

-- The first email is the queue's 'conferma'. Its `cambi`: { "codice", "con_account" }.
alter table public.novita_invii drop constraint novita_invii_contenuto;
alter table public.novita_invii add constraint novita_invii_contenuto
  check ((tipo = 'lettera') = (lettera_id is not null) and (tipo in ('cuori', 'conferma')) = (cambi is not null));
comment on column public.novita_invii.tipo is 'conferma: the first email, with the code of the 5% (0.9-T4); cuori; lettera';

-- Queues the first email of a sign-up just made, unless this email already had its 5%.
create function public.prepara_prima_email(p_iscrizione uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_utente uuid;
  v_aperto boolean;
  v_codice text;
  v_sbloccato timestamptz;
begin
  select email into v_email from public.iscrizioni where id = p_iscrizione;
  select p.id, p.chiuso_il is null and a.email_confirmed_at is not null into v_utente, v_aperto
  from auth.users a join public.profili p on p.id = a.id where lower(a.email) = v_email;
  if exists (
    select 1 from public.sconti_offerta x join public.offerte o on o.id = x.offerta_id
    where (x.email = v_email or x.utente_id = v_utente) and 'newsletter' = any (x.tipi) and public.sconto_tenuto(o.stato, o.pagabile_fino)
  ) then return; end if;
  if v_utente is not null then
    select codice, sbloccato_il into v_codice, v_sbloccato from public.sconti where utente_id = v_utente and tipo = 'newsletter';
    if v_sbloccato is not null then return; end if;
  else
    v_codice := public.codice_sconto();
    update public.iscrizioni set codice = v_codice where id = p_iscrizione;
  end if;
  insert into public.novita_invii (iscrizione_id, tipo, cambi)
  values (p_iscrizione, 'conferma', jsonb_build_object('codice', v_codice, 'con_account', coalesce(v_aperto, false)));
end $$;

-- As in 20261223100000, with the newsletter's code already told by email, if there is one.
create or replace function public.crea_sconti() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_detto text;
begin
  if exists (select 1 from public.iscrizioni where codice is not null) then
    select i.codice into v_detto from public.iscrizioni i join auth.users a on lower(a.email) = i.email
    where a.id = new.id and i.tipo = 'lettera' and not exists (select 1 from public.sconti s where s.codice = i.codice);
  end if;
  insert into public.sconti (utente_id, tipo, codice)
  select new.id, t, coalesce(case when t = 'newsletter' then v_detto end, public.codice_sconto())
  from unnest(array['quadri', 'newsletter', 'diario']) t;
  return null;
end $$;

-- As in 20261222230000, with the first email. `xmax = 0`: the row is new. One that
-- stopped and comes back is not a first time.
create or replace function public.iscrivi(p_email text) returns void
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
  if v_nuova then perform public.prepara_prima_email(v_id); end if;
end $$;

create or replace function public.scegli_novita(p_utente uuid, p_lettera boolean, p_cuori boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  v_confermata timestamptz;
  v record;
  v_id uuid;
  v_nuova boolean;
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
        where i.stato <> 'attiva' or i.utente_id is distinct from p_utente
      returning i.id, i.xmax = 0 into v_id, v_nuova;
      if v_nuova and v.tipo = 'lettera' then perform public.prepara_prima_email(v_id); end if;
    else
      perform public.ferma_iscrizione(gettone) from public.iscrizioni where tipo = v.tipo and email = v_email and stato <> 'fermata';
    end if;
  end loop;
  return public.leggi_novita(p_utente);
end $$;

revoke all on function public.prepara_prima_email(uuid) from public, anon, authenticated, service_role;
