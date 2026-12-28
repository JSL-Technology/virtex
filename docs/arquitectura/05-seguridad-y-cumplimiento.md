# 05 · Seguridad y cumplimiento

Decisiones: [ADR-0006](adr/0006-identidad-central-oidc.md), [ADR-0007](adr/0007-autorizacion.md) y
[ADR-0012](adr/0012-seguridad-zero-trust.md). Ninguna confianza implícita por la ubicación de la
conexión ni por la pertenencia a una red: cada acceso se evalúa por el usuario, el dispositivo y el
recurso (NIST SP 800-207 y SP 1800-35).

## 1. Identidad y acceso

| Control obligatorio | Estado actual (evidencia) | Destino |
|---|---|---|
| Una cuenta por persona | `users` global, membresías por empresa; escrituras de identidad solo por los escritores autorizados (`verify:identity-writes`) | Cuenta VIRTEX en el IdP central |
| MFA, obligatorio para administradores | TOTP, SMS con guarda de abuso, códigos de respaldo (`mfa-orchestrator.service.ts`) | Obligatorio por política para todo rol administrativo; SMS solo como respaldo |
| Passkeys y autenticación resistente al phishing | WebAuthn (`auth-webauthn.controller.ts`) | Passkeys como método preferido; obligatorias para operadores de plataforma |
| Step-up para operaciones sensibles | Exigido por permiso y comprobado en CI (`verify:step-up-coverage`) | Igual, con antigüedad máxima por criticidad |
| Sesiones revocables | Versión de token y cierre forzado; toda validación consulta si la sesión vive (`verify:session-revocation`) | Revocación central en el IdP y propagación a cada producto (back-channel logout) |
| Protección contra fuerza bruta | Presupuesto de intentos fallidos y bloqueo (`failed-attempt-budget.spec.ts`, `account-unlock.service.ts`) | Igual, más límites por IP y por cuenta en el borde |
| Recuperación segura | `password-recovery.service.ts` | Recuperación con passkey o verificación reforzada; nunca solo por correo para administradores |
| Federación empresarial | Cliente OIDC con PKCE, `state` y `nonce` para Google, Microsoft y el IdP de cada empresa (`enterprise-sso.service.ts`, dominios verificados en `organization_domains`); SAML reservado | OIDC y SAML por organización en el IdP central; SCIM para el alta y baja automática de usuarios |
| Identidades de servicio | Rol de base propio para el motor de IA; servidor OAuth con PKCE para MCP | Credenciales de cliente OAuth por integración, sin cuentas humanas compartidas |
| Acceso privilegiado controlado | Roles de plataforma (`platform:`), suplantación con autor original registrado y rotación (`impersonation.service.ts`) | Acceso de soporte solo con consentimiento del cliente, con caducidad, motivo y registro |
| Separación de funciones | Delegación: nadie concede un permiso que no tiene (`verify:role-assignment`) | Reglas de incompatibilidad declaradas (quien registra un pago no lo aprueba) evaluadas al asignar y al ejecutar |
| Estado del tenant y del cliente | `CompanyPlacementGuard`: un tenant o un cliente suspendido o cerrado responde 403, uno en mudanza 503; la aplicación solo puede leer ese estado (`GRANT SELECT`), y los trabajos programados obedecen la misma regla (`verify:control-plane-access`, como dueño y como `virtex_app`) | Igual, con el plano de control global y su operador |
| Acceso de un tercero a la empresa de un cliente | — | Acceso delegado ([ADR-0029](adr/0029-virtex-accounting.md)): concesión explícita del cliente, acotada por módulo y acción, con vigencia, revocable, solo para los asignados, y cada acceso auditado en la empresa del cliente. Nunca una pertenencia plena |

El IdP **autentica**; VIRTEX **decide** qué puede hacer cada usuario en cada organización. Tener una
cuenta no da ningún permiso.

## 2. Autorización: RBAC + ABAC + políticas contextuales

| Capa | Hoy | Destino |
|---|---|---|
| RBAC | Permisos con espacios de nombres y comodines (`libs/shared/util-auth`), roles por empresa, denegar por defecto | Igual, más el producto como dimensión del permiso |
| ABAC | Políticas por recurso (`IPolicy`) y acceso por sucursal | Atributos del recurso (sucursal, importe, estado, dueño) y del actor en una sola evaluación |
| Políticas contextuales | Step-up por permiso | Señales de riesgo del contexto ([02 §7](02-tenencia-y-datos.md)): método de autenticación, dispositivo, red, horario |
| Licencia | Funciones del plan en la sesión y un solo guard de acceso por ruta en el cliente | El guard de licencias del servidor consulta los derechos de la empresa y del producto ([02 §6](02-tenencia-y-datos.md)) |

Una sola función evalúa la decisión, en el servidor. El cliente oculta lo que no se puede hacer; el
servidor lo niega aunque el cliente lo pida.

## 3. Datos

| Control | Estado actual | Destino |
|---|---|---|
| Aislamiento entre tenants | FORCE RLS en 190 tablas, rol sin `BYPASSRLS`, `verify:rls` y `verify:rls-runtime` | Igual, con el contexto de grupo ([02 §4](02-tenencia-y-datos.md)) y pruebas de aislamiento entre celdas |
| Cifrado en tránsito | TLS terminado en el proxy (`docs/DEPLOYMENT.md` §5) | TLS 1.2+ de extremo a extremo, incluida la conexión a la base |
| Cifrado en reposo | Campos sensibles cifrados por una sola pieza (`common/security/sealed-values.ts`; regla `cryptography` de `verify:single-source`). Lo que dice qué clave lo selló es el propio valor | Cifrado del almacenamiento en la nube más cifrado de campos con KMS y claves por tenant en el nivel silo |
| Gestión de claves | Clave de cifrado por variable de entorno, que se cambia sin perder nada: lo anterior se vuelve a cifrar cada noche ([guía](../operacion/rotacion-del-secreto-de-cifrado.md)). Las de firma, en KMS | KMS con rotación, separación de funciones y registro de uso |
| Auditoría de operaciones críticas | `audit_logs` solo inserción (disparador y permisos), con hallazgos abiertos (PLT-AUD) | Auditoría en la capa de dominio con un evento por transición y una lista explícita de operaciones sensibles con su prueba «deja traza» (patrón SP-09 de la auditoría) |
| Archivos subidos | Bucket S3 privado, único driver fuera de desarrollo; la fila guarda la clave del objeto, nunca una URL; se ven por enlaces firmados (HMAC derivado por HKDF, caducidad por ventanas); ninguna carpeta servida; la firma no llega al registro de acceso (`verify:stored-pictures`, [DEPLOYMENT §4c](../DEPLOYMENT.md)). Una subida solo se lee en la ruta que la declara, después de la autorización y con el límite de su propósito, y se juzga por sus bytes contra la lista de ese propósito; las imágenes se recodifican sin metadatos (`common/uploads/upload-policy.ts`). Todo archivo sale por `common/http/file-response.ts`: el tipo guardado solo si es inerte (si no, `application/octet-stream`), descarga salvo la vista previa de un tipo inerte, `nosniff`, CSP `default-src 'none'; sandbox` y `no-store`, también lo que genera la API (PDF, declaraciones, la factura para imprimir). El cliente solo abre en una pestaña lo inerte e imprime desde un marco aislado (`core/files`). Antes de guardar, ClamAV (`clamd`) juzga los bytes de todo archivo que su propósito acepta, también los adjuntos de correo, y antes de decodificar una imagen: lo que reconoce se rechaza (422 `storage.content_infected`), también lo que no puede revisar completo por sus límites (422 `storage.content_unscannable`, sin llamarlo malware) y, si no hay veredicto, no se guarda nada (503 `MALWARE_SCAN_UNAVAILABLE`, cierre en falla). Fuera de desarrollo el escáner es obligatorio; métricas `upload_scans_total` y `malware_scanner_info`, con sus alertas como código (`common/uploads/scanning`, [DEPLOYMENT §4d](../DEPLOYMENT.md)) | Object Lock para la evidencia ([14](14-registro-de-riesgos.md), R-18); un segundo motor o un sandbox para documentos de alto riesgo si el volumen lo justifica |
| Protección de información sensible | Documentos de identidad y datos bancarios cifrados | Clasificación de datos (público, interno, confidencial, restringido) por columna y enmascarado en registros y auditoría |
| Retención y eliminación | — | Políticas por clase de dato ([02 §11](02-tenencia-y-datos.md)) |
| Acceso de soporte | Suplantación registrada | Con consentimiento, caducidad y vista del cliente de cada acceso |

## 4. Aplicación

- **Requisitos**: OWASP ASVS 4.0, nivel 2 para todo el producto y nivel 3 para identidad, pagos y
  administración de plataforma. OWASP API Security Top 10 para la API pública.
- **Vigente**: validación de entradas con DTO obligatorios (`verify:body-dto`), CSRF con cookie
  `__Host-`, cookies de host `HttpOnly`, límite de peticiones (`THROTTLE_LIMIT`), decisiones de
  seguridad que no dependen de `NODE_ENV` (`verify:env-gating`), CodeQL, SCA de las dependencias
  npm y Python con umbral de bloqueo (`verify:dependency-advisories`, §4.1), la cadena de
  suministro del escritorio (`verify:desktop-supply-chain`) y una sola puerta que agrupa once
  controles (`verify:security`).
- **Por incorporar**: SAST con umbral de bloqueo, análisis de imágenes de contenedor, DAST contra
  un entorno de pruebas, SBOM de cada versión del servidor y de los clientes web (el escritorio ya
  lo publica) y pruebas de penetración independientes antes del lanzamiento y una vez al año.

### 4.1 Avisos de seguridad de las dependencias

`verify:dependency-advisories` juzga en CI cada lockfile del repositorio con los avisos de cada
versión fijada, y aplica a todos una sola política:

- **npm** (`package-lock.json`): cada copia, a cualquier profundidad y la instale quien la instale
  (la API, los clientes web, el escritorio, la compilación y las herramientas de desarrollo),
  consultada al registro de npm. Juzgar por copia evita los dos puntos ciegos de `npm audit`:
  atribuir a glob 7 un aviso de glob 13, y esconder un paquete vulnerable detrás de dependientes sin
  avisos.
- **PyPI** (`apps/ai-engine/requirements.lock`): cada paquete fijado en la imagen del motor de IA,
  consultado a OSV, que evalúa los rangos de PEP 440. Los registros de un mismo problema (GHSA,
  PYSEC, CVE) cuentan como un solo aviso, con la severidad que le da GitHub, la misma escala que usa
  npm.
- `tools/supply-chain/lockfiles.cjs` lista cada lockfile con la puerta que lo lee. Un lockfile
  versionado que no esté en la lista hace fallar la puerta, de modo que un servicio nuevo se juzga
  desde el día en que llega.

La política está en `tools/supply-chain/advisory-policy.cjs` y se prueba sin red, igual que los
lectores de cada ecosistema y el cliente de OSV:

| Caso | Regla |
|---|---|
| Aviso crítico | Nunca se acepta: se actualiza o se sustituye el paquete |
| Aviso sin calificación de severidad, o paquete reportado como malicioso (MAL) | Cuenta como crítico |
| Aviso alto | Se acepta 90 días como máximo |
| Aviso moderado o bajo | Se acepta 180 días como máximo |
| Toda aceptación | Ecosistema, paquete (con el nombre que le da su lockfile), avisos (GHSA; también PYSEC en PyPI), severidad máxima, justificación VEX, motivo, qué bloquea la corrección, fecha de revisión y cada consumidor de la copia, con si se instala en producción (en npm, lo que instala `npm ci --omit=dev`; en PyPI, la imagen instala el lock entero) y cómo usa el paquete |
| Consumidor no nombrado, o uno de desarrollo que pasa a instalarse en producción | Falla hasta revisar la aceptación para él |
| Aviso re-puntuado por encima de lo aceptado, o aceptación vencida | Falla |
| Lockfile versionado que ninguna puerta lee | Falla |
| Sin acceso al registro de npm o a OSV | Falla; nunca pasa sin consultar |

La puerta corre en cada pull request y, sobre `main`, todos los días (`.github/workflows/supply-chain.yml`):
un aviso se publica sobre código que nadie ha tocado. Qué hacer cuando falla:
[avisos de dependencias](../operacion/avisos-de-dependencias.md).

Las aceptaciones están en `tools/supply-chain/accepted-advisories.json`. Al 2026-12-22 no hay
ningún crítico. Quedan aceptados, porque ninguna versión compatible los corrige:

| Paquete | Severidad | Dónde se instala | Por qué no estamos expuestos | Revisión |
|---|---|---|---|---|
| tar 7 (npm) | Alta | Desarrollo | No se extrae ningún archivo de origen ajeno | 2027-03-01 |
| glob 10 y 13 (npm) | Moderada | Producción | Nadie pasa `ignore` ni `signal` | 2027-03-01 |
| minimatch 9 y 10 (npm) | Moderada | Producción | Los patrones están escritos en este repositorio | 2027-03-01 |
| cron-parser 4 (npm) | Moderada | Producción | Ninguna cola usa expresiones cron | 2027-06-01 |
| semver 3.1.0 (PyPI) | Alta | Producción | bullmq solo compara la versión del servidor de Redis | 2027-03-01 |
| lightgbm 4.7.0 (PyPI) | Alta | Producción | Cada pronóstico entrena su modelo en memoria; no se carga ninguno | 2027-03-01 |
| pillow 13.0.0 (PyPI) | Moderada | Producción | El motor no abre imágenes | 2027-06-01 |

El escritorio tiene además su propia regla, más estricta: Electron y lo que viaja en el instalador
no admiten ningún aviso.

Pendiente:

- La imagen del motor instala el lock entero, con las herramientas de prueba del extra `dev`
  (pytest y lo que carga), y la puerta las juzga como de producción. Para separarlas hay que
  regenerar con uv un lock de ejecución y otro de pruebas, y que la etapa `test` del Dockerfile
  instale el segundo.
- Dependabot propone actualizaciones de npm y de las acciones, pero no de las dependencias Python.
  La puerta detecta los avisos; la corrección del lock de Python sigue siendo manual.

## 5. Operación de seguridad

| Capacidad | Destino |
|---|---|
| SIEM o plataforma equivalente | Recibe la auditoría, los registros de autenticación y los del borde, con retención definida |
| Detección de anomalías | Reglas sobre inicios de sesión, uso de permisos sensibles, exportaciones masivas y suplantaciones |
| Alertas | Cada alerta tiene responsable, severidad y procedimiento |
| Respuesta a incidentes | Procedimiento escrito, roles, comunicación al cliente y a las autoridades en los plazos legales de cada país |
| Gestión de vulnerabilidades | Inventario de dependencias, plazos de corrección por severidad, excepciones con fecha de vencimiento |
| Simulacros | Recuperación y respuesta a incidentes, al menos dos veces al año |
| Pruebas de aislamiento | En cada versión (`verify:rls-runtime`) y en cada celda nueva |

## 6. Ruta de cumplimiento

Programa decidido el 2026-11-29 ([ADR-0023](adr/0023-programa-de-cumplimiento.md)). Los riesgos y su
política de aceptación están en el [registro de riesgos](14-registro-de-riesgos.md).

| Etapa | Contenido | Condición |
|---|---|---|
| Programa de seguridad y riesgos | Políticas, inventario de activos, análisis de riesgos, registro de controles con su evidencia | Desde ya: este plan y sus puertas son parte de la evidencia |
| SOC 2 Tipo I, luego Tipo II | Seguridad, disponibilidad y confidencialidad como criterios iniciales | Producción operando con los controles de este capítulo |
| ISO/IEC 27001 | Sistema de gestión de seguridad de la información certificado | Tras SOC 2 Tipo I |
| ISO/IEC 27017 y 27018 | Controles de nube y de privacidad | Según el alcance |
| Protección de datos por país | En República Dominicana, la Ley 172-13; GDPR si se tratan datos sujetos a ella | **Verificar con abogado local** |
| HIPAA | Solo si VIRTEX Health trata información sanitaria protegida en EE. UU., con BAA con AWS y servicios elegibles | Fase 6 |
| Fiscal y privacidad por país | Parte de cada paquete de país: en República Dominicana, Ley 172-13, Ley 32-23 y conservación de 10 años | **Verificar con abogado y contador local** |

VIRTEX no se declara certificado en nada hasta tener el informe o el certificado del auditor
independiente (innegociable 10).
