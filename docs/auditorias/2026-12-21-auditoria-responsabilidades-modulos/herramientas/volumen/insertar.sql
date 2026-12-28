-- Asientos sintéticos en una COPIA desechable de la base QA. :desde y :hasta numeran los asientos; :org es la empresa.
SET session_replication_role = replica;
CREATE TEMP TABLE c AS SELECT code, id FROM accounts WHERE organization_id = :'org' AND code IN ('1120','4100','2130','5300','5600');
CREATE TEMP TABLE n AS SELECT g, gen_random_uuid() AS id, date '2025-01-01' + (g % 720) AS d FROM generate_series(:desde, :hasta) g;
INSERT INTO journal_entries (id, organization_id, ledger_id, date, description, status, "entryType", journal_id, entry_number, posted_at)
SELECT n.id, :'org', (SELECT id FROM ledgers WHERE organization_id = :'org' AND is_default), n.d, 'QA- volumen ' || n.g, 'Posted', 'MANUAL', (SELECT id FROM journals WHERE organization_id = :'org' AND code = 'GENERAL'), 'VOL-' || n.g, now() FROM n;
CREATE TEMP TABLE l AS SELECT gen_random_uuid() AS id, n.id AS e, c.id AS a, x.d, x.c FROM n JOIN LATERAL (SELECT * FROM (VALUES ('1120',118,0,0),('4100',0,100,0),('2130',0,18,0),('5300',50,0,1),('5600',30,0,1),('1120',0,80,1)) v(code,d,c,t) WHERE v.t = n.g % 2) x ON true JOIN c ON c.code = x.code;
INSERT INTO journal_entry_lines (id, journal_entry_id, account_id, debit, credit, description) SELECT id, e, a, d, c, 'QA- volumen' FROM l;
INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit) SELECT id, (SELECT id FROM ledgers WHERE organization_id = :'org' AND is_default), d, c FROM l;
ANALYZE journal_entries; ANALYZE journal_entry_lines; ANALYZE journal_entry_line_valuations;
