import * as QRCode from 'qrcode';
import { ESC_POS, decodeEscPos, encodeCp858, escPosDocument, escPosDrawerPulse, qrCommands, qrModuleSize, rowLines, wrap } from './escpos';
import type { PrintDocument } from './print-document';

// Accented samples are written as escapes: they are data for the code page, not interface text.
const ACCENTED = 'Caf\u00e9 a\u00f1o \u00bfS\u00ed? \u00a1Ya! \u20ac 5 \u00b0C \u00c1\u00c9\u00cd\u00d3\u00da\u00d1';

/** Doc 15, V6: receipts as the bytes a thermal printer prints (ESC/POS, code page 858). */
describe('ESC/POS', () => {
  it('encodes text in code page 858, and reads it back', () => {
    const bytes = encodeCp858(ACCENTED);
    expect(bytes.every((b) => b >= 0x20 && b <= 0xff)).toBe(true);
    // A few positions checked against the code page itself.
    expect(encodeCp858('\u00e9\u00f1\u00d1\u00bf\u00a1\u20ac')).toEqual([0x82, 0xa4, 0xa5, 0xa8, 0xad, 0xd5]);
    expect(decodeEscPos(Uint8Array.from(bytes)).text).toBe(ACCENTED);
  });

  it('keeps the letter when the code page lacks the accent, and marks what it cannot print', () => {
    expect(String.fromCharCode(...encodeCp858('\u0103\u0161'))).toBe('as');
    expect(encodeCp858('\u4e2d')).toEqual([0x3f]);
  });

  it('wraps at spaces, cuts words longer than the line, and puts the amount flush right', () => {
    expect(wrap('uno dos tres cuatro', 8)).toEqual(['uno dos', 'tres', 'cuatro']);
    expect(wrap('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
    expect(rowLines('Queso de freir 1.235 kg', '494.00', 20)).toEqual(['Queso de', 'freir 1.235', 'kg            494.00']);
    for (const line of rowLines('x'.repeat(50), '1,000.00', 32)) expect(line.length).toBeLessThanOrEqual(32);
  });

  it('asks the printer to draw the QR itself, with the data stored whole', () => {
    const url = 'https://ecf.dgii.gov.do/consulta?e=E310000000001';
    const commands = qrCommands(url);
    expect(commands.slice(0, 9)).toEqual([0x1d, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00]);
    expect(commands[16]).toBe(qrModuleSize(url));
    expect(decodeEscPos(Uint8Array.from(commands)).qr).toEqual([url]);
  });

  // Informe Técnico e-CF §18.2.3. At a fixed four dots, the E32's address came out at 20.5 mm.
  it('draws at least 22 mm of code whatever its length, and never wider than 58 mm paper', () => {
    for (let length = 10; length <= 400; length += 10) {
      const data = 'x'.repeat(length);
      const size = qrModuleSize(data);
      const modules = QRCode.create(data, { errorCorrectionLevel: 'M' }).modules.size;
      expect([length, (modules * size) / 8 >= 22, (modules * size) / 8 <= 48]).toEqual([length, true, true]);
    }
  });

  const receipt: PrintDocument = {
    title: 'Recibo',
    lang: 'es',
    blocks: [
      { kind: 'title', text: 'QA-Colmado' },
      { kind: 'text', text: 'E310000000001', document: true },
      { kind: 'rule' },
      { kind: 'rows', rows: [{ label: 'QA-Queso', detail: '1.235 KG x 400.00', value: '494.00' }, { label: 'Total', value: '494.00', emphasis: true }] },
      { kind: 'legend', text: 'Factura de consumo' },
      { kind: 'qr', image: null, data: 'https://example.test/q' },
      { kind: 'stamp', text: 'ANULADO' },
      { kind: 'gap' },
    ],
  };

  it('prints a document within the paper width, cut at the end, opening the drawer only for cash', () => {
    const bytes = escPosDocument(receipt, { columns: 32 });
    expect(Array.from(bytes.slice(0, 5))).toEqual([...ESC_POS.init, ...ESC_POS.codePage858]);
    const paper = decodeEscPos(bytes);
    expect(paper.cuts).toBe(1);
    expect(paper.drawerPulses).toBe(0);
    expect(paper.qr).toEqual(['https://example.test/q']);
    expect(paper.text).toContain('QA-COLMADO');
    expect(paper.text).toContain('*** ANULADO ***');
    expect(paper.text).toContain('  1.235 KG x 400.00');
    for (const line of paper.text.split('\n').filter((l) => !l.startsWith('[QR'))) expect(line.length).toBeLessThanOrEqual(32);

    const cash = decodeEscPos(escPosDocument(receipt, { columns: 48, openDrawer: true, cut: false }));
    expect(cash.drawerPulses).toBe(1);
    expect(cash.cuts).toBe(0);
  });

  it('opens a drawer wired to the printer with nothing printed', () => {
    const pulse = decodeEscPos(escPosDrawerPulse());
    expect(pulse).toEqual({ text: '', cuts: 0, drawerPulses: 1, qr: [] });
  });
});
