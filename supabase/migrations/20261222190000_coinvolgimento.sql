-- 0.8-T1 (ADR-016): the shared base of 0.8. Shipments updated by hand (D294), the
-- delivery address (D343), the gift-wrap opened once (D147, D168, D304), the public ♡ count (D235) and the
-- site's own visit counts (D184). Same access model as every table (ADR-002):
-- nothing for the browser; the Worker reads, and writes only through the functions.

-- ---- Shipments (D294) ----
-- One row for each thing sold: a painting of a purchase request, or a commission.
-- No row yet means nothing was said after the payment. The rules are mirrored in
-- src/lib/spedizioni.mjs:
--   spedizione      preparazione → spedita → consegnata
--   ritiro, mano    preparazione → pronta  → consegnata
-- Any step can be set again, also an earlier one: a hand can press the wrong button.
create table public.spedizioni (
  id uuid primary key default gen_random_uuid(),
  creato_il timestamptz not null default now(),
  aggiornata_il timestamptz not null default now(),
  offerta_id uuid unique references public.offerte (id) on delete cascade,
  commissione_id uuid unique references public.commission_requests (id) on delete cascade,
  modo text not null check (modo in ('spedizione', 'ritiro', 'mano')),
  stato text not null check (stato in ('preparazione', 'spedita', 'pronta', 'consegnata')),
  -- An id of src/lib/spedizioni.mjs, or the name she typed.
  corriere text check (char_length(corriere) between 1 and 60),
  codice text check (codice ~ '^[A-Za-z0-9][A-Za-z0-9 ./-]{0,59}$'),
  -- Only for a carrier the site has no address for.
  link text check (char_length(link) <= 500 and link ~ '^https://[^[:space:]"<>]+$'),
  constraint spedizioni_una_cosa_check check (num_nonnulls(offerta_id, commissione_id) = 1),
  constraint spedizioni_modo_stato_check check (
    (stato <> 'spedita' or modo = 'spedizione') and (stato <> 'pronta' or modo <> 'spedizione')
  ),
  constraint spedizioni_solo_corriere_check check (modo = 'spedizione' or num_nonnulls(corriere, codice, link) = 0)
);

-- What happened and when: what the buyer reads as steps. `fonte` leaves room for the
-- carriers' own APIs (before 2.0): they add rows here, by the same function.
create table public.spedizioni_eventi (
  id uuid primary key default gen_random_uuid(),
  creato_il timestamptz not null default now(),
  spedizione_id uuid not null references public.spedizioni (id) on delete cascade,
  -- Made in Marina's browser: a double tap is stored once. One update can cover several paintings.
  chiamata uuid not null,
  stato text not null check (stato in ('preparazione', 'spedita', 'pronta', 'consegnata')),
  fonte text not null default 'mano' check (fonte in ('mano', 'corriere')),
  autore_id uuid references public.profili (id) on delete set null,
  unique (chiamata, spedizione_id)
);
create index spedizioni_eventi_spedizione_idx on public.spedizioni_eventi (spedizione_id, creato_il);

-- The email about a shipment is a row of `risposte`: it is sent, sent again and
-- shown in the profile like any other. It always has the text that leaves.
alter table public.risposte drop constraint risposte_tipo_check;
alter table public.risposte
  add constraint risposte_tipo_check check (
    tipo in ('messaggio', 'richiesta', 'superata', 'accettata', 'controproposta', 'rifiutata', 'pagata', 'spedizione')
  ),
  add constraint risposte_spedizione_check check (tipo <> 'spedizione' or (corpo is not null and messaggio_id is null));

-- Marina moves the shipment of what is paid. `p_offerte`: the paintings that travel
-- together; null for a commission. With `p_corpo`, the buyer gets that email.
-- Returns { "gia", "risposta": <id of the email to send, or null> }.
-- Errors: risposta, non_trovata, stato (not paid; detail: the painting).
create function public.aggiorna_spedizione(
  p_id uuid, p_autore uuid, p_tipo text, p_richiesta uuid, p_offerte uuid[], p_modo text, p_stato text,
  p_corriere text default null, p_codice text default null, p_link text default null,
  p_oggetto text default null, p_corpo text default null, p_fonte text default 'mano'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_corriere text := nullif(btrim(p_corriere), '');
  v_codice text := nullif(btrim(p_codice), '');
  v_link text := nullif(btrim(p_link), '');
  v_offerta public.offerte;
  v_stato text;
  v_spedizione uuid;
begin
  if p_id is null or p_modo is null or p_stato is null or (p_oggetto is null) <> (p_corpo is null) then raise exception 'risposta'; end if;

  if p_tipo = 'acquisto' and cardinality(p_offerte) between 1 and 20 then
    perform 1 from public.purchase_requests where id = p_richiesta for no key update;
    if not found then raise exception 'non_trovata'; end if;
    if (select count(*) from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte)) <> cardinality(p_offerte) then
      raise exception 'non_trovata';
    end if;
    for v_offerta in select * from public.offerte where id = any (p_offerte) order by quadro for no key update loop
      if v_offerta.stato <> 'pagata' then raise exception 'stato' using detail = v_offerta.quadro; end if;
    end loop;
  elsif p_tipo = 'commissione' and p_offerte is null then
    select stato into v_stato from public.commission_requests where id = p_richiesta for no key update;
    if not found then raise exception 'non_trovata'; end if;
    if v_stato <> 'pagata' then raise exception 'stato'; end if;
  else
    raise exception 'risposta';
  end if;

  -- After the lock, so two sends of the same update wait for each other.
  if exists (select 1 from public.spedizioni_eventi where chiamata = p_id) then
    return jsonb_build_object('gia', true, 'risposta', (select id from public.risposte where id = p_id));
  end if;

  if p_tipo = 'acquisto' then
    insert into public.spedizioni as s (offerta_id, modo, stato, corriere, codice, link)
    select o, p_modo, p_stato, v_corriere, v_codice, v_link from unnest(p_offerte) o
    on conflict (offerta_id) do update
      set modo = excluded.modo, stato = excluded.stato, corriere = excluded.corriere, codice = excluded.codice, link = excluded.link, aggiornata_il = now();
    insert into public.spedizioni_eventi (spedizione_id, chiamata, stato, fonte, autore_id)
    select id, p_id, p_stato, p_fonte, p_autore from public.spedizioni where offerta_id = any (p_offerte);
  else
    insert into public.spedizioni as s (commissione_id, modo, stato, corriere, codice, link)
    values (p_richiesta, p_modo, p_stato, v_corriere, v_codice, v_link)
    on conflict (commissione_id) do update
      set modo = excluded.modo, stato = excluded.stato, corriere = excluded.corriere, codice = excluded.codice, link = excluded.link, aggiornata_il = now()
    returning s.id into v_spedizione;
    insert into public.spedizioni_eventi (spedizione_id, chiamata, stato, fonte, autore_id)
    values (v_spedizione, p_id, p_stato, p_fonte, p_autore);
  end if;

  if p_corpo is not null then
    insert into public.risposte (id, autore_id, richiesta_id, commissione_id, tipo, oggetto, corpo)
    values (p_id, p_autore, case when p_tipo = 'acquisto' then p_richiesta end, case when p_tipo = 'commissione' then p_richiesta end, 'spedizione', p_oggetto, p_corpo);
  end if;
  return jsonb_build_object('gia', false, 'risposta', case when p_corpo is not null then p_id end);
exception
  when check_violation or unique_violation then raise exception 'risposta';
end $$;

-- ---- The delivery address (D343) ----
-- What the buyer types on the request page. Personal data, so it has a table of its
-- own: no other reading of a request brings it along. One per request. Gone with
-- the request, with the account (`utente_id`), when the buyer takes it away, and by
-- `pulisci_indirizzi` once it is no longer needed.
create table public.indirizzi (
  id uuid primary key default gen_random_uuid(),
  aggiornato_il timestamptz not null default now(),
  utente_id uuid not null references public.profili (id) on delete cascade,
  richiesta_id uuid unique references public.purchase_requests (id) on delete cascade,
  commissione_id uuid unique references public.commission_requests (id) on delete cascade,
  destinatario text not null check (char_length(destinatario) between 1 and 100),
  via text not null check (char_length(via) between 1 and 200),
  cap text not null check (cap ~ '^[A-Za-z0-9][A-Za-z0-9 -]{0,11}$'),
  citta text not null check (char_length(citta) between 1 and 100),
  provincia text check (char_length(provincia) between 1 and 50),
  paese text not null default 'IT' check (paese ~ '^[A-Z]{2}$'),
  -- Couriers ask for it; the buyer may leave it out.
  telefono text check (telefono ~ '^[+0-9][0-9 ./()-]{4,29}$'),
  note text check (char_length(note) between 1 and 300),
  constraint indirizzi_una_richiesta_check check (num_nonnulls(richiesta_id, commissione_id) = 1),
  constraint indirizzi_italia_check check (paese <> 'IT' or (cap ~ '^[0-9]{5}$' and provincia is not null))
);
create index indirizzi_utente_id_idx on public.indirizzi (utente_id);

-- True while something of the request is accepted or paid and has not left yet.
create function public.da_consegnare(p_richiesta uuid, p_commissione uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.offerte o left join public.spedizioni s on s.offerta_id = o.id
    where o.richiesta_id = p_richiesta
      and (o.stato = 'pagata' or (o.stato in ('accettata', 'controproposta') and o.pagabile_fino > now()))
      and coalesce(s.stato, '') not in ('spedita', 'consegnata')
  ) or exists (
    select 1 from public.commission_requests c left join public.spedizioni s on s.commissione_id = c.id
    where c.id = p_commissione and c.stato in ('accettata', 'controproposta', 'pagata')
      and coalesce(s.stato, '') not in ('spedita', 'consegnata')
  );
$$;

-- The buyer writes, changes or takes away (`p_dati` null) the address of their own request.
-- `p_dati`: { "destinatario", "via", "cap", "citta", "provincia", "paese", "telefono", "note" }.
-- Errors: risposta, non_trovata, stato (nothing to deliver, or already on its way).
create function public.salva_indirizzo(p_utente uuid, p_tipo text, p_richiesta uuid, p_dati jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_richiesta uuid;
  v_commissione uuid;
begin
  if p_tipo = 'acquisto' then
    select id into v_richiesta from public.purchase_requests where id = p_richiesta and utente_id = p_utente for no key update;
  elsif p_tipo = 'commissione' then
    select id into v_commissione from public.commission_requests where id = p_richiesta and utente_id = p_utente for no key update;
  else
    raise exception 'risposta';
  end if;
  if v_richiesta is null and v_commissione is null then raise exception 'non_trovata'; end if;

  if p_dati is null then
    delete from public.indirizzi where richiesta_id = v_richiesta or commissione_id = v_commissione;
    return;
  end if;
  if not public.da_consegnare(v_richiesta, v_commissione) then raise exception 'stato'; end if;
  delete from public.indirizzi where richiesta_id = v_richiesta or commissione_id = v_commissione;
  insert into public.indirizzi (utente_id, richiesta_id, commissione_id, destinatario, via, cap, citta, provincia, paese, telefono, note)
  values (p_utente, v_richiesta, v_commissione, btrim(p_dati ->> 'destinatario'), btrim(p_dati ->> 'via'), btrim(p_dati ->> 'cap'), btrim(p_dati ->> 'citta'),
    nullif(btrim(p_dati ->> 'provincia'), ''), coalesce(nullif(btrim(p_dati ->> 'paese'), ''), 'IT'), nullif(btrim(p_dati ->> 'telefono'), ''), nullif(btrim(p_dati ->> 'note'), ''));
exception
  when check_violation or not_null_violation then raise exception 'risposta';
end $$;

-- Every night: an address goes 30 days after the last step of its shipment, or after it
-- was written when nothing is to be delivered any more, and after a year in any case.
create function public.pulisci_indirizzi() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_tolti int;
begin
  delete from public.indirizzi i
  where i.aggiornato_il < now() - interval '1 year'
    or (i.aggiornato_il < now() - interval '30 days'
      and not public.da_consegnare(i.richiesta_id, i.commissione_id)
      and not exists (
        select 1 from public.spedizioni s left join public.offerte o on o.id = s.offerta_id
        where (o.richiesta_id = i.richiesta_id or s.commissione_id = i.commissione_id)
          and (s.stato <> 'consegnata' or s.aggiornata_il > now() - interval '30 days')));
  get diagnostics v_tolti = row_count;
  return v_tolti;
end $$;

-- ---- The gift-wrap (D147, D168) ----
-- Null on something paid: its owner has not unwrapped it yet, on any device.
alter table public.offerte add column regalo_aperto_il timestamptz;
alter table public.commission_requests add column regalo_aperto_il timestamptz;

-- The buyer unwrapped it. True when something changed; again, or not theirs, or not paid: false.
create function public.apri_regalo(p_utente uuid, p_tipo text, p_richiesta uuid, p_offerte uuid[] default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_tipo = 'commissione' then
    update public.commission_requests set regalo_aperto_il = now()
    where id = p_richiesta and utente_id = p_utente and stato = 'pagata' and regalo_aperto_il is null;
  elsif p_tipo = 'acquisto' then
    update public.offerte o set regalo_aperto_il = now()
    from public.purchase_requests r
    where r.id = p_richiesta and r.utente_id = p_utente and o.richiesta_id = r.id
      and o.id = any (p_offerte) and o.stato = 'pagata' and o.regalo_aperto_il is null;
  end if;
  return found;
end $$;

-- ---- The public ♡ count (D235) ----
-- An account's ♡ are in `preferenze` and count while they are there. This table is
-- only for signed-out visitors: a ♡ counts 24 hours and its row is then deleted.
-- `browser`: a random id the browser makes for this alone. `connessione`: a keyed
-- hash of the address (made by the Worker), only to limit false clicks.
create table public.cuori_ospiti (
  quadro text not null check (char_length(quadro) between 1 and 200),
  browser uuid not null,
  connessione text not null check (connessione ~ '^[0-9a-f]{64}$'),
  creato_il timestamptz not null default now(),
  primary key (quadro, browser)
);
create index cuori_ospiti_connessione_idx on public.cuori_ospiti (connessione);
create index cuori_ospiti_creato_il_idx on public.cuori_ospiti (creato_il);

-- A signed-out ♡ put or taken away. Putting it again does not make it last longer.
-- Error `limite`: 5 on a painting and 60 in all from one connection, 20000 on the site.
create function public.metti_cuore(p_quadro text, p_browser uuid, p_connessione text, p_piace boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not p_piace then
    delete from public.cuori_ospiti where quadro = p_quadro and browser = p_browser;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cuori:' || p_connessione, 0));
  delete from public.cuori_ospiti where creato_il <= now() - interval '24 hours';
  if exists (select 1 from public.cuori_ospiti where quadro = p_quadro and browser = p_browser) then return; end if;
  if (select count(*) from public.cuori_ospiti where connessione = p_connessione and quadro = p_quadro) >= 5
    or (select count(*) from public.cuori_ospiti where connessione = p_connessione) >= 60
    or (select count(*) from public.cuori_ospiti) >= 20000 then
    raise exception 'limite';
  end if;
  insert into public.cuori_ospiti (quadro, browser, connessione) values (p_quadro, p_browser, p_connessione)
  on conflict do nothing;
end $$;

-- At sign-in the browser's ♡ join the account: its signed-out ones stop counting, or they would count twice.
create function public.togli_cuori(p_browser uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.cuori_ospiti where browser = p_browser;
$$;

-- How many ♡ each painting has now. A closed account's do not count.
create function public.conta_cuori() returns table (quadro text, cuori int)
language sql stable security definer set search_path = '' as $$
  select c.quadro, count(*)::int
  from (
    select distinct p.id::text as chi, s.slug as quadro
    from public.preferenze p join public.profili f on f.id = p.id and f.chiuso_il is null
      cross join lateral jsonb_array_elements_text(p.piace) s (slug)
    union all
    select o.browser::text, o.quadro from public.cuori_ospiti o where o.creato_il > now() - interval '24 hours'
  ) c
  group by c.quadro;
$$;

-- ---- The site's own counts (D184) ----
-- Totals per day, never a row per visitor: no address, no id, no hour.
--   pagina                 a page opened           chiave: its path without the first "/", or "home"
--   quadro                 a painting looked at    its slug
--   provenienza            where a visit came from the other site's host, or "diretta"
--   campagna               a link's campaign code
--   richiesta              a request stored        messaggio, acquisto, commissione (by the triggers below)
--   richiesta-provenienza  a request sent by a visit from this host or campaign
create table public.conteggi (
  giorno date not null,
  tipo text not null check (tipo in ('pagina', 'quadro', 'provenienza', 'campagna', 'richiesta', 'richiesta-provenienza')),
  chiave text not null check (chiave ~ '^[a-z0-9][a-z0-9._/-]{0,99}$'),
  n int not null default 1 check (n > 0),
  primary key (giorno, tipo, chiave)
);

-- Adds one to each { "tipo", "chiave" }, at most 10. What is not valid is left out;
-- past 300 different keys of a kind in a day the rest is `altro`, so nobody can fill the table.
create function public.conta(p_voci jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_oggi date := (now() at time zone 'Europe/Rome')::date;
  v_voce record;
  v_chiave text;
begin
  if p_voci is null or jsonb_typeof(p_voci) <> 'array' or jsonb_array_length(p_voci) > 10 then return; end if;
  -- Always in the same order: two visits at once never wait for each other in a circle.
  for v_voce in
    select distinct e ->> 'tipo' as tipo, e ->> 'chiave' as chiave from jsonb_array_elements(p_voci) e
    where e ->> 'tipo' in ('pagina', 'quadro', 'provenienza', 'campagna', 'richiesta', 'richiesta-provenienza')
      and e ->> 'chiave' ~ '^[a-z0-9][a-z0-9._/-]{0,99}$'
    order by 1, 2
  loop
    v_chiave := v_voce.chiave;
    if not exists (select 1 from public.conteggi where giorno = v_oggi and tipo = v_voce.tipo and chiave = v_chiave)
      and (select count(*) from public.conteggi where giorno = v_oggi and tipo = v_voce.tipo) >= 300 then
      v_chiave := 'altro';
    end if;
    insert into public.conteggi as c (giorno, tipo, chiave) values (v_oggi, v_voce.tipo, v_chiave)
    on conflict (giorno, tipo, chiave) do update set n = c.n + 1;
  end loop;
end $$;

-- A stored request counts itself. A fault in the counts never loses a request.
create function public.conta_richiesta() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.conta(jsonb_build_array(jsonb_build_object('tipo', 'richiesta', 'chiave', tg_argv[0])));
  return null;
exception when others then
  return null;
end $$;
create trigger contact_messages_conta after insert on public.contact_messages
  for each row execute function public.conta_richiesta('messaggio');
create trigger purchase_requests_conta after insert on public.purchase_requests
  for each row execute function public.conta_richiesta('acquisto');
create trigger commission_requests_conta after insert on public.commission_requests
  for each row execute function public.conta_richiesta('commissione');

-- The counts between two days, both included, in one answer:
-- { "totali": [{ "tipo", "chiave", "n" }], "giorni": [{ "giorno", "tipo", "n" }] }.
create function public.leggi_conteggi(p_da date, p_a date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'totali', coalesce((select jsonb_agg(to_jsonb(t) order by t.tipo, t.n desc, t.chiave) from (
      select tipo, chiave, sum(n)::int as n from public.conteggi where giorno between p_da and p_a group by tipo, chiave) t), '[]'),
    'giorni', coalesce((select jsonb_agg(to_jsonb(g) order by g.giorno, g.tipo) from (
      select giorno, tipo, sum(n)::int as n from public.conteggi where giorno between p_da and p_a group by giorno, tipo) g), '[]'));
$$;

-- ---- Access ----

alter table public.spedizioni enable row level security;
alter table public.spedizioni force row level security;
alter table public.spedizioni_eventi enable row level security;
alter table public.spedizioni_eventi force row level security;
alter table public.indirizzi enable row level security;
alter table public.indirizzi force row level security;
alter table public.cuori_ospiti enable row level security;
alter table public.cuori_ospiti force row level security;
alter table public.conteggi enable row level security;
alter table public.conteggi force row level security;

revoke all on public.spedizioni, public.spedizioni_eventi, public.indirizzi, public.cuori_ospiti, public.conteggi from anon, authenticated, service_role;
grant select on public.spedizioni, public.spedizioni_eventi, public.indirizzi to service_role;

revoke all on function public.aggiorna_spedizione(uuid, uuid, text, uuid, uuid[], text, text, text, text, text, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.da_consegnare(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.salva_indirizzo(uuid, text, uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.pulisci_indirizzi() from public, anon, authenticated, service_role;
revoke all on function public.apri_regalo(uuid, text, uuid, uuid[]) from public, anon, authenticated, service_role;
revoke all on function public.metti_cuore(text, uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.togli_cuori(uuid) from public, anon, authenticated, service_role;
revoke all on function public.conta_cuori() from public, anon, authenticated, service_role;
revoke all on function public.conta(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.conta_richiesta() from public, anon, authenticated, service_role;
revoke all on function public.leggi_conteggi(date, date) from public, anon, authenticated, service_role;
grant execute on function public.aggiorna_spedizione(uuid, uuid, text, uuid, uuid[], text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.salva_indirizzo(uuid, text, uuid, jsonb) to service_role;
grant execute on function public.apri_regalo(uuid, text, uuid, uuid[]) to service_role;
grant execute on function public.metti_cuore(text, uuid, text, boolean) to service_role;
grant execute on function public.togli_cuori(uuid) to service_role;
grant execute on function public.conta_cuori() to service_role;
grant execute on function public.conta(jsonb) to service_role;
grant execute on function public.leggi_conteggi(date, date) to service_role;
