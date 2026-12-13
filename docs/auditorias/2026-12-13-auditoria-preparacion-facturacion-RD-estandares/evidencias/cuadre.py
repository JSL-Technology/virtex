import sys, glob, os, xml.etree.ElementTree as ET
from decimal import Decimal as D, ROUND_HALF_UP
def t(e, p):
    x = e.find(p); return D(x.text) if x is not None and x.text else None
def r2(x): return x.quantize(D('0.01'), rounding=ROUND_HALF_UP)
for f in sorted(glob.glob(os.path.join(sys.argv[1], '*.xml'))):
    root = ET.parse(f).getroot(); name=os.path.basename(f); issues=[]
    if root.tag == 'RFCE':
        print(f"{name}: RFCE (resumen) MontoTotal={root.findtext('Encabezado/Totales/MontoTotal')}"); continue
    tot = root.find('Encabezado/Totales'); items = root.findall('DetallesItems/Item')
    bucket = {}
    for it in items:
        ind = it.findtext('IndicadorFacturacion'); m = D(it.findtext('MontoItem'))
        q = D(it.findtext('CantidadItem')); p = D(it.findtext('PrecioUnitarioItem')); d = t(it,'DescuentoMonto') or D(0)
        if abs(r2(q*p - d) - m) > D('1'): issues.append(f"item {it.findtext('NumeroLinea')}: q*p-d={r2(q*p-d)} != MontoItem {m}")
        bucket[ind] = bucket.get(ind, D(0)) + m
    for ind, tag, rate in (('1','MontoGravadoI1',D('0.18')),('2','MontoGravadoI2',D('0.16')),('3','MontoGravadoI3',D(0))):
        g = t(tot, tag)
        if g is not None and abs(g - bucket.get(ind, D(0))) > D('1'): issues.append(f"{tag}={g} vs suma items {bucket.get(ind)}")
        itb = t(tot, 'TotalITBIS'+ind)
        if g is not None and itb is not None and abs(itb - r2(g*rate)) > D('1'): issues.append(f"TotalITBIS{ind}={itb} vs {r2(g*rate)}")
    ex = t(tot,'MontoExento')
    if ex is not None and abs(ex - bucket.get('4',D(0)))>D('1'): issues.append(f"MontoExento={ex} vs {bucket.get('4')}")
    gt = sum((t(tot,x) or D(0)) for x in ('MontoGravadoI1','MontoGravadoI2','MontoGravadoI3'))
    if t(tot,'MontoGravadoTotal') is not None and abs(t(tot,'MontoGravadoTotal')-gt)>D('1'): issues.append("MontoGravadoTotal no cuadra")
    calc = (t(tot,'MontoGravadoTotal') or D(0)) + (ex or D(0)) + (t(tot,'TotalITBIS') or D(0)) + (t(tot,'MontoImpuestoAdicional') or D(0)) + (t(tot,'MontoNoFacturable') or D(0))
    mt = t(tot,'MontoTotal')
    if abs(calc - mt) > D('1'): issues.append(f"MontoTotal={mt} vs componentes {calc}")
    pagos = [D(x.text) for x in root.findall('Encabezado/IdDoc/TablaFormasPago/FormaDePago/MontoPago')]
    if pagos and abs(sum(pagos) - mt) > D('0.01'): issues.append(f"suma MontoPago={sum(pagos)} vs MontoTotal {mt}")
    print(f"{name}: tipo={root.findtext('Encabezado/IdDoc/TipoeCF')} items={len(items)} MontoTotal={mt} pagos={sum(pagos) if pagos else '-'} -> {'OK' if not issues else 'OBS: '+'; '.join(issues)}")
