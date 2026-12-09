# Arquitectura objetivo para e-CF y PSFE

Esta es una propuesta. Se basa en las brechas comprobadas y respeta lo que ya funciona (outbox,
RLS, regímenes como adaptadores). No sustituye esas piezas: les añade lo que falta. Las decisiones
que dependen de la norma están marcadas como pendientes de dictamen.

## 1. Principios

1. **Un comprobante se sella una vez.** Lo que se imprime es lo que se transmite (BR-006).
2. **Validar contra el XSD oficial antes de firmar**, y repetirlo en CI con muestras de todos los tipos (BR-001).
3. **La evidencia fiscal no pertenece al ciclo de vida del inquilino:** archivo inmutable con retención legal (BR-007, BR-022).
4. **Emisor y receptor son dos caras del mismo servicio PSFE**, multiinquilino y direccionado por RNC (BR-003).
5. **La clave de firma nunca está en claro fuera de un límite controlado** (BR-018).

## 2. Componentes

```mermaid
flowchart LR
  subgraph API[Monolito modular]
    INV[invoices] --> OB[Outbox fiscal]
    OB --> B[Constructores: e-CF, RFCE, ARECF, ACECF, ANECF]
    B --> X[Validador XSD oficial]
    X --> S[Servicio de firma]
    OB --> T[Transporte DGII: rutas y umbrales según DOC-04]
  end
  subgraph REC[Recepción PSFE, pública]
    A1[/fe/autenticacion: semilla/] --> A2[/fe/recepcion/ecf/]
    A2 --> V2[XSD + firma + RNC + duplicados] --> AR[Emitir ARECF]
    A3[/fe/aprobacioncomercial/]
  end
  S -->|operación de firma| K[(KMS/HSM o entidad de certificación)]
  OB --> W[(Archivo WORM: XML, respuestas, acuses, SHA-256)]
  A2 --> W
  T --> DGII[(DGII)]
  REC <-- emisores de terceros --> EXT[(Otros emisores)]
```

- **Outbox:** se conserva. Cambios: (a) estados `SEALED` y `TRANSMITTED`, distintos; (b) tabla de
  intentos `fiscal_submission_attempts`, solo de inserción, con la respuesta de cada uno; (c) un 401
  o un 403 autentica de nuevo y reintenta (BR-010).
- **Constructores:** uno por formato, cada uno generado o comprobado contra su XSD, con una matriz
  de obligatoriedad por tipo de e-CF.
- **Recepción PSFE:** un servicio sin estado y escalable horizontalmente. Rutas por RNC del receptor
  (`/fe/{rnc}/…` o subdominio por cliente, según lo que fije DOC-03). Límites de tamaño y de tasa;
  verificación de firma y de cadena; la escritura en el archivo ocurre **antes** de responder el ARECF.
- **Archivo:** almacenamiento de objetos con bloqueo de objetos (modo cumplimiento) y retención por
  la fecha del documento; SHA-256 del XML guardado también en la base. Tras la baja de un inquilino
  se conserva el archivo, y se le entrega una exportación completa.

## 3. Custodia de certificados (recomendación, pendiente de dictamen jurídico)

| Opción | Descripción | Seguridad | Viabilidad SaaS | Encaje regulatorio |
| --- | --- | --- | --- | --- |
| A · Control del titular | El contribuyente firma con su propio dispositivo o agente | Alta | Baja: no hay firma desatendida para POS ni para lotes | Probablemente admisible |
| B · Custodia del proveedor (actual) | El PSFE guarda el PKCS#12 y firma | Depende de los controles; hoy, una clave de proceso | Alta | **Por confirmar con el art. 22 del Decreto 587-24** |
| C · Entidad de certificación autorizada por INDOTEL | Firma remota o custodia por la entidad, mediante una API | Alta (HSM de la entidad) | Media-alta | Probablemente el más defendible, sujeto a contrato |

**Recomendación del equipo auditor:**
1. Pedir un **dictamen jurídico sobre el art. 22** antes de invertir.
2. Mientras tanto, **endurecer B** como mínimo indispensable: clave maestra en KMS con cifrado de
   sobre por inquilino (una clave de datos por certificado), firma en un servicio aislado con
   permisos IAM propios, registro inmutable de cada operación de firma, step-up para subir y
   sustituir certificados (BR-021), consentimiento expreso del contribuyente en el contrato, y
   revocación y rotación documentadas.
3. Si el dictamen restringe la custodia por el proveedor, migrar a **C** detrás de la misma
   interfaz `sign()`. El diseño actual, en el que el adaptador pide la firma a un servicio, lo
   permite sin tocar los constructores.

## 4. Lo que no hace falta cambiar

El monolito modular, RLS, el outbox con claim y lease, el bloqueo de secuencias, la separación de
efectos externos por entorno y el patrón de adaptadores por régimen son sólidos y están probados
(TEST-004, TEST-010, TEST-021, TEST-022).
