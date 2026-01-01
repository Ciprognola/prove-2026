-- 0.9-T15 (D373, ADR-015): the guest profile of someone who gets an account without a
-- purchase request, which makes its own (`crea_offerte`): a request from "Dimmi il tuo
-- quadro", and what asks for an email to give something. The Worker calls it before
-- `creaAccountOspite()`. Asked again it only moves the 30 days (D219) forward.
-- Without a name the part of the email before the @ stands in, because the column needs one.
create function public.registra_ospite(p_email text, p_nome text default null) returns void
language sql volatile security definer set search_path = '' as $$
  insert into public.profili_ospite as o (email, nome)
  values (lower(trim(p_email)), left(coalesce(nullif(trim(p_nome), ''), split_part(trim(p_email), '@', 1)), 100))
  on conflict (email) do update set ultima_offerta_il = now();
$$;
revoke all on function public.registra_ospite(text, text) from public, anon, authenticated, service_role;
grant execute on function public.registra_ospite(text, text) to service_role;
