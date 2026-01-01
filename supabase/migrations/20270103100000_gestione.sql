-- 0.9.5-T1 (ADR-016, ADR-026): the gestore's links, his costs, and which campaign
-- brought each request, so that a sale can be put beside what it cost to get it.
-- Nothing here says who bought. Same access model as every table (ADR-002): the
-- Worker works only through the functions.

-- ---- The links he makes: `?da=<codice>` ----
create table public.campagne (
  codice text primary key check (codice ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  nome text not null check (char_length(nome) between 1 and 60),
  -- What the link opens: a page of the site, or `quadri/<slug>`.
  pagina text not null check (pagina ~ '^[a-z0-9-]+(/[a-z0-9-]+)?$' and char_length(pagina) <= 200),
  canale text not null check (canale in ('instagram', 'facebook', 'google', 'newsletter', 'volantino', 'altro')),
  a_pagamento boolean not null,
  creata_il timestamptz not null default now()
);

-- ---- What he spends, typed by hand ----
create table public.spese (
  -- Made in his browser: the same cost sent twice is stored once.
  id uuid primary key,
  giorno date not null,
  importo_eur numeric(8, 2) not null check (importo_eur >= 0),
  -- For a campaign, or for something else that `voce` names. Not a reference: the code
  -- can be of a link made by hand.
  codice text check (codice ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  voce text check (char_length(voce) between 1 and 60),
  creata_il timestamptz not null default now(),
  constraint spese_per_check check (num_nonnulls(codice, voce) = 1)
);

-- ---- The campaign that brought a request ----
-- Only when it was sent from the visit that opened the link; null is "not known".
alter table public.purchase_requests add column campagna text check (campagna ~ '^[a-z0-9][a-z0-9._-]{0,39}$');
alter table public.commission_requests add column campagna text check (campagna ~ '^[a-z0-9][a-z0-9._-]{0,39}$');

-- The first campaign stays: a request sent again did not come from a new one.
create function public.segna_campagna(p_tipo text, p_richiesta uuid, p_campagna text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_tipo = 'acquisto' then
    update public.purchase_requests set campagna = p_campagna where id = p_richiesta and campagna is null;
  else
    update public.commission_requests set campagna = p_campagna where id = p_richiesta and campagna is null;
  end if;
end $$;

-- A new link. Errors: doppia (the code is taken), limite.
create function public.crea_campagna(p_codice text, p_nome text, p_pagina text, p_canale text, p_a_pagamento boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.campagne) >= 1000 then raise exception 'limite'; end if;
  insert into public.campagne (codice, nome, pagina, canale, a_pagamento) values (p_codice, p_nome, p_pagina, p_canale, p_a_pagamento);
exception when unique_violation then
  raise exception 'doppia';
end $$;

-- Writes a cost, or corrects the one with this id. Error: limite.
create function public.scrivi_spesa(p_id uuid, p_giorno date, p_importo numeric, p_codice text, p_voce text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.spese) >= 5000 then raise exception 'limite'; end if;
  insert into public.spese as s (id, giorno, importo_eur, codice, voce) values (p_id, p_giorno, p_importo, p_codice, p_voce)
  on conflict (id) do update set giorno = excluded.giorno, importo_eur = excluded.importo_eur, codice = excluded.codice, voce = excluded.voce;
end $$;

create function public.elimina_spesa(p_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.spese where id = p_id;
$$;

-- Everything, in one answer (src/lib/gestione.mjs says its shape). A sale is a painting
-- paid, without the shipping; a commission has no title. No name, email or place.
create function public.leggi_gestione() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'campagne', coalesce((select jsonb_agg(to_jsonb(c) order by c.creata_il desc, c.codice) from public.campagne c), '[]'),
    'spese', coalesce((select jsonb_agg(to_jsonb(s) order by s.giorno desc, s.id) from (select id, giorno, importo_eur, codice, voce from public.spese) s), '[]'),
    'vendite', coalesce((select jsonb_agg(to_jsonb(v) order by v.giorno desc, v.titolo) from (
      select (o.pagata_il at time zone 'Europe/Rome')::date as giorno, o.titolo, o.importo_eur, r.campagna as codice
      from public.offerte o join public.purchase_requests r on r.id = o.richiesta_id where o.stato = 'pagata'
      union all
      select (pagata_il at time zone 'Europe/Rome')::date, null, importo_eur, campagna from public.commission_requests where stato = 'pagata'
    ) v), '[]'));
$$;

-- ---- Access ----
alter table public.campagne enable row level security;
alter table public.campagne force row level security;
alter table public.spese enable row level security;
alter table public.spese force row level security;
revoke all on public.campagne, public.spese from anon, authenticated, service_role;

revoke all on function public.segna_campagna(text, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.crea_campagna(text, text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.scrivi_spesa(uuid, date, numeric, text, text) from public, anon, authenticated, service_role;
revoke all on function public.elimina_spesa(uuid) from public, anon, authenticated, service_role;
revoke all on function public.leggi_gestione() from public, anon, authenticated, service_role;
grant execute on function public.segna_campagna(text, uuid, text) to service_role;
grant execute on function public.crea_campagna(text, text, text, text, boolean) to service_role;
grant execute on function public.scrivi_spesa(uuid, date, numeric, text, text) to service_role;
grant execute on function public.elimina_spesa(uuid) to service_role;
grant execute on function public.leggi_gestione() to service_role;
