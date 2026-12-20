# El archivo de la DGII

El archivo no está en el repositorio. Esta página guarda lo necesario para identificarlo y comprobar que
las mediciones se hicieron sobre él.

| Dato | Valor |
|---|---|
| Archivo recibido | `RNC_CONTRIBUYENTES_1.zip`, aportado por el responsable del producto para este análisis |
| Tamaño del ZIP | 26,839,201 bytes |
| SHA-256 del ZIP | `aec475d7f3d760ebe46698b34d419500fd3ea8c7d5099d330617d3a77006dde3` |
| Contenido | Un solo archivo, `RNC_Contribuyentes_Actualizado_19_Dic_2026.csv` |
| Tamaño del CSV | 117,417,444 bytes (26,838,959 comprimido, con deflate) |
| SHA-256 del CSV | `ccb5efaeef5e470712f98d23d1c6ce57d5deedff93ccb5a63faddcb1afc0e0c5` |
| CRC-32 del CSV, según el ZIP | `ba50cdaa` |
| Fecha del CSV dentro del ZIP | 19/12/2026 05:01:39 UTC |
| Codificación y separador | ISO-8859-1, separado por comas, con encabezado |
| Columnas | RNC · RAZÓN SOCIAL · ACTIVIDAD ECONÓMICA · FECHA DE INICIO OPERACIONES (DD/MM/AAAA) · ESTADO · RÉGIMEN DE PAGO |
| Filas | 803,417, sin identificadores repetidos ni filas mal formadas |

## Cómo se trató

- Se extrajo en una carpeta nueva y vacía del área temporal de la sesión, fuera del repositorio. Se borró
  al terminar las mediciones. El ZIP original quedó donde se subió.
- Todo script que lo leyó se ejecutó desde otra carpeta, con Python en modo aislado (`-I`).
- Para el laboratorio se cargó en una base de PostgreSQL de prueba (`rnc_lab`). El 20/12/2026 se comprobó
  que esa base ya no existe.

## Por qué no se versiona

- **Trae datos personales.** Contiene el nombre, el número y la actividad de 296,340 personas: 294,541 con
  cédula y 1,799 con un RNC que empieza por 5. Son datos personales protegidos por la Ley 172-13.
- **En git no se puede borrar de verdad.** Quedaría para siempre en el historial y en cada clon, fuera del
  control de acceso, la retención y la eliminación que exige esa ley. Quitarlo después obliga a reescribir
  el historial, y las copias que ya existan no se recuperan.
- **Las pruebas no lo necesitan.** Usan un padrón sintético `QA-` (sección 6.8 del padrón).
- **En producción vive en otro sitio.** El archivo se guarda en el almacenamiento de objetos de la
  plataforma, cifrado y con su retención (sección 9 del padrón).

## El archivo que se suba a VIRTEX

El responsable del producto lo sube ya corregido (decisión del 20-12-2026), y VIRTEX lo toma como correcto
e íntegro. Las huellas de esta página identifican el original de la DGII; el archivo corregido tendrá otras.
Cada subida guarda la suya en la bitácora de cargas (sección 6.4 del padrón).

## Cómo repetir las mediciones

Los pasos están en [scripts/README.md](scripts/README.md). Con el mismo ZIP, la huella del CSV extraído
debe coincidir con la de esta página.
