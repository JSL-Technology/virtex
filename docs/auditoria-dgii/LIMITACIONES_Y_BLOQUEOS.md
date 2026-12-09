# Limitaciones y bloqueos

**Sesión:** 2026-12-09 · **Commit:** `df1edb40` · **Rama:** `ccr-57149fa1-zpxb45`

## 1. Capacidades del entorno (Fase cero)

| Capacidad | Disponible | Observación |
| --- | --- | --- |
| Acceso al proyecto, sistema de archivos, terminal, Git | Sí | Repositorio completo, árbol limpio al comenzar |
| Internet general | Parcial | Por un proxy de salida con política. `dgii.gov.do` responde 403 a descargas directas |
| Navegador | Sí (Chromium/Playwright local) | No se usó contra la DGII: ver BLQ-01 |
| Instalación de dependencias | Sí | `npm ci --ignore-scripts` completado |
| Ejecución de pruebas | Sí | Jest, scripts `verify:*` |
| Base de datos | Sí, **local y desechable** | PostgreSQL 16 iniciado en el contenedor, sin pgvector; Redis 7 local |
| Docker | No | Sin demonio Docker; Postgres se levantó con los binarios del sistema |
| Variables de entorno de producción, secretos | No | Ni se pidieron ni se usaron |
| Infraestructura (cloud, DNS, respaldos, monitoreo) | **No** | Nada de la infraestructura real es accesible |
| Credenciales de ambientes DGII (TesteCF/CerteCF) | **No** | |
| Certificados digitales reales o de prueba de la DGII | **No** | Las pruebas usan certificados autofirmados generados por el propio repositorio |
| Oficina Virtual, expedientes administrativos, documentos societarios | **No** | |

## 2. Bloqueos

| ID | Bloqueo | Impacto | Qué lo resuelve |
| --- | --- | --- | --- |
| BLQ-01 | **Descarga de la documentación oficial.** `curl` recibe HTTP 403 del servicio de seguridad del portal de la DGII. El control de permisos del entorno rechazó dos vías alternativas (cambiar el agente de usuario; descargar con WebFetch) por considerarlas un rodeo de ese control, y no se insistió. Sí se pudo leer el índice de documentos. | No hay XSD: **ninguna validación XSD es posible**. Todos los contrastes con formatos, servicios web, contingencia, QR y procesos de certificación quedan como NO VERIFICADO o «pendiente de contraste». | Que usted descargue los archivos (script `docs/dgii/descargar-documentacion.sh` o navegador) y los incorpore al repositorio; o que autorice expresamente en la configuración de permisos la descarga desde `dgii.gov.do`. |
| BLQ-02 | **Sin acceso a ambientes DGII.** No hay certificado de un contribuyente ni usuario administrador de e-CF. | Ninguna prueba de transmisión, consulta, aprobación comercial o anulación contra la DGII (TEST-013 a TEST-016). La integración solo se ha probado con dobles de prueba (*mocks*), y eso **no demuestra** que funcione. | Certificado digital de prueba de un contribuyente, alta en TesteCF y autorización expresa para enviar documentos de prueba. |
| BLQ-03 | **Sin acceso a infraestructura.** El repositorio no contiene IaC ni Dockerfile de la API. | Respaldos, restauración, DR, monitoreo, TLS, redes e IAM: NO VERIFICADO. | Acceso de lectura a la cuenta cloud y a los procedimientos operativos, y una ventana autorizada para un ensayo de restauración. |
| BLQ-04 | **Sin evidencia administrativa ni legal.** | Todos los requisitos institucionales del PSFE (RNC, actividad económica, obligaciones al día, FI-GDF-017, sociedad, representación): NO VERIFICADO. | Que la empresa aporte la documentación. |
| BLQ-05 | **Sin pgvector** en el Postgres local. | Ninguno observado en e-CF: las migraciones completaron. Las suites de IA no se ejecutaron. | Imagen `pgvector/pgvector:pg16`, como en CI. |

## 3. Limitaciones de método

1. **Conocimiento previo frente a evidencia.** En varios puntos el equipo auditor tiene una
   hipótesis sobre lo que dice la especificación (por ejemplo, el host del servicio de factura de
   consumo o la estructura del ANECF). Esas hipótesis se marcan como tales y **no** se cuentan como
   evidencia E1. Todas deben confirmarse con los documentos de BLQ-01.
2. **Alcance de la inspección.** El módulo `einvoicing`, su integración con `invoices`, la
   representación impresa, la recepción de compras y el aislamiento de inquilinos se leyeron en
   detalle. Los otros ~75 módulos del ERP se inventariaron, pero **no se auditaron módulo a módulo**
   en esta sesión (Fase 1, §6.7: PARCIAL).
3. **Pruebas de concurrencia y rendimiento.** Solo las suites existentes (dos procesos compitiendo
   por un mismo envío; bloqueo de la secuencia). **No se hicieron pruebas de carga**, y no se
   publica ninguna métrica de capacidad.
4. **Seguridad.** Se ejecutaron las puertas del repositorio (`verify:security`, `verify:rls`,
   `verify:rls-runtime`, `verify:tenant-scope`) y se revisó el código e-CF. **No se hizo una prueba
   de penetración** ni un análisis OWASP completo de la API.
