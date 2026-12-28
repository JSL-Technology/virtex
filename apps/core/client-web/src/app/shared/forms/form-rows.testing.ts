import { ComponentFixture } from '@angular/core/testing';

/**
 * Lo que la persona ve y escribe en las filas de un formulario con líneas.
 *
 * Las pruebas de estas pantallas miraban el formulario por dentro (`component.lines`), y por dentro
 * siempre estuvo bien: el defecto H-09 vivía entre el formulario y la pantalla. Estas funciones leen,
 * escriben y pulsan donde lo hace una persona.
 */
function fieldsOf(
  fixture: ComponentFixture<unknown>,
  controlName: string,
): HTMLInputElement[] {
  const host = fixture.nativeElement as HTMLElement;
  return Array.from(
    host.querySelectorAll<HTMLInputElement>(
      `input[formcontrolname="${controlName}"]`,
    ),
  );
}

/** El texto de ese campo en cada fila visible, de arriba abajo. */
export function shownInRows(
  fixture: ComponentFixture<unknown>,
  controlName: string,
): string[] {
  return fieldsOf(fixture, controlName).map((field) => field.value);
}

/** Escribe en el campo de una fila como lo haría una persona. */
export function typeInRow(
  fixture: ComponentFixture<unknown>,
  controlName: string,
  row: number,
  value: string,
): void {
  const field = fieldsOf(fixture, controlName)[row];
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  fixture.detectChanges();
}

/** Pulsa el botón de quitar de una fila: el último botón de la fila que contiene ese campo. */
export function removeRow(
  fixture: ComponentFixture<unknown>,
  controlName: string,
  row: number,
): void {
  const buttons = fieldsOf(fixture, controlName)
    [row].closest('tr, .line-grid')
    ?.querySelectorAll('button');
  if (!buttons?.length)
    throw new Error(`La fila ${row + 1} no tiene botón para quitarla.`);
  buttons[buttons.length - 1].click();
  fixture.detectChanges();
}
