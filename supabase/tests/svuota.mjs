// The db test files share one throwaway database and run one after the other:
// each starts by dropping every table and function the migrations create, so a
// new migration needs no change here (0.7-T1). The stand-in `auth` schema of some
// files goes too: left there, the next file's profiles would need an account.
export async function svuota(admin) {
  await admin.query(`
    do $$
    declare r record;
    begin
      for r in select tablename from pg_tables where schemaname = 'public' loop
        execute format('drop table public.%I cascade', r.tablename);
      end loop;
      for r in select oid::regprocedure as firma from pg_proc where pronamespace = 'public'::regnamespace loop
        execute format('drop function %s cascade', r.firma);
      end loop;
    end $$;
    drop schema if exists auth cascade;
  `);
}
