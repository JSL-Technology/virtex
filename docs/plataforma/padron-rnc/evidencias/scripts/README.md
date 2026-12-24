# Scripts de las mediciones

Estos scripts produjeron los archivos de [../mediciones/](../mediciones/). Se ejecutaron el 20/12/2026, en
el entorno que describe [entorno.txt](../mediciones/entorno.txt).

## Reglas de seguridad

- **El archivo de la DGII es un dato no confiable.**
  - Se extrae en una carpeta nueva y vacía, fuera del repositorio.
  - Los scripts viven en otra carpeta y reciben las rutas como argumentos.
  - Python se ejecuta siempre con `-I` (modo aislado) y nunca desde la carpeta de datos.
- **Las salidas intermedias traen datos personales y nunca se versionan.** Son la lista de identificadores
  (`ids.txt`), la de rechazos (`fallas.txt` y el JSON del validador, con su lista `failing`) y el TSV del
  laboratorio. Se borran al terminar, igual que la base `rnc_lab`.

## Qué hace cada script

| Script | Qué hace | Salida que se versiona |
|---|---|---|
| [perfil-agregado.py](perfil-agregado.py) | Lee el CSV tal como lo publica la DGII y lo cuenta. Imprime solo agregados y nombres de empresas (RNC que empiezan por 1 o 4). Escribe todos los identificadores en un archivo aparte para el validador. Si recibe la lista de rechazos, la cruza con el estado de cada contribuyente | [perfil-agregado.txt](../mediciones/perfil-agregado.txt) |
| [validate-ids.ts](validate-ids.ts) | Pasa cada identificador por `isValidDominicanTaxId`, importado del código de VIRTEX | Su salida trae cédulas. Se resumió, solo con agregados y los RNC de empresas, en [validador-virtex.json](../mediciones/validador-virtex.json) |
| [comparar-excepciones.py](comparar-excepciones.py) | Compara las listas de excepciones de python-stdnum con el padrón y con los rechazos. Las lee con `ast`, sin ejecutarlas | [excepciones-python-stdnum.txt](../mediciones/excepciones-python-stdnum.txt) |
| [to_tsv.py](to_tsv.py) | Convierte el CSV a TSV para el laboratorio | Ninguna: el TSV trae datos personales |
| [lab.sql](lab.sql) | Carga el TSV en PostgreSQL, crea el índice de trigramas y mide las consultas | [laboratorio-postgresql.txt](../mediciones/laboratorio-postgresql.txt) |
| [exploratorios/](exploratorios/) | Las primeras exploraciones (`profile*.py` y `probe*.py`), conservadas como registro | Ninguna. **Su salida puede imprimir datos personales**, así que no se versiona |

## Orden y comandos

Desde la raíz del repositorio:

```bash
DATOS=$(mktemp -d)                                   # carpeta nueva y vacía, fuera del repositorio
SALIDA=$(mktemp -d)                                  # aquí quedan las mediciones nuevas, para compararlas
unzip -q RNC_CONTRIBUYENTES_1.zip -d "$DATOS"
CSV="$DATOS/RNC_Contribuyentes_Actualizado_19_Dic_2026.csv"
E=docs/plataforma/padron-rnc/evidencias/scripts

# 1. Todos los identificadores (el perfil sin cruce no se guarda)
python3 -I "$E/perfil-agregado.py" "$CSV" "$DATOS/ids.txt" > /dev/null

# 2. El validador de VIRTEX sobre cada identificador
npx --no-install esbuild "$E/validate-ids.ts" --bundle --platform=node --log-level=warning \
  --outfile="$DATOS/validate-ids.cjs"
node "$DATOS/validate-ids.cjs" "$DATOS/ids.txt" > "$DATOS/validador.json"
python3 -I -c "import json, sys; d = json.load(open(sys.argv[1])); open(sys.argv[2], 'w').write('\n'.join(d['failing']) + '\n')" \
  "$DATOS/validador.json" "$DATOS/fallas.txt"

# 3. El perfil con el cruce (equivale a mediciones/perfil-agregado.txt)
python3 -I "$E/perfil-agregado.py" "$CSV" "$DATOS/ids.txt" "$DATOS/fallas.txt" > "$SALIDA/perfil-agregado.txt"

# 4. Las excepciones de python-stdnum (equivale a mediciones/excepciones-python-stdnum.txt)
#    rnc.py y cedula.py se descargan aparte, en "$DATOS", y se comprueban con su SHA-256
#    (../terceros/README.md). Traen datos personales: no se copian al repositorio.
python3 -I "$E/comparar-excepciones.py" "$DATOS/rnc.py" "$DATOS/cedula.py" "$DATOS/ids.txt" "$DATOS/fallas.txt" \
  > "$SALIDA/excepciones-python-stdnum.txt"

# 5. El laboratorio (equivale a mediciones/laboratorio-postgresql.txt)
python3 -I "$E/to_tsv.py" "$CSV" "$DATOS/rnc.tsv"
#    Una copia de lab.sql con la ruta del TSV nuevo (psql no sustituye variables dentro de \copy).
sed "s|/tmp/claude-0/s/021675561940/scratchpad/dgii-rnc/rnc.tsv|$DATOS/rnc.tsv|" "$E/lab.sql" > "$DATOS/lab.sql"
#    Se ejecuta como un usuario que pueda crear bases de datos; en la sesión, postgres.
psql -X -q -f "$DATOS/lab.sql" > "$SALIDA/laboratorio-postgresql.txt" 2>&1

# 6. Comparar con lo versionado. Los conteos deben coincidir; los tiempos del laboratorio, no.
diff "$SALIDA/perfil-agregado.txt" docs/plataforma/padron-rnc/evidencias/mediciones/perfil-agregado.txt

# 7. Limpieza: la base del laboratorio y todo lo que trae datos personales
psql -X -q -c 'DROP DATABASE rnc_lab'
rm -rf "$DATOS"
#    Antes de copiar algo de "$SALIDA" al repositorio, repetir la búsqueda de datos personales
#    que describe ../README.md: con otra versión del padrón, la búsqueda por nombre del laboratorio
#    podría devolver personas.
```

## Notas

- **`lab.sql` se conserva tal como se ejecutó.** Su `\copy` lleva la ruta del TSV en el área temporal de la
  sesión. Para repetirlo hay que cambiar esa ruta, porque psql no sustituye variables dentro de `\copy`.
  La salida versionada no incluye la última línea del registro de la sesión (`EXIT 0`).
- **`to_tsv.py` corrigió los caracteres dañados solo para el laboratorio**, que medía rendimiento. Con la
  decisión del 20-12-2026, VIRTEX no corrige valores: el archivo se sube ya corregido (sección 6.4 del
  padrón).
- **`validate-ids.ts` importa el validador por una ruta relativa desde esta carpeta** y se empaqueta con el
  esbuild del repositorio. Desde aquí reproduce el resultado: 803,417 identificadores, 5 RNC y 40 cédulas
  rechazados, y 1 identificador de otra longitud.
