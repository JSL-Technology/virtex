#!/usr/bin/env python3
"""Escribe el mapa «entrada de hoy → entrada propuesta» del menú de Contabilidad.

Uso: python3 -I mapa_del_menu.py <inventario-ui.json> <salida.md>

Las entradas de hoy (nombre, grupo y ruta) salen del inventario leído de los manifiestos; aquí solo se
escribe el destino de cada una. Falla si una entrada del menú no tiene destino, o si sobra un destino.
"""
import json
import sys

GRUPOS = {'documents': 'Documentos', 'masters': 'Maestros', 'analysis': 'Análisis', 'configuration': 'Configuración'}
C, F, I, A = 'Contabilidad', 'Activos fijos', 'Impuestos', 'Ajustes › Moneda y condiciones'
AC, FA, FS = '/accounting/', '/accounting/fixed-assets', '/reports/financial-statements/'
DESTINO = {
    AC + 'journal-entries': (C, 'Registro', 'Asientos', 'Única lista de trabajo: busca, filtra y actúa'),
    AC + 'recurring-entries': (C, 'Registro', '— dentro de «Asientos»', 'Pestaña «Recurrentes»'),
    AC + 'entry-templates': (C, 'Registro', '— dentro de «Asientos»', 'Pestaña «Plantillas» y botón «Usar plantilla» en «Nuevo asiento»'),
    AC + 'daily-journal': (C, 'Libros', 'Libro diario', 'Informe: usa el que ya existe en la API'),
    AC + 'general-ledger': (C, 'Libros', 'Libro mayor', 'Páginas, enlaces y selector de libro'),
    AC + 'partner-ledger': (C, 'Libros', 'Mayor de terceros', 'Parte del diario y enseña la diferencia con los documentos'),
    AC + 'closing/checklist': (C, 'Cierre', 'Cierre del período', 'La única puerta para cerrar un mes'),
    AC + 'periods': (C, 'Cierre', '— dentro de «Cierre del período»', 'Pestaña «Calendario»: abrir ejercicios, estado y quién cerró'),
    AC + 'inflation-adjustment': (C, 'Cierre', '— dentro de «Cierre del período»', 'Un paso más, solo si la empresa lo aplica'),
    AC + 'closing/annual-close': (C, 'Cierre', 'Cierre anual', 'Sin cambios de fondo'),
    AC + 'audit-adjustments': (C, 'Cierre', 'Ajustes de auditoría', 'Con la evidencia que se puede abrir'),
    FS + 'balance-sheet': (C, 'Estados e informes', 'Balance general', ''),
    FS + 'income-statement': (C, 'Estados e informes', 'Estado de resultados', ''),
    FS + 'cash-flow': (C, 'Estados e informes', 'Flujo de efectivo', ''),
    FS + 'trial-balance': (C, 'Estados e informes', 'Balanza de comprobación', ''),
    AC + 'consolidation': (C, 'Estados e informes', 'Consolidación del grupo', 'Solo si la empresa tiene subsidiarias'),
    AC + 'budgets': (C, 'Presupuesto', 'Presupuestos', ''),
    AC + 'variance-analysis': (C, 'Presupuesto', 'Variaciones', ''),
    AC + 'chart-of-accounts': (C, 'Catálogos', 'Plan de cuentas', 'Un solo nombre en menú, pestaña y título'),
    AC + 'dimensions': (C, 'Catálogos', 'Dimensiones', ''),
    AC + 'journals': (C, 'Catálogos', 'Diarios', ''),
    AC + 'ledgers': (C, 'Catálogos', 'Libros paralelos', 'Hoy tiene tres nombres'),
    FA: (F, '—', 'Activos fijos', 'Área propia'),
    FA + '/depreciation': (F, '—', 'Depreciación', 'Hoy es una acción con entrada de menú; reúne la vista previa y las corridas'),
    FA + '/reconciliation': (F, '—', 'Conciliación con el mayor', ''),
    FA + '/tax-depreciation': (F, '—', 'Depreciación fiscal', ''),
    FA + '/categories': (F, '—', 'Categorías', ''),
    '/reports/fiscal-returns': (I, '—', 'Declaraciones fiscales', 'Encabeza el área'),
    '/masters/taxes': (I, '—', 'Impuestos y tasas', 'Junto a comprobantes, facturación electrónica, retenciones y jurisdicciones, que hoy están en Ajustes'),
    '/masters/currencies': (A, '—', 'Monedas', 'Con las monedas que usa la empresa'),
    '/masters/currencies/exchange-rates': (A, '—', 'Tipos de cambio', ''),
    '/masters/payment-terms': (A, '—', 'Condiciones de pago', 'Un catálogo de verdad'),
}


def main() -> None:
    inventario, salida = sys.argv[1:3]
    hoy = [r for m in json.load(open(inventario, encoding='utf-8'))['modulos'] if (m['id'] or '').startswith('contabilidad')
           for r in m['rutas'] if r.get('menuGroup')]
    rutas = {r['path'] for r in hoy}
    if rutas != set(DESTINO):
        raise SystemExit(f'Sin destino: {sorted(rutas - set(DESTINO))}. Destino sin entrada: {sorted(set(DESTINO) - rutas)}')
    quedan = sum(not d[2].startswith('—') for d in DESTINO.values())
    lineas = [
        '# Contabilidad: de la entrada de hoy a la propuesta', '',
        'Generado por `herramientas/mapa_del_menu.py`. Las 32 entradas de hoy salen de los manifiestos del cliente. '
        f'Quedan {quedan} como entrada propia y {len(DESTINO) - quedan} integradas en otra; no se pierde ninguna función.', '',
        'Las direcciones de hoy se conservan como alias de las nuevas: los favoritos, las pestañas guardadas y los '
        'avisos ya enviados las usan.', '',
        '| Hoy | Grupo de hoy | Dirección | Área nueva | Grupo | Entrada nueva | Nota |', '|---|---|---|---|---|---|---|']
    orden = list(DESTINO)
    for r in sorted(hoy, key=lambda r: orden.index(r['path'])):
        area, grupo, nombre, nota = DESTINO[r['path']]
        lineas.append(f"| {r['menuLabel']} | {GRUPOS[r['menuGroup']]} | `{r['path']}` | {area} | {grupo} | {nombre} | {nota or '—'} |")
    open(salida, 'w', encoding='utf-8').write('\n'.join(lineas) + '\n')
    print(len(hoy), 'entradas;', quedan, 'propias')


if __name__ == '__main__':
    main()
