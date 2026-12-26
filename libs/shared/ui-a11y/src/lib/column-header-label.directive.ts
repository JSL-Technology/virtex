import { AfterViewInit, Directive, ElementRef, inject } from '@angular/core';

let nextHeaderId = 0;

/**
 * Names a form control that sits in a table cell after its column header.
 *
 * Line editors (an invoice's lines, an order's, a journal entry's) put their inputs in table
 * cells and their names in the `<th>` above. Sighted readers connect the two; nothing tells
 * assistive technology, so a screen reader announced «edit text» for quantity, price and discount
 * alike. The same gap fed the error summary: with no name in reach it fell back to the control's
 * own, and a refused discount read «"Discount rate" cannot be greater than 0.99» (QA-009).
 *
 * The control gets `aria-labelledby` pointing at its column's header — a reference, not a copy of
 * the text, so the name follows the header when the language changes. A control that already has
 * a name (`aria-label`, `aria-labelledby`, a `<label for>` or a wrapping `<label>`) is left alone.
 * Only native controls: a custom component names its own inner input.
 */
@Directive({
  selector: 'input[formControlName],select[formControlName],textarea[formControlName]',
  standalone: true,
})
export class ColumnHeaderLabelDirective implements AfterViewInit {
  private readonly host = inject<ElementRef<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>>(ElementRef);

  ngAfterViewInit(): void {
    const element = this.host.nativeElement;
    if (hasAccessibleName(element)) return;
    const header = columnHeaderOf(element);
    if (!header) return;
    if (!header.id) header.id = `vx-col-${++nextHeaderId}`;
    element.setAttribute('aria-labelledby', header.id);
  }
}

function hasAccessibleName(element: HTMLElement): boolean {
  if (element.getAttribute('aria-label')?.trim() || element.hasAttribute('aria-labelledby')) return true;
  if (element.closest('label')) return true;
  const id = element.id;
  if (!id) return false;
  return Array.from(element.ownerDocument?.querySelectorAll('label') ?? []).some((label) => label.htmlFor === id);
}

/** The `<th>` of the column the element's cell is in, colspans taken into account. */
function columnHeaderOf(element: HTMLElement): HTMLTableCellElement | null {
  const cell = element.closest('td');
  const row = cell?.parentElement as HTMLTableRowElement | null;
  const table = cell?.closest('table');
  const headerRow = table?.tHead?.rows[table.tHead.rows.length - 1];
  if (!cell || !row || !headerRow) return null;

  let column = 0;
  for (const sibling of Array.from(row.cells)) {
    if (sibling === cell) break;
    column += sibling.colSpan || 1;
  }
  let start = 0;
  for (const header of Array.from(headerRow.cells)) {
    const span = header.colSpan || 1;
    if (column >= start && column < start + span) return header.tagName === 'TH' ? (header as HTMLTableCellElement) : null;
    start += span;
  }
  return null;
}
