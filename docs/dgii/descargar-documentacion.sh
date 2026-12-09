#!/usr/bin/env bash
# Descarga la documentación oficial de e-CF listada en manifiesto.tsv, la coloca en su carpeta y
# registra su SHA-256 en hashes-sha256.tsv. Pensado para ejecutarse desde el equipo del usuario.
#
# Uso:
#   bash docs/dgii/descargar-documentacion.sh            # descarga lo que falte y calcula hashes
#   bash docs/dgii/descargar-documentacion.sh --solo-hash # no descarga: solo calcula hashes de los
#                                                         # archivos que usted guardó a mano
#
# Reglas que respeta (expediente de auditoría, §7.4):
#   - Nunca sobrescribe un original: si el archivo ya existe y la descarga trae otros bytes, la nueva
#     copia se guarda con la fecha de descarga en el nombre y ambas quedan registradas.
#   - No modifica el agente de usuario ni intenta rodear controles del portal. Si la DGII rechaza la
#     descarga automática (HTTP 403 de su servicio de seguridad), descargue el archivo con el
#     navegador, guárdelo en la carpeta indicada en el manifiesto con el nombre que muestra la URL, y
#     vuelva a ejecutar con --solo-hash.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANIFEST="$DIR/manifiesto.tsv"
HASHES="$DIR/hashes-sha256.tsv"
TODAY="$(date -u +%Y-%m-%d)"
ONLY_HASH="${1:-}"

[ -f "$HASHES" ] || printf 'id\tarchivo\tsha256\tbytes\tfecha_registro_utc\tresultado\n' > "$HASHES"

urldecode() { python3 -c 'import sys,urllib.parse;print(urllib.parse.unquote(sys.argv[1]))' "$1"; }

tail -n +2 "$MANIFEST" | while IFS=$'\t' read -r id folder title modified url; do
  name="$(urldecode "$(basename "$url")")"
  target="$DIR/$folder/$name"
  result="existente"

  if [ "$ONLY_HASH" != "--solo-hash" ]; then
    tmp="$(mktemp)"
    code="$(curl -sS -L -o "$tmp" -w '%{http_code}' "$url" || echo 000)"
    if [ "$code" != "200" ] || grep -qi 'Acceso Denegado' "$tmp" 2>/dev/null; then
      result="bloqueado_http_$code"
      rm -f "$tmp"
    elif [ ! -f "$target" ]; then
      mv "$tmp" "$target"; result="descargado"
    elif cmp -s "$tmp" "$target"; then
      rm -f "$tmp"; result="sin_cambios"
    else
      versioned="${target%.*}.$TODAY.${target##*.}"
      mv "$tmp" "$versioned"; target="$versioned"; result="nueva_version"
    fi
  fi

  if [ -f "$target" ]; then
    sum="$(sha256sum "$target" | cut -d' ' -f1)"
    size="$(wc -c < "$target" | tr -d ' ')"
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$id" "${target#$DIR/}" "$sum" "$size" "$(date -u +%FT%TZ)" "$result" >> "$HASHES"
    echo "$id  $result  ${target#$DIR/}"
  else
    printf '%s\t%s\t\t\t%s\t%s\n' "$id" "$folder/$name" "$(date -u +%FT%TZ)" "${result/existente/ausente}" >> "$HASHES"
    echo "$id  ${result/existente/ausente}  $folder/$name   <- descárguelo con el navegador"
  fi
done
