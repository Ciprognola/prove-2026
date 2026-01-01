-- 0.9.1-T4 (D389, ADR-015): the customer fills in one form and sends it once, so Marina
-- gets one email. The payment, the address and the words are stored where they were,
-- by the same functions with the same rules; here they succeed or fail together.

-- `p_metodo` (with `p_offerte` for a purchase): they have paid. `p_indirizzo`: the
-- delivery address. `p_testo` and `p_scelta`: as in `scrivi_da_cliente`, with the id
-- made in the browser. Each part may be missing, not all of them.
-- Returns { "gia", "nome", "email", "pagato", "importo_eur", "quadri", "indirizzo", "scritto" }:
-- `gia` when nothing of it is new (the same send again), and what is new.
-- Errors: risposta, non_trovata, stato, limite.
create function public.rispondi_da_cliente(
  p_id uuid, p_utente uuid, p_tipo text, p_richiesta uuid, p_metodo text default null, p_offerte uuid[] default null,
  p_indirizzo jsonb default null, p_testo text default null, p_scelta text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_parole constant boolean := nullif(btrim(p_testo), '') is not null or p_scelta is not null;
  v_nome text;
  v_email text;
  v_pagamento jsonb;
  v_pagato boolean := false;
  v_indirizzo boolean := false;
  v_scritto boolean := false;
  v_prima jsonb;
  v_dopo jsonb;
begin
  if p_id is null or p_utente is null or p_tipo is null or p_tipo not in ('messaggio', 'acquisto', 'commissione')
    or (p_metodo is null and p_indirizzo is null and not v_parole)
    or (p_metodo is null and p_offerte is not null)
    -- Paying is already a yes; and who gives up neither pays nor needs an address.
    or (p_scelta is not null and p_metodo is not null)
    or (p_scelta = 'rinuncia' and p_indirizzo is not null) then
    raise exception 'risposta';
  end if;
  -- One send at a time for an account, so the same one twice finds the first already stored.
  perform pg_advisory_xact_lock(hashtextextended('messaggi_cliente:' || p_utente, 0));

  case p_tipo
    when 'messaggio' then select name, email into v_nome, v_email from public.contact_messages where id = p_richiesta and utente_id = p_utente;
    when 'acquisto' then select name, email into v_nome, v_email from public.purchase_requests where id = p_richiesta and utente_id = p_utente;
    else select name, email into v_nome, v_email from public.commission_requests where id = p_richiesta and utente_id = p_utente;
  end case;
  if not found then raise exception 'non_trovata'; end if;

  -- With words in it the whole send has an id: all of it is here already, whatever happened since.
  perform 1 from public.messaggi_cliente where id = p_id and p_richiesta in (messaggio_id, richiesta_id, commissione_id);
  if not found then
    if p_metodo is not null then
      v_pagamento := public.dichiara_pagamento(p_utente, p_tipo, p_richiesta, p_metodo, p_offerte);
      v_pagato := not (v_pagamento ->> 'gia')::boolean;
    end if;
    if p_indirizzo is not null then
      select to_jsonb(i) - array['id', 'aggiornato_il'] into v_prima from public.indirizzi i where p_richiesta in (richiesta_id, commissione_id);
      perform public.salva_indirizzo(p_utente, p_tipo, p_richiesta, p_indirizzo);
      select to_jsonb(i) - array['id', 'aggiornato_il'] into v_dopo from public.indirizzi i where p_richiesta in (richiesta_id, commissione_id);
      v_indirizzo := v_prima is distinct from v_dopo;
    end if;
    if v_parole then
      v_scritto := not (public.scrivi_da_cliente(p_id, p_utente, p_tipo, p_richiesta, p_testo, p_scelta) ->> 'gia')::boolean;
    end if;
  end if;

  return jsonb_build_object('gia', not (v_pagato or v_indirizzo or v_scritto), 'nome', v_nome, 'email', v_email,
    'pagato', v_pagato, 'importo_eur', v_pagamento -> 'importo_eur', 'quadri', coalesce(v_pagamento -> 'quadri', '[]'::jsonb),
    'indirizzo', v_indirizzo, 'scritto', v_scritto);
end $$;
revoke all on function public.rispondi_da_cliente(uuid, uuid, text, uuid, text, uuid[], jsonb, text, text) from public, anon, authenticated, service_role;
grant execute on function public.rispondi_da_cliente(uuid, uuid, text, uuid, text, uuid[], jsonb, text, text) to service_role;
