import sys, glob, os
import xml.etree.ElementTree as ET
from decimal import Decimal as D, ROUND_HALF_UP
def q(x): return x.quantize(D('0.01'), rounding=ROUND_HALF_UP)
def num(e, tag):
    x = e.find(tag); return D(x.text) if x is not None and x.text else D(0)
ok=bad=0
for f in sorted(glob.glob(sys.argv[1]+'/*.xml')):
    r = ET.parse(f).getroot(); errs=[]
    tot = r.find('Encabezado/Totales')
    items = r.findall('DetallesItems/Item')
    base = {1:D(0),2:D(0),3:D(0),4:D(0)}
    for it in items:
        c=num(it,'CantidadItem'); p=num(it,'PrecioUnitarioItem'); d=num(it,'DescuentoMonto'); m=num(it,'MontoItem')
        if abs(q(c*p-d)-m) > D('1.00'): errs.append(f"linea {num(it,'NumeroLinea')}: {c}x{p}-{d} != {m}")
        base[int(it.find('IndicadorFacturacion').text)] += m
    for dr in r.findall('DescuentosORecargos/DescuentoORecargo'):
        ind=int(dr.find('IndicadorFacturacionDescuentooRecargo').text); amt=num(dr,'MontoDescuentooRecargo')
        base[ind] += -amt if dr.find('TipoAjuste').text=='D' else amt
    if tot is None:
        print(os.path.basename(f), 'sin Totales'); continue
    isc = D(0)
    for ia in tot.findall('ImpuestosAdicionales/ImpuestoAdicional'):
        isc += num(ia,'MontoImpuestoSelectivoConsumoEspecifico') + num(ia,'MontoImpuestoSelectivoConsumoAdvalorem')
    g1,g2,g3,ex = num(tot,'MontoGravadoI1'),num(tot,'MontoGravadoI2'),num(tot,'MontoGravadoI3'),num(tot,'MontoExento')
    for k,v in ((1,g1),(2,g2),(3,g3),(4,ex)):
        if abs(base[k]-v)>D('1.00'): errs.append(f"base ind{k}: items {base[k]} vs totales {v}")
    if abs(num(tot,'MontoGravadoTotal')-(g1+g2+g3))>D('0.01'): errs.append('MontoGravadoTotal')
    # ISC se suma a la base del ITBIS (asumido todo en tasa 18 si hay ISC)
    it1 = q((g1 + (isc if g1>0 else 0))*D('0.18')); it2=q(g2*D('0.16'))
    if abs(it1-num(tot,'TotalITBIS1'))>D('1.00'): errs.append(f"TotalITBIS1 {num(tot,'TotalITBIS1')} vs {it1}")
    if abs(it2-num(tot,'TotalITBIS2'))>D('1.00'): errs.append(f"TotalITBIS2 {num(tot,'TotalITBIS2')} vs {it2}")
    ti = num(tot,'TotalITBIS1')+num(tot,'TotalITBIS2')+num(tot,'TotalITBIS3')
    if abs(ti-num(tot,'TotalITBIS'))>D('0.01'): errs.append('TotalITBIS != suma')
    mt = g1+g2+g3+ex+num(tot,'TotalITBIS')+num(tot,'MontoImpuestoAdicional')+num(tot,'MontoNoFacturable')
    if abs(mt-num(tot,'MontoTotal'))>D('0.01'): errs.append(f"MontoTotal {num(tot,'MontoTotal')} vs {mt}")
    pagos = sum((num(fp,'MontoPago') for fp in r.findall('Encabezado/IdDoc/TablaFormasPago/FormaDePago')), D(0))
    if pagos and abs(pagos-num(tot,'MontoTotal'))>D('0.01'): errs.append(f"FormasPago {pagos} vs MontoTotal")
    print(('OK   ' if not errs else 'FALLA'), os.path.basename(f), '; '.join(errs)); ok+= not errs; bad+= bool(errs)
print('OK',ok,'FALLA',bad)
