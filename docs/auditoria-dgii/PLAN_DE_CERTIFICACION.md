# Plan de corrección y hoja de ruta hacia la certificación

**Advertencias.** (1) Las duraciones son estimaciones del equipo auditor en semanas-persona
(s-p) de ingeniería, o en semanas de calendario cuando la tarea depende de terceros. No son
compromisos. (2) **No se prometen fechas de aprobación:** los plazos de la DGII, de INDOTEL y de
las entidades de certificación no dependen del proyecto. (3) Todas las tareas parten de leer la
documentación oficial (T-00), que hoy está bloqueada.

## Fase 0 · Desbloqueo (prerrequisito de todo)

| ID | Tarea | Depende de | Responsable | Prioridad | Duración | Criterio de finalización |
| --- | --- | --- | --- | --- | --- | --- |
| T-00 | Descargar DOC-01…40 a `docs/dgii/` con su SHA-256 | — | Empresa (usuario) | P0 | 1 día | `hashes-sha256.tsv` completo |
| T-01 | Contrastar BR-002, 003, 011, 012, 013, 014, 020 y 023 con DOC-01, 03, 04, 05, 07, 10, 14, 17 y 18; actualizar la matriz | T-00 | Ingeniería | P0 | 1 s-p | Cada «pendiente de contraste» queda confirmado o descartado |
| T-02 | Dictamen jurídico: art. 22 del Decreto 587-24 (custodia), plazo de conservación y Ley 172-13 | T-00 | Asesoría jurídica dominicana | P0 | 2–4 semanas | Dictamen escrito |
| T-03 | Obtener el certificado digital de la propia empresa y el acceso a TesteCF | — | Empresa | P0 | 1–3 semanas | Certificado y usuario administrador de e-CF |

## Fase 1 · Corrección técnica del ERP

| ID | Tarea | Brecha | Depende de | Prioridad | Duración | Aceptación |
| --- | --- | --- | --- | --- | --- | --- |
| T-10 | Validación XSD en la emisión y en CI | BR-001 | T-00 | P0 | 1–2 s-p | Muestras de los 10 tipos más RFCE, ARECF, ACECF y ANECF validan |
| T-11 | Reescribir el constructor contra el XSD, con matriz por tipo | BR-011 | T-10 | P0 | 2–4 s-p | XSD en verde para cada condicional |
| T-12 | Moneda extranjera en DOP más `OtraMoneda` (bloquear la divisa mientras tanto) | BR-005 | T-11 | P0 | 0,5–1 s-p | Prueba de la factura en USD |
| T-13 | Sellado único e historial inmutable de intentos | BR-006, BR-022 | — | P0 | 1–2 s-p | Reintento con el mismo SHA-256 |
| T-14 | RFCE y enrutamiento por umbral | BR-002, BR-014 | T-10, T-01 | P0 | 1,5–2,5 s-p | TEST-017 en TesteCF |
| T-15 | Endpoints y parámetros según DOC-04; 401/403 → autenticar de nuevo | BR-013, BR-010 | T-01 | P0 | 0,5–1 s-p | TEST-013…016, TEST-030 |
| T-16 | ANECF según el XSD | BR-012 | T-10 | P1 | 0,5 s-p | XSD más TesteCF |
| T-17 | Recepción PSFE: semilla, recepción, ARECF, aprobación comercial, directorio | BR-003, 004, 016, 027 | T-10, T-01 | P0 | 4–6 s-p | Escenarios de recepción de DOC-13 |
| T-18 | Recepción de compras con verificación fiscal; IA después de la validación | BR-015 | T-17, T-02 | P1 | 1 s-p | e-CF falso rechazado |
| T-19 | Impreso generado desde el XML firmado, contrastado con DOC-02 | BR-019 | T-11 | P1 | 1 s-p | Igualdad campo a campo |
| T-20 | Retención legal y archivo WORM; bloquear el borrado de inquilinos con evidencia | BR-007 | T-02 | P0 | 1,5–2,5 s-p | Prueba de borrado |
| T-21 | Custodia de certificados según ADR-DGII-003 (KMS como mínimo, step-up) | BR-018, BR-021 | T-02 | P1 | 2–4 s-p | Revisión de seguridad |
| T-22 | Contingencia según DOC-10: alertas, informe de pendientes, plazos | BR-020 | T-01, T-13 | P1 | 1 s-p | Simulación de una caída de 72 h |
| T-23 | TesteCF seleccionable por inquilino | BR-017 | — | P2 | 0,25 s-p | Prueba unitaria |
| T-24 | Corregir la documentación interna optimista | BR-024 | — | P2 | 0,25 s-p | — |

**Subtotal de la fase 1 (estimación, suma de T-10 a T-24): 18 a 29 s-p**, sin contar las esperas por terceros.

## Fase 2 · La empresa desarrolladora como emisor electrónico

| ID | Tarea | Depende de | Duración | Aceptación |
| --- | --- | --- | --- | --- |
| T-30 | Solicitud de certificación como emisor (DOC-13) en la Oficina Virtual | T-03 | Calendario de la DGII | Acuse de la DGII |
| T-31 | Ejecutar el set de pruebas en CerteCF con el propio ERP | Fase 1 (P0) | 2–4 semanas | Todas las etapas superadas |
| T-32 | Registrar las URL de los servicios receptores y superar sus pruebas | T-17 | Incluido en T-31 | Validación de la DGII |
| T-33 | Declaración jurada y autorización como emisor | T-31 | Calendario de la DGII | **Constancia oficial (E8)** |

## Fase 3 · Clientes piloto (tres contribuyentes certificados)

| ID | Tarea | Depende de | Duración | Aceptación |
| --- | --- | --- | --- | --- |
| T-40 | Confirmar en DOC-36, 37 y 40 la cantidad, las condiciones y la evidencia exigidas | T-00 | 1 día | Requisito documentado (PSFE-030) |
| T-41 | Seleccionar al menos tres contribuyentes y firmar los contratos (alcance, responsabilidades, certificados) | T-02 | 2–6 semanas | Contratos firmados (E7) |
| T-42 | Incorporarlos al ERP: datos fiscales, certificado, secuencias | T-41, fase 1 | 1 semana por cliente | Configuración verificada |
| T-43 | Certificación de cada cliente (DOC-12 o DOC-13, según corresponda) | T-42, T-33? | 2–4 semanas por cliente | **Constancia oficial de cada uno (E8)** |

## Fase 4 · Preparación institucional PSFE

| ID | Tarea | Depende de | Aceptación |
| --- | --- | --- | --- |
| T-50 | Evidencia de RNC, actividad económica, obligaciones al día y Oficina Virtual | — | Certificaciones de la DGII (E7) |
| T-51 | Políticas **que reflejen controles ya implantados**: seguridad, continuidad, respaldos, incidentes, accesos, cambios, certificados, conservación, protección de datos | Fase 1, T-55 | Aprobadas por la dirección |
| T-52 | Soporte: canales, horario, SLA, responsable de contacto | — | Publicado en la web institucional |
| T-53 | Formulario FI-GDF-017 y anexos (DOC-35, DOC-36) | T-50…52 | Expediente revisado por asesoría jurídica |
| T-54 | Página web institucional | — | Publicada |
| T-55 | IaC, ensayo de restauración con RPO y RTO medidos, monitoreo con alertas | BLQ-03 | Informe del ensayo (E5, E3) |
| T-56 | Prueba de penetración externa y corrección de lo que encuentre | Fase 1 | Informe de cierre |

## Fase 5 · Solicitud PSFE

Etapas, que **no** deben confundirse entre sí: preparación interna → presentación de la solicitud →
evaluación inicial de la DGII → subsanación → pruebas de certificación PSFE → acreditación →
**autorización oficial**. El plazo de la evaluación inicial no es el plazo del proceso completo.

| ID | Tarea | Depende de |
| --- | --- | --- |
| T-60 | Verificar los requisitos uno por uno con la versión vigente del trámite (DOC-40) | Fases 2 a 4 |
| T-61 | Presentar la solicitud | T-60 |
| T-62 | Atender subsanaciones | T-61 |
| T-63 | Pruebas de certificación PSFE | T-62 |
| T-64 | Autorización de la DGII | T-63 |

## Ruta crítica

`T-00 → T-01 → T-10 → T-11 → T-14/T-17 → T-31 → T-33 → T-43 (×3) → T-53 → T-61 → … → T-64`, con
`T-02` en paralelo (bloquea T-20, T-21 y T-41) y `T-03` en paralelo (bloquea T-30).

## ¿Cuándo se estará preparado?

- **Para iniciar las pruebas como emisor (dictamen 3):** cuando T-10 a T-17 y T-20 estén cerradas con sus pruebas de aceptación. Sumando esas tareas, son entre 12,5 y 21,5 s-p de ingeniería a partir de T-00 (unos 3 a 5 meses con un ingeniero a tiempo completo; menos con varios, porque T-17 se puede paralelizar).
- **Para solicitar la evaluación inicial PSFE (dictamen 4):** como pronto, cuando haya tres constancias oficiales (T-43) y el expediente institucional (T-53) esté completo. Depende de los calendarios de la DGII y de los clientes, y no puede estimarse con honestidad hoy.
