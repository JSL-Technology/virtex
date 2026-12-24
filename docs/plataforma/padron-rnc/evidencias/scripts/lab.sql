\timing on
DROP DATABASE IF EXISTS rnc_lab;
CREATE DATABASE rnc_lab;
\c rnc_lab
CREATE EXTENSION pg_trgm;
CREATE EXTENSION unaccent;
CREATE TABLE registry_entry (
  rnc varchar(11) PRIMARY KEY,
  kind text NOT NULL,
  name_raw text NOT NULL,
  name text NOT NULL,
  activity text,
  start_raw text,
  start_date date,
  status text NOT NULL,
  regime text NOT NULL
);
\copy registry_entry FROM '/tmp/claude-0/s/021675561940/scratchpad/dgii-rnc/rnc.tsv' WITH (FORMAT text)
CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;
CREATE INDEX registry_entry_name_trgm ON registry_entry USING gin (lower(f_unaccent(name)) gin_trgm_ops);
ANALYZE registry_entry;
SELECT pg_size_pretty(pg_relation_size('registry_entry')) AS heap, pg_size_pretty(pg_indexes_size('registry_entry')) AS indexes, pg_size_pretty(pg_total_relation_size('registry_entry')) AS total;
SELECT kind, count(*) FROM registry_entry GROUP BY 1 ORDER BY 2 DESC;
-- exact lookup
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT * FROM registry_entry WHERE rnc = '101582245';
-- name search, trigram
EXPLAIN (ANALYZE, COSTS OFF) SELECT rnc, name, status FROM registry_entry WHERE lower(f_unaccent(name)) % lower(f_unaccent('distribuidora pena')) ORDER BY similarity(lower(f_unaccent(name)), lower(f_unaccent('distribuidora pena'))) DESC LIMIT 10;
SELECT rnc, name, status, round(similarity(lower(f_unaccent(name)), 'distribuidora pena')::numeric, 2) s FROM registry_entry WHERE lower(f_unaccent(name)) % 'distribuidora pena' ORDER BY s DESC LIMIT 5;
-- prefix-ish search
EXPLAIN (ANALYZE, COSTS OFF) SELECT rnc, name FROM registry_entry WHERE lower(f_unaccent(name)) LIKE '%molinos%' LIMIT 20;
SELECT count(*) FROM registry_entry WHERE lower(f_unaccent(name)) LIKE '%molino%';
