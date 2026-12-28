-- Funciones, vistas, disparadores y políticas del esquema público, para `consumidores.cjs`.
--   psql -At -f objetos-de-la-base.sql <base> > objetos.txt
-- Cada objeto sale como «nombre|definición» y termina en el carácter U+0001.
SELECT p.proname || '|' || pg_get_functiondef(p.oid) || E'\x01'
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
UNION ALL
SELECT c.relname || '|' || pg_get_viewdef(c.oid) || E'\x01'
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind IN ('v', 'm')
UNION ALL
SELECT t.tgname || '|' || pg_get_triggerdef(t.oid) || E'\x01'
  FROM pg_trigger t WHERE NOT t.tgisinternal
UNION ALL
SELECT p.policyname || '|' || p.tablename || ' ' || coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') || E'\x01'
  FROM pg_policies p WHERE p.schemaname = 'public';
