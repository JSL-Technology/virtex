import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { DOMParser } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';

/**
 * The SII, as far as the tests need it (F-48): a real HTTP server on the loopback that answers the
 * five services the way the SII's manuals describe them, and that CHECKS what it is sent the way
 * the SII does — so a test that passes against it has sent what the SII reads, not what a mock was
 * told to accept.
 *
 * - `CrSeed.getSeed` issues numbered seeds.
 * - `GetTokenFromSeed.getToken` reads the signed seed: a seed it issued and has not spent, one
 *   reference to the whole document with the enveloped transform alone, `KeyInfo` with the key and
 *   then the certificate, and a signature that verifies with that certificate. Anything else is
 *   answered with the SII's state for it.
 * - `DTEUpload` reads the multipart form byte by byte (CRLF, the boundary, the five fields in
 *   order), the `TOKEN` cookie and `PROG 1.0`; decodes the envío as ISO-8859-1 and verifies every
 *   signature in it; stores its DTE and answers a `RECEPCIONDTE` with a `TRACKID`.
 * - `QueryEstUp.getEstUp` and `QueryEstDte.getEstDte` answer from what was stored.
 *
 * What the SII decides and a test must control — an envío's verdict, a refused credential, a token
 * that expired, a connection that drops after the file was stored — is a setting of the instance.
 */
export interface FakeSiiDocument {
  type: string;
  folio: number;
  issueDate: string;
  total: number;
  buyerRut: string;
  companyRut: string;
}

export interface FakeSiiEnvio {
  trackId: string;
  senderRut: string;
  companyRut: string;
  fileName: string;
  xml: string;
  documents: FakeSiiDocument[];
  /** What the SII decided of each document once it processed the envío; null while it is in process. */
  outcomes: Array<'accepted' | 'rejected'> | null;
}

export interface FakeSiiUploadVerdict {
  estado: string;
  glosa?: string;
  counts?: {
    informados: number;
    aceptados: number;
    rechazados: number;
    reparos: number;
  };
  errCode?: string;
}

export class FakeSii {
  readonly envios: FakeSiiEnvio[] = [];
  /** Every request, in order: the service and, for a SOAP call, its parameters. */
  readonly calls: Array<{ service: string; params: Record<string, string> }> =
    [];
  /** The last upload's request, as received. */
  lastUpload: { headers: IncomingMessage['headers']; body: Buffer } | null =
    null;
  /** GetTokenFromSeed's state for every signed seed, instead of checking it (`-07`, `21`, …). */
  tokenState: string | null = null;
  /** DTEUpload's STATUS for the next upload, instead of receiving it (`1`, `7`, `9`, …). */
  nextUploadStatus: number | null = null;
  /** The next upload is stored, and its connection dropped before any answer: a timeout, for the client. */
  dropNextUploadAfterStoring = false;
  /**
   * Envíos wait in process (`PDR`) until `processPending`, instead of being processed as they arrive:
   * the window in which the SII holds a file but not yet its DTE.
   */
  holdProcessing = false;
  /** The documents of the next envío processed are rejected, as the SII rejects a DTE it finds at fault. */
  rejectNext = false;
  /**
   * What QueryEstUp says of an envío. By default as the SII processes one: in process until it is,
   * then each DTE accepted — or rejected when the SII already holds that folio from an earlier envío.
   * A test sets it for an envío rejected before its DTE are reviewed (`RSC`, `RFR`, `RCT`).
   */
  verdictOf: (envio: FakeSiiEnvio) => FakeSiiUploadVerdict = (envio) =>
    this.processedVerdict(envio);

  private readonly seeds = new Set<string>();
  private readonly tokens = new Set<string>();
  private issued = 0;
  private nextTrackId = 1_000_000_001;

  private constructor(
    private readonly server: Server,
    readonly baseUrl: string,
  ) {}

  static async start(): Promise<FakeSii> {
    let instance: FakeSii | null = null;
    const server = createServer((request, response) => {
      void instance?.handle(request, response);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    instance = new FakeSii(server, `http://127.0.0.1:${port}`);
    return instance;
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Every decision back to the SII's own: what a test set for the one before it is forgotten. */
  reset(): void {
    this.tokenState = null;
    this.nextUploadStatus = null;
    this.dropNextUploadAfterStoring = false;
    this.holdProcessing = false;
    this.rejectNext = false;
    this.verdictOf = (envio) => this.processedVerdict(envio);
  }

  /** In process until the SII processes it; then the count of its DTE accepted and rejected. */
  private processedVerdict(envio: FakeSiiEnvio): FakeSiiUploadVerdict {
    if (!envio.outcomes) return { estado: 'PDR', glosa: 'Envio en Proceso' };
    const rejected = envio.outcomes.filter(
      (outcome) => outcome === 'rejected',
    ).length;
    return {
      estado: 'EPR',
      glosa: 'Envio Procesado',
      counts: {
        informados: envio.outcomes.length,
        aceptados: envio.outcomes.length - rejected,
        rechazados: rejected,
        reparos: 0,
      },
    };
  }

  /** The tokens issued so far stop being honoured, as when the SII expires them. */
  expireTokens(): void {
    this.tokens.clear();
  }

  get tokensIssued(): number {
    return this.issued;
  }

  /** The SII processes the envíos it held in process, in the order they arrived. */
  processPending(): void {
    for (const envio of this.envios) if (!envio.outcomes) this.process(envio);
  }

  private process(envio: FakeSiiEnvio): void {
    const reject = this.rejectNext;
    this.rejectNext = false;
    envio.outcomes = envio.documents.map((doc) =>
      reject || this.held(doc.type, doc.folio, doc.companyRut)
        ? 'rejected'
        : 'accepted',
    );
  }

  /** Whether the SII holds this DTE: it came in an envío the SII processed and accepted it in. */
  private held(
    type: string,
    folio: number,
    companyRut: string,
  ): FakeSiiDocument | undefined {
    for (const envio of this.envios) {
      if (!envio.outcomes || this.verdictOf(envio).estado !== 'EPR') continue;
      const found = envio.documents.find(
        (doc, index) =>
          envio.outcomes?.[index] === 'accepted' &&
          doc.type === type &&
          doc.folio === folio &&
          doc.companyRut === companyRut,
      );
      if (found) return found;
    }
    return undefined;
  }

  private async handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const body = await new Promise<Buffer>((resolve) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => resolve(Buffer.concat(chunks)));
    });
    const path = (request.url ?? '').split('?')[0];
    try {
      if (request.method !== 'POST')
        return this.send(response, 405, 'text/plain', 'POST only');
      if (path === '/cgi_dte/UPL/DTEUpload')
        return this.upload(request, body, response);
      const soap = readSoap(body.toString('utf8'));
      this.calls.push({ service: soap.operation, params: soap.params });
      switch (`${path} ${soap.operation}`) {
        case '/DTEWS/CrSeed.jws getSeed':
          return this.soapAnswer(response, 'getSeed', this.seed());
        case '/DTEWS/GetTokenFromSeed.jws getToken':
          return this.soapAnswer(
            response,
            'getToken',
            this.token(soap.params['pszXml'] ?? ''),
          );
        case '/DTEWS/QueryEstUp.jws getEstUp':
          return this.soapAnswer(
            response,
            'getEstUp',
            this.uploadState(soap.params),
          );
        case '/DTEWS/QueryEstDte.jws getEstDte':
          return this.soapAnswer(
            response,
            'getEstDte',
            this.documentState(soap.params),
          );
        default:
          return this.send(
            response,
            404,
            'text/plain',
            `No service ${path} ${soap.operation}`,
          );
      }
    } catch (error) {
      return this.send(response, 500, 'text/plain', (error as Error).message);
    }
  }

  private seed(): string {
    const seed = String(100_000_000_000 + this.seeds.size + 1).padStart(
      12,
      '0',
    );
    this.seeds.add(seed);
    return respuesta({ ESTADO: '00' }, [['SEMILLA', seed]]);
  }

  private token(pszXml: string): string {
    if (this.tokenState)
      return respuesta(
        { ESTADO: this.tokenState, GLOSA: `Estado ${this.tokenState}` },
        [],
      );
    const doc = new DOMParser().parseFromString(pszXml, 'text/xml');
    const root = doc.documentElement;
    if (!root || root.localName !== 'getToken')
      return respuesta({ ESTADO: '06', GLOSA: 'Semilla no existe' }, []);
    const seed = root.getElementsByTagName('Semilla')[0]?.textContent ?? '';
    if (!this.seeds.delete(seed))
      return respuesta({ ESTADO: '08', GLOSA: 'NO Existe SEED' }, []);
    const signatures = Array.from(
      root.getElementsByTagNameNS(XMLDSIG, 'Signature'),
    );
    if (signatures.length !== 1 || signatures[0].parentNode !== root)
      return respuesta({ ESTADO: '04', GLOSA: 'Signature no existe' }, []);
    const signature = signatures[0];
    const references = Array.from(
      signature.getElementsByTagNameNS(XMLDSIG, 'Reference'),
    );
    const transforms = Array.from(
      signature.getElementsByTagNameNS(XMLDSIG, 'Transform'),
    ).map((node) => node.getAttribute('Algorithm'));
    if (
      references.length !== 1 ||
      references[0].getAttribute('URI') !== '' ||
      transforms.join() !== `${XMLDSIG}enveloped-signature`
    ) {
      return respuesta({ ESTADO: '05', GLOSA: 'Firma invalida' }, []);
    }
    const keyInfo = signature.getElementsByTagNameNS(XMLDSIG, 'KeyInfo')[0];
    const order = keyInfo
      ? Array.from(keyInfo.childNodes)
          .filter((node) => node.nodeType === 1)
          .map((node) => (node as Element).localName)
      : [];
    if (order.join() !== 'KeyValue,X509Data')
      return respuesta({ ESTADO: '11', GLOSA: 'Certificate no existe' }, []);
    const certificate =
      signature.getElementsByTagNameNS(XMLDSIG, 'X509Certificate')[0]
        ?.textContent ?? '';
    if (!verifies(pszXml, signature, certificate))
      return respuesta({ ESTADO: '05', GLOSA: 'Firma invalida' }, []);
    const token = `TOK${String(++this.issued).padStart(6, '0')}`;
    this.tokens.add(token);
    return respuesta({ ESTADO: '00', GLOSA: 'Token Creado' }, [
      ['TOKEN', token],
    ]);
  }

  private upload(
    request: IncomingMessage,
    body: Buffer,
    response: ServerResponse,
  ): void {
    this.lastUpload = { headers: request.headers, body };
    this.calls.push({ service: 'DTEUpload', params: {} });
    if (!String(request.headers['user-agent'] ?? '').includes('PROG 1.0')) {
      return this.send(
        response,
        200,
        'text/html',
        '<html><body>Envio recibido</body></html>',
      );
    }
    const token = /(?:^|;\s*)TOKEN=([^;]+)/.exec(
      String(request.headers['cookie'] ?? ''),
    )?.[1];
    if (!token || !this.tokens.has(token))
      return this.reception(response, { status: 5 });
    const form = readMultipart(
      String(request.headers['content-type'] ?? ''),
      body,
    );
    const names = form.map((part) => part.name);
    if (names.join() !== 'rutSender,dvSender,rutCompany,dvCompany,archivo')
      return this.reception(response, { status: 3 });
    const field = (name: string) =>
      form.find((part) => part.name === name) as MultipartPart;
    const file = field('archivo');
    if (file.contentType !== 'text/xml' || !file.fileName)
      return this.reception(response, { status: 7 });
    const xml = file.body.toString('latin1');
    const senderRut = `${field('rutSender').body.toString('latin1')}-${field('dvSender').body.toString('latin1')}`;
    const companyRut = `${field('rutCompany').body.toString('latin1')}-${field('dvCompany').body.toString('latin1')}`;
    if (this.nextUploadStatus !== null) {
      const status = this.nextUploadStatus;
      this.nextUploadStatus = null;
      return this.reception(response, {
        status,
        errors:
          status === 7
            ? ['LSX-00213: only 0 occurrences of particle "sequence"']
            : [],
      });
    }
    if (
      !xml.startsWith('<?xml version="1.0" encoding="ISO-8859-1"?>\n<EnvioDTE ')
    )
      return this.reception(response, { status: 7 });
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const signatures = Array.from(
      doc.getElementsByTagNameNS(XMLDSIG, 'Signature'),
    );
    const certificate = (signature: Element) =>
      signature.getElementsByTagNameNS(XMLDSIG, 'X509Certificate')[0]
        ?.textContent ?? '';
    if (
      signatures.length < 2 ||
      !signatures.every((signature) =>
        verifies(xml, signature, certificate(signature)),
      )
    ) {
      return this.reception(response, { status: 8 });
    }
    const text = (element: Element, name: string) =>
      element.getElementsByTagName(name)[0]?.textContent ?? '';
    const documents = Array.from(doc.getElementsByTagName('DTE')).map(
      (dte) => ({
        type: text(dte, 'TipoDTE'),
        folio: Number(text(dte, 'Folio')),
        issueDate: text(dte, 'FchEmis'),
        total: Number(text(dte, 'MntTotal')),
        buyerRut: text(dte, 'RUTRecep'),
        companyRut: text(dte, 'RUTEmisor'),
      }),
    );
    const trackId = String(this.nextTrackId++);
    const envio: FakeSiiEnvio = {
      trackId,
      senderRut,
      companyRut,
      fileName: file.fileName,
      xml,
      documents,
      outcomes: null,
    };
    this.envios.push(envio);
    if (!this.holdProcessing) this.process(envio);
    if (this.dropNextUploadAfterStoring) {
      this.dropNextUploadAfterStoring = false;
      request.socket.destroy();
      return;
    }
    return this.reception(response, {
      status: 0,
      trackId,
      senderRut,
      companyRut,
      fileName: file.fileName,
    });
  }

  private uploadState(params: Record<string, string>): string {
    if (!this.tokens.has(params['Token'] ?? ''))
      return respuesta({ ESTADO: '002', GLOSA: 'Token Inactivo' }, []);
    const envio = this.envios.find(
      (candidate) => candidate.trackId === params['TrackId'],
    );
    if (
      !envio ||
      envio.companyRut !== `${params['RutCompania']}-${params['DvCompania']}`
    ) {
      return respuesta(
        { ESTADO: '-11', ERR_CODE: '1', GLOSA: 'El envio no es de la Empresa' },
        [],
      );
    }
    const verdict = this.verdictOf(envio);
    const header = {
      TRACKID: envio.trackId,
      ESTADO: verdict.estado,
      GLOSA: verdict.glosa ?? '',
      ...(verdict.errCode ? { ERR_CODE: verdict.errCode } : {}),
    };
    const body: Array<[string, string]> = verdict.counts
      ? [
          ['TIPO_DOCTO', envio.documents[0]?.type ?? ''],
          ['INFORMADOS', String(verdict.counts.informados)],
          ['ACEPTADOS', String(verdict.counts.aceptados)],
          ['RECHAZADOS', String(verdict.counts.rechazados)],
          ['REPAROS', String(verdict.counts.reparos)],
        ]
      : [];
    return respuesta(header, body);
  }

  private documentState(params: Record<string, string>): string {
    if (!this.tokens.has(params['Token'] ?? ''))
      return respuesta({ ESTADO: '003', GLOSA: 'Token No Existe' }, []);
    const company = `${params['RutCompania']}-${params['DvCompania']}`;
    const found = this.held(
      params['TipoDte'] ?? '',
      Number(params['FolioDte']),
      company,
    );
    if (!found)
      return respuesta(
        {
          ESTADO: 'FAU',
          GLOSA: 'DTE No Recibido',
          ERR_CODE: '3',
          GLOSA_ERR: 'Documento No Recibido por el SII',
        },
        [],
      );
    const [year, month, day] = found.issueDate.split('-');
    const same =
      params['FechaEmisionDte'] === `${day}${month}${year}` &&
      params['MontoDte'] === String(found.total) &&
      `${params['RutReceptor']}-${params['DvReceptor']}` === found.buyerRut;
    return same
      ? respuesta(
          {
            ESTADO: 'DOK',
            GLOSA: 'DTE Recibido',
            ERR_CODE: '0',
            GLOSA_ERR:
              'Documento Recibido por el SII. Datos Coinciden con los Registrados',
          },
          [],
        )
      : respuesta(
          {
            ESTADO: 'DNK',
            GLOSA: 'DTE Recibido',
            ERR_CODE: '1',
            GLOSA_ERR:
              'Documento Recibido por el SII pero Datos NO Coinciden con los registrados',
          },
          [],
        );
  }

  private reception(
    response: ServerResponse,
    receipt: {
      status: number;
      trackId?: string;
      senderRut?: string;
      companyRut?: string;
      fileName?: string;
      errors?: string[];
    },
  ): void {
    const detail = receipt.errors?.length
      ? `<DETAIL>${receipt.errors.map((error) => `<ERROR>${escape(error)}</ERROR>`).join('')}</DETAIL>`
      : '';
    const xml =
      '<?xml version="1.0" ?>' +
      `<RECEPCIONDTE><RUTSENDER>${receipt.senderRut ?? ''}</RUTSENDER><RUTCOMPANY>${receipt.companyRut ?? ''}</RUTCOMPANY>` +
      `<FILE>${escape(receipt.fileName ?? '')}</FILE><TIMESTAMP>2027-01-02 10:00:00</TIMESTAMP><STATUS>${receipt.status}</STATUS>` +
      `${receipt.trackId ? `<TRACKID>${receipt.trackId}</TRACKID>` : ''}${detail}</RECEPCIONDTE>`;
    this.send(response, 200, 'text/xml', xml);
  }

  private soapAnswer(
    response: ServerResponse,
    operation: string,
    inner: string,
  ): void {
    const envelope =
      '<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"' +
      ' xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>' +
      `<ns1:${operation}Response soapenv:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" xmlns:ns1="urn:fake">` +
      `<${operation}Return xsi:type="xsd:string">${escape(inner)}</${operation}Return></ns1:${operation}Response>` +
      '</soapenv:Body></soapenv:Envelope>';
    this.send(response, 200, 'text/xml; charset=utf-8', envelope);
  }

  private send(
    response: ServerResponse,
    status: number,
    contentType: string,
    body: string,
  ): void {
    response.writeHead(status, { 'Content-Type': contentType });
    response.end(body);
  }
}

const XMLDSIG = 'http://www.w3.org/2000/09/xmldsig#';

function escape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function respuesta(
  header: Record<string, string>,
  body: Array<[string, string]>,
): string {
  const fields = (entries: Array<[string, string]>) =>
    entries
      .map(([name, value]) => `<${name}>${escape(value)}</${name}>`)
      .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8"?><SII:RESPUESTA xmlns:SII="http://www.sii.cl/XMLSchema">' +
    `<SII:RESP_HDR>${fields(Object.entries(header))}</SII:RESP_HDR>` +
    (body.length ? `<SII:RESP_BODY>${fields(body)}</SII:RESP_BODY>` : '') +
    '</SII:RESPUESTA>'
  );
}

function verifies(
  xml: string,
  signature: Element,
  certificateBase64: string,
): boolean {
  const body = certificateBase64.replace(/\s+/g, '');
  if (!body) return false;
  const pem = `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)?.join('\n')}\n-----END CERTIFICATE-----\n`;
  const verifier = new SignedXml({ publicCert: pem });
  verifier.loadSignature(signature);
  try {
    return verifier.checkSignature(xml);
  } catch {
    // A reference that cannot be resolved is a signature that does not verify.
    return false;
  }
}

function readSoap(text: string): {
  operation: string;
  params: Record<string, string>;
} {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  const body = doc.getElementsByTagNameNS(
    'http://schemas.xmlsoap.org/soap/envelope/',
    'Body',
  )[0];
  const call = body
    ? (Array.from(body.childNodes).find((node) => node.nodeType === 1) as
        Element | undefined)
    : undefined;
  if (!call) throw new Error('Not a SOAP call');
  const params: Record<string, string> = {};
  for (const node of Array.from(call.childNodes)) {
    if (node.nodeType === 1)
      params[(node as Element).localName ?? ''] = node.textContent ?? '';
  }
  return { operation: call.localName ?? '', params };
}

interface MultipartPart {
  name: string;
  fileName: string | null;
  contentType: string | null;
  body: Buffer;
}

/** The parts of a multipart/form-data body, read as RFC 7578 writes them: CRLF, and nothing lenient. */
function readMultipart(contentType: string, body: Buffer): MultipartPart[] {
  const boundary = /^multipart\/form-data;\s*boundary=(\S+)$/.exec(
    contentType,
  )?.[1];
  if (!boundary) return [];
  const delimiter = Buffer.from(`--${boundary}`);
  const parts: MultipartPart[] = [];
  let at = body.indexOf(delimiter);
  if (at !== 0) return [];
  while (at >= 0) {
    const after = at + delimiter.length;
    if (body.subarray(after, after + 4).toString('latin1') === '--\r\n') break;
    if (body.subarray(after, after + 2).toString('latin1') !== '\r\n')
      return [];
    const headersEnd = body.indexOf('\r\n\r\n', after + 2);
    const next = body.indexOf(Buffer.from(`\r\n--${boundary}`), headersEnd);
    if (headersEnd < 0 || next < 0) return [];
    const headers = body
      .subarray(after + 2, headersEnd)
      .toString('latin1')
      .split('\r\n');
    const disposition =
      headers.find((line) => /^Content-Disposition:/i.test(line)) ?? '';
    parts.push({
      name: /name="([^"]*)"/.exec(disposition)?.[1] ?? '',
      fileName: /filename="([^"]*)"/.exec(disposition)?.[1] ?? null,
      contentType:
        headers
          .find((line) => /^Content-Type:/i.test(line))
          ?.replace(/^Content-Type:\s*/i, '') ?? null,
      body: body.subarray(headersEnd + 4, next),
    });
    at = next + 2;
  }
  return parts;
}
