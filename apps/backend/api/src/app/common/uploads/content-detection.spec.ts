import { CONTENT_KINDS, ContentKind, Detection, MAX_UNPACKED_BYTES, RASTER_IMAGE_KINDS, detectContent } from './content-detection';
import {
  compoundFile,
  sampleAvif,
  sampleCsv,
  sampleDoc,
  sampleDocm,
  sampleDocx,
  sampleEncryptedOoxml,
  sampleExe,
  sampleGif,
  sampleHeic,
  sampleHtml,
  sampleJpeg,
  sampleMsg,
  sampleOds,
  sampleOdt,
  samplePdf,
  samplePkcs12,
  samplePng,
  samplePpt,
  samplePptx,
  sampleSvg,
  sampleTiff,
  sampleWebp,
  sampleXls,
  sampleXlsWithVba,
  sampleXlsx,
  sampleXlsxWithMacroSheet,
  sampleXml,
  sampleZipArchive,
  wordStream,
  zipFile,
} from './testing/sample-files';

const text = (value: string) => Buffer.from(value, 'utf8');

/**
 * What a file is, by its bytes alone. The name a test gives each sample is deliberately wrong
 * wherever it could matter: a detector that read names would fail here.
 */
describe('detectContent', () => {
  it('knows every accepted kind by its bytes, whatever the file is called', async () => {
    const samples: Array<[ContentKind, Buffer]> = [
      ['pdf', samplePdf()],
      ['jpeg', await sampleJpeg()],
      ['png', await samplePng()],
      ['gif', await sampleGif()],
      ['webp', await sampleWebp()],
      ['tiff', await sampleTiff()],
      ['heic', sampleHeic()],
      ['avif', await sampleAvif()],
      ['docx', sampleDocx()],
      ['xlsx', sampleXlsx()],
      ['pptx', samplePptx()],
      ['odt', sampleOdt()],
      ['ods', sampleOds()],
      ['doc', sampleDoc()],
      ['xls', sampleXls()],
      ['ppt', samplePpt()],
      ['xml', sampleXml()],
      ['pkcs12', samplePkcs12()],
    ];
    for (const [kind, bytes] of samples) {
      expect([kind, detectContent(bytes, 'nombre-engañoso.exe')]).toEqual([kind, { kind }]);
    }
    // Every kind a policy can name is one the detector can return, with a type and an extension.
    for (const kind of Object.keys(CONTENT_KINDS) as ContentKind[]) {
      expect(CONTENT_KINDS[kind].mimeType).toMatch(/^[a-z]+\/[\w.+-]+$/);
      expect(CONTENT_KINDS[kind].extension).toMatch(/^[a-z0-9]{2,4}$/);
    }
    expect(RASTER_IMAGE_KINDS.every((kind) => CONTENT_KINDS[kind].mimeType.startsWith('image/'))).toBe(true);
  });

  it('reads an office document of the 97–2003 kind whether its stream is in the mini stream or in sectors of its own', () => {
    expect(detectContent(sampleDoc({ size: 512 }), 'a.doc')).toEqual({ kind: 'doc' });
    expect(detectContent(sampleDoc({ size: 5000 }), 'a.doc')).toEqual({ kind: 'doc' });
    expect(detectContent(sampleXls({ size: 512 }), 'a.xls')).toEqual({ kind: 'xls' });
    expect(detectContent(sampleXls({ size: 5000 }), 'a.xls')).toEqual({ kind: 'xls' });
  });

  it('tells a CSV from plain text only by the name, the bytes being the same', () => {
    expect(detectContent(sampleCsv(), 'banco.csv')).toEqual({ kind: 'csv' });
    expect(detectContent(sampleCsv(), 'BANCO.TSV')).toEqual({ kind: 'csv' });
    expect(detectContent(sampleCsv(), 'banco.txt')).toEqual({ kind: 'txt' });
    expect(detectContent(sampleCsv(), 'banco')).toEqual({ kind: 'txt' });
    // Text in a single-byte encoding is still text; a byte order mark is not content.
    expect(detectContent(Buffer.from('fecha;descripción;monto\n', 'latin1'), 'b.csv')).toEqual({ kind: 'csv' });
    expect(detectContent(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), sampleXml()]), 'f.xml')).toEqual({ kind: 'xml' });
  });

  it('knows a bank statement in OFX, by its header or its root', () => {
    expect(detectContent(text('OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n\n<OFX><SIGNONMSGSRSV1>'), 'b.txt')).toEqual({ kind: 'ofx' });
    expect(detectContent(text('<?xml version="1.0"?>\n<?OFX OFXHEADER="200" VERSION="220"?>\n<OFX></OFX>'), 'b.xml')).toEqual({ kind: 'ofx' });
    expect(detectContent(text('<?xml version="1.0"?>\n<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"/>'), 'b.ofx')).toEqual({
      kind: 'xml',
    });
  });

  describe('refuses markup a browser or an XML parser would act on', () => {
    const refusedAsMarkup: Array<[string, Buffer]> = [
      ['an HTML page', sampleHtml()],
      ['an SVG with a script handler', sampleSvg()],
      ['a page that does not say it is one', text('<p>hola</p><script>alert(1)</script>')],
      ['a script whose tag name ends in a tab', text('<script\tsrc="https://x.test/a.js"></script>')],
      ['a page whose first tag ends in a line break', text('<html\n lang="es"><body>hola</body></html>')],
      ['a page whose first tag closes itself', text('<br/><img src=x onerror=alert(1)>')],
      ['a page behind leading whitespace', text('\n\t  <BODY onload="alert(1)">')],
      ['a page that starts with a comment, as browsers sniff', text('<!-- factura --><ECF><Encabezado/></ECF>')],
      ['XHTML under a declaration', text('<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body/></html>')],
      ['a page root after a declaration', text('<?xml version="1.0"?><html><body><script>alert(1)</script></body></html>')],
      ['a page root behind a prefix', text('<?xml version="1.0"?><x:script xmlns:x="urn:qa">alert(1)</x:script>')],
      ['SVG without its namespace', text('<?xml version="1.0"?><svg onload="alert(1)"/>')],
      ['a namespace written with character references', text('<?xml version="1.0"?><ECF xmlns:h="http&#x3a;//www.w3.org/1999/xhtml"><h:script/></ECF>')],
      ['a namespace written with decimal references', text('<?xml version="1.0"?><ECF xmlns:s="http&#58;&#47;&#47;www.w3.org/2000/svg"/>')],
      ['an entity expansion bomb', text('<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><l>&b;</l>')],
      ['an external entity', text('<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>')],
      ['a stylesheet instruction', text('<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="x.xsl"?><ECF/>')],
      ['an XSLT transform', text('<?xml version="1.0"?><x:stylesheet xmlns:x="http://www.w3.org/1999/XSL/Transform" version="1.0"/>')],
    ];
    it.each(refusedAsMarkup)('%s', (_, bytes) => {
      expect(detectContent(bytes, 'factura.xml')).toEqual({ refused: 'markup' });
    });

    it('while an electronic invoice, a statement or any data document is XML', () => {
      expect(detectContent(sampleXml('ECF'), 'e-cf.xml')).toEqual({ kind: 'xml' });
      expect(detectContent(text('<ECF xmlns="https://dgii.gov.do/ecf"><Encabezado/></ECF>'), 'e-cf.xml')).toEqual({ kind: 'xml' });
      expect(detectContent(text('<?xml version="1.0"?><!-- emitido por QA --><Invoice/>'), 'f.xml')).toEqual({ kind: 'xml' });
      // A page element's name inside a data document is data.
      expect(detectContent(text('<?xml version="1.0"?><Producto><body>QA</body><p>2</p></Producto>'), 'f.xml')).toEqual({ kind: 'xml' });
    });

    it('and text that only starts like markup and is not is nothing it recognises', () => {
      expect(detectContent(text('<'), 'f.xml')).toEqual({ refused: 'unknown' });
      expect(detectContent(text('<?xml version="1.0"'), 'f.xml')).toEqual({ refused: 'unknown' });
      expect(detectContent(text('<!--sin cerrar'), 'f.xml')).toEqual({ refused: 'unknown' });
    });
  });

  describe('refuses an office document it cannot vouch for', () => {
    const cases: Array<[string, Buffer, Detection]> = [
      ['Word with a VBA project (.docm)', sampleDocm(), { refused: 'macros' }],
      ['a workbook with an Excel 4.0 macro sheet', sampleXlsxWithMacroSheet(), { refused: 'macros' }],
      ['Word with an ActiveX control', sampleDocx([{ name: 'word/activeX/activeX1.xml', data: '<ax:ocx/>' }]), { refused: 'macros' }],
      ['a 97–2003 workbook with VBA', sampleXlsWithVba(), { refused: 'macros' }],
      ['a 97–2003 Word file with macros', compoundFile([{ name: 'WordDocument', data: wordStream() }, { name: 'Macros', storage: true }]), { refused: 'macros' }],
      ['an OpenDocument with Basic macros', sampleOds([{ name: 'Basic/Standard/Module1.xml', data: '<script:module/>' }]), { refused: 'macros' }],
      ['a password-protected document of the 2007+ kind', sampleEncryptedOoxml(), { refused: 'encrypted' }],
      ['a ZIP whose entries are encrypted', zipFile([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: '<w/>' }], { encrypted: true }), { refused: 'encrypted' }],
      ['a protected Word file (mini stream)', sampleDoc({ encrypted: true }), { refused: 'encrypted' }],
      ['a protected Word file (own sectors)', sampleDoc({ encrypted: true, size: 5000 }), { refused: 'encrypted' }],
      ['a protected workbook (mini stream)', sampleXls({ encrypted: true }), { refused: 'encrypted' }],
      ['a protected workbook (own sectors)', sampleXls({ encrypted: true, size: 5000 }), { refused: 'encrypted' }],
      ['a document that unpacks to more than any document needs', sampleDocx([{ name: 'word/media/big.bin', data: 'x', declaredSize: MAX_UNPACKED_BYTES }]), { refused: 'oversized' }],
      ['a ZIP of anything else', sampleZipArchive(), { refused: 'archive' }],
      ['an OOXML package of no known part', zipFile([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'custom/part.xml', data: '<x/>' }]), { refused: 'archive' }],
      ['an Outlook message', sampleMsg(), { refused: 'unknown' }],
    ];
    it.each(cases)('%s', (_, bytes, expected) => {
      expect(detectContent(bytes, 'contrato.docx')).toEqual(expected);
    });
  });

  it('refuses what has no structure it recognises, and never loops on a malformed one', () => {
    expect(detectContent(Buffer.alloc(0), 'f.pdf')).toEqual({ refused: 'unknown' });
    expect(detectContent(sampleExe(), 'factura.pdf')).toEqual({ refused: 'unknown' });
    expect(detectContent(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0]), 'f.txt')).toEqual({ refused: 'unknown' });
    expect(detectContent(Buffer.from('texto\u0000con un nulo'), 'f.txt')).toEqual({ refused: 'unknown' });
    // A video is an ISO media file, not a picture.
    const video = Buffer.alloc(32);
    video.writeUInt32BE(24, 0);
    video.write('ftypisom\u0000\u0000\u0000\u0000isomiso2mp41', 4, 'latin1');
    expect(detectContent(video, 'foto.heic')).toEqual({ refused: 'unknown' });
    // Cut short: the ZIP has no directory to read.
    expect(detectContent(sampleDocx().subarray(0, 120), 'a.docx')).toEqual({ refused: 'unknown' });
    // A sector chain that points back at itself.
    const looped = sampleDoc();
    const directory = looped.readUInt32LE(0x30);
    looped.writeUInt32LE(directory, 512 + directory * 4);
    expect(detectContent(looped, 'a.doc')).toEqual({ refused: 'unknown' });
  });
});
