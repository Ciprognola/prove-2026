-- 0.7-T14 (D301, ADR-015): whether an email has an account, in any state. The
-- Worker asks before it stores a purchase request sent signed out: with an account
-- the buyer signs in first. This tells a visitor that the email is known, which the
-- PO accepted; the Worker limits how often it can be asked.
-- Supabase Auth keeps emails in lower case. plpgsql, because plain Postgres in the
-- CI tests has no `auth` schema when the function is made.
create function public.email_con_account(p_email text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (select 1 from auth.users where email = lower(trim(p_email)));
end $$;
revoke all on function public.email_con_account(text) from public, anon, authenticated, service_role;
grant execute on function public.email_con_account(text) to service_role;
