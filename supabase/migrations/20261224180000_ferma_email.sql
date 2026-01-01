-- 0.9-T20 (D381, ADR-021): "Disiscriviti" in an email that is not news. The link carries
-- the email, signed by the Worker, and stops both kinds of news of that email.
create function public.ferma_email(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.ferma_iscrizione(gettone) from public.iscrizioni where email = lower(btrim(p_email)) and stato <> 'fermata';
end $$;

revoke all on function public.ferma_email(text) from public, anon, authenticated, service_role;
grant execute on function public.ferma_email(text) to service_role;
