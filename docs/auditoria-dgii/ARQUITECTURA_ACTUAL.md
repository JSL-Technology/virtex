# Arquitectura actual (tal como está en `df1edb40`)

## 1. Estilo

Un **monolito modular** NestJS (un proceso de API con ~77 módulos y fronteras comprobadas por
`verify:boundaries`), un cliente Angular, un POS Angular aparte, un shell Electron y un motor de IA
en Python. PostgreSQL es la única base, compartida por todos los inquilinos, con aislamiento por
**Row-Level Security forzado**; Redis respalda la caché, el limitador y BullMQ. Para la etapa actual
es una arquitectura adecuada: los servicios fiscales no necesitan microservicios para escalar, sino
un outbox correcto, recepción escalable horizontalmente y almacenamiento de archivos inmutable.

## 2. Flujo de emisión e-CF actual

```mermaid
sequenceDiagram
  participant U as Usuario / POS
  participant INV as invoices
  participant R as fiscal-range (FOR UPDATE)
  participant OB as Outbox fiscal_submissions
  participant AD as DgiiRegimeAdapter
  participant V as Bóveda de certificados
  participant D as DGII (TesteCF/CerteCF/Prod)
  U->>INV: emitir factura
  INV->>R: tomar el siguiente e-NCF
  INV->>OB: registrar la obligación (UNIQUE invoice_id)
  OB->>OB: claim con lease (un solo proceso gana)
  OB->>AD: build (validador propio, sin XSD)
  OB->>V: descifrar PKCS#12 (clave de proceso)
  OB->>AD: seal (XMLDSig, código de seguridad, QR)
  OB->>OB: guardar el payload (se sobrescribe en cada intento)
  AD->>D: semilla → token (en caché por inquilino y ambiente)
  AD->>D: E32 → recepcionfc · resto → recepcion (multipart)
  D-->>AD: trackId / estado
  OB->>D: sondeo de estado hasta un veredicto terminal
```

Puntos débiles marcados en el diagrama: validador sin XSD (BR-001), ruta del E32 (BR-002),
sobrescritura en cada intento (BR-006) y custodia de la clave (BR-018).

## 3. Flujo de recepción actual

No hay recepción fiscal. Un usuario sube el archivo del proveedor (PDF, foto o XML) a cuentas por
pagar, y un modelo de IA extrae los campos para proponer la factura de compra (BR-015).

## 4. Datos

- `fiscal_submissions`: una fila por factura; guarda `payload` (XML firmado), `response` (jsonb),
  `tracking_id`, `document_key` (código de seguridad) y `verification_url` (QR).
- `fiscal_document_ranges`: rangos autorizados con su cursor, restricciones de límites y un índice
  único de rango activo por tipo y serie.
- `fiscal_document_events`: ACECF y ANECF.
- `signing_certificates`: PKCS#12 y su contraseña, cifrados.
- Todas con RLS forzado y FK a `organizations` con `ON DELETE CASCADE` (BR-007).

## 5. Infraestructura

No hay IaC en el repositorio. `docs/DEPLOYMENT.md` describe la topología (API y cliente en el mismo
origen, S3 fuera de desarrollo) y `docs/arquitectura/06-*.md` fija objetivos de operación. Nada de
eso se pudo verificar (BLQ-03).
