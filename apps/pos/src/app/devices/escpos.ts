import { withoutAccents } from '@virtex/shared/formats';
import type { PrintBlock, PrintDocument, PrintRow } from './print-document';

/**
 * The till's documents in ESC/POS, the command language of receipt printers (doc 15, V6;
 * docs/arquitectura/dispositivos-de-tienda.md).
 *
 * Only the commands every ESC/POS printer has had for decades are used — initialise, align, bold,
 * double size, code page, QR (GS ( k, model 2), feed, partial cut and the drawer pulse — so a
 * printer from any of the usual makers prints the same ticket. Text goes out in code page 858
 * (850 with the euro sign), which every one of them carries and which has every letter of
 * Spanish and Portuguese; a character it lacks is printed without its accent rather than as junk.
 */
export interface EscPosOptions {
  /** Characters per line in font A: 48 on 80 mm paper, 32 on 58 mm; 42 on some 80 mm models. */
  columns: number;
  /** Pulse the drawer after printing (a cash sale). */
  openDrawer?: boolean;
  /** Cut the paper at the end (a printer without a cutter ignores it). */
  cut?: boolean;
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export const ESC_POS = {
  init: [ESC, 0x40],
  /** ESC t 19: code page 858. */
  codePage858: [ESC, 0x74, 19],
  alignLeft: [ESC, 0x61, 0],
  alignCenter: [ESC, 0x61, 1],
  boldOn: [ESC, 0x45, 1],
  boldOff: [ESC, 0x45, 0],
  /** GS ! n: double width and height. */
  doubleOn: [GS, 0x21, 0x11],
  doubleOff: [GS, 0x21, 0x00],
  /** GS V 66 n: feed n lines and cut, leaving a hinge (partial cut). */
  feedAndCut: [GS, 0x56, 66, 3],
  /** ESC p m t1 t2: a pulse on connector pin 2, 50 ms on, 500 ms off — what drawers expect. */
  drawerPulse: [ESC, 0x70, 0, 25, 250],
} as const;

/**
 * Code page 858 positions of the characters above ASCII that documents use, as [Unicode code
 * point, byte] — written as numbers so the table reads the same in any editor and any locale.
 */
const CP858_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [0x00c7, 0x80], [0x00fc, 0x81], [0x00e9, 0x82], [0x00e2, 0x83], [0x00e4, 0x84], [0x00e0, 0x85],
  [0x00e5, 0x86], [0x00e7, 0x87], [0x00ea, 0x88], [0x00eb, 0x89], [0x00e8, 0x8a], [0x00ef, 0x8b],
  [0x00ee, 0x8c], [0x00ec, 0x8d], [0x00c4, 0x8e], [0x00c5, 0x8f], [0x00c9, 0x90], [0x00e6, 0x91],
  [0x00c6, 0x92], [0x00f4, 0x93], [0x00f6, 0x94], [0x00f2, 0x95], [0x00fb, 0x96], [0x00f9, 0x97],
  [0x00ff, 0x98], [0x00d6, 0x99], [0x00dc, 0x9a], [0x00f8, 0x9b], [0x00a3, 0x9c], [0x00d8, 0x9d],
  [0x00d7, 0x9e], [0x00e1, 0xa0], [0x00ed, 0xa1], [0x00f3, 0xa2], [0x00fa, 0xa3], [0x00f1, 0xa4],
  [0x00d1, 0xa5], [0x00aa, 0xa6], [0x00ba, 0xa7], [0x00bf, 0xa8], [0x00ae, 0xa9], [0x00ac, 0xaa],
  [0x00bd, 0xab], [0x00bc, 0xac], [0x00a1, 0xad], [0x00ab, 0xae], [0x00bb, 0xaf], [0x00c1, 0xb5],
  [0x00c2, 0xb6], [0x00c0, 0xb7], [0x00a9, 0xb8], [0x00a2, 0xbd], [0x00a5, 0xbe], [0x00e3, 0xc6],
  [0x00c3, 0xc7], [0x00a4, 0xcf], [0x00f0, 0xd0], [0x00d0, 0xd1], [0x00ca, 0xd2], [0x00cb, 0xd3],
  [0x00c8, 0xd4], [0x20ac, 0xd5], [0x00cd, 0xd6], [0x00ce, 0xd7], [0x00cf, 0xd8], [0x00cc, 0xde],
  [0x00d3, 0xe0], [0x00df, 0xe1], [0x00d4, 0xe2], [0x00d2, 0xe3], [0x00f5, 0xe4], [0x00d5, 0xe5],
  [0x00b5, 0xe6], [0x00da, 0xe9], [0x00db, 0xea], [0x00d9, 0xeb], [0x00fd, 0xec], [0x00dd, 0xed],
  [0x00b0, 0xf8], [0x00b7, 0xfa], [0x00b9, 0xfb], [0x00b3, 0xfc], [0x00b2, 0xfd],
];
const CP858: ReadonlyMap<string, number> = new Map(CP858_PAIRS.map(([codePoint, byte]) => [String.fromCodePoint(codePoint), byte]));

/** Characters the browser's formatters produce that the printer spells another way. */
const SUBSTITUTES: Readonly<Record<string, string>> = {
  '\u00a0': ' ', // no-break space (Intl currency)
  '\u202f': ' ', // narrow no-break space (Intl, fr/pt)
  '\u2212': '-', // minus sign
  '\u2013': '-',
  '\u2014': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2026': '...',
  '\u2022': '·',
};

/** Text in code page 858; what it cannot hold loses its accent, or becomes `?`. */
export function encodeCp858(text: string): number[] {
  const out: number[] = [];
  for (const raw of text) {
    const char = SUBSTITUTES[raw] ?? raw;
    for (const c of char) {
      const code = c.charCodeAt(0);
      const mapped = CP858.get(c);
      if (code >= 0x20 && code < 0x7f) out.push(code);
      else if (mapped !== undefined) out.push(mapped);
      else {
        const bare = withoutAccents(c);
        const bareCode = bare.charCodeAt(0);
        out.push(bare.length === 1 && bareCode >= 0x20 && bareCode < 0x7f ? bareCode : 0x3f);
      }
    }
  }
  return out;
}

/** Text broken into lines of at most `width` characters, at spaces when it can. */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= width) line += ' ' + word;
      else {
        lines.push(line);
        line = word;
      }
      while (line.length > width) {
        lines.push(line.slice(0, width));
        line = line.slice(width);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** A label and its amount on one line: the amount flush right, the label wrapped before it. */
export function rowLines(label: string, value: string, width: number): string[] {
  const room = Math.max(1, width - value.length - 1);
  const labels = wrap(label, room);
  const last = labels.pop() ?? '';
  return [...labels, last + ' '.repeat(Math.max(1, width - last.length - value.length)) + value];
}

/** Dots per millimetre of a receipt printer's head: 203 dpi, 8 to the millimetre. */
const DOTS_PER_MM = 8;
/** The least a printed code may measure, without its margin (Informe Técnico e-CF §18.2.3). */
const QR_MIN_MM = 22;
/** Bytes each QR version holds with error correction M, from version 1 (ISO/IEC 18004, table 7). */
const QR_BYTES_M = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666];

/**
 * Dots per module, so the code measures at least 22 mm whatever its text: a fixed size drew a short
 * address under the minimum. The printer picks the version, and one that packs digits apart may
 * need one less than plain bytes do, so the size is worked out for that one.
 */
export function qrModuleSize(data: string): number {
  const bytes = encodeCp858(data).length;
  const found = QR_BYTES_M.findIndex((capacity) => bytes <= capacity);
  const version = Math.max(1, found < 0 ? QR_BYTES_M.length : found);
  return Math.min(16, Math.ceil((QR_MIN_MM * DOTS_PER_MM) / (17 + 4 * version)));
}

/** GS ( k, model 2, error correction M: the QR drawn by the printer itself. */
export function qrCommands(data: string): number[] {
  const bytes = encodeCp858(data);
  const length = bytes.length + 3;
  return [
    GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00, // model 2
    GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, qrModuleSize(data), // module size
    GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31, // error correction M
    GS, 0x28, 0x6b, length & 0xff, (length >> 8) & 0xff, 0x31, 0x50, 0x30, ...bytes, // store
    GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30, // print
  ];
}

function textLines(out: number[], lines: string[]): void {
  for (const line of lines) out.push(...encodeCp858(line), LF);
}

function rowBytes(out: number[], row: PrintRow, width: number): void {
  const label = row.note ? `${row.label} ${row.note}` : row.label;
  if (row.emphasis) out.push(...ESC_POS.boldOn);
  textLines(out, rowLines(label, row.value, width));
  if (row.emphasis) out.push(...ESC_POS.boldOff);
  if (row.detail) textLines(out, wrap(row.detail, width - 2).map((line) => '  ' + line));
}

function blockBytes(out: number[], block: PrintBlock, options: EscPosOptions): void {
  const width = options.columns;
  switch (block.kind) {
    case 'title':
      out.push(...ESC_POS.alignCenter, ...ESC_POS.boldOn, ...ESC_POS.doubleOn);
      // Double width halves the line.
      textLines(out, wrap(block.text.toLocaleUpperCase(), Math.floor(width / 2)));
      out.push(...ESC_POS.doubleOff, ...ESC_POS.boldOff, ...ESC_POS.alignLeft);
      return;
    case 'text': {
      const centered = block.align === 'center' || block.document;
      const bold = block.strong || block.document;
      if (centered) out.push(...ESC_POS.alignCenter);
      if (bold) out.push(...ESC_POS.boldOn);
      textLines(out, wrap(block.text, width));
      if (bold) out.push(...ESC_POS.boldOff);
      if (centered) out.push(...ESC_POS.alignLeft);
      return;
    }
    case 'rule':
      textLines(out, ['-'.repeat(width)]);
      return;
    case 'rows':
      for (const row of block.rows) rowBytes(out, row, width);
      return;
    case 'stamp':
      out.push(...ESC_POS.alignCenter, ...ESC_POS.boldOn, ...ESC_POS.doubleOn);
      textLines(out, wrap(`*** ${block.text} ***`, Math.floor(width / 2)));
      out.push(...ESC_POS.doubleOff, ...ESC_POS.boldOff, ...ESC_POS.alignLeft);
      return;
    case 'legend':
      out.push(...ESC_POS.alignCenter, ...ESC_POS.boldOn);
      textLines(out, ['='.repeat(width), ...wrap(block.text, width), '='.repeat(width)]);
      out.push(...ESC_POS.boldOff, ...ESC_POS.alignLeft);
      return;
    case 'qr':
      if (!block.data) return;
      // A blank line on either side: the clear margin the code needs above and below.
      out.push(...ESC_POS.alignCenter, LF, ...qrCommands(block.data), LF, ...ESC_POS.alignLeft);
      return;
    case 'gap':
      out.push(LF);
      return;
  }
}

/** The document as the bytes a receipt printer prints. */
export function escPosDocument(doc: PrintDocument, options: EscPosOptions): Uint8Array {
  const out: number[] = [...ESC_POS.init, ...ESC_POS.codePage858];
  for (const block of doc.blocks) blockBytes(out, block, options);
  out.push(LF, LF);
  if (options.cut !== false) out.push(...ESC_POS.feedAndCut);
  if (options.openDrawer) out.push(...ESC_POS.drawerPulse);
  return Uint8Array.from(out);
}

/** Only the drawer pulse: a drawer wired to the printer, opened with no ticket. */
export function escPosDrawerPulse(): Uint8Array {
  return Uint8Array.from([...ESC_POS.init, ...ESC_POS.drawerPulse]);
}

const CP858_REVERSE: ReadonlyMap<number, string> = new Map(CP858_PAIRS.map(([codePoint, byte]) => [byte, String.fromCodePoint(codePoint)]));

/**
 * What a printer would put on paper for these bytes, as text — commands dropped, a QR shown as
 * `[QR …]`, the cut as a line of scissors. For the simulator and the tests: it reads back exactly
 * the subset {@link escPosDocument} writes.
 */
export function decodeEscPos(bytes: Uint8Array): { text: string; cuts: number; drawerPulses: number; qr: string[] } {
  let text = '';
  let cuts = 0;
  let drawerPulses = 0;
  const qr: string[] = [];
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b === ESC) {
      const cmd = bytes[i + 1];
      if (cmd === 0x40) i += 2;
      else if (cmd === 0x70) {
        drawerPulses++;
        i += 5;
      } else i += 3; // ESC t n, ESC a n, ESC E n
      continue;
    }
    if (b === GS) {
      const cmd = bytes[i + 1];
      if (cmd === 0x21) i += 3;
      else if (cmd === 0x56) {
        cuts++;
        text += '\n✂ ✂ ✂\n';
        i += 4;
      } else if (cmd === 0x28 && bytes[i + 2] === 0x6b) {
        const length = bytes[i + 3] | (bytes[i + 4] << 8);
        const fn = bytes[i + 6];
        if (fn === 0x50) {
          const data = Array.from(bytes.slice(i + 8, i + 5 + length), (c) => CP858_REVERSE.get(c) ?? String.fromCharCode(c)).join('');
          qr.push(data);
          text += `[QR ${data}]`;
        }
        i += 5 + length;
      } else i += 2;
      continue;
    }
    text += b === LF ? '\n' : (CP858_REVERSE.get(b) ?? String.fromCharCode(b));
    i++;
  }
  return { text, cuts, drawerPulses, qr };
}
