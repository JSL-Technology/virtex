# Documentación oficial de la DGII (copias de referencia)

Estas carpetas guardan las copias originales de la documentación de facturación electrónica
publicada por la DGII y la normativa aplicable. **Hoy están vacías:** el portal de la DGII rechazó la
descarga automática desde el entorno de la auditoría (HTTP 403 de su servicio de seguridad). El
detalle está en [`docs/auditoria-dgii/DOCUMENTACION_OFICIAL.md`](../auditoria-dgii/DOCUMENTACION_OFICIAL.md).

| Carpeta | Contenido |
| --- | --- |
| `normativa/` | Leyes, decretos, normas generales |
| `especificaciones/` | Informe técnico, formatos XML, contingencia, representación impresa |
| `xsd/` | Esquemas XSD oficiales |
| `servicios-web/` | Descripciones técnicas de los servicios de la DGII y de los emisores |
| `firma-digital/` | Firmado de e-CF y app de firma |
| `certificacion/` | Procesos de certificación de emisor y PSFE |
| `formularios/` | FI-GDF-017 y otros |
| `avisos/` | Avisos y comunicaciones |
| `otros/` | Guías e instructivos |

Para llenarlas: `bash docs/dgii/descargar-documentacion.sh` (o descarga manual con el navegador y
luego `--solo-hash`). Los originales no se sobrescriben nunca; cada archivo queda con su SHA-256 en
`hashes-sha256.tsv`.
