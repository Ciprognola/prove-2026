-- 0.6-T7 (D211, ADR-009): an id made in the browser on every request, so a
-- request kept while offline and sent again is stored exactly once.
--
-- Nullable: the no-JS contact form and pages cached before this release send
-- none, and their requests are stored as before.
--
-- Unique: the Worker inserts a request carrying an id with
-- `on conflict (id_browser) do nothing`, so two retries arriving together
-- leave one row. Several null ids are allowed.
--
-- No grant change: `service_role` inserts the column through its table-level
-- `insert` grant and cannot update it (its only update grant is on
-- `utente_id`, 0.6-T6). Nothing for `anon` or `authenticated`.

alter table public.contact_messages add column id_browser uuid;
alter table public.purchase_requests add column id_browser uuid;
alter table public.commission_requests add column id_browser uuid;

alter table public.contact_messages add constraint contact_messages_id_browser_key unique (id_browser);
alter table public.purchase_requests add constraint purchase_requests_id_browser_key unique (id_browser);
alter table public.commission_requests add constraint commission_requests_id_browser_key unique (id_browser);
