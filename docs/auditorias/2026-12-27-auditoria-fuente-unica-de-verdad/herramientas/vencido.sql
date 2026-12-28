-- «Vencido», con las dos definiciones que hoy conviven, sobre los mismos datos.
--   psql … -v ON_ERROR_STOP=1 -f vencido.sql
-- panel: dashboard/headline-figures.service.ts:43 y dashboard/dashboard-charts.service.ts:303
-- aviso: notifications/overdue-invoices.notifier.ts:56
WITH d AS (
  SELECT i.organization_id, i.type, i.balance, i.exchange_rate, i.total, i.total_in_base_currency
    FROM invoices i
   WHERE i.status IN ('Pending', 'Partially Paid') AND i."dueDate" < now()::date
), panel AS (
  SELECT organization_id, count(*) AS n, round(sum(balance * exchange_rate), 2) AS amount FROM d GROUP BY 1
), aviso AS (
  SELECT organization_id, count(*) AS n,
         round(sum(CASE WHEN total > 0 AND total_in_base_currency IS NOT NULL
                        THEN balance * total_in_base_currency / total ELSE balance END), 2) AS amount
    FROM d WHERE type = 'INVOICE' AND balance > 0 GROUP BY 1
)
SELECT p.organization_id, p.n AS panel_n, p.amount AS panel_importe, a.n AS aviso_n, a.amount AS aviso_importe
  FROM panel p LEFT JOIN aviso a USING (organization_id)
 WHERE p.n IS DISTINCT FROM a.n OR p.amount IS DISTINCT FROM a.amount
 ORDER BY p.amount DESC;
