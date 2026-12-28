-- Las tablas que pertenecen a una empresa (cuatro, a través de su fila madre), cuántas columnas tienen y si guardan quién las creó o cambió.
SELECT c.table_name, count(*),
       coalesce(string_agg(c.column_name, ',') FILTER (WHERE c.column_name ~ '(^|_)(created|updated|changed|modified|published|activated|posted|uploaded)_?by|By(User)?Id$|_by_user_id$'), '')
FROM information_schema.columns c
JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
WHERE c.table_schema = 'public'
  AND (c.table_name IN ('organizations', 'user_roles', 'price_list_items', 'approval_policy_steps')
       OR EXISTS (SELECT 1 FROM information_schema.columns o
                  WHERE o.table_schema = 'public' AND o.table_name = c.table_name AND o.column_name IN ('organization_id', 'organizationId')))
GROUP BY c.table_name ORDER BY c.table_name;
