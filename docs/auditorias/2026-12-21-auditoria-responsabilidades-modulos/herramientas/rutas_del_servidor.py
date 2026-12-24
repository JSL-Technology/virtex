#!/usr/bin/env python3
"""Compara las direcciones de pantalla que envía el servidor con las rutas que existen en el cliente.

Uso: python3 -I rutas_del_servidor.py <raíz-del-repo> <inventario-ui.json> <salida.json>

Lee `route`, `link`, `url`, `href` y `path` con una dirección escrita («/algo/${id}») en el código de
producción de la API. No es el cliente HTTP: descarta las rutas de la propia API y las de terceros.
"""
import json
import os
import re
import sys

ASIGNA = re.compile(r"\b(route|link|href|clientRoute|actionUrl|screen)\s*[:=]\s*[`'\"](/[^`'\"\s]*)[`'\"]")
DEVUELVE = re.compile(r"(?:=>|return|\?|:)\s*[`'\"](/(?:accounting|invoices|sales|contacts|accounts-payable|purchasing|inventory|hcm|payroll|masters|reports|documents|workflows|my-work|settings|journal-entries|treasury|customers|suppliers|analytics|bi|notifications)[^`'\"\s]*)[`'\"]")


def patron(ruta: str) -> re.Pattern:
    return re.compile('^' + re.sub(r':[A-Za-z]+', r'[^/]+', ruta) + '/?$')


def main() -> None:
    raiz, inventario, salida = sys.argv[1:4]
    cliente = {r['path'] for m in json.load(open(inventario, encoding='utf-8'))['modulos'] for r in m['rutas']}
    patrones = [patron(r) for r in cliente]
    base = os.path.join(raiz, 'apps/backend/api/src/app')
    vistas = []
    for carpeta, _, archivos in os.walk(base):
        for nombre in sorted(archivos):
            if not nombre.endswith('.ts') or nombre.endswith('.spec.ts'):
                continue
            ruta = os.path.join(carpeta, nombre)
            for n, linea in enumerate(open(ruta, encoding='utf-8'), 1):
                if linea.lstrip().startswith(('*', '//', '@')):
                    continue
                for m in {x.group(x.lastindex) for x in list(ASIGNA.finditer(linea)) + list(DEVUELVE.finditer(linea))}:
                    limpia = re.sub(r'\$\{[^}]*\}', 'x', m).split('?')[0].split('#')[0]
                    vistas.append({'archivo': os.path.relpath(ruta, raiz), 'linea': n, 'direccion': m,
                                   'existe': any(p.match(limpia) for p in patrones)})
    json.dump(vistas, open(salida, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    rotas = [v for v in vistas if not v['existe']]
    print(f"{len(vistas)} direcciones; {len(rotas)} sin pantalla")
    for v in rotas:
        print(f"  {v['archivo'].replace('apps/backend/api/src/app/', '')}:{v['linea']}  {v['direccion']}")


main()
