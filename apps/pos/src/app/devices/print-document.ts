/**
 * What the till prints, as blocks rather than markup (doc 15, V6).
 *
 * A ticket was written as HTML and printed through the browser's dialog. A receipt printer on a
 * serial line or the shop's network speaks ESC/POS, not HTML; writing the ticket twice would let
 * the two drift — a legend on one and not on the other, a fiscal line missing from paper. The
 * documents are written once, as these blocks, and drawn by two renderers:
 * {@link printDocumentHtml} for the browser and `escPosDocument` for the printer.
 *
 * Every text is raw: the renderers escape or encode it.
 */
export type PrintAlign = 'left' | 'center';

export interface PrintRow {
  label: string;
  /** Beside the label, in a lighter tone (a card's reference). */
  note?: string;
  /** Under the label, in a lighter tone (quantity × price). */
  detail?: string;
  value: string;
  /** The total: larger and bold. */
  emphasis?: boolean;
  /** The whole label in a lighter tone (a discount under its line). */
  muted?: boolean;
}

export type PrintBlock =
  | { kind: 'title'; text: string }
  | { kind: 'text'; text: string; align?: PrintAlign; muted?: boolean; strong?: boolean; document?: boolean }
  | { kind: 'rule' }
  | { kind: 'rows'; rows: PrintRow[] }
  /** A word stamped across the document (ANULADO). */
  | { kind: 'stamp'; text: string }
  /** A boxed legend the authority requires verbatim. */
  | { kind: 'legend'; text: string }
  /** A QR: the server's picture for the browser, the data itself for a printer that draws its own. */
  | { kind: 'qr'; image: string | null; data: string | null }
  /** An empty line (room to sign). */
  | { kind: 'gap' };

export interface PrintDocument {
  title: string;
  lang: string;
  blocks: PrintBlock[];
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ] as string,
  );
}

/**
 * Thermal-printer layout: 72 mm of paper (an 80 mm roll's printable width), one column, monospace
 * figures. Every value is escaped — product names and customer names are tenant-typed text.
 */
const STYLE = `
  @page { size: 80mm auto; margin: 4mm; }
  * { box-sizing: border-box; }
  body { font: 12px/1.35 ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; width: 72mm; margin: 0 auto; color: #000; }
  h1 { font-size: 14px; margin: 0; text-align: center; text-transform: uppercase; }
  .c { text-align: center; } .r { text-align: right; } .muted { color: #333; }
  p { margin: 2px 0; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 1px 0; vertical-align: top; }
  .big td { font-size: 14px; font-weight: 700; padding-top: 3px; }
  .void { border: 2px solid #000; text-align: center; font-weight: 700; padding: 4px; margin: 6px 0; letter-spacing: 2px; }
  .doc { text-align: center; font-weight: 700; margin-top: 4px; }
  /* The DGII's QR: at least 22 x 22 mm of code with 3 mm clear around it, which are not part of it; on a roll, centred at the foot. */
  .qr { display: block; box-sizing: content-box; width: 24mm; height: 24mm; padding: 3mm; margin: 4px auto 0; image-rendering: pixelated; }
  .legend { border: 1px solid #000; padding: 4px; margin: 6px 0; text-align: center; font-weight: 700; }
`;

function rowHtml(row: PrintRow): string {
  const label =
    escapeHtml(row.label) +
    (row.note ? ` <span class="muted">${escapeHtml(row.note)}</span>` : '') +
    (row.detail ? `<br><span class="muted">${escapeHtml(row.detail)}</span>` : '');
  return (
    `<tr${row.emphasis ? ' class="big"' : ''}><td${row.muted ? ' class="muted"' : ''}>${label}</td>` +
    `<td class="r">${escapeHtml(row.value)}</td></tr>`
  );
}

function blockHtml(block: PrintBlock): string {
  switch (block.kind) {
    case 'title':
      return `<h1>${escapeHtml(block.text)}</h1>`;
    case 'text': {
      const classes = block.document ? ['doc'] : [...(block.align === 'center' ? ['c'] : []), ...(block.muted ? ['muted'] : [])];
      const body = block.strong ? `<strong>${escapeHtml(block.text)}</strong>` : escapeHtml(block.text);
      return `<p${classes.length ? ` class="${classes.join(' ')}"` : ''}>${body}</p>`;
    }
    case 'rule':
      return '<hr>';
    case 'rows':
      return `<table>${block.rows.map(rowHtml).join('')}</table>`;
    case 'stamp':
      return `<div class="void">${escapeHtml(block.text)}</div>`;
    case 'legend':
      return `<div class="legend">${escapeHtml(block.text)}</div>`;
    case 'qr':
      // Only a data URI the server drew is embedded: nothing on the ticket is fetched when printed.
      return block.image?.startsWith('data:image/png;base64,')
        ? `<img class="qr" alt="QR" src="${escapeHtml(block.image)}">`
        : '';
    case 'gap':
      return '<p>&nbsp;</p>';
  }
}

/** The document as a standalone page for the browser's print dialog. */
export function printDocumentHtml(doc: PrintDocument): string {
  const body = doc.blocks.map(blockHtml).join('');
  return `<!doctype html><html lang="${escapeHtml(doc.lang)}"><head><meta charset="utf-8"><title>${escapeHtml(doc.title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;
}
