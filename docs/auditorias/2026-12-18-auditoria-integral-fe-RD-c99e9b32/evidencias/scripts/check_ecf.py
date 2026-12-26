import sys, os, glob, base64, hashlib, re, json
from decimal import Decimal, ROUND_HALF_UP
from lxml import etree
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding

XSD_DIR = '/home/user/virtex/docs/fiscal/do-republica-dominicana/05-xsd'
OUT = sys.argv[1]
DS = 'http://www.w3.org/2000/09/xmldsig#'

def load_schema(name):
    text = open(os.path.join(XSD_DIR, name), encoding='utf-8').read()
    # independent minimal fixes, same as documented defects
    text = text.replace('name=" IndicadorServicioTodoIncluidoType"', 'name="IndicadorServicioTodoIncluidoType"')
    text = text.replace('(?:', '(')
    return etree.XMLSchema(etree.fromstring(text.encode('utf-8')))

schemas = {}
def schema_for(doc, fname):
    root = etree.QName(doc.getroot()).localname
    if root == 'RFCE': n = 'RFCE 32 v.1.0.xsd'
    else:
        tipo = doc.findtext('.//TipoeCF')
        n = f'e-CF {tipo} v.1.0.xsd'
    if n not in schemas: schemas[n] = load_schema(n)
    return n, schemas[n]

cert = x509.load_pem_x509_certificate(open(os.path.join(OUT, 'cert.pem'), 'rb').read())
pub = cert.public_key()

def verify_sig(path):
    raw = open(path, 'rb').read()
    doc = etree.fromstring(raw)
    sig = doc.find(f'{{{DS}}}Signature')
    if sig is None: return 'no-signature-as-last-child-of-root'
    ref = sig.find(f'.//{{{DS}}}Reference')
    uri = ref.get('URI')
    transforms = [t.get('Algorithm') for t in ref.findall(f'.//{{{DS}}}Transform')]
    digest_alg = ref.find(f'{{{DS}}}DigestMethod').get('Algorithm')
    sig_alg = sig.find(f'.//{{{DS}}}SignatureMethod').get('Algorithm')
    c14n_alg = sig.find(f'.//{{{DS}}}CanonicalizationMethod').get('Algorithm')
    # enveloped: remove signature, canonicalize whole doc (inclusive c14n 1.0, no comments)
    doc2 = etree.fromstring(raw)
    s2 = doc2.find(f'{{{DS}}}Signature'); doc2.remove(s2)
    c14n = etree.tostring(doc2, method='c14n', exclusive=False, with_comments=False)
    dv = base64.b64encode(hashlib.sha256(c14n).digest()).decode()
    ok_digest = dv == ref.findtext(f'{{{DS}}}DigestValue').strip()
    si = sig.find(f'{{{DS}}}SignedInfo')
    si_doc = etree.fromstring(etree.tostring(si))  # SignedInfo as its own root keeps its in-scope xmlns
    si_c14n = etree.tostring(si_doc, method='c14n', exclusive=False, with_comments=False)
    sv = base64.b64decode(sig.findtext(f'{{{DS}}}SignatureValue'))
    try:
        pub.verify(sv, si_c14n, padding.PKCS1v15(), hashes.SHA256()); ok_sig = True
    except Exception as e:
        ok_sig = False
    x5 = sig.findtext(f'.//{{{DS}}}X509Certificate')
    return dict(uri=uri, transforms=transforms, digest=digest_alg.split('#')[-1], sigalg=sig_alg.split('#')[-1], c14n=c14n_alg.split('/')[-1], digestOK=ok_digest, signatureOK=ok_sig, hasX509=bool(x5))

D = lambda s: Decimal(s) if s not in (None, '') else Decimal('0')
def r2(x): return x.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)

def arithmetic(path):
    doc = etree.parse(path); g = lambda p: doc.findtext(p)
    issues = []
    items = doc.findall('.//DetallesItems/Item')
    by_ind = {k: Decimal(0) for k in '1234'}
    for it in items:
        q, p = D(it.findtext('CantidadItem')), D(it.findtext('PrecioUnitarioItem'))
        desc, m = D(it.findtext('DescuentoMonto')), D(it.findtext('MontoItem'))
        diff = abs(q * p - desc - m)
        if diff > 1: issues.append(f'line {it.findtext("NumeroLinea")}: |q*p-desc-monto|={diff} >1')
        by_ind[it.findtext('IndicadorFacturacion')] += m
    for d in doc.findall('.//DescuentosORecargos/DescuentoORecargo'):
        by_ind[d.findtext('IndicadorFacturacionDescuentooRecargo')] -= D(d.findtext('MontoDescuentooRecargo'))
    tol = len(items)
    t = lambda n: D(g(f'.//Encabezado/Totales/{n}'))
    for k, n in (('1', 'MontoGravadoI1'), ('2', 'MontoGravadoI2'), ('3', 'MontoGravadoI3'), ('4', 'MontoExento')):
        if abs(by_ind[k] - t(n)) > tol: issues.append(f'{n} {t(n)} vs items {by_ind[k]}')
    for n, rate, b in (('TotalITBIS1', Decimal('0.18'), 'MontoGravadoI1'), ('TotalITBIS2', Decimal('0.16'), 'MontoGravadoI2')):
        if g(f'.//Totales/{n}') is not None:
            # ISC in base for ITBIS1: add specific+advalorem if any
            if abs(r2(t(b) * rate) - t(n)) > tol: issues.append(f'{n}={t(n)} vs {b}*rate={r2(t(b)*rate)}')
    s = t('MontoGravadoTotal') + t('MontoExento') + t('TotalITBIS') + t('MontoImpuestoAdicional')
    if abs(s - t('MontoTotal')) > Decimal('0.01'): issues.append(f'MontoTotal {t("MontoTotal")} vs sum {s}')
    if abs(t('MontoGravadoI1') + t('MontoGravadoI2') + t('MontoGravadoI3') - t('MontoGravadoTotal')) > Decimal('0.01'): issues.append('MontoGravadoTotal != sum')
    pagos = [D(x.text) for x in doc.findall('.//TablaFormasPago/FormaDePago/MontoPago')]
    if pagos and abs(sum(pagos) - t('MontoTotal')) > Decimal('0.01'): issues.append(f'FormasPago {sum(pagos)} != MontoTotal {t("MontoTotal")}')
    om = doc.find('.//Encabezado/OtraMoneda')
    if om is not None:
        tc = D(om.findtext('TipoCambio')); mt = D(om.findtext('MontoTotalOtraMoneda'))
        if abs(r2(mt * tc) - t('MontoTotal')) > tol: issues.append(f'OtraMoneda total*TC {r2(mt*tc)} vs MontoTotal {t("MontoTotal")}')
    ret_i = sum(D(x.text) for x in doc.findall('.//Retencion/MontoITBISRetenido'))
    ret_s = sum(D(x.text) for x in doc.findall('.//Retencion/MontoISRRetenido'))
    if g('.//Totales/TotalITBISRetenido') and abs(ret_i - t('TotalITBISRetenido')) > Decimal('0.01'): issues.append('ITBIS retenido lines != total')
    if g('.//Totales/TotalISRRetencion') and abs(ret_s - t('TotalISRRetencion')) > Decimal('0.01'): issues.append('ISR retenido lines != total')
    return issues

res = {}
for path in sorted(glob.glob(os.path.join(OUT, '*.xml'))):
    name = os.path.basename(path)
    doc = etree.parse(path)
    sname, schema = schema_for(doc, name)
    valid = schema.validate(doc)
    errs = [f'{e.line}: {e.message}' for e in schema.error_log][:5]
    r = dict(schema=sname, xsdValid=valid, xsdErrors=errs, signature=verify_sig(path))
    if not name.endswith('RFCE.xml'): r['arith'] = arithmetic(path)
    res[name] = r
for k, v in res.items():
    print(k, '| XSD', 'OK' if v['xsdValid'] else 'FAIL '+str(v['xsdErrors']), '| SIG', v['signature'] if isinstance(v['signature'], str) else ('OK' if v['signature']['digestOK'] and v['signature']['signatureOK'] else 'FAIL'), '|', v['signature'] if isinstance(v['signature'], str) else f"{v['signature']['sigalg']},{v['signature']['digest']},{v['signature']['c14n']},URI='{v['signature']['uri']}',tr={len(v['signature']['transforms'])}", '| ARITH', v.get('arith'))
