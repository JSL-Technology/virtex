import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, Validators } from '@angular/forms';
import { DraftShellComponent, DraftProblem } from './draft-shell.component';
import { provideScreen } from '../../../../testing/screen-access';

/**
 * Changing a draft is the gesture where work gets lost.
 *
 * A form that does not say whether there are unsaved changes leaves that count to the user, and the
 * answer they give themselves — "I think I saved it" — is the one that produces the support call.
 * These tests pin the three things that prevent it: the state is stated in words, the actions do
 * not scroll away, and a refused save says what is missing instead of greying out.
 */
@Component({
  standalone: true,
  imports: [DraftShellComponent],
  template: `
    <vx-draft-shell
      [title]="title()"
      [dirty]="dirty()"
      [saving]="saving()"
      [invalid]="invalid()"
      [problems]="problems()"
      [form]="form()"
      [recordName]="recordName()"
      [error]="error()"
      (save)="saves = saves + 1"
      (cancelled)="cancels = cancels + 1"
      (focusField)="focused = $event"
    >
      <input class="field" id="ncf" />
      <input class="field" formControlName="iban" />
    </vx-draft-shell>
  `,
})
class Host {
  readonly title = signal('Nueva factura');
  readonly dirty = signal(false);
  readonly saving = signal(false);
  readonly invalid = signal(false);
  readonly problems = signal<DraftProblem[]>([]);
  readonly form = signal<FormGroup | null>(null);
  readonly error = signal<string | null>(null);
  readonly recordName = signal<string | null>(null);
  saves = 0;
  cancels = 0;
  focused = '';
}

describe('DraftShellComponent', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  let el: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Host],
    }).compileComponents();

    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  });

  it('dice el estado en palabras y lo anuncia al cambiar', () => {
    // `aria-live`: the state changes with no visible action of the user's, and it is precisely the
    // fact that must not live only in a coloured dot.
    const status = el.querySelector('.dr__status') as HTMLElement;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain('shell.no_changes');

    host.dirty.set(true);
    fixture.detectChanges();
    expect(el.querySelector('.dr__status')?.textContent).toContain('shell.unsaved');

    host.saving.set(true);
    fixture.detectChanges();
    expect(el.querySelector('.dr__status')?.textContent).toContain('shell.saving');
  });

  it('guardar sigue habilitado con el formulario inválido', () => {
    // A greyed-out button does not say what is missing: the user hunts for the guilty field, which
    // is usually off screen. Pressing and getting the summary answers it in one click.
    host.invalid.set(true);
    fixture.detectChanges();

    const save = el.querySelector('.dr__save') as HTMLButtonElement;
    expect(save.disabled).toBe(false);

    save.click();
    expect(host.saves).toBe(1);
  });

  it('mientras guarda no se puede volver a enviar', () => {
    // The one thing a second click really breaks: two records instead of one.
    host.saving.set(true);
    fixture.detectChanges();

    expect((el.querySelector('.dr__save') as HTMLButtonElement).disabled).toBe(true);
  });

  it('el resumen de errores se anuncia y lleva al campo', () => {
    host.problems.set([{ message: 'FALTA_NCF', fieldId: 'ncf' }, { message: 'FALTA_CLIENTE' }]);
    fixture.detectChanges();

    const banner = el.querySelector('.dr__banner--problems');
    expect(banner?.getAttribute('role')).toBe('alert');
    expect(el.querySelectorAll('.dr__problems li').length).toBe(2);

    (el.querySelector('.dr__problem-link') as HTMLButtonElement).click();
    expect(host.focused).toBe('ncf');
  });

  it('el propio armazón pone el foco en el campo, sin que la página lo conecte', () => {
    // Diecinueve formularios tendrían que escribir la misma búsqueda, y el que se olvidara dejaría
    // un enlace que no hace nada — peor que no ofrecerlo.
    host.problems.set([{ message: 'FALTA_NCF', fieldId: 'ncf' }]);
    fixture.detectChanges();

    (el.querySelector('.dr__problem-link') as HTMLButtonElement).click();

    expect(document.activeElement).toBe(el.querySelector('#ncf'));
  });

  it('encuentra el campo por su control cuando no tiene id', () => {
    // `<label><span>…</span><input formControlName="x"></label>` no pone `id` porque la asociación
    // ya es implícita; el enlace del resumen tiene que funcionar igual.
    host.problems.set([{ message: 'FALTA_IBAN', fieldId: 'iban' }]);
    fixture.detectChanges();

    (el.querySelector('.dr__problem-link') as HTMLButtonElement).click();

    expect(document.activeElement).toBe(el.querySelector('[formControlName="iban"]'));
  });

  it('un problema sin campo no finge que se puede saltar a él', () => {
    host.problems.set([{ message: 'FALTA_CLIENTE' }]);
    fixture.detectChanges();

    expect(el.querySelector('.dr__problem-link')).toBeNull();
    expect(el.querySelector('.dr__problems li')?.textContent?.trim()).toBe('FALTA_CLIENTE');
  });

  it('el error del servidor se muestra aparte de las validaciones', () => {
    // They are different things: one is "lo que escribiste no vale", the other "el servidor lo
    // rechazó". Merging them hides which of the two the user can fix.
    host.error.set('Periodo contable cerrado');
    host.problems.set([{ message: 'FALTA_NCF' }]);
    fixture.detectChanges();

    expect(el.querySelector('.dr__banner--error')?.textContent).toContain('Periodo contable cerrado');
    expect(el.querySelector('.dr__banner--problems')).not.toBeNull();
  });

  it('enviar el formulario guarda, y cancelar cancela', () => {
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(
      new Event('submit', { cancelable: true }),
    );
    expect(host.saves).toBe(1);

    (el.querySelector('.dr__cancel') as HTMLButtonElement).click();
    expect(host.cancels).toBe(1);
  });

  it('proyecta el formulario de la página', () => {
    expect(el.querySelector('.dr__body .field')).not.toBeNull();
  });

  /**
   * El resumen se vacía a medida que se corrige.
   *
   * La página llena `problems` al fallar el guardado y nadie los volvía a mirar, así que
   * «"Cliente" es obligatorio» seguía en pantalla con el cliente ya elegido. Quien lee eso deja de
   * fiarse del resumen entero, que es justo lo que este gesto existe para evitar.
   */
  describe('con el formulario conectado', () => {
    it('quita del resumen el campo que ya se corrigió, y conserva los demás', () => {
      host.form.set(
        new FormGroup({
          customerId: new FormControl('', Validators.required),
          ncf: new FormControl('', Validators.required),
        }),
      );
      host.problems.set([
        { message: 'shell.problem_required', fieldId: 'customerId', params: { field: 'Cliente' } },
        { message: 'shell.problem_required', fieldId: 'ncf', params: { field: 'NCF' } },
      ]);
      fixture.detectChanges();
      expect(el.querySelectorAll('.dr__problems li').length).toBe(2);

      host.form()!.get('customerId')!.setValue('c-1');
      fixture.detectChanges();

      // The one left is the NCF, identified by where its link takes the reader — the rendered text
      // is the untranslated key under `` with no catalogue.
      expect(el.querySelectorAll('.dr__problems li').length).toBe(1);
      (el.querySelector('.dr__problem-link') as HTMLButtonElement).click();
      expect(host.focused).toBe('ncf');
    });

    it('conserva un problema que no pertenece a ningún campo', () => {
      // Una regla del documento entero —un asiento descuadrado, un rechazo del servidor— no tiene
      // control que mirar, y esconderla sería peor que dejarla.
      host.form.set(new FormGroup({ ncf: new FormControl('', Validators.required) }));
      host.problems.set([{ message: 'ASIENTO_DESCUADRADO' }]);
      fixture.detectChanges();

      host.form()!.get('ncf')!.setValue('B0100000001');
      fixture.detectChanges();

      expect(el.querySelectorAll('.dr__problems li').length).toBe(1);
    });

    it('no poda nada cuando la página no conecta el formulario', () => {
      // El `input` es opcional a propósito: sin él el resumen se comporta como antes.
      host.form.set(null);
      host.problems.set([{ message: 'shell.problem_required', fieldId: 'customerId' }]);
      fixture.detectChanges();

      expect(el.querySelectorAll('.dr__problems li').length).toBe(1);
    });
  });
});

/**
 * The same draft for whoever may open it and not change it (auditoría V-06): a customer, an order.
 * They got the whole form, wrote in it, pressed «Guardar» and read a refusal.
 */
describe('DraftShellComponent — whoever may only look', () => {
  const setup = (held: string[]) => {
    TestBed.configureTestingModule({
      imports: [Host],
      providers: provideScreen({ held, editPermission: 'customers:edit' }),
    });
    const fixture = TestBed.createComponent(Host);
    const form = new FormGroup({ name: new FormControl('Colmado La Esquina', Validators.required), iban: new FormControl('') });
    fixture.componentInstance.form.set(form);
    fixture.componentInstance.recordName.set('Colmado La Esquina');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, form, el, save: () => el.querySelector('button[type="submit"]') };
  };

  it('reads the record under its own name, with its fields locked and nothing to save', () => {
    const { el, form, save } = setup(['customers:view']);
    expect(el.querySelector('.dr__title')?.textContent).toBe('Colmado La Esquina');
    expect(el.querySelector('.dr__looking')?.textContent).toContain('shell.read_only');
    expect(el.querySelector('.dr__status')).toBeNull();
    expect(save()).toBeNull();
    expect(form.disabled).toBe(true);
    expect(form.getRawValue().name).toBe('Colmado La Esquina');
  });

  it('locks what the page adds or enables afterwards: a line that arrives with the data', () => {
    const { fixture, form } = setup(['customers:view']);
    form.enable();
    fixture.componentInstance.title.set('otra pasada');
    fixture.detectChanges();
    expect(form.disabled).toBe(true);
  });

  it('whoever may change it gets the form, headed by what they are doing', () => {
    const { el, form, save } = setup(['customers:view', 'customers:edit']);
    expect(el.querySelector('.dr__title')?.textContent).toBe('Nueva factura');
    expect(save()).not.toBeNull();
    expect(form.enabled).toBe(true);
  });
});
