# Informe ejecutivo · Preparación para e-CF y PSFE (DGII)

**Fecha:** 2026-12-09 · **Commit auditado:** `df1edb40` · **Estado de la auditoría:** PARCIALMENTE COMPLETADA (ver §N y ESTADO_AUDITORIA.md)

## A. Diagnóstico ejecutivo

**El ERP tiene una base de ingeniería seria, pero no está preparado para la certificación, ni como
emisor electrónico ni, menos aún, como PSFE.**

- **Arquitectura y madurez del ERP:** un monolito modular NestJS/Angular con ~77 módulos, 235
  migraciones, 677 archivos de prueba, aislamiento por RLS forzado y comprobado en ejecución, y CI
  con bases reales. Para la escala prevista es una base adecuada.
- **Módulo e-CF:** la canalización construir → firmar → transmitir → conciliar existe y está bien
  diseñada (outbox idempotente, secuencias con bloqueo, token por inquilino), con 410 pruebas en
  verde. Pero **todas esas pruebas usan dobles de prueba**: nunca se ha hablado con la DGII, y nunca
  se ha validado un XML contra un XSD oficial. Faltan piezas obligatorias completas (RFCE, acuse de
  recibo, servicios receptores) y hay defectos que invalidarían comprobantes (moneda extranjera,
  re-firmado en cada reintento).
- **Preparación como emisor:** insuficiente. Nueve brechas críticas de software, más ninguna
  prueba contra la DGII.
- **Preparación como PSFE:** nula en lo institucional. No hay contribuyentes certificados, ni
  FI-GDF-017, ni políticas, ni evidencia administrativa. Y lo que ya está en el repositorio no
  equivale a autorización: esa solo la otorga la DGII.
- **Riesgos críticos:** comprobantes rechazados en masa; facturas de consumo que no llegan bien;
  montos en divisa mal declarados; QR impreso que no coincide con lo transmitido; pérdida de la
  evidencia fiscal al dar de baja a un cliente; imposibilidad de recibir e-CF; modelo de custodia
  de certificados sin aval jurídico.
- **Limitaciones:** la documentación oficial **no se pudo descargar** (el portal de la DGII bloqueó
  la descarga automática) y no hubo acceso a la DGII ni a la infraestructura. Muchos contrastes
  quedan, por tanto, como «pendientes» y no como conclusiones.

## B. Inventario

Ver INVENTARIO_PROYECTO.md y ARQUITECTURA_ACTUAL.md. Stack: Nx 22, NestJS 11, Angular 20, TypeORM
sobre PostgreSQL 16, BullMQ/Redis 7, Electron 45, `xml-crypto` 6 y `node-forge` 1.4.4. No hay IaC en
el repositorio.

## C. Funcionalidades verificadas (con evidencia)

| Funcionalidad | Evidencia |
| --- | --- |
| Aislamiento entre inquilinos por RLS forzado, también en las tablas fiscales y de certificados | TEST-009, 010, 011 |
| Outbox fiscal: una sola transmisión aunque compitan varios procesos; respuesta perdida → consulta, sin reenvío | TEST-004, 021, 023 |
| Secuencias e-NCF bajo bloqueo, con restricciones en la base | TEST-022 |
| Firma XMLDSig verificable | TEST-008 |
| Facturación con contabilidad (ciclo de un inquilino nuevo) | TEST-006 |
| Migraciones reproducibles (235) | TEST-002 |

## D. Funcionalidades parciales

| Funcionalidad | Qué funciona | Qué falta |
| --- | --- | --- |
| Generación del e-CF (10 tipos) | XML con totales por tasa, referencias, formas de pago | Validación XSD; estructura por tipo; desviaciones probables (BR-011) |
| Autenticación y transmisión a la DGII | Semilla, token en caché, multipart, sondeo | Prueba real; endpoints por confirmar; 401 → rechazo (BR-010, BR-013) |
| Aprobación comercial y anulación | Rutas, firma, persistencia | ANECF probablemente mal estructurado; ACECF no se envía al emisor |
| Contingencia | Reintentos y estado `CONTINGENCY` | Sellado único; plazos según DOC-10; alertas |
| Representación impresa y QR | PDF con QR y código | Generarla desde el XML firmado; reglas del E32 |
| Custodia de certificados | Cifrado fuerte en reposo; vencimiento | KMS/HSM, revocación, step-up, aval jurídico |

## E. Funcionalidades inexistentes

Resumen de factura de consumo (RFCE) · acuse de recibo (ARECF) · servicios web del emisor como
receptor (semilla, recepción, aprobación comercial) · consulta del directorio · recepción fiscal de
e-CF de proveedores · validación XSD · retención legal de la evidencia · historial inmutable de
envíos.

## F. Documentación oficial

40 documentos identificados en los portales oficiales, con título, URL y fecha de modificación.
**Ninguno descargado** (BLQ-01). Tres cambiaron en los dos últimos meses: Informe Técnico
(16/10/2026), Instructivo de Contingencia (15/10/2026) y Estándares de Comportamiento Esperado
(06/11/2026). Ver DOCUMENTACION_OFICIAL.md.

## G. Matriz de cumplimiento

109 requisitos con estado individual (MATRIZ_CUMPLIMIENTO.md). Entre los obligatorios y
condicionales: **6 CUMPLIDO · 32 PARCIAL · 28 NO CUMPLIDO · 24 NO VERIFICADO · 1 NO APLICA**.
No se calcula un porcentaje: con 24 requisitos obligatorios sin verificar, la cifra no tendría
sentido.

## H. Resultados de pruebas

14 aprobadas, 1 aprobada con hallazgos, 1 fallida (fuera del alcance e-CF), 10 bloqueadas y 4 no
ejecutadas. Ver RESULTADOS_DE_PRUEBAS.md. **Ninguna aprobada demuestra aceptación por la DGII.**

## I. Seguridad y arquitectura SaaS

El aislamiento es el punto más fuerte del sistema. Los riesgos están en la custodia de la clave de
firma (una clave maestra de proceso; sin KMS ni HSM; sin step-up al subir certificados), en la
transferencia de datos fiscales de terceros a un proveedor de IA, y en un ciclo de vida del
inquilino que destruye la evidencia fiscal.

## J. Infraestructura y continuidad

NO VERIFICADO. No hay IaC, y no se presenció ningún ensayo de respaldo ni de restauración. Los
objetivos documentados (RPO ≤ 5 min, RTO ≤ 60 min) no tienen evidencia de cumplimiento.

## K. Riesgos regulatorios y legales (requieren confirmación formal)

1. Si la custodia centralizada de certificados es admisible según el **art. 22 del Decreto 587-24**: asesoría jurídica y, si procede, DGII o INDOTEL.
2. **Plazo de conservación** de la evidencia fiscal y su compatibilidad con las bajas de clientes y con los derechos de la Ley 172-13: asesoría jurídica.
3. **Transferencia internacional** de datos fiscales al proveedor de IA: asesoría en protección de datos.
4. **Requisito de tres contribuyentes certificados** y demás condiciones del PSFE: confirmar con el trámite vigente (DOC-36, 37, 40).

## L. Brechas y correcciones (prioridad)

**Críticas (11):** BR-001 XSD · BR-002 RFCE y umbral · BR-003 servicios receptores · BR-004 ARECF ·
BR-005 moneda extranjera · BR-006 re-firmado · BR-007 retención · BR-008 sin certificación ·
BR-009 requisitos PSFE · BR-011 estructura e-CF · BR-012 ANECF.
**Altas (9):** BR-010, 013 a 020. **Medias (6)** y **bajas (1)**. Ver BRECHAS_Y_CORRECCIONES.md.

**Mitigaciones inmediatas recomendadas, con autorización:** bloquear la emisión de e-CF en divisa
(BR-005), no ofrecer e-CF en producción a ningún cliente hasta certificar, y añadir step-up a la
subida de certificados (BR-021).

## M. Hoja de ruta

PLAN_DE_CERTIFICACION.md: fase 0 (desbloqueo: documentos, dictamen jurídico, certificado y TesteCF)
→ fase 1 (corrección técnica, estimada en **18 a 29 semanas-persona**) → fase 2 (certificación de la
propia empresa como emisor) → fase 3 (tres clientes piloto certificados) → fase 4 (expediente
institucional) → fase 5 (solicitud PSFE). Las fases 2, 3 y 5 dependen de calendarios externos que
no pueden estimarse con honestidad.

## N. Dictamen final

### **1. NO PREPARADO**

**Fundamento:** existen deficiencias críticas que impiden iniciar el proceso hacia el objetivo final
(autorización PSFE), y algunas impiden incluso completar la certificación como emisor:

- Componentes obligatorios del ciclo e-CF inexistentes: RFCE, ARECF y servicios receptores (BR-002, 003, 004).
- Ninguna validación XSD, ni ninguna prueba contra la DGII (BR-001, BR-008).
- Defectos que invalidan comprobantes: moneda extranjera y re-firmado (BR-005, BR-006).
- Requisitos PSFE previos sin cumplir: tres contribuyentes certificados, FI-GDF-017, expediente institucional (BR-009, PSFE-030).
- Requisitos críticos NO VERIFICADOS (custodia según el art. 22; conservación; infraestructura): por regla, no se puede emitir un dictamen favorable que dependa de ellos.

Hay que reconocer, sin que cambie el dictamen, que la base técnica (outbox, aislamiento, firma,
secuencias) está por encima de lo habitual. Si se considerara solo el nivel de emisor, el estado se
describiría mejor como «preparación insuficiente», y cerrar la fase 1 lo llevaría a «técnicamente
preparado para iniciar pruebas».

**No se declara que el software esté certificado ni que la empresa esté autorizada como PSFE.**
Ninguna de las dos cosas es cierta, y ninguna puede inferirse del código.
