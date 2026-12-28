#!/usr/bin/env python3
"""Acciones con consecuencias: cuáles preguntan antes, cuáles tienen un segundo paso y cuáles se ejecutan al pulsar.

Uso: python3 -I acciones_sin_preguntar.py <repo> <acciones.json> <salida.json>

Toma las acciones que escriben en la API (acciones_vs_permisos.mjs) y agrupa las de cada pantalla por operación: el botón que
abre un panel y el que confirma dentro de él son una sola acción. Después mira cuatro barreras:
  pregunta      el componente abre un diálogo de confirmación, o usa el borrado seguro
  segundo paso  la llamada sale de un panel o diálogo que hubo que abrir antes
  contraseña    la ruta de la API exige volver a autenticarse (@RequireStepUp)
  al pulsar     ninguna de las tres
"""
import json
import os
import re
import sys

repo, entrada, salida = sys.argv[1:4]
API = os.path.join(repo, 'apps/backend/api/src/app')
CLIENTE = 'apps/core/client-web/src/app/'
CLASES = [
    ('Eliminar', r'^DELETE '),
    ('Anular o deshacer', r'/(void|cancel|reverse|annul|undo|undo-automatic|reopen|deactivate|disable|revoke|unpost|unpublish|block-and-logout|force-logout|reset-password)$'),
    ('Pagar', r'/(pay|disburse|mark-paid)$'),
    ('Cerrar', r'/(close|close-period|year-end|lock)$'),
    ('Decidir', r'/(approve|reject|accept|decline|award)$'),
    ('Enviar fuera', r'/(send|remind|resend|dispatch|deliver|retry)$'),
    ('Contabilizar o emitir', r'/(post|issue|submit|confirm|receive|capitalize|run|dispose|apply|commit|credit-note|debit-note|reissue)$'),
]
# Escriben, pero no tienen consecuencias: cálculos, vistas previas, conversación con el asistente y revisiones de anomalías.
SIN_CONSECUENCIAS = re.compile(
    r'/(preview|search|validate|compose|test|resolve-variables|plan)\b|/pin\b|/ai/(copilot|anomalies|close-assistant)|/auth/|/consolidation/run'
    r'|/einvoicing/invoices/:\w+/submit|^(PATCH|PUT|GET|abrir) ')
# El mismo método sirve para guardar el borrador y para emitir; guardar no emite.
NO_ES = {('features/invoices/new/new.page.html', 'saveDraft()')}
# Lo que el programa no puede deducir, comprobado leyendo el componente.
A_MANO = {('features/invoices/detail/detail.page.html', 'POST /invoices/:id/cancel'): 'segundo paso'}  # «Anular» abre un panel que pide el motivo
PREGUNTA = re.compile(r'\b(?:dialogs?|dialogService|confirmDialog)\s*\.\s*(?:confirm|prompt)\b|safeDelete\.run')
textos = {}


def leer(ruta):
    if ruta not in textos:
        textos[ruta] = open(ruta, encoding='utf-8').read()
    return textos[ruta]


def metodo(ts, nombre):
    m = re.search(r'\n\s+(?:(?:protected|private|public|readonly|async|override)\s+)*' + re.escape(nombre) +
                  r'\s*(?:=\s*(?:async\s*)?)?\([^)]*(?:\([^)]*\)[^)]*)*\)[^{;]*(?:=>\s*)?\{', ts)
    if not m:
        return ''
    n, j = 1, m.end()
    while j < len(ts) and n:
        n += {'{': 1, '}': -1}.get(ts[j], 0)
        j += 1
    return ts[m.end():j]


def camino(ts, llamada):
    """El cuerpo de los métodos que toca la llamada, y el de los que esos llaman."""
    pendientes, visto, cuerpo = re.findall(r'(\w+)\(', llamada), set(), ''
    while pendientes:
        nombre = pendientes.pop()
        if nombre in visto:
            continue
        visto.add(nombre)
        propio = metodo(ts, nombre)
        cuerpo += propio
        pendientes += re.findall(r'this\.(\w+)\(', propio)
    return cuerpo


def condiciones(plantilla, linea):
    """Las señales de los @if y los [open] que envuelven a esa línea, y si hay un diálogo por encima."""
    antes = '\n'.join(plantilla.split('\n')[:linea])
    pila = []
    for m in re.finditer(r'<(/?)([a-z][\w-]*)\b((?:"[^"]*"|\'[^\']*\'|[^>"\'])*)>|@(if|else|for|switch|case|default|empty|defer)\b((?:[^{"\']|"[^"]*"|\'[^\']*\')*)\{|\{\{.*?\}\}|(\})', antes, re.S):
        if m.group(6):
            while pila and pila[-1][0] != '@':
                pila.pop()
            if pila:
                pila.pop()
        elif m.group(4):
            pila.append(('@', m.group(5) or ''))
        elif m.group(2):
            if m.group(1):
                k = next((i for i in range(len(pila) - 1, -1, -1) if pila[i][0] == m.group(2)), None)
                if k is not None and all(e[0] != '@' for e in pila[k + 1:]):
                    del pila[k:]
            elif not m.group(3).rstrip().endswith('/') and m.group(2) not in ('input', 'img', 'br', 'hr', 'col'):
                pila.append((m.group(2), m.group(3)))
    nombres, dialogo = set(), False
    for clase, texto in pila:
        if clase == '@':
            nombres |= set(re.findall(r'(\w+)\(\)', texto))
        else:
            dialogo |= clase in ('vx-dialog', 'dialog') or bool(re.search(r'role="(alert)?dialog"', texto))
            nombres |= {n for par in re.findall(r'\[(?:open|visible)\]="(\w+)\(\)', texto) for n in [par]}
    return nombres, dialogo


def rutas_con_contrasena():
    """«POST /payroll/runs/:id/pay» → exige volver a autenticarse."""
    con = set()
    for carpeta, _, ficheros in os.walk(API):
        for f in ficheros:
            if not f.endswith('.controller.ts'):
                continue
            t = leer(os.path.join(carpeta, f))
            base = re.search(r"@Controller\((?:\{[^}]*path:\s*)?'([^']*)'", t)
            base = base.group(1) if base else ''
            for m in re.finditer(r"@(Get|Post|Patch|Put|Delete)\((?:'([^']*)')?\)", t):
                cabeza = t[max(0, m.start() - 400):m.start()]
                cabeza = cabeza[max(cabeza.rfind('\n  }'), cabeza.rfind('{\n')) + 1:]
                pie = t[m.start():m.start() + 900]
                fin = re.search(r'\n  (?:async )?\w+\(', pie)
                if 'RequireStepUp' in cabeza + pie[:fin.start() if fin else 300]:
                    ruta = '/' + '/'.join(p for p in (base, m.group(2) or '') if p)
                    con.add(m.group(1).upper() + ' ' + re.sub(r':\w+', ':x', ruta))
    return con


contrasena = rutas_con_contrasena()
grupos = {}
for a in json.load(open(entrada, encoding='utf-8')):
    archivo, linea = a['donde'].rsplit(':', 1)
    corto = archivo.replace(CLIENTE, '')
    if a['tipo'] != 'evento' or (corto, a['llamada']) in NO_ES:
        continue
    for op in (e.split(' ← ')[0] for e in a.get('escribe') or []):
        clase = None if SIN_CONSECUENCIAS.search(op) else next((c for c, r in CLASES if re.search(r, op)), None)
        if clase:
            grupos.setdefault((corto, op), {'clase': clase, 'pantalla': a['pantalla'], 'ruta': a['ruta'], 'botones': []})
            boton = {'etiqueta': a['etiqueta'], 'llamada': a['llamada'], 'linea': int(linea)}
            if boton not in grupos[corto, op]['botones']:
                grupos[corto, op]['botones'].append(boton)

filas = []
for (corto, op), g in sorted(grupos.items()):
    plantilla = leer(os.path.join(repo, CLIENTE, corto))
    componente = plantilla if corto.endswith('.ts') else leer(os.path.join(repo, CLIENTE, corto[:-5] + '.ts'))
    for b in g['botones']:
        b['camino'] = camino(componente, b['llamada'])
        b['condiciones'], b['dialogo'] = condiciones(plantilla, b['linea'])
        b['abre'] = set(re.findall(r'this\.(\w+)\.set\((?!false|null|undefined|\'\'|\[\]|\{\})', b['camino']))
    abiertas = {s for n in set(re.findall(r'\(\w+\)="(\w+)\(', plantilla)) for s in re.findall(r'this\.(\w+)\.set\(true\)', metodo(componente, n))
                if '.subscribe(' not in metodo(componente, n) or n in {b['llamada'].split('(')[0] for b in g['botones']}}
    for b in g['botones']:
        otros = [o for o in g['botones'] if o is not b]
        if PREGUNTA.search(b['camino']):
            b['modo'] = 'pregunta'
        elif b['dialogo'] or b['condiciones'] & abiertas or any(b['abre'] & o['condiciones'] for o in otros):
            b['modo'] = 'segundo paso'
        else:
            b['modo'] = 'al pulsar'
    modos = {b['modo'] for b in g['botones']}
    modo = 'al pulsar' if 'al pulsar' in modos else 'segundo paso' if 'segundo paso' in modos else 'pregunta'
    modo = A_MANO.get((corto, op), modo)
    if modo == 'al pulsar' and re.sub(r':\w+', ':x', op) in contrasena:
        modo = 'contraseña'
    b = next((b for b in g['botones'] if b['modo'] == 'al pulsar'), g['botones'][0])
    filas.append({'clase': g['clase'], 'modo': modo, 'pantalla': g['pantalla'], 'ruta': g['ruta'], 'accion': b['etiqueta'] or b['llamada'],
                  'llamada': b['llamada'], 'donde': f"{corto}:{b['linea']}", 'operacion': op})
modos = ['pregunta', 'segundo paso', 'contraseña', 'al pulsar']
resumen = {c: {m: sum(f['clase'] == c and f['modo'] == m for f in filas) for m in modos} for c, _ in CLASES}
json.dump({'resumen': resumen, 'acciones': filas}, open(salida, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
for c, v in resumen.items():
    print(f'{c:<24}{sum(v.values()):>4}', v)
print('total', len(filas), {m: sum(f['modo'] == m for f in filas) for m in modos}, '· rutas que piden la contraseña:', len(contrasena))
