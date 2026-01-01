-- 0.9-T16 (D375, ADR-018): a guest who earned a 5% leaves an email and gets an account
-- with a temporary password (D295) and the discount already unlocked in it.

-- When a guest profile was made for a discount: it counts towards the day's limit.
alter table public.profili_ospite add column sconto_il timestamptz;
comment on column public.profili_ospite.sconto_il is 'the last time this email asked for a discount earned without an account (0.9-T16)';

-- Takes one of the day's places for a guest profile just written by registra_ospite;
-- false when they are over: at most 30 in 24 hours, because each one is an email and
-- Resend's free plan has 100 a day for the whole site.
create function public.posto_sconto_ospite(p_email text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('sconto_ospite', 0));
  if (select count(*) from public.profili_ospite where sconto_il > now() - interval '24 hours') >= 30 then return false; end if;
  update public.profili_ospite set sconto_il = now() where email = lower(btrim(p_email));
  return found;
end $$;

-- What the guest saw goes into the account just made, which unlocks its discounts.
-- Answers as sblocca_sconti.
create function public.sblocca_sconti_ospite(p_utente uuid, p_nome text, p_visti jsonb, p_diario jsonb, p_quadri text[], p_pagine text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profili (id, nome) values (p_utente, p_nome) on conflict (id) do nothing;
  insert into public.preferenze (id, visti, diario) values (p_utente, p_visti, p_diario) on conflict (id) do nothing;
  return public.sblocca_sconti(p_utente, p_quadri, p_pagine);
end $$;

revoke all on function public.posto_sconto_ospite(text) from public, anon, authenticated, service_role;
revoke all on function public.sblocca_sconti_ospite(uuid, text, jsonb, jsonb, text[], text[]) from public, anon, authenticated, service_role;
grant execute on function public.posto_sconto_ospite(text) to service_role;
grant execute on function public.sblocca_sconti_ospite(uuid, text, jsonb, jsonb, text[], text[]) to service_role;
