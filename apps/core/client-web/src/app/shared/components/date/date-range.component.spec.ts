import { BreakpointObserver } from '@angular/cdk/layout';
import { ApplicationRef, Component, Type, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { BehaviorSubject, map } from 'rxjs';
import en from '../../../../assets/i18n/en.json';
import es from '../../../../assets/i18n/es.json';
import { DateRangePreset } from './date-range-presets';
import { DateRangeValue, VX_CALENDAR_TODAY, VxDateRangeComponent } from './index';

/** Un lunes. El «hoy» de la empresa llega por `VX_CALENDAR_TODAY`, nunca del reloj del navegador. */
const TODAY = '2026-09-14';

@Component({
  standalone: true,
  imports: [VxDateRangeComponent],
  template: `
    <vx-date-range
      [(from)]="from"
      [(to)]="to"
      [granularity]="granularity()"
      [min]="min()"
      [max]="max()"
      [required]="required()"
      [presets]="presets()"
      (rangeChange)="changes.push($event)"
    />
  `,
})
class FilterHost {
  readonly from = signal<string | null>(null);
  readonly to = signal<string | null>(null);
  readonly granularity = signal<'day' | 'month'>('day');
  readonly min = signal<string | null>(null);
  readonly max = signal<string | null>(null);
  readonly required = signal(false);
  readonly presets = signal<readonly DateRangePreset[] | null>(null);
  readonly changes: DateRangeValue[] = [];
}

@Component({
  standalone: true,
  imports: [VxDateRangeComponent],
  template: `
    <vx-date-range class="first" [(from)]="from" [(to)]="to" />
    <vx-date-range class="second" labelKey="common.to" />
  `,
})
class TwoHost {
  readonly from = signal<string | null>(null);
  readonly to = signal<string | null>(null);
}

@Component({
  standalone: true,
  imports: [ReactiveFormsModule, VxDateRangeComponent],
  template: `
    <form [formGroup]="form">
      <vx-date-range fromControlName="start" toControlName="end" />
    </form>
  `,
})
class PairHost {
  readonly form = new FormGroup({
    start: new FormControl<string | null>(null, Validators.required),
    end: new FormControl<string | null>(null),
  });
}

/** The two dates inside a nested group, as in the account form's «advanced» section. */
@Component({
  standalone: true,
  imports: [ReactiveFormsModule, VxDateRangeComponent],
  template: `
    <form [formGroup]="form">
      <section formGroupName="advanced">
        <vx-date-range fromControlName="effectiveFrom" toControlName="effectiveTo" />
      </section>
    </form>
  `,
})
class NestedHost {
  readonly form = new FormGroup({
    advanced: new FormGroup({
      effectiveFrom: new FormControl<string | null>('2026-01-01'),
      effectiveTo: new FormControl<string | null>(null),
    }),
  });
}

/** A form that is built again once its record arrives, and that turns its period's requirement on and off. */
@Component({
  standalone: true,
  imports: [ReactiveFormsModule, VxDateRangeComponent],
  template: `
    <form [formGroup]="form">
      <vx-date-range fromControlName="validFrom" toControlName="validTo" inputId="vf" toInputId="vt" />
    </form>
  `,
})
class RebuiltHost {
  form = new FormGroup({
    validFrom: new FormControl<string | null>(null),
    validTo: new FormControl<string | null>(null),
  });
}

@Component({
  standalone: true,
  imports: [ReactiveFormsModule, VxDateRangeComponent],
  template: `<vx-date-range [formControl]="control" />`,
})
class ControlHost {
  readonly control = new FormControl<DateRangeValue | null>({ from: '2026-05-01', to: '2026-05-31' });
}

interface Setup {
  firstDayOfWeek?: 0 | 1 | 6;
  format?: { dateOrder: 'DMY' | 'MDY' | 'YMD'; dateSeparator: '/' | '-' | '.' } | null;
  language?: 'es' | 'en';
  /**
   * How wide the screen is, in CSS pixels: the component's media queries are answered as a browser
   * this wide would, and `resize` changes it. Without it the tests' `matchMedia` answers «no» to
   * every query: one month, beside the field.
   */
  width?: number;
}

/** The screen of the fixture built last with a `width`. */
let screen: BehaviorSubject<number> | null = null;

/** A `BreakpointObserver` for a screen `width` pixels wide, which `resize` can turn or stretch. */
function screenOf(width: number): Pick<BreakpointObserver, 'observe'> {
  const current = new BehaviorSubject(width);
  screen = current;
  return {
    observe: (query: string | readonly string[]) =>
      current.pipe(map((pixels) => ({ matches: matchesWidth(String(query), pixels), breakpoints: {} }))),
  };
}

/** `(min-width: …px)` and `(max-width: …px)`: the only queries the component asks. */
function matchesWidth(query: string, pixels: number): boolean {
  const min = /min-width:\s*([\d.]+)px/.exec(query);
  const max = /max-width:\s*([\d.]+)px/.exec(query);
  if (!min && !max) throw new Error(`a media query the tests do not answer: ${query}`);
  return (!min || pixels >= Number(min[1])) && (!max || pixels <= Number(max[1]));
}

function resize(fixture: ComponentFixture<unknown>, width: number): void {
  if (!screen) throw new Error('build the fixture with a width first');
  screen.next(width);
  settle(fixture);
}

function build<T>(host: Type<T>, { firstDayOfWeek = 0, format = null, language = 'es', width }: Setup = {}): ComponentFixture<T> {
  TestBed.configureTestingModule({
    imports: [host],
    providers: [
      provideTranslateService(),
      { provide: VX_CALENDAR_TODAY, useValue: () => TODAY },
      ...(width === undefined ? [] : [{ provide: BreakpointObserver, useValue: screenOf(width) }]),
    ],
  });
  //  Con los catálogos de verdad: lo que se comprueba abajo son frases enteras, y con las claves
  //  crudas esa comprobación no existiría.
  const translate = TestBed.inject(TranslateService);
  translate.setTranslation('es', es);
  translate.setTranslation('en', en);
  translate.use(language);
  const store = TestBed.inject(LocaleStore);
  store.setLanguage(language);
  store.setTenantContext({
    language,
    locale: language === 'es' ? 'es-DO' : 'en-US',
    direction: 'ltr',
    countryCode: 'DO',
    currency: 'DOP',
    timezone: 'America/Santo_Domingo',
    booksLanguage: 'es',
    firstDayOfWeek,
    personalFormat: format,
  });
  const fixture = TestBed.createComponent(host);
  settle(fixture);
  return fixture;
}

/** Change detection, then the render hooks that move the focus. */
function settle(fixture: ComponentFixture<unknown>): void {
  fixture.detectChanges();
  TestBed.inject(ApplicationRef).tick();
  fixture.detectChanges();
}

const fieldInputs = (root: ParentNode): HTMLInputElement[] => Array.from(root.querySelectorAll('input.vx-date-range__input'));
const values = (fixture: ComponentFixture<unknown>) => fieldInputs(fixture.nativeElement).map((input) => input.value);
const trigger = (root: ParentNode) => root.querySelector('.vx-date-range__trigger') as HTMLButtonElement;
const panel = () => document.querySelector<HTMLElement>('.vx-date-range-panel');
const cell = (value: string) => document.querySelector(`[data-cell][data-value="${value}"]`) as HTMLElement;
const titles = () => Array.from(document.querySelectorAll('.vx-cal__title')).map((node) => node.textContent?.trim());
const focused = () => (document.activeElement as HTMLElement | null)?.getAttribute('data-value') ?? null;
const roving = () => document.querySelectorAll('[data-cell][tabindex="0"]').length;
const summary = () => panel()?.querySelector('.vx-date-range-panel__summary')?.textContent?.replace(/\s+/g, ' ').trim();
const hint = () => panel()?.querySelector('.vx-date-range-panel__hint')?.textContent?.trim();
const message = (root: ParentNode) => root.querySelector('.vx-date-range__message') as HTMLElement | null;

function button(label: string, root: ParentNode = panel()!): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find(
    (candidate) => candidate.textContent?.trim() === label || candidate.getAttribute('aria-label') === label,
  );
  if (!found) throw new Error(`no button «${label}»`);
  return found;
}

/** Focus leaving `element` for `next` — nothing, by default: a click on the page, another window. */
function leave(fixture: ComponentFixture<unknown>, element: HTMLElement, next: Element | null = null): void {
  element.dispatchEvent(new FocusEvent('blur', { relatedTarget: next }));
  element.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: next }));
  settle(fixture);
}

function typeInto(fixture: ComponentFixture<unknown>, index: number, text: string, commit: 'blur' | 'enter' | 'none' = 'blur'): void {
  const input = fieldInputs(fixture.nativeElement)[index];
  input.value = text;
  input.dispatchEvent(new Event('input'));
  if (commit === 'blur') leave(fixture, input);
  if (commit === 'enter') input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  settle(fixture);
}

function open(fixture: ComponentFixture<unknown>, root: ParentNode = fixture.nativeElement): void {
  trigger(root).click();
  settle(fixture);
}

function click(fixture: ComponentFixture<unknown>, element: HTMLElement): void {
  element.click();
  settle(fixture);
}

/** jsdom has no `ClipboardEvent`: an event carrying the clipboard the field reads. */
function paste(fixture: ComponentFixture<unknown>, input: HTMLInputElement, text: string): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: (type: string) => (type === 'text/plain' ? text : '') } });
  input.dispatchEvent(event);
  settle(fixture);
  return event;
}

function press(fixture: ComponentFixture<unknown>, key: string, init: KeyboardEventInit = {}): void {
  (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  settle(fixture);
}

describe('vx-date-range', () => {
  afterEach(() => TestBed.resetTestingModule());

  describe('las fechas se escriben y se leen en el formato de quien lee', () => {
    it('lee lo escrito en el orden de la empresa y lo reescribe completo', () => {
      const fixture = build(FilterHost);
      typeInto(fixture, 0, '1/9/26');
      expect(fixture.componentInstance.from()).toBe('2026-09-01');
      expect(values(fixture)[0]).toBe('01/09/2026');
      expect(fieldInputs(fixture.nativeElement)[0].placeholder).toBe('dd/mm/aaaa');
    });

    it('cambia de formato en cuanto se cambia en Ajustes, sin tocar el valor', () => {
      const fixture = build(FilterHost);
      const store = TestBed.inject(LocaleStore);
      fixture.componentInstance.from.set('2026-09-01');
      fixture.componentInstance.to.set('2026-09-30');
      settle(fixture);
      expect(values(fixture)).toEqual(['01/09/2026', '30/09/2026']);

      store.setPersonalFormat({ dateOrder: 'YMD', dateSeparator: '-' });
      settle(fixture);
      expect(values(fixture)).toEqual(['2026-09-01', '2026-09-30']);
      expect(fieldInputs(fixture.nativeElement)[0].placeholder).toBe('aaaa-mm-dd');

      store.setPersonalFormat({ dateOrder: 'MDY', dateSeparator: '.' });
      settle(fixture);
      expect(values(fixture)).toEqual(['09.01.2026', '09.30.2026']);
      //  Repintar no es cambiar: ni el valor ni un aviso a la página.
      expect(fixture.componentInstance.from()).toBe('2026-09-01');
      expect(fixture.componentInstance.changes).toEqual([]);

      //  Y lo que se escribe se lee en el formato nuevo.
      typeInto(fixture, 1, '12.31.2026');
      expect(fixture.componentInstance.to()).toBe('2026-12-31');
    });

    it.each([
      [{ dateOrder: 'DMY', dateSeparator: '/' } as const, '01092026', '2026-09-01', '01/09/2026'],
      [{ dateOrder: 'MDY', dateSeparator: '/' } as const, '09302026', '2026-09-30', '09/30/2026'],
      [{ dateOrder: 'YMD', dateSeparator: '-' } as const, '20260930', '2026-09-30', '2026-09-30'],
    ])('entiende solo dígitos, como los da el teclado numérico de un teléfono (%o)', (format, typed, value, shown) => {
      const fixture = build(FilterHost, { format });
      typeInto(fixture, 0, typed);
      expect(fixture.componentInstance.from()).toBe(value);
      expect(values(fixture)[0]).toBe(shown);
    });

    it('no aplica cada tecla: aplica al salir del campo o con Enter, y una sola vez', () => {
      const fixture = build(FilterHost);
      //  «01/09/20» camino de «01/09/2026» no recarga un informe del año 2020.
      typeInto(fixture, 0, '01/09/20', 'none');
      expect(fixture.componentInstance.from()).toBeNull();
      expect(fixture.componentInstance.changes).toEqual([]);

      typeInto(fixture, 0, '01/09/2026', 'enter');
      expect(fixture.componentInstance.from()).toBe('2026-09-01');
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-01', to: null }]);

      //  Salir del campo sin cambiar nada no vuelve a avisar.
      leave(fixture, fieldInputs(fixture.nativeElement)[0]);
      expect(fixture.componentInstance.changes).toHaveLength(1);
    });

    it('Escape devuelve el texto a la fecha que había', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.from.set('2026-09-01');
      settle(fixture);
      typeInto(fixture, 0, '15/0', 'none');
      fieldInputs(fixture.nativeElement)[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      settle(fixture);
      expect(values(fixture)[0]).toBe('01/09/2026');
      expect(fixture.componentInstance.from()).toBe('2026-09-01');
    });

    it('dice qué no entiende, deja el texto para corregirlo y el valor sin fecha', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.from.set('2026-09-01');
      settle(fixture);
      typeInto(fixture, 0, '31/02/2026');

      const [start, end] = fieldInputs(fixture.nativeElement);
      //  Sin fecha antes que con una vieja que ya no es la que se ve.
      expect(fixture.componentInstance.from()).toBeNull();
      expect(start.value).toBe('31/02/2026');
      expect(start.getAttribute('aria-invalid')).toBe('true');
      expect(end.getAttribute('aria-invalid')).toBeNull();
      const problem = message(fixture.nativeElement)!;
      expect(problem.getAttribute('role')).toBe('alert');
      expect(problem.textContent?.trim()).toBe('La fecha inicial no es válida. Escríbela como dd/mm/aaaa.');
      expect(start.getAttribute('aria-describedby')).toBe(problem.id);

      typeInto(fixture, 0, '28/02/2026');
      expect(message(fixture.nativeElement)).toBeNull();
      expect(fixture.componentInstance.from()).toBe('2026-02-28');
    });

    it('fuera de los límites lo dice con la fecha en palabras y marca solo ese extremo', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.min.set('2026-01-01');
      settle(fixture);
      typeInto(fixture, 0, '15/12/2025');
      typeInto(fixture, 1, '15/01/2026');

      const [start, end] = fieldInputs(fixture.nativeElement);
      expect(start.getAttribute('aria-invalid')).toBe('true');
      expect(end.getAttribute('aria-invalid')).toBeNull();
      expect(message(fixture.nativeElement)?.textContent?.trim()).toBe('Elige fechas a partir del 1 de enero de 2026.');
    });

    it('cuando los dos extremos son obligatorios, dice cuál falta en vez de callar', () => {
      //  Un informe que necesita los dos se queda con el último período completo: sin una palabra,
      //  el campo vacío se leería como una entrada ignorada.
      const fixture = build(FilterHost);
      fixture.componentInstance.required.set(true);
      fixture.componentInstance.from.set('2026-09-01');
      fixture.componentInstance.to.set('2026-09-30');
      settle(fixture);
      expect(message(fixture.nativeElement)).toBeNull();

      typeInto(fixture, 1, '');
      const [start, end] = fieldInputs(fixture.nativeElement);
      expect(message(fixture.nativeElement)?.textContent?.trim()).toBe('Falta la fecha final.');
      expect(end.getAttribute('aria-invalid')).toBe('true');
      expect(start.getAttribute('aria-invalid')).toBeNull();
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-01', to: null }]);

      typeInto(fixture, 1, '30/09/2026');
      expect(message(fixture.nativeElement)).toBeNull();
    });

    it('borrar el período deja los dos extremos en nulo, avisa una vez y vuelve al primer campo', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.from.set('2026-09-01');
      fixture.componentInstance.to.set('2026-09-30');
      settle(fixture);

      click(fixture, button(es['shared.date_range.clear'], fixture.nativeElement));
      expect(fixture.componentInstance.from()).toBeNull();
      expect(fixture.componentInstance.to()).toBeNull();
      expect(fixture.componentInstance.changes).toEqual([{ from: null, to: null }]);
      expect(document.activeElement).toBe(fieldInputs(fixture.nativeElement)[0]);
      expect(fixture.nativeElement.querySelector(`[aria-label="${es['shared.date_range.clear']}"]`)).toBeNull();
    });

    it('un período obligatorio recién borrado no se reprocha: lo que falta se dice al salir del campo sin ponerlo', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.required.set(true);
      fixture.componentInstance.from.set('2026-09-01');
      fixture.componentInstance.to.set('2026-09-30');
      settle(fixture);

      click(fixture, button(es['shared.date_range.clear'], fixture.nativeElement));
      const [start] = fieldInputs(fixture.nativeElement);
      expect(document.activeElement).toBe(start);
      expect(message(fixture.nativeElement)).toBeNull();
      expect(start.getAttribute('aria-invalid')).toBeNull();

      leave(fixture, start);
      expect(message(fixture.nativeElement)?.textContent?.trim()).toBe('Falta la fecha inicial.');
      expect(start.getAttribute('aria-invalid')).toBe('true');
    });

    it('pasar de una fecha a la otra, o a un botón del campo, no es salir de él', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.required.set(true);
      settle(fixture);
      const root = fixture.nativeElement as HTMLElement;
      const [start, end] = fieldInputs(root);

      typeInto(fixture, 0, '01/09/2026', 'none');
      leave(fixture, start, end);
      //  La fecha escrita se aplica al pasar a la siguiente, pero la que aún no se ha escrito no falta.
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-01', to: null }]);
      expect(message(root)).toBeNull();

      leave(fixture, end, trigger(root));
      expect(message(root)).toBeNull();

      leave(fixture, trigger(root));
      expect(message(root)?.textContent?.trim()).toBe('Falta la fecha final.');
    });

    it('abrir el calendario tampoco es salir del campo; cerrarlo sin elegir, sí', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.required.set(true);
      settle(fixture);
      const root = fixture.nativeElement as HTMLElement;
      const [start] = fieldInputs(root);

      start.focus();
      press(fixture, 'ArrowDown', { altKey: true });
      expect(panel()).not.toBeNull();
      //  El foco ya está en el calendario, fuera del campo, y aun así no falta nada: se está eligiendo.
      expect(panel()!.contains(document.activeElement)).toBe(true);
      expect(message(root)).toBeNull();

      press(fixture, 'Escape');
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(trigger(root));
      expect(message(root)?.textContent?.trim()).toBe('Falta la fecha inicial.');
    });
  });

  describe('el campo', () => {
    const box = (root: ParentNode) => root.querySelector('.vx-date-range__box') as HTMLElement;

    it('el calendario a la izquierda, la raya en medio y la «x» a la derecha, con su sitio guardado aunque no haya nada que borrar', () => {
      const fixture = build(FilterHost);
      const root = fixture.nativeElement as HTMLElement;
      const [from, to] = fieldInputs(root);
      const children = Array.from(box(root).children);
      expect(children).toHaveLength(5);
      expect(children[0]).toBe(trigger(root));
      expect(children[1]).toBe(from);
      expect(children[2].classList).toContain('vx-date-range__dash');
      expect(children[3]).toBe(to);
      const end = children[4];
      expect(end.classList).toContain('vx-date-range__end');
      //  Sin nada que borrar no hay «x», pero su sitio sigue ahí: la raya no se mueve al aparecer.
      expect(end.querySelector('button')).toBeNull();

      fixture.componentInstance.from.set('2026-09-01');
      settle(fixture);
      expect(box(root).lastElementChild).toBe(end);
      expect(end.querySelector('button')?.getAttribute('aria-label')).toBe(es['shared.date_range.clear']);
    });

    it('pulsar en el campo fuera de las fechas lleva a la más cercana: antes de la raya, la primera; después, la segunda', () => {
      const fixture = build(FilterHost);
      const root = fixture.nativeElement as HTMLElement;
      const [from, to] = fieldInputs(root);
      const dash = root.querySelector('.vx-date-range__dash') as HTMLElement;
      jest.spyOn(dash, 'getBoundingClientRect').mockReturnValue({ left: 150, width: 8, right: 158, top: 0, bottom: 20, height: 20, x: 150, y: 0, toJSON: () => ({}) } as DOMRect);
      const press = (target: Element, clientX: number, button = 0) => {
        const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX, button });
        target.dispatchEvent(event);
        return event;
      };

      //  Sin lo que el navegador hace con la pulsación, que sacaría el foco del campo antes de volver.
      expect(press(root.querySelector('.vx-date-range__end')!, 300).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(to);
      press(dash, 151);
      expect(document.activeElement).toBe(from);
      press(box(root), 157);
      expect(document.activeElement).toBe(to);

      //  En una fecha o en un botón, la pulsación es suya; con el botón derecho, del navegador.
      expect(press(from, 10).defaultPrevented).toBe(false);
      expect(press(trigger(root), 10).defaultPrevented).toBe(false);
      expect(press(dash, 151, 2).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(to);
    });

    it('pulsar en la raya mientras se escribe no da el campo por abandonado', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.required.set(true);
      settle(fixture);
      const root = fixture.nativeElement as HTMLElement;
      const [from, to] = fieldInputs(root);
      const dash = root.querySelector('.vx-date-range__dash') as HTMLElement;
      jest.spyOn(dash, 'getBoundingClientRect').mockReturnValue({ left: 150, width: 8, right: 158, top: 0, bottom: 20, height: 20, x: 150, y: 0, toJSON: () => ({}) } as DOMRect);

      from.focus();
      typeInto(fixture, 0, '01/09/2026', 'none');
      dash.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 157 }));
      settle(fixture);
      //  El foco pasa de una fecha a la otra dentro del campo: la primera se aplica, nada falta aún.
      expect(document.activeElement).toBe(to);
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-01', to: null }]);
      expect(message(root)).toBeNull();
    });

    it('el cursor cruza la raya: → al final de la primera fecha, ← al principio de la segunda y ⌫ en la segunda vacía', () => {
      const fixture = build(FilterHost);
      const [from, to] = fieldInputs(fixture.nativeElement);
      typeInto(fixture, 0, '01/09/2026', 'none');
      from.focus();
      from.setSelectionRange(10, 10);
      press(fixture, 'ArrowRight');
      expect(document.activeElement).toBe(to);
      expect(to.selectionStart).toBe(0);
      //  Al salir de la primera fecha, lo escrito se aplica, como con Tab.
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-01', to: null }]);

      press(fixture, 'Backspace');
      expect(document.activeElement).toBe(from);
      expect(from.selectionStart).toBe(10);

      //  En medio de una fecha, las flechas se quedan en ella.
      from.setSelectionRange(3, 3);
      press(fixture, 'ArrowRight');
      expect(document.activeElement).toBe(from);

      typeInto(fixture, 1, '30/09/2026', 'none');
      to.focus();
      to.setSelectionRange(0, 0);
      press(fixture, 'ArrowLeft');
      expect(document.activeElement).toBe(from);
      expect(from.selectionStart).toBe(10);
      expect(fixture.componentInstance.changes).toEqual([
        { from: '2026-09-01', to: null },
        { from: '2026-09-01', to: '2026-09-30' },
      ]);

      //  Con texto seleccionado, o con Mayúsculas, la tecla es de la fecha: ni ⌫ con texto, tampoco.
      to.focus();
      to.setSelectionRange(0, 2);
      press(fixture, 'ArrowLeft');
      expect(document.activeElement).toBe(to);
      to.setSelectionRange(0, 0);
      press(fixture, 'ArrowLeft', { shiftKey: true });
      expect(document.activeElement).toBe(to);
      press(fixture, 'Backspace');
      expect(document.activeElement).toBe(to);
    });

    it('un período pegado en cualquiera de las dos fechas rellena las dos, con un solo aviso', () => {
      const fixture = build(FilterHost);
      const [from, to] = fieldInputs(fixture.nativeElement);
      expect(paste(fixture, to, '03/09/2026 – 20/09/2026').defaultPrevented).toBe(true);
      expect(values(fixture)).toEqual(['03/09/2026', '20/09/2026']);
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-03', to: '2026-09-20' }]);

      //  Una sola fecha, o un período con una fecha que no se entiende, se pega como siempre.
      expect(paste(fixture, from, '05/09/2026').defaultPrevented).toBe(false);
      expect(paste(fixture, from, '05/09/2026 – 31/02/2026').defaultPrevented).toBe(false);
      expect(fixture.componentInstance.changes).toHaveLength(1);
    });

    it('lee el período pegado en el formato de quien lee', () => {
      const fixture = build(FilterHost, { format: { dateOrder: 'YMD', dateSeparator: '-' } });
      const [from] = fieldInputs(fixture.nativeElement);
      paste(fixture, from, '2026-09-03 - 2026-09-20');
      expect(values(fixture)).toEqual(['2026-09-03', '2026-09-20']);
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-03', to: '2026-09-20' }]);
    });
  });

  describe('el panel', () => {
    it('se abre como diálogo modal sobre el período que hay, con el teclado en su primer día', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.from.set('2026-08-10');
      fixture.componentInstance.to.set('2026-08-20');
      settle(fixture);
      open(fixture);

      const dialog = panel()!;
      expect(dialog.getAttribute('role')).toBe('dialog');
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(trigger(fixture.nativeElement).getAttribute('aria-expanded')).toBe('true');
      expect(trigger(fixture.nativeElement).getAttribute('aria-controls')).toBe(dialog.id);
      expect(titles()).toEqual(['Agosto de 2026']);
      expect(focused()).toBe('2026-08-10');
      expect(roving()).toBe(1);

      expect(cell('2026-08-15').getAttribute('aria-selected')).toBe('true');
      expect(cell('2026-08-15').classList).toContain('is-in-range');
      expect(cell('2026-08-21').getAttribute('aria-selected')).toBe('false');
      //  El inicio y el fin dicen lo que son, después del nombre del día.
      const startDescription = document.getElementById(cell('2026-08-10').getAttribute('aria-describedby')!);
      expect(startDescription?.textContent).toBe(es['shared.date_range.range_start']);
      expect(summary()).toBe('10/08/2026 – 20/08/2026 11 días');
    });

    it('dos clics y Aplicar: un solo aviso con los dos extremos, ordenados, y el foco vuelve al botón', () => {
      const fixture = build(FilterHost);
      open(fixture);
      expect(focused()).toBe(TODAY);
      //  Con el borrador vacío no hay nada que aplicar.
      expect(button(es['shared.date_range.apply']).disabled).toBe(true);

      click(fixture, cell('2026-09-20'));
      click(fixture, cell('2026-09-03'));
      expect(summary()).toBe('03/09/2026 – 20/09/2026 18 días');
      //  Nada llega al valor hasta Aplicar.
      expect(fixture.componentInstance.changes).toEqual([]);

      click(fixture, button(es['shared.date_range.apply']));
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-03', to: '2026-09-20' }]);
      expect(fixture.componentInstance.from()).toBe('2026-09-03');
      expect(fixture.componentInstance.to()).toBe('2026-09-20');
      expect(values(fixture)).toEqual(['03/09/2026', '20/09/2026']);
      expect(panel()).toBeNull();
      expect(trigger(fixture.nativeElement).getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(trigger(fixture.nativeElement));
    });

    it('Cancelar descarta lo elegido y devuelve el foco al botón', () => {
      const fixture = build(FilterHost);
      open(fixture);
      click(fixture, cell('2026-09-01'));
      click(fixture, cell('2026-09-05'));
      click(fixture, button(es['common.cancel']));
      expect(panel()).toBeNull();
      expect(fixture.componentInstance.changes).toEqual([]);
      expect(values(fixture)).toEqual(['', '']);
      expect(document.activeElement).toBe(trigger(fixture.nativeElement));
    });

    it('Escape descarta y devuelve el foco al botón', () => {
      const fixture = build(FilterHost);
      open(fixture);
      click(fixture, cell('2026-09-01'));
      cell('2026-09-01').focus();
      press(fixture, 'Escape');
      expect(panel()).toBeNull();
      expect(fixture.componentInstance.changes).toEqual([]);
      expect(document.activeElement).toBe(trigger(fixture.nativeElement));
    });

    it('un clic fuera descarta sin quitar el foco de donde se hizo', () => {
      const fixture = build(FilterHost);
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      try {
        open(fixture);
        click(fixture, cell('2026-09-01'));
        outside.focus();
        outside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        outside.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        settle(fixture);
        expect(panel()).toBeNull();
        expect(fixture.componentInstance.changes).toEqual([]);
        expect(document.activeElement).toBe(outside);
      } finally {
        outside.remove();
      }
    });

    it('mientras se elige el segundo extremo, dibuja el período que saldría', () => {
      const fixture = build(FilterHost);
      open(fixture);
      click(fixture, cell('2026-09-10'));
      cell('2026-09-15').dispatchEvent(new MouseEvent('pointerenter'));
      settle(fixture);

      expect(cell('2026-09-12').classList).toContain('is-in-preview');
      expect(cell('2026-09-15').classList).toContain('is-end');
      expect(cell('2026-09-16').classList).not.toContain('is-in-preview');
      //  Una vista previa no es una selección: solo el inicio está elegido.
      expect(cell('2026-09-12').getAttribute('aria-selected')).toBe('false');
      expect(cell('2026-09-10').getAttribute('aria-selected')).toBe('true');
    });

    it('los períodos rápidos rellenan el borrador, se marcan y se recortan a los límites', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.min.set('2026-09-05');
      settle(fixture);
      open(fixture);

      const thisMonth = button(es['shared.date_range.preset.this_month']);
      click(fixture, thisMonth);
      expect(thisMonth.getAttribute('aria-pressed')).toBe('true');
      expect(cell('2026-09-05').classList).toContain('is-start');
      expect(cell('2026-09-30').classList).toContain('is-end');
      expect(summary()).toBe('05/09/2026 – 30/09/2026 26 días');

      //  El mes anterior entero cae antes del mínimo: se ofrece apagado, y dice por qué.
      const lastMonth = button(es['shared.date_range.preset.last_month']);
      expect(lastMonth.getAttribute('aria-disabled')).toBe('true');
      click(fixture, lastMonth);
      expect(hint()).toBe(es['shared.date_range.hint.preset_unavailable']);
      expect(summary()).toBe('05/09/2026 – 30/09/2026 26 días');

      click(fixture, button(es['shared.date_range.apply']));
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-05', to: '2026-09-30' }]);
    });

    it('ofrece solo los períodos que la página pide, en su orden', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.presets.set(['next_month', 'this_month']);
      settle(fixture);
      open(fixture);
      const offered = Array.from(panel()!.querySelectorAll('.vx-date-range-panel__preset')).map((node) => node.textContent?.trim());
      expect(offered).toEqual([es['shared.date_range.preset.next_month'], es['shared.date_range.preset.this_month']]);
    });

    it('un final abierto se aplica cuando no es obligatorio; cuando lo es, Aplicar espera', () => {
      const fixture = build(FilterHost);
      open(fixture);
      click(fixture, cell('2026-09-10'));
      expect(hint()).toContain('pulsa Aplicar para dejar el período abierto');
      click(fixture, button(es['shared.date_range.apply']));
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-10', to: null }]);

      fixture.componentInstance.required.set(true);
      settle(fixture);
      open(fixture);
      expect(button(es['shared.date_range.apply']).disabled).toBe(true);
      expect(hint()).toBe('Desde el 10 de septiembre de 2026. Elige la fecha final.');
    });

    it('Ir a hoy lleva el teclado a hoy; si hoy no se puede elegir, al día permitido más cercano', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.from.set('2026-03-10');
      fixture.componentInstance.to.set('2026-03-20');
      settle(fixture);
      open(fixture);
      expect(titles()).toEqual(['Marzo de 2026']);

      click(fixture, button(es['shared.date_range.go_to_today']));
      expect(titles()).toEqual(['Septiembre de 2026']);
      expect(focused()).toBe(TODAY);

      click(fixture, button(es['common.cancel']));
      fixture.componentInstance.max.set('2026-06-30');
      settle(fixture);
      open(fixture);
      click(fixture, button(es['shared.date_range.go_to_today']));
      expect(focused()).toBe('2026-06-30');
      expect(hint()).toBe(es['shared.date_range.hint.today_out_of_bounds']);
    });
  });

  describe('el teclado del calendario', () => {
    it('flechas por días y semanas, AvPág por meses (con Mayúsculas, por años), un solo punto de tabulación', () => {
      const fixture = build(FilterHost);
      open(fixture);
      const steps: [string, KeyboardEventInit, string][] = [
        ['ArrowRight', {}, '2026-09-15'],
        ['ArrowDown', {}, '2026-09-22'],
        ['ArrowLeft', {}, '2026-09-21'],
        ['ArrowUp', {}, '2026-09-14'],
        ['PageDown', {}, '2026-10-14'],
        ['PageUp', { shiftKey: true }, '2025-10-14'],
      ];
      for (const [key, init, expected] of steps) {
        press(fixture, key, init);
        expect(focused()).toBe(expected);
        expect(roving()).toBe(1);
      }
      expect(titles()).toEqual(['Octubre de 2025']);

      press(fixture, 'Enter');
      expect(cell('2025-10-14').classList).toContain('is-start');
    });

    it.each([
      [1 as const, '2026-09-14', '2026-09-20'],
      [0 as const, '2026-09-13', '2026-09-19'],
      [6 as const, '2026-09-12', '2026-09-18'],
    ])('Inicio y Fin van a los extremos de la semana que empieza el día %i', (firstDayOfWeek, home, end) => {
      const fixture = build(FilterHost, { firstDayOfWeek });
      open(fixture);
      press(fixture, 'End');
      expect(focused()).toBe(end);
      press(fixture, 'Home');
      expect(focused()).toBe(home);
    });

    it('se detiene en el último día permitido y apaga lo que no lleva a ninguno', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.min.set('2026-09-03');
      fixture.componentInstance.max.set('2026-09-25');
      settle(fixture);
      open(fixture);

      press(fixture, 'PageDown');
      expect(focused()).toBe('2026-09-25');
      press(fixture, 'ArrowRight');
      expect(focused()).toBe('2026-09-25');

      for (const key of ['previous_year', 'previous_month', 'next_month', 'next_year']) {
        expect(button(es[`shared.date_range.${key}` as keyof typeof es]).disabled).toBe(true);
      }
      expect(cell('2026-09-26').getAttribute('aria-disabled')).toBe('true');
      click(fixture, cell('2026-09-26'));
      expect(cell('2026-09-26').classList).not.toContain('is-start');
    });

    it('«» junto a un límite salta al mes permitido más cercano en vez de no hacer nada', () => {
      const fixture = build(FilterHost);
      fixture.componentInstance.min.set('2026-03-15');
      settle(fixture);
      open(fixture);

      const previousYear = button(es['shared.date_range.previous_year']);
      expect(previousYear.disabled).toBe(false);
      click(fixture, previousYear);
      expect(titles()).toEqual(['Marzo de 2026']);
      //  El teclado viaja con la vista, y no a un día que no se puede elegir.
      expect(cell('2026-03-15').getAttribute('tabindex')).toBe('0');
      expect(button(es['shared.date_range.previous_year']).disabled).toBe(true);
      expect(button(es['shared.date_range.previous_month']).disabled).toBe(true);
    });
  });

  describe('la semana y el idioma de quien lee', () => {
    it.each([
      [0 as const, 'domingo', 'sábado', 2],
      [1 as const, 'lunes', 'domingo', 1],
      [6 as const, 'sábado', 'viernes', 3],
    ])('con la semana que empieza el día %i, la primera columna es %s', (firstDayOfWeek, first, last, column) => {
      const fixture = build(FilterHost, { firstDayOfWeek });
      open(fixture);
      const headers = Array.from(document.querySelectorAll('.vx-cal__weekday .vx-cal__sr')).map((node) => node.textContent?.trim());
      expect(headers).toHaveLength(7);
      expect(headers[0]).toBe(first);
      expect(headers[6]).toBe(last);
      //  Y los días caen bajo su columna: el 1 de septiembre de 2026 es martes.
      const firstRow = Array.from(document.querySelector('.vx-cal__grid tbody tr')!.children);
      expect(firstRow.findIndex((node) => node.getAttribute('data-value') === '2026-09-01')).toBe(column);
    });

    it('en inglés, todo en inglés: meses, días, nombres de cada día y botones', () => {
      const fixture = build(FilterHost, { language: 'en' });
      open(fixture);
      expect(titles()).toEqual(['September 2026']);
      expect(document.querySelector('.vx-cal__weekday .vx-cal__sr')?.textContent?.trim()).toBe('Sunday');
      expect(cell(TODAY).getAttribute('aria-label')).toBe('Monday, September 14, 2026');
      expect(button('Apply').disabled).toBe(true);
      expect(panel()!.querySelector('.vx-date-range-panel__preset')?.textContent?.trim()).toBe(en['shared.date_range.preset.today']);
    });
  });

  describe('en pantallas anchas', () => {
    it('muestra dos meses y abre con el período a la vista', () => {
      const fixture = build(FilterHost, { width: 1280 });
      fixture.componentInstance.from.set('2026-08-20');
      fixture.componentInstance.to.set('2026-09-10');
      settle(fixture);
      open(fixture);
      expect(titles()).toEqual(['Agosto de 2026', 'Septiembre de 2026']);
      expect(cell('2026-09-10').classList).toContain('is-end');

      //  Las flechas cruzan de un mes al otro sin perder el punto de tabulación.
      cell('2026-08-20').focus();
      press(fixture, 'PageDown');
      expect(focused()).toBe('2026-09-20');
      expect(titles()).toEqual(['Agosto de 2026', 'Septiembre de 2026']);
    });

    it('un período de un período rápido se ve entero cuando cabe', () => {
      const fixture = build(FilterHost, { width: 1280 });
      open(fixture);
      click(fixture, button(es['shared.date_range.preset.last_month']));
      expect(titles()).toEqual(['Agosto de 2026', 'Septiembre de 2026']);
      //  El foco se queda en el botón del período; el punto de tabulación del calendario, en su final.
      expect(cell('2026-08-31').getAttribute('tabindex')).toBe('0');
      expect(roving()).toBe(1);
    });
  });

  describe('en una tableta', () => {
    it('un mes, junto al campo: dos meses llenaban la pantalla y ya no se abrían a su lado', () => {
      const fixture = build(FilterHost, { width: 834 });
      open(fixture);
      expect(titles()).toEqual(['Septiembre de 2026']);
      expect(panel()!.classList).not.toContain('vx-date-range-panel--sheet');
      expect(document.querySelector('.cdk-overlay-backdrop')).toBeNull();
    });
  });

  describe('en un teléfono', () => {
    const PHONE = 390;
    const TURNED = 844;
    const pane = () => panel()?.closest<HTMLElement>('.cdk-overlay-pane') ?? null;

    it('se abre como hoja al pie de la pantalla, sobre un velo, con un mes y el teclado dentro', () => {
      const fixture = build(FilterHost, { width: PHONE });
      fixture.componentInstance.from.set('2026-08-10');
      fixture.componentInstance.to.set('2026-08-20');
      settle(fixture);
      open(fixture);

      expect(panel()!.classList).toContain('vx-date-range-panel--sheet');
      expect(pane()!.classList).toContain('vx-date-range-overlay--sheet');
      //  Al ancho de la pantalla y pegada al pie, no empujada contra un borde.
      expect(pane()!.style.width).toBe('100%');
      expect((pane()!.parentElement as HTMLElement).style.alignItems).toBe('flex-end');
      expect(document.querySelector('.cdk-overlay-backdrop')).not.toBeNull();
      expect(panel()!.getAttribute('aria-modal')).toBe('true');
      expect(titles()).toEqual(['Agosto de 2026']);
      expect(focused()).toBe('2026-08-10');
    });

    it('tocar el velo descarta lo elegido y devuelve el foco al botón', () => {
      const fixture = build(FilterHost, { width: PHONE });
      open(fixture);
      click(fixture, cell('2026-09-01'));
      click(fixture, document.querySelector<HTMLElement>('.cdk-overlay-backdrop')!);
      expect(panel()).toBeNull();
      expect(fixture.componentInstance.changes).toEqual([]);
      expect(values(fixture)).toEqual(['', '']);
      expect(document.activeElement).toBe(trigger(fixture.nativeElement));
    });

    it('Aplicar en la hoja aplica como en la ventana, una sola vez', () => {
      const fixture = build(FilterHost, { width: PHONE });
      open(fixture);
      click(fixture, cell('2026-09-03'));
      click(fixture, cell('2026-09-20'));
      click(fixture, button(es['shared.date_range.apply']));
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-03', to: '2026-09-20' }]);
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(trigger(fixture.nativeElement));
    });

    it('girar el teléfono con el panel abierto cambia de hoja a ventana, y vuelta, sin perder lo elegido', () => {
      const fixture = build(FilterHost, { width: PHONE });
      open(fixture);
      click(fixture, cell('2026-09-03'));
      click(fixture, cell('2026-09-20'));
      expect(summary()).toBe('03/09/2026 – 20/09/2026 18 días');

      resize(fixture, TURNED);
      expect(document.querySelectorAll('.vx-date-range-panel')).toHaveLength(1);
      expect(panel()!.classList).not.toContain('vx-date-range-panel--sheet');
      expect(pane()!.classList).not.toContain('vx-date-range-overlay--sheet');
      expect(summary()).toBe('03/09/2026 – 20/09/2026 18 días');
      expect(trigger(fixture.nativeElement).getAttribute('aria-expanded')).toBe('true');
      expect(roving()).toBe(1);
      expect(focused()).not.toBeNull();

      resize(fixture, PHONE);
      expect(document.querySelectorAll('.vx-date-range-panel')).toHaveLength(1);
      expect(panel()!.classList).toContain('vx-date-range-panel--sheet');
      expect(summary()).toBe('03/09/2026 – 20/09/2026 18 días');
      expect(focused()).not.toBeNull();

      //  Nada llegó al valor por el camino.
      expect(fixture.componentInstance.changes).toEqual([]);
      click(fixture, button(es['shared.date_range.apply']));
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-09-03', to: '2026-09-20' }]);
    });
  });

  describe('varios en la misma página', () => {
    it('no comparten ids ni estado', () => {
      const fixture = build(TwoHost);
      const ids = Array.from(fixture.nativeElement.querySelectorAll('[id]') as NodeListOf<HTMLElement>).map((node) => node.id);
      expect(new Set(ids).size).toBe(ids.length);

      const [first, second] = Array.from(fixture.nativeElement.querySelectorAll('vx-date-range') as NodeListOf<HTMLElement>);
      //  The label names the pair — the group — and leads to its own start date; each input keeps its
      //  own name, since `aria-label` comes before a `<label for>` in the accessible name.
      for (const field of [first, second]) {
        const group = field.querySelector('[role="group"]') as HTMLElement;
        const label = field.querySelector(`#${group.getAttribute('aria-labelledby')}`) as HTMLLabelElement;
        expect(label.classList).toContain('vx-date-range__label');
        expect(label.control).toBe(fieldInputs(field)[0]);
        for (const input of fieldInputs(field)) expect(input.getAttribute('aria-label')).toBeTruthy();
      }
      expect(fieldInputs(first)[0].id).not.toBe(fieldInputs(second)[0].id);
      expect(fieldInputs(first)[1].id).not.toBe(fieldInputs(second)[1].id);

      open(fixture, second);
      expect(document.querySelectorAll('.vx-date-range-panel')).toHaveLength(1);
      expect(trigger(second).getAttribute('aria-controls')).toBe(panel()!.id);
      expect(trigger(first).getAttribute('aria-expanded')).toBe('false');
    });
  });

  describe('en un formulario', () => {
    it('con dos controles: los rellena, los marca y respeta sus validadores y su estado', () => {
      const fixture = build(PairHost);
      const form = fixture.componentInstance.form;
      form.patchValue({ start: '2026-01-01', end: '2026-01-31' });
      settle(fixture);
      expect(values(fixture)).toEqual(['01/01/2026', '31/01/2026']);

      typeInto(fixture, 1, '15/02/2026');
      expect(form.value.end).toBe('2026-02-15');
      expect(form.controls.end.dirty).toBe(true);
      expect(form.controls.start.dirty).toBe(false);

      const [start, end] = fieldInputs(fixture.nativeElement);
      expect(start.getAttribute('aria-required')).toBe('true');
      expect(end.getAttribute('aria-required')).toBeNull();

      typeInto(fixture, 0, '');
      expect(form.controls.start.value).toBeNull();
      expect(form.controls.start.touched).toBe(true);
      expect(start.getAttribute('aria-invalid')).toBe('true');
      //  El validador del control hace obligatorio su extremo, y el campo dice cuál falta.
      expect(message(fixture.nativeElement)?.textContent?.trim()).toBe('Falta la fecha inicial.');

      form.disable();
      settle(fixture);
      expect(fieldInputs(fixture.nativeElement).every((input) => input.disabled)).toBe(true);
      expect(trigger(fixture.nativeElement).disabled).toBe(true);
    });

    it('las dos fechas llevan el nombre de sus controles: el resumen de problemas del formulario las encuentra', () => {
      //  The draft shell names and focuses a field by the id its control is called by. Two
      //  generated ids would leave «Fix the start date» pointing nowhere.
      const fixture = build(PairHost);
      expect(fieldInputs(fixture.nativeElement).map((input) => input.id)).toEqual(['start', 'end']);
      expect(fieldInputs(fixture.nativeElement).map((input) => input.getAttribute('aria-label'))).toEqual(['Desde', 'Hasta']);
    });

    it('dentro de un subgrupo, con la ruta completa que el resumen de problemas usa', () => {
      const fixture = build(NestedHost);
      expect(fieldInputs(fixture.nativeElement).map((input) => input.id)).toEqual(['advanced.effectiveFrom', 'advanced.effectiveTo']);
      expect(values(fixture)).toEqual(['01/01/2026', '']);
      typeInto(fixture, 1, '31/12/2026');
      expect(fixture.componentInstance.form.value.advanced).toEqual({ effectiveFrom: '2026-01-01', effectiveTo: '2026-12-31' });
    });

    it('o los ids que la página le dé', () => {
      const fixture = build(RebuiltHost);
      expect(fieldInputs(fixture.nativeElement).map((input) => input.id)).toEqual(['vf', 'vt']);
    });

    it('marca el período obligatorio en su rótulo, que nombra el par y lleva a la fecha inicial', () => {
      const fixture = build(PairHost);
      const root = fixture.nativeElement as HTMLElement;
      const label = root.querySelector('.vx-date-range__label') as HTMLLabelElement;
      const [start] = fieldInputs(root);
      expect(label.textContent?.replace(/\s+/g, ' ').trim()).toBe('Período *');
      expect(label.querySelector('[aria-hidden="true"]')?.textContent).toBe(' *');

      //  Un rótulo de verdad: el navegador lleva a la fecha inicial al hacer clic en él (jsdom no
      //  mueve el foco, pero sí sabe qué control rotula).
      expect(label.control).toBe(start);
      expect(root.querySelector('.vx-date-range__box')?.getAttribute('aria-labelledby')).toBe(label.id);
      //  La fecha inicial sigue diciendo qué extremo es.
      expect(start.getAttribute('aria-label')).toBeTruthy();
      expect(start.getAttribute('aria-label')).not.toBe(label.textContent?.trim());
    });

    it('sin extremo obligatorio, el rótulo no lleva asterisco', () => {
      const fixture = build(RebuiltHost);
      expect((fixture.nativeElement.querySelector('.vx-date-range__label') as HTMLElement).textContent?.trim()).toBe('Período');
    });

    it('sigue a los validadores aunque cambien sin aviso, como al revalidar con emitEvent: false', () => {
      const fixture = build(RebuiltHost);
      const { validFrom, validTo } = fixture.componentInstance.form.controls;
      const [start, end] = fieldInputs(fixture.nativeElement);
      expect(start.getAttribute('aria-required')).toBeNull();

      validFrom.setValidators(Validators.required);
      validTo.setValidators(Validators.required);
      validFrom.updateValueAndValidity({ emitEvent: false });
      validTo.updateValueAndValidity({ emitEvent: false });
      settle(fixture);
      expect(start.getAttribute('aria-required')).toBe('true');
      expect(end.getAttribute('aria-required')).toBe('true');

      validFrom.markAsTouched({ emitEvent: false });
      settle(fixture);
      expect(start.getAttribute('aria-invalid')).toBe('true');

      validFrom.clearValidators();
      validFrom.updateValueAndValidity({ emitEvent: false });
      settle(fixture);
      expect(start.getAttribute('aria-required')).toBeNull();
      expect(start.getAttribute('aria-invalid')).toBeNull();
    });

    it('sigue al formulario cuando la página lo construye de nuevo', () => {
      const fixture = build(RebuiltHost);
      const host = fixture.componentInstance;
      host.form = new FormGroup({
        validFrom: new FormControl<string | null>('2026-04-01'),
        validTo: new FormControl<string | null>('2026-06-30'),
      });
      settle(fixture);
      expect(values(fixture)).toEqual(['01/04/2026', '30/06/2026']);

      typeInto(fixture, 1, '31/12/2026');
      expect(host.form.value).toEqual({ validFrom: '2026-04-01', validTo: '2026-12-31' });
    });

    it('al enviar el formulario, un extremo obligatorio vacío se marca y se nombra', () => {
      const fixture = build(PairHost);
      expect(message(fixture.nativeElement)).toBeNull();
      fixture.componentInstance.form.markAllAsTouched();
      settle(fixture);
      expect(fieldInputs(fixture.nativeElement)[0].getAttribute('aria-invalid')).toBe('true');
      expect(message(fixture.nativeElement)?.textContent?.trim()).toBe('Falta la fecha inicial.');
      //  El final no es obligatorio: vacío no está mal.
      expect(fieldInputs(fixture.nativeElement)[1].getAttribute('aria-invalid')).toBeNull();
    });

    it('como un solo control con { from, to }', () => {
      const fixture = build(ControlHost);
      const control = fixture.componentInstance.control;
      expect(values(fixture)).toEqual(['01/05/2026', '31/05/2026']);

      open(fixture);
      click(fixture, button(es['shared.date_range.preset.this_month']));
      click(fixture, button(es['shared.date_range.apply']));
      expect(control.value).toEqual({ from: '2026-09-01', to: '2026-09-30' });
      expect(control.dirty).toBe(true);

      control.setValue(null);
      settle(fixture);
      expect(values(fixture)).toEqual(['', '']);

      control.disable();
      settle(fixture);
      expect(fieldInputs(fixture.nativeElement).every((input) => input.disabled)).toBe(true);
    });
  });

  describe('por meses enteros', () => {
    function months(format: Setup['format'] = null) {
      const fixture = build(FilterHost, { format });
      fixture.componentInstance.granularity.set('month');
      settle(fixture);
      return fixture;
    }

    it('escribe y lee el mes en el orden en vigor', () => {
      const fixture = months();
      fixture.componentInstance.from.set('2026-03');
      fixture.componentInstance.to.set('2026-06');
      settle(fixture);
      expect(values(fixture)).toEqual(['03/2026', '06/2026']);
      expect(fieldInputs(fixture.nativeElement)[0].placeholder).toBe('mm/aaaa');

      typeInto(fixture, 0, '1/26');
      expect(fixture.componentInstance.from()).toBe('2026-01');
      expect(values(fixture)[0]).toBe('01/2026');

      TestBed.inject(LocaleStore).setPersonalFormat({ dateOrder: 'YMD', dateSeparator: '-' });
      settle(fixture);
      expect(values(fixture)).toEqual(['2026-01', '2026-06']);
      typeInto(fixture, 1, '2026-08');
      expect(fixture.componentInstance.to()).toBe('2026-08');
    });

    it('elige en una rejilla de doce meses y cuenta meses', () => {
      const fixture = months();
      open(fixture);
      expect(titles()).toEqual(['2026']);
      expect(document.querySelectorAll('.vx-cal__grid--months [data-cell]')).toHaveLength(12);
      expect(cell('2026-09').getAttribute('aria-current')).toBe('date');
      expect(focused()).toBe('2026-09');

      click(fixture, cell('2026-04'));
      click(fixture, cell('2026-02'));
      expect(summary()).toBe('02/2026 – 04/2026 3 meses');

      //  Solo períodos de meses enteros: «Hoy» o «Últimos 7 días» no son meses.
      const offered = Array.from(panel()!.querySelectorAll('.vx-date-range-panel__preset')).map((node) => node.textContent?.trim());
      expect(offered).toContain(es['shared.date_range.preset.this_quarter']);
      expect(offered).not.toContain(es['shared.date_range.preset.today']);
      expect(offered).not.toContain(es['shared.date_range.preset.last_7_days']);

      press(fixture, 'ArrowDown');
      expect(focused()).toBe('2026-05');

      click(fixture, button(es['shared.date_range.apply']));
      expect(fixture.componentInstance.changes).toEqual([{ from: '2026-02', to: '2026-04' }]);
      expect(values(fixture)).toEqual(['02/2026', '04/2026']);
    });
  });
});
