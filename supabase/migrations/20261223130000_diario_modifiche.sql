-- 0.9-T12 (D363, ADR-013): the diary goes through the publishing queue too.
--   diario          a change to a page; `chiave` is the page's id (its folder)
--   diario-nuovo    a new page; `chiave` is the id the Worker chose
--   diario-ordine   the order of the pages; `chiave` is always 'ordine'

alter table public.modifiche_contenuti drop constraint modifiche_contenuti_tipo_check;
alter table public.modifiche_contenuti add constraint modifiche_contenuti_tipo_check
  check (tipo in ('quadro', 'quadro-nuovo', 'impostazioni-dimmi', 'diario', 'diario-nuovo', 'diario-ordine'));
