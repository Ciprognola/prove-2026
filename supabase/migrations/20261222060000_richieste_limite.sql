-- 0.7-T3 (D251): a request not yet opened is updated by the person's next sends.
-- Those updates are not new rows, so the hourly cap on new requests (ADR-009) does
-- not count them, and each one emails Marina. No real buyer sends thirty of them.
-- `invia_richiesta` then fails with the word `limite`, and the Worker answers 429.
create function public.richieste_limite_aggiornamenti() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if cardinality(new.id_browser_uniti) > 30 then raise exception 'limite'; end if;
  return new;
end $$;

create trigger purchase_requests_limite_aggiornamenti
  before update of id_browser_uniti on public.purchase_requests
  for each row execute function public.richieste_limite_aggiornamenti();

revoke all on function public.richieste_limite_aggiornamenti() from public, anon, authenticated, service_role;
