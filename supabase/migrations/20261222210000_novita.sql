-- 0.8-T6 (D311, D312, D327–D331, ADR-017): the newsletter and the news about the
-- paintings someone put a ♡ on. Same access model as every table (ADR-002): nothing
-- for the browser, and the Worker reaches all of it only through the functions.

-- ---- Who asked for what ----
-- One row for each kind of news and email. Nothing is sent unless it is `attiva`:
--   attesa   asked on the site; the email has not been confirmed yet
--   attiva   confirmed from the email, or switched on in a profile whose email is confirmed
--   fermata  stopped; kept 30 days so that asking again cannot fill an inbox, then deleted
-- `gettone` is the secret of the links in the emails: it confirms and stops, nothing else.
create table public.iscrizioni (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('lettera', 'cuori')),
  email text not null check (
    char_length(email) <= 254
    and email = lower(email)
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  utente_id uuid references public.profili (id) on delete cascade,
  stato text not null check (stato in ('attesa', 'attiva', 'fermata')),
  origine text not null check (origine in ('sito', 'profilo')),
  gettone uuid not null unique default gen_random_uuid(),
  -- The moment of consent, and when the email was known to be theirs.
  consenso_il timestamptz not null default now(),
  attivata_il timestamptz,
  aggiornata_il timestamptz not null default now(),
  -- Confirmation emails asked for since the last time the owner of the inbox answered one.
  conferme int not null default 0,
  ultima_conferma_il timestamptz,
  unique (tipo, email),
  constraint iscrizioni_attiva_da check (stato <> 'attiva' or attivata_il is not null),
  constraint iscrizioni_cuori_con_account check (tipo <> 'cuori' or utente_id is not null)
);
create index iscrizioni_utente_id_idx on public.iscrizioni (utente_id);

-- ---- Marina's letters ----
-- The id is made in her browser, so a double tap is one letter. Once `inviata_il`
-- is set nothing changes it any more.
create table public.lettere (
  id uuid primary key,
  creata_il timestamptz not null default now(),
  aggiornata_il timestamptz not null default now(),
  autore_id uuid references public.profili (id) on delete set null,
  oggetto text not null default '' check (char_length(oggetto) <= 150 and oggetto !~ '[\r\n]'),
  testo text not null default '' check (char_length(testo) <= 10000),
  inviata_il timestamptz,
  destinatari int not null default 0,
  consegnate int not null default 0,
  perse int not null default 0,
  constraint lettere_inviata_scritta check (inviata_il is null or (btrim(oggetto) <> '' and btrim(testo) <> ''))
);

-- ---- What is waiting to leave ----
-- A row is deleted as soon as its email left. A group of rows sent together is a
-- `lotto`: sent again after a doubt it is the same group with the same id, which
-- is Resend's idempotency key, so nobody gets an email twice.
create table public.novita_invii (
  id uuid primary key default gen_random_uuid(),
  iscrizione_id uuid not null references public.iscrizioni (id) on delete cascade,
  tipo text not null check (tipo in ('conferma', 'cuori', 'lettera')),
  lettera_id uuid references public.lettere (id) on delete cascade,
  -- [{ "quadro", "cambio": vendita | libero | prezzo, "titolo", "prezzo", "da" }]
  cambi jsonb,
  pronto_il timestamptz not null default now(),
  lotto uuid,
  preso_il timestamptz,
  tentativi int not null default 0,
  da_solo boolean not null default false,
  constraint novita_invii_contenuto check ((tipo = 'lettera') = (lettera_id is not null) and (tipo = 'cuori') = (cambi is not null))
);
create unique index novita_invii_lettera_key on public.novita_invii (lettera_id, iscrizione_id) where tipo = 'lettera';
create index novita_invii_iscrizione_id_idx on public.novita_invii (iscrizione_id);
create index novita_invii_lotto_idx on public.novita_invii (lotto);

-- How many news emails left, without saying to whom: what keeps room for the emails
-- about requests. `usate_*`: all the emails of the account, as Resend counted them then.
create table public.novita_lotti (
  id uuid primary key,
  preso_il timestamptz not null default now(),
  quante int not null,
  altre int not null default 0,
  prova boolean not null default false,
  usate_giorno int,
  usate_mese int
);

-- ---- The paintings as last seen ----
-- `versione`: when the site that described them was built, so an older copy of the
-- site still answering during a publication never takes them back.
create table public.quadri_noti (
  quadro text primary key check (char_length(quadro) between 1 and 200),
  titolo text not null,
  vendita boolean not null,
  libero boolean not null,
  prezzo numeric(10, 2),
  versione timestamptz not null
);

-- ---- Signing up ----

-- From the form. It answers the same for every email; `limite` depends on the whole
-- site, never on the email. At most two confirmation emails, a day apart, until the
-- owner of the inbox answers.
create function public.iscrivi(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(p_email));
  v public.iscrizioni;
begin
  perform pg_advisory_xact_lock(hashtextextended('iscrivi', 0));
  if (select count(*) from public.iscrizioni where ultima_conferma_il > now() - interval '24 hours') >= 40 then
    raise exception 'limite';
  end if;
  insert into public.iscrizioni (tipo, email, stato, origine) values ('lettera', v_email, 'attesa', 'sito')
  on conflict (tipo, email) do nothing;
  select * into v from public.iscrizioni where tipo = 'lettera' and email = v_email for update;
  if v.stato = 'attiva' then return; end if;
  if v.conferme >= 2 or v.ultima_conferma_il > now() - interval '24 hours' then return; end if;
  update public.iscrizioni
  set stato = 'attesa', origine = 'sito', consenso_il = now(), aggiornata_il = now(), conferme = v.conferme + 1, ultima_conferma_il = now()
  where id = v.id;
  delete from public.novita_invii where iscrizione_id = v.id and lotto is null;
  insert into public.novita_invii (iscrizione_id, tipo) values (v.id, 'conferma');
end $$;

-- The button behind the email's link. False when there is nothing to confirm any more.
create function public.conferma_iscrizione(p_gettone uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.iscrizioni
  set stato = 'attiva', attivata_il = now(), aggiornata_il = now(), conferme = 0, ultima_conferma_il = null
  where gettone = p_gettone and stato = 'attesa';
  return exists (select 1 from public.iscrizioni where gettone = p_gettone and stato = 'attiva');
end $$;

-- Stops one kind of news. Who says no to a confirmation gets no other one for 30 days.
create function public.ferma_iscrizione(p_gettone uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.novita_invii where iscrizione_id = (select id from public.iscrizioni where gettone = p_gettone);
  update public.iscrizioni
  set stato = 'fermata', aggiornata_il = now(), conferme = case when stato = 'attesa' then 2 else conferme end
  where gettone = p_gettone and stato <> 'fermata';
end $$;

-- ---- The choices in the profile ----

create function public.leggi_novita(p_utente uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return (
    select jsonb_build_object('lettera', coalesce(bool_or(i.tipo = 'lettera'), false), 'cuori', coalesce(bool_or(i.tipo = 'cuori'), false))
    from public.iscrizioni i join auth.users u on lower(u.email) = i.email
    where u.id = p_utente and i.stato = 'attiva');
end $$;

-- Null leaves a choice as it is. The email is the account's own, confirmed when it
-- was made. Errors: non_trovata (no open profile), email (not confirmed).
create function public.scegli_novita(p_utente uuid, p_lettera boolean, p_cuori boolean) returns jsonb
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
        set utente_id = p_utente, stato = 'attiva', origine = 'profilo', consenso_il = now(), attivata_il = now(), aggiornata_il = now(), conferme = 0, ultima_conferma_il = null
        where i.stato <> 'attiva' or i.utente_id is distinct from p_utente;
      -- A confirmation still waiting has nothing left to confirm.
      delete from public.novita_invii n using public.iscrizioni i
      where n.iscrizione_id = i.id and n.tipo = 'conferma' and n.lotto is null and i.tipo = v.tipo and i.email = v_email;
    else
      perform public.ferma_iscrizione(gettone) from public.iscrizioni where tipo = v.tipo and email = v_email and stato <> 'fermata';
    end if;
  end loop;
  return public.leggi_novita(p_utente);
end $$;

-- Closing the account ends its news, also what the same email asked for on the site.
-- Reopening it does not bring them back. A deleted account takes its rows with it.
create function public.chiudi_novita() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.iscrizioni where utente_id = new.id or email = (select lower(email) from auth.users where id = new.id);
  return null;
end $$;
create trigger profili_chiudi_novita after update of chiuso_il on public.profili
  for each row when (old.chiuso_il is null and new.chiuso_il is not null)
  execute function public.chiudi_novita();

-- ---- The letters ----

-- Keeps a draft. Error `stato`: it already left.
create function public.salva_lettera(p_id uuid, p_autore uuid, p_oggetto text, p_testo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.lettere as l (id, autore_id, oggetto, testo) values (p_id, p_autore, p_oggetto, p_testo)
  on conflict (id) do update set autore_id = p_autore, oggetto = p_oggetto, testo = p_testo, aggiornata_il = now()
    where l.inviata_il is null;
  if not found then raise exception 'stato'; end if;
exception
  when check_violation or not_null_violation then raise exception 'testo';
end $$;

create function public.elimina_lettera(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.lettere where id = p_id and inviata_il is null;
  if not found and exists (select 1 from public.lettere where id = p_id) then raise exception 'stato'; end if;
end $$;

-- Sends the letter to everyone confirmed at this moment. The same id twice is one
-- letter ("gia"). Errors: testo, doppia (the same words already left), nessuno.
create function public.invia_lettera(p_id uuid, p_autore uuid, p_oggetto text, p_testo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_destinatari int;
begin
  perform pg_advisory_xact_lock(hashtextextended('invia_lettera', 0));
  select destinatari into v_destinatari from public.lettere where id = p_id and inviata_il is not null;
  if found then return jsonb_build_object('gia', true, 'destinatari', v_destinatari); end if;
  if btrim(p_oggetto) = '' or btrim(p_testo) = '' then raise exception 'testo'; end if;
  if exists (select 1 from public.lettere where inviata_il is not null and btrim(oggetto) = btrim(p_oggetto) and btrim(testo) = btrim(p_testo)) then
    raise exception 'doppia';
  end if;
  perform public.salva_lettera(p_id, p_autore, p_oggetto, p_testo);
  insert into public.novita_invii (iscrizione_id, tipo, lettera_id)
  select id, 'lettera', p_id from public.iscrizioni where tipo = 'lettera' and stato = 'attiva';
  get diagnostics v_destinatari = row_count;
  if v_destinatari = 0 then raise exception 'nessuno'; end if;
  update public.lettere set inviata_il = now(), destinatari = v_destinatari where id = p_id;
  return jsonb_build_object('gia', false, 'destinatari', v_destinatari);
end $$;

-- What her page shows: how many people, never who.
create function public.riepilogo_novita() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'iscritti', (select count(*) from public.iscrizioni where tipo = 'lettera' and stato = 'attiva'),
    'cuori', (select count(*) from public.iscrizioni where tipo = 'cuori' and stato = 'attiva'),
    'lettere', coalesce((
      select jsonb_agg(to_jsonb(l) order by l.inviata_il desc nulls first, l.aggiornata_il desc) from (
        select id, oggetto, testo, aggiornata_il, inviata_il, destinatari, consegnate, perse,
          (select count(*) from public.novita_invii n where n.lettera_id = t.id) as in_coda
        from public.lettere t
        order by inviata_il desc nulls first, aggiornata_il desc limit 100) l), '[]'));
$$;

-- ---- The news about the ♡ paintings (D312) ----

-- Held by an offer: reserved now, or paid.
create function public.quadro_tenuto(p_quadro text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.offerte
    where quadro = p_quadro and (stato = 'pagata' or (stato in ('accettata', 'controproposta') and riservata_fino > now())));
$$;

-- Compares the published paintings with what was known and queues the news, whichever
-- way a painting changed. `p_quadri`: { "<slug>": { "titolo", "vendita", "prezzo" } }.
-- The first run, and a painting seen for the first time, only take note.
-- Half an hour passes before an email leaves: changes made one after the other come
-- together, and one put right meanwhile is not announced.
create function public.confronta_quadri(p_quadri jsonb, p_versione timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  p record;
  v_cambio text;
  v_vecchio jsonb;
  v_nuovo jsonb;
begin
  if p_versione is null or p_quadri is null or p_quadri = '{}' then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('confronta_quadri', 0));
  if exists (select 1 from public.quadri_noti where versione > p_versione) then return; end if;

  for r in
    select c.key as quadro, c.value ->> 'titolo' as titolo, x.vendita, x.vendita and not public.quadro_tenuto(c.key) as libero,
      (c.value ->> 'prezzo')::numeric as prezzo, n.quadro is not null as noto, n.vendita as era_vendita, n.libero as era_libero, n.prezzo as era_prezzo
    from jsonb_each(p_quadri) c
      cross join lateral (select coalesce((c.value ->> 'vendita')::boolean, false) as vendita) x
      left join public.quadri_noti n on n.quadro = c.key
    order by c.key
  loop
    v_cambio := case
      when not r.noto or not r.libero then null
      when not r.era_vendita then 'vendita'
      when not r.era_libero then 'libero'
      when r.prezzo < r.era_prezzo then 'prezzo'
    end;
    if v_cambio is not null then
      v_nuovo := jsonb_build_object('quadro', r.quadro, 'cambio', v_cambio, 'da', r.era_prezzo);
      for p in
        select i.id, n.id as invio, n.cambi
        from public.iscrizioni i
          join public.profili f on f.id = i.utente_id and f.chiuso_il is null
          join public.preferenze g on g.id = f.id and g.piace ? r.quadro
          left join public.novita_invii n on n.iscrizione_id = i.id and n.tipo = 'cuori' and n.lotto is null
        where i.tipo = 'cuori' and i.stato = 'attiva'
          -- Told by another email of the same moment (ADR-015), or just told no.
          and (v_cambio <> 'libero' or not exists (
            select 1 from public.offerte o join public.purchase_requests q on q.id = o.richiesta_id
            where o.quadro = r.quadro and lower(q.email) = i.email
              and (o.riservata_fino > now() - interval '2 days' or (o.stato = 'rifiutata' and o.risposta_il > now() - interval '2 days'))))
          and not exists (select 1 from public.avvisi_quadro a where a.tipo = 'ritorno' and a.quadro = r.quadro and a.email = i.email)
      loop
        if p.invio is null then
          insert into public.novita_invii (iscrizione_id, tipo, cambi, pronto_il)
          values (p.id, 'cuori', jsonb_build_array(v_nuovo), now() + interval '30 minutes');
        else
          -- One painting is one line: a lower price adds nothing to a line already there.
          select e into v_vecchio from jsonb_array_elements(p.cambi) e where e ->> 'quadro' = r.quadro;
          if v_vecchio is null or v_cambio <> 'prezzo' then
            update public.novita_invii
            set cambi = coalesce((select jsonb_agg(e) from jsonb_array_elements(p.cambi) e where e ->> 'quadro' <> r.quadro), '[]') || jsonb_build_array(v_nuovo)
            where id = p.invio;
          end if;
        end if;
      end loop;
    end if;
  end loop;

  insert into public.quadri_noti as n (quadro, titolo, vendita, libero, prezzo, versione)
  select c.key, c.value ->> 'titolo', x.vendita, x.vendita and not public.quadro_tenuto(c.key), (c.value ->> 'prezzo')::numeric, p_versione
  from jsonb_each(p_quadri) c
    cross join lateral (select coalesce((c.value ->> 'vendita')::boolean, false) as vendita) x
  on conflict (quadro) do update
    set titolo = excluded.titolo, vendita = excluded.vendita, libero = excluded.libero, prezzo = excluded.prezzo, versione = excluded.versione;
  -- Not published any more: it can be news again when it comes back.
  update public.quadri_noti set vendita = false, libero = false, versione = p_versione where not p_quadri ? quadro;
end $$;

-- ---- Sending ----

-- The next emails to send, at most ten, given to one caller only; no row when there is
-- nothing to send or no room today. Room: the free plan has 100 emails a day and 3000 a
-- month for everything, sign-in included. News takes at most 50 and 1500 of them, and
-- stops earlier when the whole account has already used 75 or 2500. Letters and ♡ news
-- leave 10 of the 50 to the confirmations, so nobody waits days for one.
create function public.prendi_novita()
returns table (lotto uuid, id uuid, tipo text, email text, gettone uuid, oggetto text, testo text, cambi jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  v_giorno timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  v_mese timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  v_lotto uuid;
  v_posto int;
  v_altre int;
  v_ids uuid[];
begin
  perform pg_advisory_xact_lock(hashtextextended('prendi_novita', 0));
  delete from public.iscrizioni i where i.stato <> 'attiva' and i.aggiornata_il < now() - interval '30 days';
  delete from public.novita_lotti l where l.preso_il < now() - interval '40 days';

  -- Given up: six attempts, or older than Resend remembers a group (24 hours).
  with persi as (
    delete from public.novita_invii n using public.novita_lotti l
    where l.id = n.lotto and n.preso_il < now() - interval '10 minutes' and (n.tentativi >= 6 or l.preso_il < now() - interval '20 hours')
    returning n.lettera_id
  )
  update public.lettere t set perse = t.perse + c.n
  from (select lettera_id, count(*)::int as n from persi group by lettera_id) c where c.lettera_id = t.id;

  -- A group that may not have left, again and unchanged; each wait is twice the one before.
  select n.lotto into v_lotto from public.novita_invii n
  where n.lotto is not null and n.preso_il < now() - interval '10 minutes' * power(2, n.tentativi - 1)
  order by n.preso_il limit 1;

  if v_lotto is null then
    -- News no longer true is not sent; the price is the one of now.
    update public.novita_invii n set cambi = coalesce((
      select jsonb_agg(e || jsonb_build_object('titolo', q.titolo, 'prezzo', q.prezzo) order by q.titolo)
      from jsonb_array_elements(n.cambi) e join public.quadri_noti q on q.quadro = e ->> 'quadro'
      where q.libero and not public.quadro_tenuto(q.quadro)
        and (e ->> 'cambio' <> 'prezzo' or q.prezzo < (e ->> 'da')::numeric)
        and exists (select 1 from public.iscrizioni i join public.preferenze g on g.id = i.utente_id where i.id = n.iscrizione_id and g.piace ? q.quadro)), '[]')
    where n.tipo = 'cuori' and n.lotto is null and n.pronto_il <= now();
    delete from public.novita_invii n where n.cambi = '[]';

    select least(10, 50 - coalesce(sum(l.quante) filter (where l.preso_il >= v_giorno), 0), 1500 - coalesce(sum(l.quante), 0)),
      40 - coalesce(sum(l.altre) filter (where l.preso_il >= v_giorno), 0)
    into v_posto, v_altre from public.novita_lotti l where l.preso_il >= v_mese;
    v_posto := least(v_posto,
      75 - (select l.usate_giorno from public.novita_lotti l where l.preso_il >= v_giorno and l.usate_giorno is not null order by l.preso_il desc limit 1),
      2500 - (select l.usate_mese from public.novita_lotti l where l.preso_il >= v_mese and l.usate_mese is not null order by l.preso_il desc limit 1));
    if v_posto <= 0 then return; end if;

    -- One that was refused inside a group leaves alone, so it cannot stop the others.
    select array[n.id] into v_ids from public.novita_invii n
    where n.lotto is null and n.pronto_il <= now() and n.da_solo and (n.tipo = 'conferma' or v_altre > 0) order by n.pronto_il limit 1;
    if v_ids is null then
      select array_agg(s.id) into v_ids from (
        select c.id from (
          select n.id, n.tipo, n.pronto_il, row_number() over (partition by n.tipo = 'conferma' order by n.tipo, n.pronto_il, n.id) as posto
          from public.novita_invii n where n.lotto is null and n.pronto_il <= now()) c
        where c.tipo = 'conferma' or c.posto <= v_altre
        order by c.tipo = 'conferma' desc, c.tipo, c.pronto_il, c.id limit v_posto) s;
    end if;
    if v_ids is null then return; end if;
    v_lotto := gen_random_uuid();
    update public.novita_invii n set lotto = v_lotto where n.id = any (v_ids);
    insert into public.novita_lotti (id, quante, altre)
    select v_lotto, count(*), count(*) filter (where n.tipo <> 'conferma') from public.novita_invii n where n.lotto = v_lotto;
  end if;

  return query
  update public.novita_invii n set preso_il = now(), tentativi = n.tentativi + 1
  from public.iscrizioni i
  where n.lotto = v_lotto and i.id = n.iscrizione_id
  returning n.lotto, n.id, n.tipo, i.email, i.gettone,
    (select t.oggetto from public.lettere t where t.id = n.lettera_id), (select t.testo from public.lettere t where t.id = n.lettera_id), n.cambi;
end $$;

-- What happened to a group:
--   inviato    it left
--   rimanda    refused for now (the day's limit, the key): again in an hour, not an attempt
--   rifiutato  Resend refuses what is in it: each one alone, and one alone is given up
create function public.segna_novita(p_lotto uuid, p_esito text, p_usate_giorno int default null, p_usate_mese int default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_perso boolean := p_esito = 'rifiutato' and (select count(*) from public.novita_invii where lotto = p_lotto) = 1;
begin
  if p_esito = 'inviato' or v_perso then
    with tolti as (delete from public.novita_invii where lotto = p_lotto returning lettera_id)
    update public.lettere t
    set consegnate = t.consegnate + case when v_perso then 0 else c.n end, perse = t.perse + case when v_perso then c.n else 0 end
    from (select lettera_id, count(*)::int as n from tolti group by lettera_id) c where c.lettera_id = t.id;
    update public.novita_lotti set usate_giorno = coalesce(p_usate_giorno, usate_giorno), usate_mese = coalesce(p_usate_mese, usate_mese) where id = p_lotto;
  elsif p_esito in ('rimanda', 'rifiutato') then
    update public.novita_invii
    set lotto = null, preso_il = null, tentativi = 0, da_solo = da_solo or p_esito = 'rifiutato',
      pronto_il = case when p_esito = 'rimanda' then now() + interval '1 hour' else pronto_il end
    where lotto = p_lotto;
    -- Nothing left: it takes no room.
    delete from public.novita_lotti where id = p_lotto;
  else
    raise exception 'esito';
  end if;
end $$;

-- A trial sent to Marina herself counts too. Error `limite`: ten a day, or no room.
create function public.conta_prova(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_giorno timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
begin
  perform pg_advisory_xact_lock(hashtextextended('prendi_novita', 0));
  if exists (select 1 from public.novita_lotti where id = p_id) then return; end if;
  if (select count(*) filter (where prova) >= 10 or coalesce(sum(quante), 0) >= 50 from public.novita_lotti where preso_il >= v_giorno) then
    raise exception 'limite';
  end if;
  insert into public.novita_lotti (id, quante, prova) values (p_id, 1, true);
end $$;

-- ---- Access ----

alter table public.iscrizioni enable row level security;
alter table public.iscrizioni force row level security;
alter table public.lettere enable row level security;
alter table public.lettere force row level security;
alter table public.novita_invii enable row level security;
alter table public.novita_invii force row level security;
alter table public.novita_lotti enable row level security;
alter table public.novita_lotti force row level security;
alter table public.quadri_noti enable row level security;
alter table public.quadri_noti force row level security;

revoke all on public.iscrizioni, public.lettere, public.novita_invii, public.novita_lotti, public.quadri_noti from anon, authenticated, service_role;

revoke all on function public.iscrivi(text) from public, anon, authenticated, service_role;
revoke all on function public.conferma_iscrizione(uuid) from public, anon, authenticated, service_role;
revoke all on function public.ferma_iscrizione(uuid) from public, anon, authenticated, service_role;
revoke all on function public.leggi_novita(uuid) from public, anon, authenticated, service_role;
revoke all on function public.scegli_novita(uuid, boolean, boolean) from public, anon, authenticated, service_role;
revoke all on function public.chiudi_novita() from public, anon, authenticated, service_role;
revoke all on function public.salva_lettera(uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.elimina_lettera(uuid) from public, anon, authenticated, service_role;
revoke all on function public.invia_lettera(uuid, uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.riepilogo_novita() from public, anon, authenticated, service_role;
revoke all on function public.quadro_tenuto(text) from public, anon, authenticated, service_role;
revoke all on function public.confronta_quadri(jsonb, timestamptz) from public, anon, authenticated, service_role;
revoke all on function public.prendi_novita() from public, anon, authenticated, service_role;
revoke all on function public.segna_novita(uuid, text, int, int) from public, anon, authenticated, service_role;
revoke all on function public.conta_prova(uuid) from public, anon, authenticated, service_role;
grant execute on function public.iscrivi(text) to service_role;
grant execute on function public.conferma_iscrizione(uuid) to service_role;
grant execute on function public.ferma_iscrizione(uuid) to service_role;
grant execute on function public.leggi_novita(uuid) to service_role;
grant execute on function public.scegli_novita(uuid, boolean, boolean) to service_role;
grant execute on function public.salva_lettera(uuid, uuid, text, text) to service_role;
grant execute on function public.elimina_lettera(uuid) to service_role;
grant execute on function public.invia_lettera(uuid, uuid, text, text) to service_role;
grant execute on function public.riepilogo_novita() to service_role;
grant execute on function public.confronta_quadri(jsonb, timestamptz) to service_role;
grant execute on function public.prendi_novita() to service_role;
grant execute on function public.segna_novita(uuid, text, int, int) to service_role;
grant execute on function public.conta_prova(uuid) to service_role;
