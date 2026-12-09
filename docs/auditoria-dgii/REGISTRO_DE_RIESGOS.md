# Registro de riesgos

Misma escala que BRECHAS_Y_CORRECCIONES.md (impacto × probabilidad, de 1 a 4). Los riesgos
derivan de las brechas; aquí se agrupan por tipo y por consecuencia para la dirección.

| ID | Riesgo | Tipo | Brechas | I | P | Nivel | Tratamiento |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R-01 | Comprobantes rechazados en masa al pasar a producción, por la estructura XML | Técnico, fiscal | BR-001, 011, 012 | 4 | 4 | CRÍTICO | Validación XSD y certificación antes de cualquier cliente en producción |
| R-02 | Facturas de consumo (POS) que nunca llegan correctamente a la DGII | Fiscal, comercial | BR-002, 014 | 4 | 4 | CRÍTICO | RFCE y enrutamiento por umbral |
| R-03 | Declaración de montos errónea en facturas en divisa | Fiscal, legal | BR-005 | 4 | 3 | CRÍTICO | Bloquear la divisa hasta corregirla |
| R-04 | QR o código de seguridad impreso que no coincide con lo transmitido | Fiscal, reputacional | BR-006 | 4 | 3 | CRÍTICO | Sellado único |
| R-05 | Pérdida de la evidencia fiscal al dar de baja un cliente | Legal | BR-007, 022 | 4 | 3 | CRÍTICO | Retención legal y archivo WORM |
| R-06 | Imposibilidad de recibir e-CF por la vía oficial (B2B) | Regulatorio, comercial | BR-003, 004, 016, 027 | 4 | 4 | CRÍTICO | Módulo de recepción |
| R-07 | Solicitud PSFE inadmisible por falta de requisitos institucionales | Regulatorio | BR-008, 009 | 4 | 4 | CRÍTICO | Plan, fases 2 a 4 |
| R-08 | Firma fraudulenta en nombre de clientes si se compromete la clave de proceso | Seguridad, legal | BR-018, 021 | 4 | 2 | ALTO | KMS, servicio de firma aislado, step-up |
| R-09 | Documentos válidos marcados como rechazados (401 o 403) | Técnico, operativo | BR-010 | 3 | 3 | ALTO | Autenticar de nuevo y reintentar |
| R-10 | Compras con e-CF falsos o anulados en los libros y el 606 | Fiscal | BR-015 | 3 | 3 | ALTO | Verificación de firma y estado |
| R-11 | Transferencia internacional de datos fiscales de terceros sin base jurídica evaluada | Legal (Ley 172-13) | BR-015 | 3 | 3 | ALTO | Evaluación jurídica |
| R-12 | Modelo de custodia no admitido por la norma | Regulatorio, legal | BR-018 | 4 | 2 | ALTO | Dictamen sobre el art. 22 |
| R-13 | Caída prolongada que deja documentos abandonados en `ERROR` | Operativo, fiscal | BR-020 | 4 | 2 | ALTO | Alertas e informe de pendientes |
| R-14 | Decisiones de inversión tomadas sobre documentación interna optimista | Comercial | BR-024 | 2 | 3 | MEDIO | Corregir los documentos |
| R-15 | Recuperación ante desastres no demostrada | Operativo | BR-025 | 4 | 2 | ALTO | Ensayo de restauración |
| R-16 | Cambios normativos recientes no incorporados (DOC-05 06/11/2026, DOC-10 15/10/2026, DOC-01 16/10/2026) | Regulatorio | BLQ-01 | 3 | 3 | ALTO | Leerlos y contrastarlos primero |
