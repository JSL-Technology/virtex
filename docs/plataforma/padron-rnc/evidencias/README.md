# Evidencias del padrón RNC de la DGII

**Fecha:** 2026-12-20. Respaldan [el padrón RNC de la DGII](../README.md),
[ADR-0031](../../../arquitectura/adr/0031-padron-de-contribuyentes-dgii.md) y las cifras del padrón que
cita [VIRTEX Business Network](../../business-network/README.md).

**Regla de esta carpeta: solo agregados.**

- Ningún archivo trae cédulas, ni números o nombres de personas con RNC (los que empiezan por 5).
- Los únicos RNC y nombres que aparecen son de empresas, del Estado y de entidades sin fines de lucro (RNC
  que empiezan por 1 o 4), además del RNC de 8 dígitos.
- Se comprobó buscando números de 11 dígitos (también con guiones) y de 9 dígitos que empiezan por 5. No
  apareció ninguno.
- También se buscaron correos. Solo quedan direcciones de proyectos, como la lista de correo de
  python-stdnum. El correo personal del autor de un paquete se omitió de su copia
  ([terceros/README.md](terceros/README.md)).

El archivo de la DGII no está aquí. [archivo-dgii.md](archivo-dgii.md) explica por qué y guarda su nombre,
su tamaño y sus huellas.

## Qué hay y qué respalda cada archivo

| Archivo | Qué es | Qué respalda |
|---|---|---|
| [mediciones/perfil-agregado.txt](mediciones/perfil-agregado.txt) | Perfil del archivo completo: filas, longitudes, estados, regímenes, tipos, actividades, fechas, caracteres dañados, empresas conocidas y cruce con el validador de VIRTEX | Secciones 1 y 2 del padrón y los conteos de ADR-0031 y de Business Network (por ejemplo, las 296,340 personas) |
| [mediciones/validador-virtex.json](mediciones/validador-virtex.json) | Resultado de pasar `isValidDominicanTaxId` por los 803,417 identificadores: 45 rechazos (5 RNC de empresas y 40 cédulas, estas solo en agregado) y 1 identificador de otra longitud | Sección 2 del padrón (el hallazgo) |
| [mediciones/excepciones-python-stdnum.txt](mediciones/excepciones-python-stdnum.txt) | Las listas de excepciones de python-stdnum comparadas con el padrón y con los rechazos de VIRTEX | Sección 2: la confirmación externa |
| [mediciones/laboratorio-postgresql.txt](mediciones/laboratorio-postgresql.txt) | Salida del laboratorio en PostgreSQL 16: tiempos de carga y de índice, tamaños y planes de consulta | Sección 8 del padrón y el tamaño por celda de ADR-0031 |
| [mediciones/entorno.txt](mediciones/entorno.txt) | Versiones de Python, Node.js, PostgreSQL y del código de VIRTEX que se usaron | Que todo lo anterior se puede repetir |
| [scripts/](scripts/README.md) | Los scripts que produjeron las mediciones, con su orden y sus comandos | — |
| [terceros/](terceros/README.md) | Copias de archivos públicos de librerías de terceros, con su URL, su licencia y su huella | Sección 4 del padrón (las APIs de terceros) y la nota sobre `DGII_RNC.zip` |
| [archivo-dgii.md](archivo-dgii.md) | Nombre, tamaño, huellas y formato del archivo de la DGII, y por qué no se versiona | Sección 9 del padrón |
| [SHA256SUMS.txt](SHA256SUMS.txt) | Huellas SHA-256 de los 24 archivos de `mediciones/`, `scripts/` y `terceros/`. No incluye `scripts/README.md` ni `terceros/README.md`, que describen la evidencia y pueden corregirse sin que ella cambie | La integridad de esta carpeta |

Las cifras se midieron sobre el archivo original de la DGII. El que se suba a VIRTEX llega ya corregido
(decisión del 20-12-2026, sección 6.4 del padrón), así que los caracteres dañados que cuenta el perfil
describen el original, no lo que VIRTEX guardará.

## Cómo comprobar las huellas

```bash
cd docs/plataforma/padron-rnc/evidencias
sha256sum -c SHA256SUMS.txt
```

## Lo que no está aquí

- **El archivo de la DGII**, que trae datos personales de 296,340 personas. Ver
  [archivo-dgii.md](archivo-dgii.md).
- **Los archivos intermedios con datos personales**: la lista de identificadores, la de rechazos con sus
  números y el TSV del laboratorio. Se crearon en una carpeta temporal fuera del repositorio y se borraron
  al terminar, junto con la base de PostgreSQL del laboratorio. Al 20/12/2026 se comprobó que no queda
  ninguno.
- **`rnc.py` y `cedula.py` de python-stdnum.** Sus listas de excepciones traen 16 RNC de personas (empiezan
  por 5) y 578 cédulas. Se citan por URL y huella en [terceros/README.md](terceros/README.md), junto con los
  fragmentos que no traen datos personales.
- **Las páginas y documentos de la DGII y de la competencia que no se pudieron descargar desde la sesión.**
  Están en la [lista de fuentes por descargar](../../fuentes-por-descargar.md).
- **Las búsquedas web**, en [busquedas-web-2026-12-20.md](../../busquedas-web-2026-12-20.md).
