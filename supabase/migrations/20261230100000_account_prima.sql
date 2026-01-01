-- 0.9.1-T11 (D405, ADR-015): a request needs an account whose owner chose the password.
-- Whether an email's account still waits for that: made from the 5% popup or a first
-- newsletter sign-up, it has a temporary password (D295) that its owner may never have
-- seen, so the page offers the link to choose one. The Worker asks only after
-- `email_con_account` said yes, within the same limit. plpgsql, because plain Postgres
-- in the CI tests has no `auth` schema when the function is made.
create function public.account_senza_password(p_email text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (
    select 1 from auth.users
    where email = lower(trim(p_email)) and raw_app_meta_data ->> 'password_provvisoria' is not null
  );
end $$;
revoke all on function public.account_senza_password(text) from public, anon, authenticated, service_role;
grant execute on function public.account_senza_password(text) to service_role;
