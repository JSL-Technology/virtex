# Archivos de terceros

Copias de archivos públicos, descargadas el 20/12/2026 de forma anónima desde `raw.githubusercontent.com`,
`packagist.org` y `pypi.org`. Cada una va con su licencia. Respaldan la sección 4 del padrón (qué hacen
las librerías y los servicios de terceros) y la nota sobre `DGII_RNC.zip` de la sección 1. Sus huellas
están en [../SHA256SUMS.txt](../SHA256SUMS.txt).

| Archivo | Fuente | Licencia | Qué respalda |
|---|---|---|---|
| [python-stdnum/ncf.py](python-stdnum/ncf.py) | https://raw.githubusercontent.com/arthurdejong/python-stdnum/master/stdnum/do/ncf.py | LGPL 2.1 o posterior | Que la validez de un NCF en papel solo se consulta en la web de la DGII (`ncf.aspx`, línea 215), sin API |
| [python-stdnum/COPYING](python-stdnum/COPYING) | https://raw.githubusercontent.com/arthurdejong/python-stdnum/master/COPYING | — | La licencia de python-stdnum |
| [python-stdnum/README.md](python-stdnum/README.md) | https://raw.githubusercontent.com/arthurdejong/python-stdnum/master/README.md | LGPL 2.1 o posterior | Los formatos de RD que cubre: cédula, NCF y RNC (líneas 77 a 79) |
| [ConsultasDgii/README.md](ConsultasDgii/README.md) | https://raw.githubusercontent.com/wrobirson/ConsultasDgii/master/README.md | MIT | Librería .NET que consulta RNC, cédulas, NCF y e-NCF a través del sitio web de la DGII |
| [ConsultasDgii/LICENSE](ConsultasDgii/LICENSE) | https://raw.githubusercontent.com/wrobirson/ConsultasDgii/master/LICENSE | MIT (2020, wrobirson) | Su licencia |
| [RNCImporter/README.md](RNCImporter/README.md) | https://raw.githubusercontent.com/DiomedesDominguez/RNCImporter/master/README.md | Ms-PL | Prueba de concepto que carga en SQL Server el `DGII_RNC.zip` oficial, separado por `\|` y con dobles espacios en algunos registros |
| [RNCImporter/LICENSE](RNCImporter/LICENSE) | https://raw.githubusercontent.com/DiomedesDominguez/RNCImporter/master/LICENSE | Ms-PL | Su licencia |
| [packagist/ronaldmirabal-consultas-dgii-rnc.json](packagist/ronaldmirabal-consultas-dgii-rnc.json) | https://packagist.org/packages/ronaldmirabal/consultas-dgii-rnc.json | MIT | Paquete de Laravel que consulta el estado del RNC leyendo la web de la DGII (requiere `symfony/dom-crawler`). Su última versión, la 1.0.2, es del 19/11/2025, y la rama `dev-main` se actualizó el 12/01/2026. Tenía 12 descargas. **Copia con el correo del autor omitido** (ver abajo) |
| [pypi/dgii-rnc.json](pypi/dgii-rnc.json) | https://pypi.org/pypi/dgii-rnc/json | MIT | Librería que carga `DGII_RNC.zip`: 735,018 filas y 7 columnas, con `NOMBRE_COMERCIAL`. Versión 0.6 del 17/12/2024, de Luis C Garcia (github.com/lcgarc1a/dgii_rnc). Requiere polars, selenium y webdriver-manager |

### Único cambio a una copia

En el JSON de packagist, el correo personal del autor del paquete aparecía 4 veces (`authors[].email`, una
por versión). Se reemplazó por `<omitido>` porque es un dato personal y no respalda nada. El resto del
archivo es idéntico al descargado, y su huella en [../SHA256SUMS.txt](../SHA256SUMS.txt) es la de esta
copia. El original se descarga de la URL de la tabla.

## Citados por referencia, sin copia

Estos dos archivos de python-stdnum se descargaron y se leyeron, pero no se copian al repositorio. Sus
listas de excepciones al dígito verificador traen datos de personas.

| Archivo | Fuente | Bytes | SHA-256 | Por qué no se copia |
|---|---|---:|---|---|
| `stdnum/do/rnc.py` (Copyright 2015-2024 Arthur de Jong, LGPL 2.1 o posterior) | https://raw.githubusercontent.com/arthurdejong/python-stdnum/master/stdnum/do/rnc.py | 7,708 | `05426e0e619fed8da8aada14db37ad89bce20511dc932144a426fdbf9a545546` | Su lista de 23 excepciones trae 16 RNC de personas (empiezan por 5) |
| `stdnum/do/cedula.py` (Copyright 2015-2019 Arthur de Jong, LGPL 2.1 o posterior) | https://raw.githubusercontent.com/arthurdejong/python-stdnum/master/stdnum/do/cedula.py | 10,651 | `d97bf4e9cd1881fcee36bca4b59c03b103d408ec7c12659b80d9857a3c623939` | Su lista de excepciones trae 578 cédulas |

La rama `master` cambia. Para comparar con la misma versión, la huella de lo descargado debe coincidir con
la de la tabla.

### Fragmentos de `rnc.py` que no traen datos personales

Muestran el servicio que usa la app móvil de la DGII. La sección 4 del padrón lo cita como otra vía de
consulta, y la sección 10 dice que no se sabe si sigue funcionando.

```python
# Línea 57: el servicio SOAP de la app móvil de la DGII
dgii_wsdl = 'https://www.dgii.gov.do/wsMovilDGII/WSMovilDGII.asmx?WSDL'
```

```python
# Líneas 104 a 112: los campos que devuelve el servicio y su traducción
translation = {
    'RGE_RUC': 'rnc',
    'RGE_NOMBRE': 'name',
    'NOMBRE_COMERCIAL': 'commercial_name',
    'CATEGORIA': 'category',
    'REGIMEN_PAGOS': 'payment_regime',
    'ESTATUS': 'status',
    'RNUM': 'result_number',
}
```

```python
# Líneas 150 a 156: consulta por número (check_dgii)
client = get_soap_client(dgii_wsdl, timeout=timeout, verify=verify)
result = client.GetContribuyentes(
    value=number,
    patronBusqueda=0,   # search type: 0=by number, 1=by name
    inicioFilas=1,      # start result (1-based)
    filaFilas=1,        # end result
    IMEI='')
```

```python
# Líneas 205 a 211: búsqueda por nombre (search_dgii)
client = get_soap_client(dgii_wsdl, timeout=timeout, verify=verify)
results = client.GetContribuyentes(
    value=keyword,
    patronBusqueda=1,       # search type: 0=by number, 1=by name
    inicioFilas=start_at,   # start result (1-based)
    filaFilas=end_at,       # end result
    IMEI='')
```

Ese servicio devuelve el nombre comercial y la categoría, que el CSV medido no trae. Pero consultarlo por
cada número enviaría a la DGII, en línea, los clientes y proveedores de cada tenant, y no hay garantía de
que siga disponible. Por eso el diseño no depende de él (sección 4 del padrón).
