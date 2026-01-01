-- 0.6-T9 (ADR-002, ADR-014): lists every way the browser's keys (`anon`,
-- `authenticated`) could reach a table, and every right of the Worker's key
-- (`service_role`) that must not exist. Reads the catalogue only, never a row.
-- An empty result is the pass. Run after the migrations on dev and prod
-- (`supabase-migrate.yml`) and by the database tests.
with tabelle as (
  select c.oid, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
)
select format('%s can %s public.%s', r.ruolo, p.diritto, t.relname) as problema
from tabelle t
cross join (values ('anon'), ('authenticated')) r (ruolo)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p (diritto)
where case
  when p.diritto in ('DELETE', 'TRUNCATE') then has_table_privilege(r.ruolo, t.oid, p.diritto)
  else has_any_column_privilege(r.ruolo, t.oid, p.diritto)
end
union all
select format('row level security is not enabled and forced on public.%s', relname)
from tabelle
where relkind in ('r', 'p') and not (relrowsecurity and relforcerowsecurity)
union all
select format('a policy exists on %I.%I: %s', schemaname, tablename, policyname)
from pg_policies
where schemaname = 'public' or (schemaname = 'storage' and tablename in ('objects', 'buckets'))
union all
select format('service_role can %s public.%s', p.diritto, t.relname)
from tabelle t
cross join (values ('DELETE'), ('TRUNCATE')) p (diritto)
where has_table_privilege('service_role', t.oid, p.diritto)
union all
select format('service_role can %s public.profili.ruolo', p.diritto)
from (values ('INSERT'), ('UPDATE')) p (diritto)
where has_column_privilege('service_role', 'public.profili', 'ruolo', p.diritto)
union all
-- 0.7-T1: the states of offers, commissions and answers change only through the functions.
select format('service_role can %s public.%s.%s', p.diritto, c.tabella, c.colonna)
from (values ('offerte', 'stato'), ('commission_requests', 'stato'), ('risposte', 'testo'), ('modifiche_contenuti', 'stato'), ('spedizioni', 'stato'), ('messaggi_cliente', 'testo'),
  ('offerte', 'offerta_eur'), ('sconti', 'sbloccato_il'), ('sconti_offerta', 'sconto_eur')) c (tabella, colonna)
cross join (values ('UPDATE')) p (diritto)
where to_regclass('public.' || c.tabella) is not null
  and has_column_privilege('service_role', 'public.' || c.tabella, c.colonna, p.diritto)
union all
-- 0.7-T1: a new function is open to everyone until it is revoked. Trigger
-- functions cannot be called, and an extension's are not ours.
select format('%s can run public.%s', r.ruolo, f.proname)
from pg_proc f
cross join (values ('anon'), ('authenticated')) r (ruolo)
where f.pronamespace = 'public'::regnamespace
  and f.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
  and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = f.oid and d.deptype = 'e')
  and has_function_privilege(r.ruolo, f.oid, 'EXECUTE')
order by 1;
