-- Ventas del mismo mes con las dos reglas, por empresa: solo donde no coinciden.
WITH regla AS (
  SELECT i.organization_id, date_trunc('month', i."issueDate")::date AS mes,
         SUM((CASE WHEN i.type='CREDIT_NOTE' THEN -1 ELSE 1 END) * i.total_in_base_currency)
           FILTER (WHERE i.consideration='ONEROUS' AND i.status<>'Draft' AND (i.status<>'Void' OR i.cancellation_mode='CREDIT_NOTE')) AS inicio,
         COALESCE(SUM(i.total_in_base_currency) FILTER (WHERE i.type='INVOICE' AND i.status IN ('Pending','Partially Paid','Paid') AND i.consideration='ONEROUS'),0)
         - COALESCE(SUM(i.total_in_base_currency) FILTER (WHERE i.type='CREDIT_NOTE' AND i.status<>'Draft'),0) AS hojas
  FROM invoices i GROUP BY 1,2)
SELECT count(*) AS meses, count(*) FILTER (WHERE COALESCE(inicio,0)<>COALESCE(hojas,0)) AS distintos,
       min(hojas-inicio) FILTER (WHERE COALESCE(inicio,0)<>COALESCE(hojas,0)) AS diferencia_min FROM regla;
SELECT DISTINCT status, type, cancellation_mode, count(*) FROM invoices GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 14;
