// Qué tablas nombra un texto: las de una consulta, entera o a trozos, y ninguna de lo que solo se le parece.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOLE, tablesIn } from './sql.mjs';

/** `tabla` si la lee, `tabla!` si la escribe; `⟨⟩` es una interpolación. */
const named = (sql) =>
  tablesIn(sql.replaceAll('⟨⟩', HOLE)).map(({ schema, name, writes }) => `${schema === null ? '' : `${schema}.`}${name}${writes ? '!' : ''}`.replaceAll(HOLE, '⟨⟩'));

const CASES = {
  'una lectura': [
    ['SELECT * FROM invoices WHERE id = $1', ['invoices']],
    ['select * from invoices i join customers c on c.id = i.customer_id', ['invoices', 'customers']],
    ['SELECT 1 FROM invoices LEFT JOIN LATERAL (SELECT * FROM payments) p ON true', ['invoices', 'payments']],
    ['SELECT 1 FROM ONLY invoices, customers c, unnest($1::uuid[]) AS ids', ['invoices', 'customers']],
    ['LOCK TABLE invoices, customers IN SHARE MODE', ['invoices', 'customers']],
    ['REFRESH MATERIALIZED VIEW CONCURRENTLY report_data', ['report_data']],
  ],
  'una escritura': [
    ['INSERT INTO invoices (id) SELECT id FROM drafts', ['invoices!', 'drafts']],
    ['UPDATE invoices SET total = 0 FROM customers WHERE true', ['invoices!', 'customers']],
    ['update invoices i set total = 0', ['invoices!']],
    ['DELETE FROM invoices USING customers c WHERE c.id = customer_id', ['invoices!', 'customers']],
    ['TRUNCATE TABLE invoices, customers', ['invoices!', 'customers!']],
    ['TRUNCATE "invoices"', ['invoices!']],
    ['MERGE INTO invoices USING drafts d ON d.id = invoices.id WHEN MATCHED THEN DELETE', ['invoices!', 'drafts']],
  ],
  'un nombre con comillas, con esquema o con los dos': [
    ['SELECT 1 FROM "invoices"', ['invoices']],
    ['SELECT 1 FROM control_plane.products', ['control_plane.products']],
    ['SELECT 1 FROM "control_plane"."products"', ['control_plane.products']],
    ['SELECT 1 FROM virtex.public.products', ['public.products']],
  ],
  'el FROM y el UPDATE que no nombran una tabla': [
    ['SELECT EXTRACT(YEAR FROM issued_at), TRIM(BOTH FROM name) FROM invoices', ['invoices']],
    ['SELECT 1 FROM invoices WHERE total IS DISTINCT FROM previous_total', ['invoices']],
    ['SELECT 1 FROM invoices i JOIN customers c ON true FOR UPDATE OF i', ['invoices', 'customers']],
    ['INSERT INTO invoices (id) VALUES ($1) ON CONFLICT (id) DO UPDATE SET total = 0', ['invoices!']],
    ['ALTER TABLE x ADD FOREIGN KEY (y) REFERENCES z ON UPDATE CASCADE', []],
    ['CREATE TRIGGER t BEFORE INSERT OR UPDATE ON invoices', []],
    ['SELECT 1 FROM generate_series(1, 3) n, jsonb_each($1)', []],
    ['SELECT 1 FROM a JOIN b USING (id)', ['a', 'b']],
  ],
  'lo que está en un comentario o en una cadena': [
    ["SELECT 'FROM customers' FROM invoices -- FROM payments", ['invoices']],
    ["SELECT 1 /* FROM payments */ FROM invoices WHERE note = 'it''s FROM x'", ['invoices']],
  ],
  'una tabla temporal de la consulta': [
    ['WITH due AS (SELECT * FROM invoices) SELECT * FROM due', ['invoices']],
    ['WITH due (id) AS MATERIALIZED (SELECT id FROM invoices), late AS (SELECT * FROM due) SELECT * FROM late, due', ['invoices']],
    // Dentro de su propia definición, el nombre es el de la tabla real; en una recursiva, el suyo.
    ['WITH invoices AS (SELECT * FROM invoices) SELECT * FROM invoices', ['invoices']],
    ['WITH RECURSIVE tree AS (SELECT * FROM accounts UNION ALL SELECT * FROM tree) SELECT * FROM tree', ['accounts']],
    ['WITH due AS (SELECT 1) SELECT * FROM public.due', ['public.due']],
  ],
  'el cuerpo de un bloque': [['DO $$ BEGIN UPDATE invoices SET total = 0; END $$', ['invoices!']]],
  'un trozo de consulta': [
    [' FROM invoices i WHERE i.id = $1', ['invoices']],
    ['from invoices i where true', ['invoices']],
    ['JOIN customers c ON c.id = i.customer_id', ['customers']],
    ['left join customers using (id)', ['customers']],
    ['⟨⟩ FROM invoices WHERE ⟨⟩', ['invoices']],
    ['EXISTS (SELECT 1 FROM payments p WHERE p.id = x.id)', ['payments']],
  ],
  'un nombre interpolado, o que se añade en otro sitio': [
    ['SELECT 1 FROM ⟨⟩ WHERE id = $1', ['⟨⟩']],
    ['SELECT 1 FROM "⟨⟩"', ['⟨⟩']],
    ['SELECT 1 FROM ⟨⟩.products', ['⟨⟩.products']],
    ['INSERT INTO ledger_⟨⟩ VALUES (1)', ['ledger_⟨⟩!']],
    ['SELECT 1 FROM (⟨⟩) x', []],
    ['SELECT id FROM ', ['⟨⟩']],
    ['INSERT INTO ', ['⟨⟩!']],
  ],
  'una frase, aunque lleve las mismas palabras': [
    ['Import the customers from the menu', []],
    ['from customers and suppliers', []],
    ['Update the customer to continue', []],
    ['The entry was moved from invoices into payments', []],
    ['../services/from', []],
    // Con la misma forma que una consulta, se prefiere contar de más.
    ['Select a file from customers', ['customers']],
    ['You cannot join groups on weekends', ['groups']],
  ],
};

for (const [what, cases] of Object.entries(CASES)) {
  test(what, () => {
    for (const [sql, expected] of cases) assert.deepEqual(named(sql), expected, sql);
  });
}

test('dice dónde está cada nombre', () => {
  const sql = 'SELECT 1\n  FROM invoices i\n  JOIN "customers" c ON true';
  assert.deepEqual(tablesIn(sql).map(({ at }) => sql.slice(at, at + 8)), ['invoices', '"custome']);
});
