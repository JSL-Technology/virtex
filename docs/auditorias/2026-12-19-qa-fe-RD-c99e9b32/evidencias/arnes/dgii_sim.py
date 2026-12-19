"""
Simulador local de los servicios e-CF de la DGII, para QA (NO es la DGII).

Sigue la «Descripción Técnica Servicios DGII» en cuanto a rutas, parámetros y forma de respuesta, y
hace de oráculo independiente: cada documento recibido se valida contra el XSD oficial archivado en
docs/fiscal/do-republica-dominicana/05-xsd y se verifica su firma XMLDSig con el certificado que trae.

Uso: python3 -I dgii_sim.py <puerto> <carpeta_salida>
Control de escenarios: <carpeta_salida>/control.json, p. ej.
  {"E310000000005": "Rechazado", "E310000000006": "EnProceso", "outage": false, "delay_ms": 0}
"""
import base64, hashlib, json, os, sys, threading, time, uuid, datetime, re
from decimal import Decimal, ROUND_HALF_UP
from email.parser import BytesParser
from email import policy
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from lxml import etree
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding

PORT = int(sys.argv[1]); OUT = sys.argv[2]
os.makedirs(os.path.join(OUT, 'recibidos'), exist_ok=True)
XSD_DIR = '/home/user/virtex/docs/fiscal/do-republica-dominicana/05-xsd'
DS = 'http://www.w3.org/2000/09/xmldsig#'
LOCK = threading.Lock()
TOKENS = {}          # token -> expiry epoch
DOCS = {}            # trackId -> record
BY_ENCF = {}         # (rnc, encf) -> [trackId]
RFCE = {}            # (rnc, encf) -> record

def _state_path():
    return os.path.join(OUT, 'state.json')
def save_state():
    try:
        data = dict(tokens=TOKENS, docs=DOCS, by=[[k[0], k[1], v] for k, v in BY_ENCF.items()], rfce=[[k[0], k[1], v] for k, v in RFCE.items()])
        tmp = _state_path() + '.tmp'
        json.dump(data, open(tmp, 'w', encoding='utf-8'), ensure_ascii=False)
        os.replace(tmp, _state_path())
    except Exception as e:
        print('save_state error', e)
def load_state():
    try:
        d = json.load(open(_state_path(), encoding='utf-8'))
        DOCS.update(d.get('docs', {}))
        TOKENS.update(d.get('tokens', {}))
        for a, b, v in d.get('by', []): BY_ENCF[(a, b)] = v
        for a, b, v in d.get('rfce', []): RFCE[(a, b)] = v
        print('estado cargado:', len(DOCS), 'trackIds')
    except FileNotFoundError:
        pass
SCHEMAS = {}

def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')

def log(entry):
    entry['ts'] = now_iso()
    with LOCK, open(os.path.join(OUT, 'requests.jsonl'), 'a', encoding='utf-8') as f:
        f.write(json.dumps(entry, ensure_ascii=False) + '\n')

def control():
    try:
        return json.load(open(os.path.join(OUT, 'control.json'), encoding='utf-8'))
    except Exception:
        return {}

def schema(name):
    if name not in SCHEMAS:
        text = open(os.path.join(XSD_DIR, name), encoding='utf-8').read()
        # Dos defectos documentados de los XSD oficiales que lxml no admite tal cual.
        text = text.replace('name=" IndicadorServicioTodoIncluidoType"', 'name="IndicadorServicioTodoIncluidoType"')
        text = text.replace('(?:', '(')
        SCHEMAS[name] = etree.XMLSchema(etree.fromstring(text.encode('utf-8')))
    return SCHEMAS[name]

def schema_name(doc):
    root = etree.QName(doc).localname
    if root == 'RFCE': return 'RFCE 32 v.1.0.xsd'
    if root == 'ANECF': return 'ANECF v.1.0.xsd'
    if root == 'ACECF': return 'ACECF v.1.0.xsd'
    if root == 'ARECF': return 'ARECF v1.0.xsd'
    if root == 'SemillaModel': return 'Semilla v.1.0.xsd'
    tipo = doc.findtext('.//TipoeCF')
    return f'e-CF {tipo} v.1.0.xsd'

def verify_signature(raw):
    doc = etree.fromstring(raw)
    sig = doc.find(f'{{{DS}}}Signature')
    if sig is None:
        return False, 'Sin firma como último hijo de la raíz', None
    try:
        ref = sig.find(f'.//{{{DS}}}Reference')
        doc2 = etree.fromstring(raw); doc2.remove(doc2.find(f'{{{DS}}}Signature'))
        c14n = etree.tostring(doc2, method='c14n', exclusive=False, with_comments=False)
        digest_ok = base64.b64encode(hashlib.sha256(c14n).digest()).decode() == ref.findtext(f'{{{DS}}}DigestValue').strip()
        si = etree.fromstring(etree.tostring(sig.find(f'{{{DS}}}SignedInfo')))
        si_c14n = etree.tostring(si, method='c14n', exclusive=False, with_comments=False)
        cert_b64 = re.sub(r'\s+', '', sig.findtext(f'.//{{{DS}}}X509Certificate') or '')
        cert = x509.load_der_x509_certificate(base64.b64decode(cert_b64))
        cert.public_key().verify(base64.b64decode(sig.findtext(f'{{{DS}}}SignatureValue')), si_c14n, padding.PKCS1v15(), hashes.SHA256())
        serial = [a.value for a in cert.subject if a.oid.dotted_string == '2.5.4.5']
        if not digest_ok:
            return False, 'El DigestValue no corresponde al documento', serial
        return True, 'Firma válida', serial
    except Exception as e:
        return False, f'Firma inválida: {type(e).__name__}', None

D = lambda s: Decimal(s) if s not in (None, '') else Decimal('0')
def r2(x): return x.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)

def arithmetic(doc):
    g = lambda p: doc.findtext(p)
    issues = []
    items = doc.findall('.//DetallesItems/Item')
    by_ind = {k: Decimal(0) for k in '1234'}
    for it in items:
        q, p = D(it.findtext('CantidadItem')), D(it.findtext('PrecioUnitarioItem'))
        desc, m = D(it.findtext('DescuentoMonto')), D(it.findtext('MontoItem'))
        if abs(q * p - desc - m) > 1: issues.append(f'Línea {it.findtext("NumeroLinea")}: cantidad x precio - descuento no cuadra con MontoItem')
        ind = it.findtext('IndicadorFacturacion')
        if ind in by_ind: by_ind[ind] += m
    for d in doc.findall('.//DescuentosORecargos/DescuentoORecargo'):
        ind = d.findtext('IndicadorFacturacionDescuentooRecargo')
        if ind in by_ind: by_ind[ind] -= D(d.findtext('MontoDescuentooRecargo'))
    tol = max(len(items), 1)
    t = lambda n: D(g(f'.//Encabezado/Totales/{n}'))
    for k, n in (('1', 'MontoGravadoI1'), ('2', 'MontoGravadoI2'), ('3', 'MontoGravadoI3'), ('4', 'MontoExento')):
        if abs(by_ind[k] - t(n)) > tol: issues.append(f'{n} {t(n)} no cuadra con las líneas ({by_ind[k]})')
    s = t('MontoGravadoTotal') + t('MontoExento') + t('TotalITBIS') + t('MontoImpuestoAdicional')
    if g('.//Encabezado/Totales/MontoTotal') is not None and abs(s - t('MontoTotal')) > Decimal('0.01'):
        issues.append(f'MontoTotal {t("MontoTotal")} no es la suma de sus partes ({s})')
    return issues

def parse_multipart(handler, body):
    ct = handler.headers.get('Content-Type', '')
    if 'multipart/form-data' not in ct:
        return None, None
    msg = BytesParser(policy=policy.HTTP).parsebytes(b'Content-Type: ' + ct.encode() + b'\r\n\r\n' + body)
    for part in msg.iter_parts():
        if part.get_param('name', header='content-disposition') == 'xml':
            return part.get_content() if isinstance(part.get_content(), bytes) else part.get_payload(decode=True), part.get_filename()
    return None, None

def check_document(raw):
    """XSD + firma + aritmética. Devuelve (doc, mensajes de rechazo, advertencias, detalle)."""
    rej, warn = [], []
    try:
        doc = etree.fromstring(raw)
    except Exception as e:
        return None, [f'XML mal formado: {e}'], [], {}
    if b'<!DOCTYPE' in raw[:2000]:
        rej.append('El XML trae DOCTYPE')
    name = schema_name(doc)
    try:
        sch = schema(name)
        ok = sch.validate(etree.fromstring(raw))
        xsd_errors = [f'línea {e.line}: {e.message}' for e in sch.error_log][:8]
        if not ok: rej.extend([f'XSD {name}: {m}' for m in xsd_errors])
    except Exception as e:
        ok, xsd_errors = False, [str(e)]
        rej.append(f'No se pudo validar con {name}: {e}')
    sig_ok, sig_msg, serial = verify_signature(raw)
    if not sig_ok: rej.append(sig_msg)
    rnc = doc.findtext('.//Emisor/RNCEmisor') or doc.findtext('.//RncEmisor') or doc.findtext('.//RNCEmisor')
    if serial and rnc and not any(rnc in s for s in serial):
        warn.append(f'El certificado (serialNumber {serial}) no es del RNC emisor {rnc}')
    if etree.QName(doc).localname == 'ECF':
        warn.extend(arithmetic(doc))
    return doc, rej, warn, dict(schema=name, xsdValid=ok, xsdErrors=xsd_errors, signature=sig_msg, certSerial=serial)

class H(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *a):
        pass

    def send(self, code, obj=None, ctype='application/json', text=None):
        data = text.encode('utf-8') if text is not None else json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype + '; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def authed(self):
        auth = self.headers.get('Authorization', '')
        tok = auth[7:] if auth.startswith('Bearer ') else None
        return tok is not None and TOKENS.get(tok, 0) > time.time()

    def common(self):
        c = control()
        if c.get('delay_ms'): time.sleep(c['delay_ms'] / 1000)
        if c.get('outage'):
            self.send(503, text='<html><body>Service Unavailable</body></html>', ctype='text/html')
            log(dict(method=self.command, path=self.path, outcome='outage-503'))
            return False
        return True

    def do_GET(self):
        if not self.common(): return
        u = urlparse(self.path); q = {k.lower(): v[0] for k, v in parse_qs(u.query).items()}
        p = u.path.lower()
        if p.endswith('/autenticacion/api/autenticacion/semilla'):
            xml = ('<?xml version="1.0" encoding="utf-8"?><SemillaModel xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" '
                   f'xmlns:xsd="http://www.w3.org/2001/XMLSchema"><valor>{base64.b64encode(os.urandom(48)).decode()}</valor>'
                   f'<fecha>{datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3]}-04:00</fecha></SemillaModel>')
            log(dict(method='GET', path=u.path, service='semilla'))
            return self.send(200, text=xml, ctype='application/xml')
        if not self.authed():
            log(dict(method='GET', path=u.path, outcome='401-sin-token'))
            return self.send(401, {'mensaje': 'Token inválido o vencido'})
        if p.endswith('/consultaresultado/api/consultas/estado'):
            rec = DOCS.get(q.get('trackid', ''))
            log(dict(method='GET', path=u.path, service='consultaresultado', trackId=q.get('trackid'), estado=rec and rec['estado']))
            if not rec: return self.send(200, {'trackId': q.get('trackid'), 'codigo': 0, 'estado': 'No Encontrado', 'mensajes': [{'valor': 'TrackId no encontrado', 'codigo': 0}]})
            return self.send(200, rec['public'])
        if p.endswith('/consultatrackids/api/trackids/consulta'):
            key = (q.get('rncemisor'), q.get('encf'))
            rows = [dict(trackId=t, estado=DOCS[t]['estado'], fechaRecepcion=DOCS[t]['fechaRecepcion']) for t in BY_ENCF.get(key, [])]
            log(dict(method='GET', path=u.path, service='consultatrackids', key=key, n=len(rows)))
            if not rows: return self.send(400, {'mensaje': ['No existen trackIds para el e-NCF indicado']})
            return self.send(200, rows)
        if p.endswith('/consultaestado/api/consultas/estado'):
            key = (q.get('rncemisor'), q.get('ncfelectronico'))
            recs = [DOCS[t] for t in BY_ENCF.get(key, [])]
            acc = [r for r in recs if r['estado'] == 'Aceptado']
            log(dict(method='GET', path=u.path, service='consultaestado', key=key))
            if acc: return self.send(200, {'codigo': 1, 'estado': 'Aceptado', 'rncEmisor': key[0], 'ncfElectronico': key[1], 'montoTotal': acc[-1]['montoTotal']})
            return self.send(200, {'codigo': 0, 'estado': 'No encontrado'})
        if p.endswith('/consultadirectorio/api/consultas/obtenerdirectorioporrnc'):
            log(dict(method='GET', path=u.path, service='directorio', rnc=q.get('rnc')))
            return self.send(200, [])
        if p.endswith('/consultarfce/api/consultas/consulta'):
            rec = RFCE.get((q.get('rncemisor'), q.get('encf')))
            log(dict(method='GET', path=u.path, service='consultarfce'))
            if not rec: return self.send(404, {'codigo': 0, 'estado': 'No encontrado', 'mensajes': []})
            return self.send(200, rec)
        if '/consultatimbre' in p:
            log(dict(method='GET', path=u.path, service='timbre', query=q))
            return self.send(200, text='<html><body><h1>Simulador DGII: consulta de timbre</h1><pre>' + json.dumps(q, ensure_ascii=False, indent=1) + '</pre></body></html>', ctype='text/html')
        log(dict(method='GET', path=u.path, outcome='404'))
        self.send(404, {'mensaje': 'Ruta desconocida para el simulador'})

    def do_POST(self):
        if self.path.startswith('/__qa/registrar'):
            n = int(self.headers.get('Content-Length', 0) or 0)
            body = json.loads(self.rfile.read(n) or b'{}')
            tid = str(uuid.uuid4()) if 'uuid' in globals() else base64.urlsafe_b64encode(os.urandom(12)).decode()
            rec = dict(estado=body.get('estado', 'Aceptado'), fechaRecepcion=now_iso(), montoTotal=body['montoTotal'], public=dict(trackId=tid, codigo=1, estado=body.get('estado', 'Aceptado'), rnc=body['rnc'], encf=body['encf'], secuenciaUtilizada=True, fechaRecepcion=now_iso(), mensajes=[{'valor': '', 'codigo': 0}]))
            DOCS[tid] = rec; BY_ENCF.setdefault((body['rnc'], body['encf']), []).append(tid); save_state()
            log(dict(method='POST', path='/__qa/registrar', rnc=body['rnc'], encf=body['encf'], trackId=tid))
            return self.send(200, {'ok': True, 'trackId': tid})
        if self.path.startswith('/__qa/estado'):
            n = int(self.headers.get('Content-Length', 0) or 0)
            body = json.loads(self.rfile.read(n) or b'{}')
            rec = DOCS.get(body.get('trackId'))
            if not rec: return self.send(404, {'error': 'trackId desconocido'})
            rec['estado'] = body['estado']
            pub = rec.get('public', {})
            pub['estado'] = body['estado']
            pub['codigo'] = {'Aceptado': 1, 'Rechazado': 2, 'En Proceso': 3, 'Aceptado Condicional': 4}.get(body['estado'], 3)
            if body.get('mensaje'): pub['mensajes'] = [{'valor': body['mensaje'], 'codigo': 0}]
            rec['public'] = pub
            save_state()
            log(dict(method='POST', path='/__qa/estado', trackId=body.get('trackId'), estado=body['estado']))
            return self.send(200, {'ok': True, 'trackId': body.get('trackId'), 'estado': body['estado']})
        if not self.common(): return
        u = urlparse(self.path); p = u.path.lower()
        body = self.rfile.read(int(self.headers.get('Content-Length', '0') or 0))
        raw, filename = parse_multipart(self, body)
        if raw is None:
            log(dict(method='POST', path=u.path, outcome='400-sin-xml', ctype=self.headers.get('Content-Type')))
            return self.send(400, {'mensaje': ['No se recibió el archivo xml']})
        stamp = f'{int(time.time()*1000)}-{(filename or "doc.xml")}'
        open(os.path.join(OUT, 'recibidos', stamp), 'wb').write(raw)
        if p.endswith('/autenticacion/api/autenticacion/validarsemilla'):
            ok, msg, serial = verify_signature(raw)
            log(dict(method='POST', path=u.path, service='validarsemilla', firma=msg, certSerial=serial))
            if not ok: return self.send(400, {'mensaje': [msg]})
            tok = base64.urlsafe_b64encode(os.urandom(24)).decode()
            TOKENS[tok] = time.time() + 3600; save_state()
            exp = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=1)
            return self.send(200, {'token': tok, 'expira': exp.isoformat().replace('+00:00', 'Z'), 'expedido': now_iso()})
        if not self.authed():
            log(dict(method='POST', path=u.path, outcome='401-sin-token'))
            return self.send(401, {'mensaje': 'Token inválido o vencido'})
        doc, rej, warn, detail = check_document(raw)
        c = control()
        if p.endswith('/recepcion/api/facturaselectronicas'):
            rnc = doc.findtext('.//Emisor/RNCEmisor') if doc is not None else None
            encf = doc.findtext('.//IdDoc/eNCF') if doc is not None else None
            total = doc.findtext('.//Totales/MontoTotal') if doc is not None else None
            dup = [t for t in BY_ENCF.get((rnc, encf), []) if DOCS[t]['estado'] in ('Aceptado', 'Aceptado Condicional')]
            if dup: rej.append('e-NCF ya fue utilizado (secuencia utilizada)')
            forced = c.get(encf or '')
            if isinstance(forced, dict):
                rej = rej + ([forced['mensaje']] if forced.get('mensaje') else []); forced = forced.get('estado')
            estado = forced or ('Rechazado' if rej else ('Aceptado Condicional' if warn else 'Aceptado'))
            codigo = {'Aceptado': 1, 'Rechazado': 2, 'EnProceso': 3, 'En Proceso': 3, 'Aceptado Condicional': 4}.get(estado, 3)
            tid = str(uuid.uuid4())
            msgs = [{'valor': m, 'codigo': 100 + i} for i, m in enumerate(rej + warn)] or [{'valor': '', 'codigo': 0}]
            rec = dict(estado=estado, fechaRecepcion=now_iso(), montoTotal=total, public=dict(
                trackId=tid, codigo=codigo, estado=estado, rnc=rnc, encf=encf, secuenciaUtilizada=estado != 'Rechazado' or bool(dup),
                fechaRecepcion=now_iso(), mensajes=msgs))
            with LOCK:
                DOCS[tid] = rec; BY_ENCF.setdefault((rnc, encf), []).append(tid); save_state()
            log(dict(method='POST', path=u.path, service='recepcion', file=stamp, encf=encf, rnc=rnc, total=total, estado=estado, rechazos=rej, advertencias=warn, detalle=detail))
            return self.send(200, {'trackId': tid, 'error': None, 'mensaje': None})
        if p.endswith('/recepcionfc/api/recepcion/ecf'):
            rnc = doc.findtext('.//Emisor/RncEmisor') or doc.findtext('.//Emisor/RNCEmisor') if doc is not None else None
            encf = doc.findtext('.//IdDoc/eNCF') if doc is not None else None
            estado = c.get(encf or '') or ('Rechazado' if rej else 'Aceptado')
            codigo = {'Aceptado': 1, 'Rechazado': 2, 'Aceptado Condicional': 4}.get(estado, 2)
            out = dict(codigo=codigo, estado=estado, mensajes=[{'valor': m, 'codigo': 100 + i} for i, m in enumerate(rej)], encf=encf, secuenciaUtilizada=estado != 'Rechazado')
            RFCE[(rnc, encf)] = out; save_state()
            log(dict(method='POST', path=u.path, service='recepcion-rfce', file=stamp, encf=encf, rnc=rnc, estado=estado, rechazos=rej, advertencias=warn, detalle=detail))
            return self.send(200 if estado != 'Rechazado' else 400, out)
        if p.endswith('/anulacionrangos/api/operaciones/anularrango'):
            estado = 'Rechazado' if rej else 'Aceptado'
            log(dict(method='POST', path=u.path, service='anulacion', file=stamp, estado=estado, rechazos=rej, detalle=detail))
            if rej: return self.send(400, {'rnc': None, 'codigo': '2', 'nombre': 'Rechazado', 'mensajes': rej})
            return self.send(200, {'rnc': doc.findtext('.//RncEmisor'), 'codigo': '1', 'nombre': 'Aceptado', 'estado': 'Aceptado', 'mensajes': ['Anulación registrada (simulador)']})
        if p.endswith('/aprobacioncomercial/api/aprobacioncomercial'):
            estado = 'Rechazado' if rej else 'Aceptado'
            log(dict(method='POST', path=u.path, service='aprobacioncomercial', file=stamp, estado=estado, rechazos=rej, detalle=detail))
            if rej: return self.send(400, {'mensaje': rej, 'estado': 'Rechazado'})
            return self.send(200, {'mensaje': ['Aprobación comercial recibida (simulador)'], 'estado': 'Aceptado'})
        log(dict(method='POST', path=u.path, outcome='404'))
        self.send(404, {'mensaje': 'Ruta desconocida para el simulador'})

if __name__ == '__main__':
    print(f'Simulador DGII en http://localhost:{PORT} (salida {OUT})', flush=True)
    load_state()
    ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
