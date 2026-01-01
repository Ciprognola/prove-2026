-- 0.5.5-T3 (D164): the painted preview the visitor approved, stored next to the
-- photo. Object path inside the private bucket `foto-commissioni`:
-- <YYYY-MM>/<uuid>-anteprima.jpg, sharing the uuid of the photo. Null for a
-- request sent without one. Grants and policies are unchanged.
alter table public.commission_requests
  add column anteprima_path text
  check (anteprima_path is null or anteprima_path ~ '^[0-9]{4}-[0-9]{2}/[0-9a-f-]{36}-anteprima\.jpg$');

comment on column public.commission_requests.anteprima_path is
  'Painted preview approved by the visitor (D164): <YYYY-MM>/<uuid>-anteprima.jpg in the private bucket foto-commissioni; null when none was sent.';
