-- 0.7-T1: the shared base of the artist area (D247–D252, ADR-013, ADR-015).
-- Offers and their reservation, Marina's answers, guest profiles, and the queue
-- of the changes she publishes. Same access model as every table so far
-- (ADR-002, ADR-014): nothing for anon or authenticated; the Worker reads with
-- `service_role`, and changes an offer, a commission or an answer only through
-- the functions below, so no code path can break the states.
--
-- Offer states (`offerte.stato`; the rules are mirrored in src/lib/offerte.mjs):
--   inviata        waiting for Marina
--   accettata      accepted; reserved until `riservata_fino` (72 h), payable
--   controproposta counteroffer  until `pagabile_fino` (14 days) (D216)
--   rifiutata      declined, also after an accept or a counteroffer
--   superata       another offer for the painting was preferred ("you missed it")
--   scaduta        14 days passed without payment (written lazily, see below)
--   pagata         paid: set by hand until the 1.1 checkout (D168)
-- Time alone writes nothing: a reservation ends because `riservata_fino` is in
-- the past, with no job to run. `scaduta` is written only when a newer answer
-- takes the painting; until then readers derive it from `pagabile_fino`.

-- ---- Guest profiles (D219) ----

create table public.profili_ospite (
  id uuid primary key default gen_random_uuid(),
  creato_il timestamptz not null default now(),
  -- Lower case, so one person has one guest profile.
  email text not null unique check (
    char_length(email) <= 254
    and email = lower(email)
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  nome text not null check (char_length(nome) between 1 and 100),
  -- Kept at least 30 days from here, and while an offer is open.
  ultima_offerta_il timestamptz not null default now()
);

alter table public.purchase_requests
  add column ospite_id uuid references public.profili_ospite (id) on delete set null;
create index purchase_requests_ospite_id_idx on public.purchase_requests (ospite_id);

-- D251: until Marina opens a request, a new one from the same person updates it.
-- `id_browser_uniti`: the browser ids of the sends joined to it, so a retry of
-- one of them is still recognised (D211).
alter table public.purchase_requests
  add column aggiornata_il timestamptz,
  add column id_browser_uniti uuid[] not null default '{}';

-- ---- The paintings of a purchase request, each with its offer (D215, D247) ----
-- Marina sees and answers one request; the reservation belongs to the painting.

create table public.offerte (
  id uuid primary key default gen_random_uuid(),
  creato_il timestamptz not null default now(),
  richiesta_id uuid not null references public.purchase_requests (id) on delete cascade,
  quadro text not null check (char_length(quadro) between 1 and 200),
  titolo text not null check (char_length(titolo) between 1 and 300),
  -- The published price when the offer was sent; null when it had none.
  prezzo_eur numeric(10, 2) check (prezzo_eur >= 0),
  -- What the visitor offers; null only when there was no price and they named none.
  offerta_eur numeric(10, 2) check (offerta_eur > 0),
  -- A question about this painting alone (D252); open until `domanda_chiusa_il`.
  domanda text check (domanda is null or char_length(domanda) between 1 and 1000),
  domanda_chiusa_il timestamptz,
  stato text not null default 'inviata' check (
    stato in ('inviata', 'accettata', 'controproposta', 'rifiutata', 'superata', 'scaduta', 'pagata')
  ),
  -- The amount Marina accepted or proposed.
  importo_eur numeric(10, 2) check (importo_eur > 0),
  risposta_il timestamptz,
  riservata_fino timestamptz,
  pagabile_fino timestamptz,
  pagata_il timestamptz,
  unique (richiesta_id, quadro),
  constraint offerte_termini_check check (
    stato not in ('accettata', 'controproposta')
    or (importo_eur is not null and risposta_il is not null and riservata_fino is not null and pagabile_fino is not null)
  ),
  constraint offerte_pagata_check check ((stato = 'pagata') = (pagata_il is not null))
);

-- At most one offer holds a painting, and it is sold once, whatever the code does.
create unique index offerte_quadro_tenuto_key on public.offerte (quadro)
  where stato in ('accettata', 'controproposta', 'pagata');
create index offerte_quadro_idx on public.offerte (quadro);

-- ---- Commissions: the same answers, without a reservation (D117, D168, D216) ----

alter table public.commission_requests
  add column stato text not null default 'inviata'
    check (stato in ('inviata', 'accettata', 'controproposta', 'rifiutata', 'pagata')),
  add column importo_eur numeric(10, 2) check (importo_eur > 0),
  add column risposta_il timestamptz,
  add column pagata_il timestamptz,
  add constraint commission_requests_pagata_check check ((stato = 'pagata') = (pagata_il is not null));

-- ---- Reading state of the three kinds of request ----
-- `status` says where a request is in the inbox (new, read, answered, archived);
-- `stato` above says what was decided.

alter table public.contact_messages drop constraint contact_messages_status_check;
alter table public.contact_messages add constraint contact_messages_status_check
  check (status in ('new', 'read', 'answered', 'archived'));

grant update (status) on public.contact_messages to service_role;
grant update (status) on public.purchase_requests to service_role;
grant update (status) on public.commission_requests to service_role;

-- ---- Answers: one row per email, "you missed it" notices included ----

create table public.risposte (
  -- Made in Marina's browser, so an answer sent twice is stored and emailed once (as D211).
  id uuid primary key default gen_random_uuid(),
  creato_il timestamptz not null default now(),
  autore_id uuid references public.profili (id) on delete set null,
  -- The request it belongs to: exactly one.
  messaggio_id uuid references public.contact_messages (id) on delete cascade,
  richiesta_id uuid references public.purchase_requests (id) on delete cascade,
  commissione_id uuid references public.commission_requests (id) on delete cascade,
  -- messaggio: a plain reply. richiesta: outcomes for the paintings of a purchase
  -- request, in `esiti`. superata: paintings the buyer missed, in `esiti`. The
  -- others: the answer to a commission.
  tipo text not null check (tipo in ('messaggio', 'richiesta', 'superata', 'accettata', 'controproposta', 'rifiutata', 'pagata')),
  -- [{ "offerta", "quadro", "titolo", "risposta", "importo_eur", "testo" }], as answered.
  esiti jsonb check (jsonb_typeof(esiti) = 'array' and jsonb_array_length(esiti) between 1 and 20),
  testo text check (testo is null or char_length(testo) between 1 and 4000),
  importo_eur numeric(10, 2) check (importo_eur > 0),
  email_stato text not null default 'da-inviare' check (email_stato in ('da-inviare', 'inviata', 'errore')),
  email_inviata_il timestamptz,
  constraint risposte_una_richiesta_check check (num_nonnulls(messaggio_id, richiesta_id, commissione_id) = 1),
  constraint risposte_esiti_richiesta_check check (
    (tipo in ('richiesta', 'superata')) = (esiti is not null) and (esiti is null or richiesta_id is not null)
  ),
  constraint risposte_commissione_check check (
    tipo not in ('accettata', 'controproposta', 'rifiutata', 'pagata') or commissione_id is not null
  ),
  -- A reply has words; a commission's decline has a reason (D117). For the
  -- paintings of a request the function asks for it.
  constraint risposte_parole_check check (tipo not in ('messaggio', 'rifiutata') or testo is not null)
);

create index risposte_messaggio_id_idx on public.risposte (messaggio_id);
create index risposte_richiesta_id_idx on public.risposte (richiesta_id);
create index risposte_commissione_id_idx on public.risposte (commissione_id);
create index risposte_da_inviare_idx on public.risposte (creato_il) where email_stato <> 'inviata';

-- ---- The publishing queue (ADR-013) ----
-- The Worker adds a row per saved change; the Action reads the waiting ones with
-- the project's database connection, publishes them and writes the outcome.

create table public.modifiche_contenuti (
  id uuid primary key default gen_random_uuid(),
  creato_il timestamptz not null default now(),
  autore_id uuid references public.profili (id) on delete set null,
  tipo text not null check (tipo in ('quadro', 'quadro-nuovo', 'impostazioni-dimmi')),
  -- The painting's slug; for a new painting or the settings, what the task defines.
  chiave text not null check (chiave ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(chiave) <= 200),
  dati jsonb not null check (jsonb_typeof(dati) = 'object' and pg_column_size(dati) <= 65536),
  stato text not null default 'in-attesa' check (stato in ('in-attesa', 'in-corso', 'pubblicata', 'rifiutata')),
  -- Why it was refused, for Marina and for the log.
  esito text check (esito is null or char_length(esito) <= 2000),
  commit_sha text check (commit_sha is null or commit_sha ~ '^[0-9a-f]{40}$'),
  aggiornata_il timestamptz not null default now()
);

create index modifiche_contenuti_aperte_idx on public.modifiche_contenuti (creato_il)
  where stato in ('in-attesa', 'in-corso');

-- ---- Access ----

alter table public.profili_ospite enable row level security;
alter table public.profili_ospite force row level security;
alter table public.offerte enable row level security;
alter table public.offerte force row level security;
alter table public.risposte enable row level security;
alter table public.risposte force row level security;
alter table public.modifiche_contenuti enable row level security;
alter table public.modifiche_contenuti force row level security;

revoke all on public.profili_ospite, public.offerte, public.risposte, public.modifiche_contenuti
  from anon, authenticated, service_role;

grant select on public.profili_ospite, public.offerte, public.risposte, public.modifiche_contenuti to service_role;
grant update (email_stato, email_inviata_il) on public.risposte to service_role;
grant insert (autore_id, tipo, chiave, dati) on public.modifiche_contenuti to service_role;

-- ---- Functions ----
-- `security definer` with an empty search_path: the Worker's role has no write
-- right on the offers, so these are the only way to change one. Errors are
-- raised as P0001 with a fixed word the Worker maps to a text.

-- The rows of `offerte` for a request's items; a painting already in it gets the
-- new amount and question while Marina has not answered. An item's `offerta_eur`
-- is the visitor's offer; without one the offer is the published price.
create function public.scrivi_offerte(p_richiesta uuid, p_items jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.offerte as o (richiesta_id, quadro, titolo, prezzo_eur, offerta_eur, domanda)
  select p_richiesta, i ->> 'slug', i ->> 'titolo', (i ->> 'prezzo_eur')::numeric,
    nullif(coalesce((i ->> 'offerta_eur')::numeric, (i ->> 'prezzo_eur')::numeric), 0),
    nullif(btrim(i ->> 'domanda'), '')
  from jsonb_array_elements(p_items) i
  on conflict (richiesta_id, quadro) do update
    set titolo = excluded.titolo, prezzo_eur = excluded.prezzo_eur, offerta_eur = excluded.offerta_eur,
      domanda = coalesce(excluded.domanda, o.domanda)
    where o.stato = 'inviata';
$$;

-- Every new request gets its offers, and a guest profile when the sender is not
-- signed in, in the same transaction.
create function public.crea_offerte() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_ospite uuid;
begin
  perform public.scrivi_offerte(new.id, new.items);
  if new.utente_id is null then
    insert into public.profili_ospite as o (email, nome)
    values (lower(new.email), new.name)
    on conflict (email) do update set ultima_offerta_il = now()
    returning o.id into v_ospite;
    update public.purchase_requests set ospite_id = v_ospite where id = new.id;
  end if;
  return null;
end $$;

create trigger purchase_requests_crea_offerte
  after insert on public.purchase_requests
  for each row execute function public.crea_offerte();

-- The requests already stored get their offers too; no guest profile, because
-- they were sent before guest profiles existed.
insert into public.offerte (richiesta_id, quadro, titolo, prezzo_eur, offerta_eur, creato_il)
select r.id, i ->> 'slug', i ->> 'titolo', (i ->> 'prezzo_eur')::numeric, nullif((i ->> 'prezzo_eur')::numeric, 0), r.created_at
from public.purchase_requests r cross join lateral jsonb_array_elements(r.items) i
where i ->> 'slug' is not null and i ->> 'titolo' is not null
on conflict (richiesta_id, quadro) do nothing;

-- A purchase request from the cart (D251). While the person's last request has not
-- been opened (`status` = 'new'), the new paintings join it: a painting already
-- there takes the new amount and question, the message is added below the old one.
-- Otherwise it is a new request. Whose request it is:
--   signed in:  the account;
--   signed out: `p_precedente`, the browser id of an earlier send, which only that
--               browser knows, together with the same email. The email alone is not
--               enough: anyone can type someone else's.
-- Returns { "richiesta": <id>, "aggiornata": <bool>, "gia": <bool> }.
create function public.invia_richiesta(
  p_id_browser uuid, p_nome text, p_email text, p_items jsonb, p_messaggio text default null, p_pagina text default null,
  p_utente uuid default null, p_precedente uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_riga public.purchase_requests;
  v_items jsonb;
  v_messaggio text;
  v_id uuid;
begin
  if p_id_browser is null then raise exception 'risposta'; end if;
  -- Two sends of the same person at once wait for each other.
  perform pg_advisory_xact_lock(hashtextextended('richieste:' || coalesce(p_utente::text, lower(p_email)), 0));

  select id into v_id from public.purchase_requests
  where id_browser = p_id_browser or p_id_browser = any (id_browser_uniti);
  if found then return jsonb_build_object('richiesta', v_id, 'aggiornata', false, 'gia', true); end if;

  select * into v_riga from public.purchase_requests r
  where r.status = 'new'
    and case when p_utente is not null then r.utente_id = p_utente
      else r.utente_id is null and lower(r.email) = lower(p_email)
        and (r.id_browser = p_precedente or p_precedente = any (r.id_browser_uniti)) end
    and not exists (select 1 from public.offerte o where o.richiesta_id = r.id and o.stato <> 'inviata')
  order by r.created_at desc limit 1
  for no key update;

  if found then
    -- The old paintings that are not sent again, then the new ones.
    select coalesce(jsonb_agg(i order by n), '[]') || p_items into v_items
    from jsonb_array_elements(v_riga.items) with ordinality e (i, n)
    where not exists (select 1 from jsonb_array_elements(p_items) j where j ->> 'slug' = e.i ->> 'slug');
    v_messaggio := nullif(concat_ws(E'\n\n', v_riga.message, p_messaggio), '');
    if jsonb_array_length(v_items) <= 20 and coalesce(char_length(v_messaggio), 0) <= 4000 then
      update public.purchase_requests
      set name = p_nome, items = v_items, message = v_messaggio, aggiornata_il = now(),
        id_browser_uniti = id_browser_uniti || p_id_browser,
        total_eur = (select case when count(*) = count(i ->> 'prezzo_eur') then sum((i ->> 'prezzo_eur')::numeric) end
          from jsonb_array_elements(v_items) i)
      where id = v_riga.id;
      perform public.scrivi_offerte(v_riga.id, p_items);
      update public.profili_ospite set ultima_offerta_il = now() where id = v_riga.ospite_id;
      return jsonb_build_object('richiesta', v_riga.id, 'aggiornata', true, 'gia', false);
    end if;
  end if;

  insert into public.purchase_requests (name, email, message, items, total_eur, page, utente_id, id_browser)
  select p_nome, p_email, p_messaggio, p_items,
    (select case when count(*) = count(i ->> 'prezzo_eur') then sum((i ->> 'prezzo_eur')::numeric) end from jsonb_array_elements(p_items) i),
    p_pagina, p_utente, p_id_browser
  returning id into v_id;
  return jsonb_build_object('richiesta', v_id, 'aggiornata', false, 'gia', false);
end $$;

-- Marina's answer to a purchase request: one answer, one email, an outcome for
-- each painting she decides on (D247). All of it is stored, or nothing.
--   p_testo   the words for the whole request, may be null
--   p_esiti   [{ "offerta": <id>, "risposta", "importo_eur"?, "testo"? }], where `risposta` is
--             accettata, controproposta, rifiutata, pagata, or chiarimento (answers the
--             question on that painting and decides nothing)
-- A painting left out stays as it is. Returns
--   { "offerte": [<row>, …], "risposte": [<id>, …], "gia": <bool> }
-- `risposte` are the emails to send: her answer, then one "you missed it" per
-- other request. `gia`: this answer was already stored; nothing changed.
-- Errors: non_trovata, stato, importo, testo, riservato, venduto, risposta; the
-- error's detail is the painting's slug when it concerns one.
create function public.rispondi_richiesta(p_id uuid, p_richiesta uuid, p_autore uuid, p_esiti jsonb, p_testo text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_testo text := nullif(btrim(p_testo), '');
  v_risposte uuid[] := array[p_id];
  v_esiti jsonb := '[]';
  v_perse jsonb := '[]';
  v_esito jsonb;
  v_scelta text;
  v_parole text;
  v_importo numeric;
  v_offerta public.offerte;
  v_altra public.offerte;
  v_quadro text;
begin
  if p_id is null or p_esiti is null or jsonb_typeof(p_esiti) <> 'array' or jsonb_array_length(p_esiti) not between 1 and 20
    or (select count(distinct e ->> 'offerta') from jsonb_array_elements(p_esiti) e) <> jsonb_array_length(p_esiti) then
    raise exception 'risposta';
  end if;
  -- `no key`: a notice another answer adds to this request does not wait for it.
  perform 1 from public.purchase_requests where id = p_richiesta for no key update;
  if not found then raise exception 'non_trovata'; end if;

  if exists (select 1 from public.risposte where id = p_id) then
    if not exists (select 1 from public.risposte where id = p_id and richiesta_id = p_richiesta) then raise exception 'risposta'; end if;
    return jsonb_build_object('risposte', to_jsonb(v_risposte), 'gia', true,
      'offerte', (select jsonb_agg(to_jsonb(o) order by o.quadro) from public.offerte o where o.richiesta_id = p_richiesta));
  end if;

  -- One answer at a time per painting, always locked in the same order.
  for v_quadro in
    select o.quadro from public.offerte o
    where o.richiesta_id = p_richiesta and o.id::text in (select e ->> 'offerta' from jsonb_array_elements(p_esiti) e)
    order by o.quadro
  loop
    perform pg_advisory_xact_lock(hashtextextended('offerte:' || v_quadro, 0));
  end loop;

  for v_esito in select * from jsonb_array_elements(p_esiti) loop
    select * into v_offerta from public.offerte where id::text = v_esito ->> 'offerta' and richiesta_id = p_richiesta for update;
    if not found then raise exception 'non_trovata'; end if;
    v_quadro := v_offerta.quadro;
    v_scelta := v_esito ->> 'risposta';
    v_parole := nullif(btrim(v_esito ->> 'testo'), '');
    v_importo := null;
    if v_scelta is null or v_scelta not in ('accettata', 'controproposta', 'rifiutata', 'pagata', 'chiarimento') then
      raise exception 'risposta' using detail = v_quadro;
    end if;
    if char_length(v_parole) > 2000 or (v_scelta in ('rifiutata', 'chiarimento') and v_parole is null and v_testo is null) then
      raise exception 'testo' using detail = v_quadro;
    end if;
    if not (case v_scelta
      when 'accettata' then v_offerta.stato = 'inviata'
      when 'controproposta' then v_offerta.stato in ('inviata', 'controproposta')
      when 'rifiutata' then v_offerta.stato in ('inviata', 'accettata', 'controproposta')
      when 'pagata' then v_offerta.stato in ('accettata', 'controproposta')
      else true
    end) then
      raise exception 'stato' using detail = v_quadro;
    end if;

    if v_scelta in ('accettata', 'controproposta') then
      v_importo := case v_scelta when 'accettata' then v_offerta.offerta_eur else (v_esito ->> 'importo_eur')::numeric end;
      if v_importo is null or v_importo < 0.01 or v_importo > 99999999 then raise exception 'importo' using detail = v_quadro; end if;

      select * into v_altra from public.offerte
      where quadro = v_quadro and id <> v_offerta.id and stato in ('accettata', 'controproposta', 'pagata');
      if found then
        if v_altra.stato = 'pagata' then raise exception 'venduto' using detail = v_quadro; end if;
        if v_altra.riservata_fino > now() then raise exception 'riservato' using detail = v_quadro; end if;
        -- D216: past its 72 hours, a new answer takes the painting from it.
        if v_altra.pagabile_fino > now() then
          update public.offerte set stato = 'superata' where id = v_altra.id;
          v_perse := v_perse || to_jsonb(v_altra);
        else
          update public.offerte set stato = 'scaduta' where id = v_altra.id;
        end if;
      end if;
      update public.offerte
      set stato = v_scelta, importo_eur = v_importo, risposta_il = now(),
        riservata_fino = now() + interval '72 hours', pagabile_fino = now() + interval '14 days'
      where id = v_offerta.id;
    elsif v_scelta = 'rifiutata' then
      update public.offerte
      set stato = 'rifiutata', risposta_il = now(), riservata_fino = null, pagabile_fino = null
      where id = v_offerta.id;
    elsif v_scelta = 'pagata' then
      v_importo := v_offerta.importo_eur;
      update public.offerte set stato = 'pagata', pagata_il = now() where id = v_offerta.id;
      -- Sold: nobody else can have it any more.
      for v_altra in
        update public.offerte set stato = 'superata'
        where quadro = v_quadro and id <> v_offerta.id and stato = 'inviata' returning *
      loop
        v_perse := v_perse || to_jsonb(v_altra);
      end loop;
    end if;

    update public.offerte set domanda_chiusa_il = now()
    where id = v_offerta.id and domanda is not null and domanda_chiusa_il is null;
    v_esiti := v_esiti || jsonb_build_object('offerta', v_offerta.id, 'quadro', v_quadro, 'titolo', v_offerta.titolo,
      'risposta', v_scelta, 'importo_eur', v_importo, 'testo', v_parole);
  end loop;

  insert into public.risposte (id, autore_id, richiesta_id, tipo, testo, esiti)
  values (p_id, p_autore, p_richiesta, 'richiesta', v_testo, v_esiti);
  with avvisi as (
    insert into public.risposte (autore_id, richiesta_id, tipo, esiti)
    select p_autore, (o ->> 'richiesta_id')::uuid, 'superata',
      jsonb_agg(jsonb_build_object('offerta', o ->> 'id', 'quadro', o ->> 'quadro', 'titolo', o ->> 'titolo'))
    from jsonb_array_elements(v_perse) o group by o ->> 'richiesta_id'
    returning id
  )
  select v_risposte || coalesce(array_agg(id), '{}') into v_risposte from avvisi;

  update public.purchase_requests set status = 'answered' where id = p_richiesta;
  return jsonb_build_object('risposte', to_jsonb(v_risposte), 'gia', false,
    'offerte', (select jsonb_agg(to_jsonb(o) order by o.quadro) from public.offerte o where o.richiesta_id = p_richiesta));
end $$;

-- Marina's answer to a commission: the same answers, no reservation. Accepting
-- takes the estimate as the price. Returns { "commissione": { "id", "stato",
-- "importo_eur" }, "risposte": [<id>], "gia" }. Same errors.
create function public.rispondi_commissione(
  p_id uuid, p_commissione uuid, p_autore uuid, p_risposta text, p_importo numeric default null, p_testo text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_riga public.commission_requests;
  v_importo numeric;
  v_testo text := nullif(btrim(p_testo), '');
  v_gia boolean := false;
begin
  if p_id is null or p_risposta is null or p_risposta not in ('accettata', 'controproposta', 'rifiutata', 'pagata') then
    raise exception 'risposta';
  end if;
  select * into v_riga from public.commission_requests where id = p_commissione for update;
  if not found then raise exception 'non_trovata'; end if;

  if exists (select 1 from public.risposte where id = p_id) then
    if not exists (select 1 from public.risposte where id = p_id and commissione_id = p_commissione) then
      raise exception 'risposta';
    end if;
    v_gia := true;
  else
    if p_risposta = 'rifiutata' and v_testo is null then raise exception 'testo'; end if;
    if not (case p_risposta
      when 'accettata' then v_riga.stato = 'inviata'
      when 'controproposta' then v_riga.stato in ('inviata', 'controproposta')
      when 'rifiutata' then v_riga.stato in ('inviata', 'accettata', 'controproposta')
      else v_riga.stato in ('accettata', 'controproposta')
    end) then
      raise exception 'stato';
    end if;
    v_importo := case p_risposta
      when 'accettata' then v_riga.stima_eur
      when 'controproposta' then p_importo
      when 'pagata' then v_riga.importo_eur
    end;
    if p_risposta in ('accettata', 'controproposta') and (v_importo is null or v_importo <= 0 or v_importo > 99999999) then
      raise exception 'importo';
    end if;
    update public.commission_requests
    set stato = p_risposta,
      importo_eur = coalesce(v_importo, importo_eur),
      risposta_il = case when p_risposta = 'pagata' then risposta_il else now() end,
      pagata_il = case when p_risposta = 'pagata' then now() end,
      status = 'answered'
    where id = p_commissione returning * into v_riga;
    insert into public.risposte (id, autore_id, commissione_id, tipo, testo, importo_eur)
    values (p_id, p_autore, p_commissione, p_risposta, v_testo, v_importo);
  end if;

  return jsonb_build_object(
    'commissione', jsonb_build_object('id', v_riga.id, 'stato', v_riga.stato, 'importo_eur', v_riga.importo_eur),
    'risposte', jsonb_build_array(p_id), 'gia', v_gia);
end $$;

-- A plain reply to any request; decides nothing and leaves the questions on single
-- paintings open (`chiarimento` in rispondi_richiesta closes one). `p_tipo`: messaggio, acquisto
-- or commissione (the words of GET /api/account/richieste).
-- Returns { "risposte": [<id>], "gia" }. Errors: risposta, testo, non_trovata.
create function public.rispondi_testo(p_id uuid, p_tipo text, p_richiesta uuid, p_autore uuid, p_testo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_testo text := nullif(btrim(p_testo), '');
  v_scritte int;
begin
  if p_id is null or p_tipo is null or p_tipo not in ('messaggio', 'acquisto', 'commissione') then raise exception 'risposta'; end if;
  if v_testo is null then raise exception 'testo'; end if;
  case p_tipo
    when 'messaggio' then update public.contact_messages set status = 'answered' where id = p_richiesta;
    when 'acquisto' then update public.purchase_requests set status = 'answered' where id = p_richiesta;
    else update public.commission_requests set status = 'answered' where id = p_richiesta;
  end case;
  if not found then raise exception 'non_trovata'; end if;
  insert into public.risposte (id, autore_id, messaggio_id, richiesta_id, commissione_id, tipo, testo)
  values (p_id, p_autore,
    case when p_tipo = 'messaggio' then p_richiesta end,
    case when p_tipo = 'acquisto' then p_richiesta end,
    case when p_tipo = 'commissione' then p_richiesta end,
    'messaggio', v_testo)
  on conflict (id) do nothing;
  get diagnostics v_scritte = row_count;
  return jsonb_build_object('risposte', jsonb_build_array(p_id), 'gia', v_scritte = 0);
end $$;

-- Postgres lets everyone run a new function, and Supabase's default privileges
-- name the browser roles too: only the Worker may.
revoke all on function public.crea_offerte() from public, anon, authenticated, service_role;
revoke all on function public.scrivi_offerte(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.invia_richiesta(uuid, text, text, jsonb, text, text, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.rispondi_richiesta(uuid, uuid, uuid, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public.rispondi_commissione(uuid, uuid, uuid, text, numeric, text) from public, anon, authenticated, service_role;
revoke all on function public.rispondi_testo(uuid, text, uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.invia_richiesta(uuid, text, text, jsonb, text, text, uuid, uuid) to service_role;
grant execute on function public.rispondi_richiesta(uuid, uuid, uuid, jsonb, text) to service_role;
grant execute on function public.rispondi_commissione(uuid, uuid, uuid, text, numeric, text) to service_role;
grant execute on function public.rispondi_testo(uuid, text, uuid, uuid, text) to service_role;

-- ---- The photos Marina uploads, waiting for the Action (ADR-013) ----
-- Private, at most 25 MiB each (ADR-012). Guarded as the bucket of 0.5-T4.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('foto-quadri', 'foto-quadri', false, 26214400, '{image/jpeg,image/png,image/webp,image/heic,image/heif}')
    on conflict (id) do nothing;
  end if;
end $$;
