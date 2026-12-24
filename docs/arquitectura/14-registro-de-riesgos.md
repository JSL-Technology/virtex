# 14 · Registro de riesgos

Matriz de riesgos del programa VIRTEX: la entregable «registro de riesgos residuales» de la fase 0
([12](12-hoja-de-ruta.md)). Se revisa en cada fase y cada vez que un incidente, una auditoría o un
cambio de arquitectura lo pida. Fecha de esta versión: **2026-11-29**.

## 1. Política de aceptación (del responsable del producto, 2026-11-29)

| Nivel | Regla |
|---|---|
| **Crítico** de seguridad, aislamiento, integridad financiera o pérdida de datos | **No se acepta.** Se mitiga hasta un nivel aceptable antes de producción. Mientras no lo esté, bloquea la salida a producción de lo que afecte |
| **Alto** | Requiere **mitigación** o **aprobación expresa** del responsable del producto, registrada aquí con fecha |
| **Medio** y **bajo** | Se pueden aceptar con controles, responsable y justificación documentada en esta matriz |

## 2. Escala

- **Probabilidad (P)**, de 1 a 5: rara, improbable, posible, probable, casi segura.
- **Impacto (I)**, de 1 a 5: menor, moderado, serio, grave, crítico. El impacto 5 es una fuga de
  datos entre clientes, un registro financiero falso o perdido, la pérdida de datos de clientes o
  una sanción regulatoria grave.
- **Nivel** = P × I: bajo (1-4), medio (5-9), alto (10-14), crítico (15-25).
- Se anotan dos niveles:
  - el **inherente**, sin los controles;
  - el **residual**, con los controles que **existen hoy y tienen evidencia**.

  Un control planificado no reduce el nivel residual hasta que existe y se prueba.

Responsables (por función):

| Código | Función |
|---|---|
| RP | Responsable del producto |
| ARQ | Arquitectura |
| SEG | Seguridad |
| SRE | Plataforma y operación |
| FIN | Contabilidad y finanzas del producto |
| LOC | Localización y fiscal |
| LEG | Legal y cumplimiento |

## 3. Matriz

### Seguridad y aislamiento

| ID | Riesgo | P×I inherente | Controles con evidencia | Residual | Tratamiento y estado | Resp. |
|---|---|---|---|---|---|---|
| R-01 | Una empresa ve o modifica datos de otra, por una tabla sin política o sin clasificar | 3×5 = 15 crítico | FORCE RLS en 190 tablas; clasificación de todos los esquemas (`tenant-table-classification.ts`); `verify:rls` y `verify:rls-runtime` en CI; el arranque se detiene en producción si la cobertura falla | 1×5 = 5 medio | **Aceptado con controles**: toda tabla nueva falla el build si no se clasifica, y el arranque se niega a servir | SEG |
| R-02 | La aplicación se conecta en producción con un rol que salta la RLS (dueño, superusuario, `BYPASSRLS`) | 2×5 = 10 alto | `TenantIsolationCheck` detiene el arranque en producción; `virtex_app` sin `BYPASSRLS`; verificadores como `virtex_app` | 1×5 = 5 medio | **Aceptado con controles** | SEG |
| R-03 | Una operación de grupo (consolidación, intercompañía) lee o escribe en empresas de otro cliente o sin permiso | 3×5 = 15 crítico | `GroupScope` (`confine` y `authorize`); `verify:group-operations` como dueño y como `virtex_app` | 1×5 = 5 medio | **Aceptado con controles** | SEG |
| R-04 | Una migración de tenencia amplía permisos (M4-M6) | 2×5 = 10 alto | `verify:tenancy-migration` en CI, que falla con un solo permiso de más; desde M4 también con un solo derecho de suscripción distinto (plan, funciones, límites, estado, período, gracia, en servicio), y probado fallando con un cambio inyectado | 1×5 = 5 medio | **Aceptado con controles**: toda migración de tenencia se añade a su lista | ARQ |
| R-05 | Toma de cuentas por credenciales robadas, *phishing* o fuerza bruta | 4×5 = 20 crítico | MFA y passkeys; bloqueo por intentos; contraseñas filtradas rechazadas; step-up en operaciones sensibles (`verify:step-up-coverage`); revocación de sesiones (`verify:session-revocation`) | 2×5 = 10 alto | **Mitigación en curso**: Keycloak con MFA resistente al phishing, obligatorio para administradores (entrega 1.2, ADR-0021). No se acepta | SEG |
| R-06 | Vulnerabilidad en una dependencia o en la cadena de suministro del software | 4×4 = 16 crítico | CodeQL en CI; `verify:package-families`; `verify:dependency-advisories`, SCA de npm y PyPI que falla con un crítico, con un aviso sin calificar o sin aceptación vigente (justificación VEX, caducidad de 90 o 180 días, consumidores nombrados; revisión el 2027-03-01) y con un lockfile que ninguna puerta lee; `verify:desktop-supply-chain`; actualizaciones con espera de 3 días | 3×4 = 12 alto | **Mitigación en curso**: el SCA de npm y el de Python (imagen del motor de IA) bloquean en CI desde el 2026-12-06 y se revisan cada día sobre `main` desde el 2026-12-22; faltan SBOM del servidor y análisis de imágenes (entrega 1.9). No se acepta | SEG |
| R-07 | Keycloak autogestionado mal configurado o sin parches compromete todas las cuentas | 3×5 = 15 crítico | Ninguno todavía: Keycloak no está desplegado | 3×5 = 15 crítico | **Bloquea la salida de la entrega 1.2** hasta que existan: configuración como código, línea base de endurecimiento, plazo de parches, consola en red privada con MFA y pruebas de la configuración (ADR-0021) | SEG |
| R-08 | Un secreto queda en el código, en un registro o en una imagen | 3×4 = 12 alto | Política sin secretos en el repositorio; `verify:env-schema` y `verify:env-gating`; secretos solo por entorno | 2×4 = 8 medio | **Aceptado con controles**. Se refuerza con el escaneo de secretos de la entrega 1.9 | SEG |
| R-09 | Fuga entre empresas por la vista materializada analítica, a la que PostgreSQL no aplica RLS | 3×5 = 15 crítico | Vista declarada con su columna de inquilino (`MATERIALIZED_VIEWS`); una sola vía de consulta que filtra por empresa | 2×5 = 10 alto | **Mitigación requerida (fase 1)**: acceso solo por una función o vista con barrera de seguridad que filtre por `app.current_organization`, y una prueba como `virtex_app`. No se acepta | SEG |

### Integridad financiera y fiscal

| ID | Riesgo | P×I inherente | Controles con evidencia | Residual | Tratamiento y estado | Resp. |
|---|---|---|---|---|---|---|
| R-10 | Un asiento descuadrado, o un registro contabilizado que se modifica | 3×5 = 15 crítico | Inmutabilidad en la base (ADR-0010); cuadre comprobado; `verify:ledger`; pruebas de integridad contra PostgreSQL | 1×5 = 5 medio | **Aceptado con controles** | FIN |
| R-11 | Doble contabilización por reintentos o concurrencia | 3×5 = 15 crítico | Claves de idempotencia en los asientos del sistema y en las peticiones (`Idempotency-Key`); bloqueos por fila; pruebas de concurrencia en algunas transiciones | 2×5 = 10 alto | **Mitigación en curso**: pruebas de concurrencia en cada transición que contabiliza (patrón SP-07, [09](09-calidad-y-confiabilidad.md)). No se acepta | FIN |
| R-12 | Una regresión impide emitir facturas o contabilizar, y se integra sin detectarse | 3×5 = 15 crítico | `verify:invoicing`, `verify:ledger` y más de cuarenta verificadores en CI. El 2026-11-29 `verify:invoicing` detectó una (la clave de la narrativa de venta), corregida en b03d16b6 | 2×4 = 8 medio | **Aceptado con controles**, con una acción: el CI estuvo en rojo tres ejecuciones seguidas sin bloquear nada. Acción **del RP**: proteger la rama principal exigiendo el CI en verde (§4) | RP |
| R-13 | Cálculo fiscal incorrecto: tasa vencida o regla de otro país | 3×4 = 12 alto | Reglas con vigencia y fuente (SP-03); paquetes por país; `verify:markets` en 19 mercados; puerta de neutralidad de país | 2×4 = 8 medio | **Aceptado con controles**. Ningún país pasa a «Validado» sin revisión de un contador local ([07](07-localizacion.md)) | LOC |
| R-14 | Comprobante electrónico con numeración duplicada, firma inválida o sin transmitir | 3×5 = 15 crítico | Rangos fiscales únicos; outbox de transmisión (`fiscal_submissions`); `verify:ecf` | 1×5 = 5 medio | **Aceptado con controles**. La homologación con la DGII se hace fuera de este repositorio | LOC |
| R-15 | Consolidación o diferencia cambiaria con tasas o eliminaciones incorrectas | 3×4 = 12 alto | Eliminaciones y NIC 21 corregidas (FINB-30 a FINB-32); pruebas con ejemplos resueltos contra PostgreSQL; `verify:exchange-rates` | 2×4 = 8 medio | **Aceptado con controles**. Los FINB pendientes de intercompañía (41 a 45) siguen en la fase 0 | FIN |

### Pérdida de datos y continuidad

| ID | Riesgo | P×I inherente | Controles con evidencia | Residual | Tratamiento y estado | Resp. |
|---|---|---|---|---|---|---|
| R-16 | Pérdida de datos de clientes por un fallo de la base sin copias probadas | 3×5 = 15 crítico | Ninguno en producción. Preparados: IaC con recuperación puntual, réplica y copias inmutables en otra región, sin aplicar (`deploy/terraform/`), y un simulacro semanal en CI sobre una base pequeña | 3×5 = 15 crítico | **Bloquea producción.** Hace falta aplicar la IaC en una cuenta y medir allí una restauración con una base del tamaño real (entrega 1.8, [13 §6](13-evaluacion-region-aws.md)). No se acepta | SRE |
| R-17 | Un incidente regional de AWS (como el de `us-east-1` de octubre de 2025) deja el servicio caído más allá del SLO | 3×4 = 12 alto | Ninguno todavía | 3×4 = 12 alto | **Mitigación requerida antes de producción**: región de recuperación en espera activa, estabilidad estática y conmutación ensayada ([13 §3](13-evaluacion-region-aws.md)) | SRE |
| R-18 | *Ransomware* o borrado malicioso que alcanza también a las copias | 2×5 = 10 alto | Ninguno en producción | 2×5 = 10 alto | **Mitigación requerida antes de producción**: S3 Object Lock, *vault lock* de AWS Backup y copias en una cuenta separada (entrega 1.8) | SRE |
| R-19 | Se pierde un evento de integración entre el commit y su emisión | 3×3 = 9 medio | La contabilidad no depende de eventos: va en la misma transacción. Outbox propio de la transmisión fiscal | 3×2 = 6 medio | **Aceptado con controles** hasta el outbox general (ADR-0022, entrega 1.6), que lo elimina | ARQ |
| R-20 | El proveedor de identidad cae y nadie puede iniciar sesión | 2×4 = 8 medio | Sin Keycloak todavía: la autenticación es de la API, que se replica con ella | 2×4 = 8 medio | **Aceptado con controles**. Con Keycloak: clúster de dos nodos o más y un SLO no menor que el de los productos | SRE |
| R-21 | Borrar una empresa elimina registros que la ley obliga a conservar 10 años | 3×4 = 12 alto | Regla escrita de retención ([02 §11](02-tenencia-y-datos.md)); el borrado completo de una empresa existe (`tenant-deletion.spec.ts`) | 3×4 = 12 alto | **Mitigación requerida**: retención legal que impida borrar una empresa con registros fiscales en plazo sin archivarlos antes, y que separe los datos personales suprimibles de los fiscales. **Verificar con contador y abogado local** | LEG |

### Cumplimiento y legal

| ID | Riesgo | P×I inherente | Controles con evidencia | Residual | Tratamiento y estado | Resp. |
|---|---|---|---|---|---|---|
| R-22 | Transferencia internacional de datos personales sin base legal al alojar en EE. UU. (Ley 172-13) | 3×4 = 12 alto | Ninguno todavía | 3×4 = 12 alto | **Mitigación requerida antes del primer cliente**: dictamen legal, cláusulas de consentimiento y de encargo de tratamiento, y residencia por tenant cuando se exija ([13 §4](13-evaluacion-region-aws.md)) | LEG |
| R-23 | Se anuncia una certificación (SOC 2, ISO 27001) sin el informe o el certificado del auditor | 2×4 = 8 medio | Innegociable de la línea base; ADR-0023 | 1×4 = 4 bajo | **Aceptado con controles** | LEG |
| R-24 | VIRTEX Health trata información sanitaria protegida sin BAA ni controles HIPAA | 2×5 = 10 alto | Health no existe todavía | 1×5 = 5 medio | **Aceptado con controles**: Health no sale sin BAA con AWS, servicios elegibles y controles HIPAA (ADR-0023) | LEG |
| R-25 | Tratamiento de datos de residentes de la UE sin cumplir el GDPR | 2×4 = 8 medio | Mercados iniciales fuera de la UE | 1×4 = 4 bajo | **Aceptado con controles**: se activa al primer cliente con datos de la UE | LEG |
| R-26 | Un paquete de país se vende sin validación local y falla ante la autoridad | 3×4 = 12 alto | Estados de madurez de [07](07-localizacion.md); matriz de localización generada | 2×4 = 8 medio | **Aceptado con controles**: ningún mercado se comercializa por debajo del estado «Validado» | LOC |

### Arquitectura y entrega

| ID | Riesgo | P×I inherente | Controles con evidencia | Residual | Tratamiento y estado | Resp. |
|---|---|---|---|---|---|---|
| R-27 | El acoplamiento entre módulos (1.109 violaciones de frontera) produce regresiones cruzadas e impide extraer servicios | 4×3 = 12 alto | `verify:boundaries` como trinquete; contratos tipados (`ExchangeRates`, `AfterCommit`) | 3×3 = 9 medio | **Aceptado con controles**, con metas por fase en la puerta (entrega 1.6, [03 §5](03-dominios-y-contextos.md)) | ARQ |
| R-28 | Dependencia de un solo proveedor cloud | 2×3 = 6 medio | Reglas de portabilidad (ADR-0020); el código no importa SDK de AWS | 2×3 = 6 medio | **Aceptado con controles** | ARQ |
| R-29 | El conocimiento se concentra en pocas personas | 3×3 = 9 medio | Plan maestro, 24 ADR, verificadores ejecutables y mensajes de commit con evidencia | 2×3 = 6 medio | **Aceptado con controles** | RP |
| R-30 | Rendimiento insuficiente con volúmenes reales | 3×3 = 9 medio | Una prueba ligera de la auditoría; índices encabezados por empresa | 3×3 = 9 medio | **Aceptado con controles**, con una condición: pruebas de carga (un millón de líneas de asiento, un día de ventas de una cadena) antes de cada lanzamiento ([09](09-calidad-y-confiabilidad.md)) | SRE |
| R-31 | El barrido de temporizadores de flujos recorre todas las empresas cada minuto (16.700 en desarrollo) | 4×2 = 8 medio | Trabajo exclusivo por réplica (`verify:cron-exclusive`) | 4×2 = 8 medio | **Aceptado con controles**; corrección en cola | ARQ |
| R-32 | Sin trazas distribuidas, un incidente tarda en diagnosticarse | 3×2 = 6 medio | Identificador de petición en registros y auditoría | 3×2 = 6 medio | **Aceptado con controles** hasta OpenTelemetry (entrega 1.7) | SRE |
| R-33 | La IA ejecuta una operación crítica sin intervención humana | 2×5 = 10 alto | ADR-0018: la IA asiste y recomienda, no ejecuta | 1×5 = 5 medio | **Aceptado con controles** | ARQ |
| R-34 | El catálogo en portugués mezcla normas (pt-PT en vez de pt-BR) | 4×2 = 8 medio | Decisión ADR-0024 | 4×2 = 8 medio | **Aceptado con controles**; normalización en cola, con una regla en `verify-catalogues` que impida su regreso | LOC |

## 4. Resumen y acciones

| Nivel residual | Riesgos | Situación |
|---|---|---|
| Crítico | R-07, R-16 | **No aceptados.** Bloquean la salida a producción de la entrega 1.2 y de cualquier despliegue con datos de clientes, respectivamente |
| Alto | R-05, R-06, R-09, R-11, R-17, R-18, R-21, R-22 | **En mitigación**; ninguno aceptado. Si alguno debe aceptarse temporalmente, se registra aquí la aprobación expresa del RP con fecha |
| Medio y bajo | Los demás | Aceptados con los controles, responsables y justificación de la matriz |

Acciones que dependen del responsable del producto:

1. **Proteger la rama principal (R-12).** Exigir el CI en verde y al menos una revisión antes de
   integrar. Es una configuración del repositorio en GitHub que requiere permisos de administración.
2. **Encargar los dictámenes legal y fiscal** de R-21 y R-22 a un abogado y a un contador locales.

## 5. Revisión

Se revisa al cerrar cada entrega de la hoja de ruta, después de cada incidente y cada trimestre. Un
riesgo cambia de nivel residual solo cuando su control existe y tiene evidencia: un commit, una
prueba o una puerta citada en la matriz.
