-- Una persona administra la empresa B y es miembro sin roles de la empresa A.
-- ¿Quién puede atender tareas en A, según cada una de las dos consultas del servidor?
BEGIN;
CREATE TEMP TABLE caso ON COMMIT DROP AS
SELECT m.user_id, m.organization_id AS a, n.organization_id AS b
  FROM user_organizations m
  JOIN user_organizations n ON n.user_id = m.user_id AND n.organization_id <> m.organization_id AND n.suspended_at IS NULL
  JOIN users u ON u.id = m.user_id AND u.status = 'ACTIVE'
  JOIN user_roles ur ON ur.user_id = m.user_id
  JOIN roles r ON r.id = ur.role_id AND r.organization_id = n.organization_id AND r.permissions LIKE '%*%'
 WHERE m.suspended_at IS NULL LIMIT 1;
DELETE FROM user_roles ur USING roles r, caso c WHERE r.id = ur.role_id AND ur.user_id = c.user_id AND r.organization_id = c.a;
SELECT (SELECT count(*) FROM caso) AS casos,
  (SELECT count(*) FROM caso c JOIN user_organizations m ON m.user_id=c.user_id AND m.organization_id=c.a AND m.suspended_at IS NULL
     JOIN user_roles ur ON ur.user_id=c.user_id JOIN roles r ON r.id=ur.role_id) AS "flujos: roles que ve en A",
  (SELECT count(*) FROM caso c JOIN user_organizations m ON m.user_id=c.user_id AND m.organization_id=c.a AND m.suspended_at IS NULL
     JOIN user_roles ur ON ur.user_id=c.user_id JOIN roles r ON r.id=ur.role_id AND (r.organization_id=c.a OR r.organization_id IS NULL)) AS "acceso: roles que ve en A";
ROLLBACK;
