-- 0.7-T12 (ADR-015, D290, D292): the exact email Marina sends, and a buyer's word
-- that a payment is on its way. No payment data is stored, only when they said it
-- and which of the two ways they used: never an account number, a name or a receipt.

-- ---- The email as she edited it (D290) ----
-- Null for the notices the site writes itself, and for the answers sent before.

alter table public.risposte
  add column oggetto text check (char_length(oggetto) between 1 and 200 and oggetto !~ '[\r\n]'),
  add column corpo text check (char_length(corpo) between 1 and 12000),
  add constraint risposte_email_check check ((oggetto is null) = (corpo is null));

-- ---- "I have paid" (D292) ----

alter table public.offerte
  add column pagamento_il timestamptz,
  add column pagamento_metodo text check (pagamento_metodo in ('iban', 'paypal')),
  add constraint offerte_pagamento_check check ((pagamento_il is null) = (pagamento_metodo is null));
alter table public.commission_requests
  add column pagamento_il timestamptz,
  add column pagamento_metodo text check (pagamento_metodo in ('iban', 'paypal')),
  add constraint commission_requests_pagamento_check check ((pagamento_il is null) = (pagamento_metodo is null));

-- A new decision (a counteroffer, a decline) starts again: the old word no longer
-- counts. "Paid" does not touch `risposta_il`, so it keeps it.
create function public.azzera_pagamento() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.pagamento_il := null;
  new.pagamento_metodo := null;
  return new;
end $$;
create trigger offerte_azzera_pagamento before update on public.offerte
  for each row when (new.risposta_il is distinct from old.risposta_il) execute function public.azzera_pagamento();
create trigger commission_requests_azzera_pagamento before update on public.commission_requests
  for each row when (new.risposta_il is distinct from old.risposta_il) execute function public.azzera_pagamento();

-- Any answer of Marina's together with its email, stored in one transaction. It
-- calls the function of its kind, which has the rules; same result, same errors.
-- An answer already stored keeps the email it was stored with.
create function public.rispondi_con_email(
  p_id uuid, p_tipo text, p_richiesta uuid, p_autore uuid, p_testo text default null, p_esiti jsonb default null,
  p_risposta text default null, p_importo numeric default null, p_oggetto text default null, p_corpo text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_fatto jsonb;
begin
  if p_esiti is not null then
    if p_tipo is distinct from 'acquisto' then raise exception 'risposta'; end if;
    v_fatto := public.rispondi_richiesta(p_id, p_richiesta, p_autore, p_esiti, p_testo);
  elsif p_risposta is not null then
    if p_tipo is distinct from 'commissione' then raise exception 'risposta'; end if;
    v_fatto := public.rispondi_commissione(p_id, p_richiesta, p_autore, p_risposta, p_importo, p_testo);
  else
    v_fatto := public.rispondi_testo(p_id, p_tipo, p_richiesta, p_autore, p_testo);
  end if;
  if not (v_fatto ->> 'gia')::boolean and p_corpo is not null then
    update public.risposte set oggetto = p_oggetto, corpo = p_corpo where id = p_id;
  end if;
  return v_fatto;
end $$;

-- The buyer says they have paid, from their profile. `p_offerte`: the paintings of
-- a purchase request it covers; null for a commission. The paintings stay reserved
-- 14 days from now, so a transfer has time to arrive and nobody else can take
-- them meanwhile; Marina ends it with "paid" or a decline.
-- Returns { "gia", "nome", "email", "importo_eur", "quadri": [<title>, …] }, about
-- what was not said before. Errors: risposta, non_trovata, stato (detail: the painting).
create function public.dichiara_pagamento(p_utente uuid, p_tipo text, p_richiesta uuid, p_metodo text, p_offerte uuid[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_nome text;
  v_email text;
  v_quadri jsonb := '[]';
  v_importo numeric := 0;
  v_commissione public.commission_requests;
  v_offerta public.offerte;
  v_quadro text;
  v_gia boolean := true;
begin
  if p_utente is null or p_metodo is null or p_metodo not in ('iban', 'paypal') then raise exception 'risposta'; end if;

  if p_tipo = 'commissione' then
    select * into v_commissione from public.commission_requests where id = p_richiesta and utente_id = p_utente for update;
    if not found then raise exception 'non_trovata'; end if;
    if v_commissione.stato not in ('accettata', 'controproposta') then raise exception 'stato'; end if;
    v_nome := v_commissione.name;
    v_email := v_commissione.email;
    if v_commissione.pagamento_il is null then
      v_gia := false;
      v_importo := v_commissione.importo_eur;
      update public.commission_requests
      set pagamento_il = now(), pagamento_metodo = p_metodo, status = case when status = 'archived' then 'answered' else status end
      where id = p_richiesta;
    end if;

  elsif p_tipo = 'acquisto' and cardinality(p_offerte) between 1 and 20 then
    select name, email into v_nome, v_email from public.purchase_requests
    where id = p_richiesta and utente_id = p_utente for no key update;
    if not found then raise exception 'non_trovata'; end if;
    if (select count(*) from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte)) <> cardinality(p_offerte) then
      raise exception 'non_trovata';
    end if;
    -- The same locks, in the same order, as the answers.
    for v_quadro in select quadro from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte) order by quadro loop
      perform pg_advisory_xact_lock(hashtextextended('offerte:' || v_quadro, 0));
    end loop;
    for v_offerta in select * from public.offerte where richiesta_id = p_richiesta and id = any (p_offerte) order by quadro for update loop
      if v_offerta.stato not in ('accettata', 'controproposta') or v_offerta.pagabile_fino <= now() then
        raise exception 'stato' using detail = v_offerta.quadro;
      end if;
      continue when v_offerta.pagamento_il is not null;
      v_gia := false;
      v_importo := v_importo + v_offerta.importo_eur;
      v_quadri := v_quadri || to_jsonb(v_offerta.titolo);
      update public.offerte
      set pagamento_il = now(), pagamento_metodo = p_metodo,
        riservata_fino = now() + interval '14 days', pagabile_fino = now() + interval '14 days'
      where id = v_offerta.id;
    end loop;
    -- An archived request comes back to the inbox: she has something to check.
    if not v_gia then
      update public.purchase_requests set status = 'answered' where id = p_richiesta and status = 'archived';
    end if;

  else
    raise exception 'risposta';
  end if;

  return jsonb_build_object('gia', v_gia, 'nome', v_nome, 'email', v_email, 'importo_eur', v_importo, 'quadri', v_quadri);
end $$;

revoke all on function public.azzera_pagamento() from public, anon, authenticated, service_role;
revoke all on function public.rispondi_con_email(uuid, text, uuid, uuid, text, jsonb, text, numeric, text, text) from public, anon, authenticated, service_role;
revoke all on function public.dichiara_pagamento(uuid, text, uuid, text, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.rispondi_con_email(uuid, text, uuid, uuid, text, jsonb, text, numeric, text, text) to service_role;
grant execute on function public.dichiara_pagamento(uuid, text, uuid, text, uuid[]) to service_role;
