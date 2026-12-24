import {
  AfterContentChecked,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  contentChild,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { AbstractControl, FormGroupDirective } from '@angular/forms';
import { Subscription, merge } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, ArrowLeft, AlertTriangle, Check, Loader } from 'lucide-angular';
import { injectScreenAccess } from '../../../core/modules/screen-access';
import { injectMissingReads } from '../../../core/http/reads/window-surface';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { VxBadgeComponent } from '../badge';
import { VxErrorStateComponent } from '../feedback/error-state.component';
import { RelationshipMapLinkComponent } from '../relationship-map-link';

/** Un fallo de validación, con el campo al que pertenece. */
export interface DraftProblem {
  /** Clave i18n del mensaje, o un mensaje ya localizado que venga del servidor. */
  message: string;
  /** Parámetros de interpolación del mensaje: el nombre del campo, un mínimo, una longitud. */
  params?: Record<string, unknown>;
  /** `id` del control, para que el resumen lleve el foco al campo. Opcional. */
  fieldId?: string;
}

/**
 * El gesto DRAFT: cambiar un borrador y confirmarlo.
 *
 * ## Por qué el estado de guardado va arriba y siempre
 *
 * Es el gesto donde se pierde trabajo. Un formulario que no dice si hay cambios sin guardar deja
 * esa cuenta al usuario, y la respuesta que se da a sí mismo —«creo que sí lo guardé»— es la que
 * produce la llamada a soporte. El indicador es una frase, no un punto de color: «Sin guardar» se
 * lee, un punto naranja hay que aprenderlo.
 *
 * ## Por qué las acciones están arriba y no al final del formulario
 *
 * Un asiento contable de cuarenta líneas o una factura con veinte conceptos empujan el botón de
 * guardar fuera de la pantalla, y entonces guardar exige desplazarse hasta el final —justo cuando
 * lo que se acaba de tocar está arriba—. Fijas en el encabezado están donde se necesitan y no se
 * mueven.
 *
 * ## Por qué hay un resumen de errores y no solo mensajes bajo cada campo
 *
 * El mensaje bajo el campo es imprescindible y no basta: si el campo inválido está fuera de la
 * vista, el formulario simplemente «no guarda» y no dice por qué. El resumen los reúne arriba y
 * cada línea lleva al campo. Es también lo que un lector de pantalla anuncia al fallar el envío.
 */
/** Catalogue keys for control names that recur across line tables. */
const COMMON_FIELD_KEYS: Record<string, string> = {
  productId: 'shell.field.product',
  accountId: 'shell.field.account',
  expenseAccountId: 'shell.field.account',
  warehouseId: 'shell.field.warehouse',
  quantity: 'shell.field.quantity',
  amount: 'shell.field.amount',
  unitPrice: 'shell.field.unit_price',
  description: 'shell.field.description',
  customerId: 'shell.field.customer',
  vendorId: 'shell.field.supplier',
};

/** What the window says instead of the form when the record it is about could not be read. */
const UNREAD = {
  absent: { title: 'shell.unread.absent_title', help: 'shell.unread.absent_help', retry: false },
  denied: { title: 'shell.unread.denied_title', help: 'window_reads.denied_help', retry: false },
  offline: { title: 'shell.unread.failed_title', help: 'shell.unread.failed_help', retry: true },
  failed: { title: 'shell.unread.failed_title', help: 'shell.unread.failed_help', retry: true },
} as const;

@Component({
  selector: 'vx-draft-shell',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule, RelationshipMapLinkComponent, VxBadgeComponent, VxErrorStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './draft-shell.component.html',
  styleUrls: ['./draft-shell.component.scss'],
})
export class DraftShellComponent implements AfterContentChecked {
  /** Nombre del borrador, ya compuesto: `Nueva factura`, `Editar producto — Tornillo M6`. */
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);

  /**
   * The record's own name, once it is known: «Colmado La Esquina», «Tornillo M6».
   *
   * It names the window, so two open customers are not two tabs called «Editar cliente», and it is
   * the heading for whoever only looks: «Editar cliente» over fields they cannot edit is not true.
   */
  readonly recordName = input<string | null | undefined>(null);

  /** Hay cambios sin guardar. */
  readonly dirty = input(false);
  /** Guardando ahora mismo. Deshabilita el envío para que un doble clic no cree dos registros. */
  readonly saving = input(false);
  /** El formulario no cumple sus reglas. El botón sigue habilitado a propósito: ver abajo. */
  readonly invalid = input(false);

  private readonly translate = inject(TranslateService);

  /** Errores a mostrar arriba. Vacío mientras el usuario no haya intentado guardar. */
  readonly problems = input<DraftProblem[]>([]);

  /**
   * El formulario, para que el resumen se vacíe solo a medida que se corrigen los campos.
   *
   * Opcional, pero es la diferencia entre un resumen y una acusación: la página llena `problems`
   * al fallar el guardado y nadie los volvía a mirar, así que «"Cliente" es obligatorio» seguía en
   * pantalla con el cliente ya elegido. Quien lee eso deja de fiarse del resumen entero, que es
   * precisamente lo que este gesto existe para evitar.
   *
   * Se PODA, no se recalcula: una línea desaparece cuando su campo pasa a ser válido, pero no
   * aparecen líneas nuevas mientras se teclea. Un resumen que crece mientras escribes es un
   * formulario que te regaña por no haber terminado.
   */
  readonly form = input<AbstractControl | null>(null);

  /**
   * El `[formGroup]` que la página proyecta dentro del armazón, cuando no lo pasa por `form`.
   *
   * Ocho de los veinte borradores no pasaban `[form]`, y en ellos el resumen no se podaba nunca:
   * «Revisa 1 punto(s)» seguía en pantalla con el campo ya corregido (QA A-09). Leerlo del
   * contenido hace que la poda funcione sin que cada página tenga que acordarse.
   */
  private readonly projectedForm = contentChild(FormGroupDirective, { descendants: true });

  /** El formulario que manda: el declarado, o el proyectado si no se declaró ninguno. */
  private readonly effectiveForm = computed<AbstractControl | null>(
    () => this.form() ?? this.projectedForm()?.form ?? null,
  );

  /** Se incrementa con cada cambio de validez del formulario, para reevaluar la poda. */
  private readonly formRevision = signal(0);

  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  constructor() {
    effect(() => {
      const name = this.recordName();
      if (name) this.tab?.setTitle(name);
    });

    let subscription: Subscription | null = null;
    effect((onCleanup) => {
      const group = this.effectiveForm();
      subscription?.unsubscribe();
      subscription = null;
      if (!group) return;

      //  `valueChanges` y `statusChanges`: el primero cubre el caso normal —se escribe y el campo
      //  pasa a válido—, el segundo los validadores asíncronos, que resuelven después.
      subscription = merge(group.valueChanges, group.statusChanges).subscribe(() =>
        this.formRevision.update((revision) => revision + 1),
      );
      onCleanup(() => subscription?.unsubscribe());
    });
  }

  /**
   * Quien solo consulta lee los campos con su valor y no puede escribir en ellos.
   *
   * Se comprueba en cada pasada y no una vez: una línea que llega con los datos se añade habilitada, y
   * una página que habilita un campo según otro («tiene existencias») lo hace sin avisar a nadie.
   */
  ngAfterContentChecked(): void {
    const form = this.effectiveForm();
    if (this.lookingOnly() && form?.enabled) form.disable({ emitEvent: false });
  }

  /**
   * Los problemas que todavía lo son.
   *
   * Un problema sin `fieldId`, o cuyo control ya no existe, se conserva: puede venir del servidor
   * o de una regla que no pertenece a un solo campo, y esconderlo sería peor que dejarlo.
   */
  private readonly livingProblems = computed(() => {
    this.formRevision();
    const group = this.effectiveForm();
    const declared = this.problems();
    if (!group) return declared;
    return declared.filter((problem) => {
      if (!problem.fieldId) return true;
      const control = group.get(problem.fieldId);
      return control ? control.invalid : true;
    });
  });

  /**
   * Los mismos problemas, con el rótulo del campo ya traducido.
   *
   * `draftProblems` recoge CLAVES i18n —la misma que usa el `<label>` del campo— y las deja en
   * `params.field` para que las traduzca el armazón. No las traducía nadie: la plantilla pasaba el
   * parámetro tal cual al pipe, que solo traduce el mensaje, así que el resumen de errores decía
   * «"contacts.customer_form.company_name" es obligatorio» en todos los formularios que usan
   * este gesto. Un control sin clave declarada conserva su propio nombre: `instant` devuelve la
   * cadena intacta cuando no es una clave conocida, que es justo el comportamiento que la función
   * documenta como deliberado.
   */
  protected readonly resolvedProblems = computed(() =>
    this.livingProblems().map((problem) => {
      const field = problem.params?.['field'];
      if (typeof field !== 'string') return problem;
      return { ...problem, params: { ...problem.params, field: this.fieldLabel(field, problem.fieldId) } };
    }),
  );

  /** Cuántos problemas quedan: el MISMO conjunto que se lista, no el declarado originalmente. */
  protected readonly problemCount = computed(() => this.resolvedProblems().length);

  /**
   * El rótulo de un campo, en el idioma de quien lee.
   *
   * Primero la clave declarada. Si la página no declaró una —o la clave no existe—, el rótulo que
   * el propio formulario muestra junto al campo: `<label for>`, la `<label>` que lo envuelve o su
   * `aria-label`. Antes salía el nombre del control tal cual, y el traductor lo marcaba como clave
   * ausente: «[[taxRate]] es obligatorio», «[[expenseAccountId]]…» (QA A-17). El rótulo visible es
   * por definición el nombre que el usuario conoce, así que es el respaldo correcto.
   */
  private fieldLabel(field: string, fieldId?: string): string {
    if (this.hasKey(field)) return this.translate.instant(field);
    const fromDom = this.labelFromDom(fieldId ?? field);
    if (fromDom) return fromDom;
    // The controls a line table names without a visible label of their own (a product picker, an
    // account picker): their name in the reader's language, not «Product id» (QA R3-M05).
    const common = COMMON_FIELD_KEYS[(fieldId ?? field).split('.').pop() ?? field];
    if (common && this.hasKey(common)) return this.translate.instant(common);
    return humanise(field);
  }

  private hasKey(key: string): boolean {
    if (!/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)+$/.test(key)) return false;
    const value = this.translate.instant(key);
    return typeof value === 'string' && value !== key && !value.startsWith('[[');
  }

  private labelFromDom(fieldId: string): string | null {
    const root = this.host?.nativeElement;
    if (!root?.querySelectorAll) return null;
    const leaf = fieldId.split('.').pop() ?? fieldId;
    const control =
      Array.from(root.querySelectorAll<HTMLElement>('[id]')).find((el) => el.id === fieldId) ??
      Array.from(root.querySelectorAll<HTMLElement>('[formControlName]')).find(
        (el) => el.getAttribute('formControlName') === leaf,
      );
    if (!control) return null;
    const byFor = control.id
      ? Array.from(root.querySelectorAll<HTMLLabelElement>('label')).find((l) => l.htmlFor === control.id)
      : undefined;
    const wrapping = control.closest('label');
    const text = (byFor ?? wrapping)?.textContent ?? control.getAttribute('aria-label') ?? '';
    const cleaned = text.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    return cleaned || null;
  }

  /** Error de servidor al guardar, ya localizado. */
  readonly error = input<string | null>(null);

  /**
   * The record is shown but cannot be changed — an entry a document generated, one already
   * reversed. There is then nothing to save and no draft state to report: the save button and the
   * status are not drawn, and the page disables its form. Without this, such a page kept an active
   * «Save» that did nothing when pressed (QA M5).
   */
  readonly readOnly = input(false);

  /**
   * What the person looking may do here, from the window's own declaration (`editPermission`).
   *
   * The page does not pass it: a permission each page had to remember is the one 33 of 35 forgot
   * (auditoría V-06).
   */
  private readonly access = injectScreenAccess();
  /**
   * The record to edit did not come back, and why.
   *
   * There is then no form: an edit window whose record was not read was a blank form with «Save»
   * active, which said «new» to the person and overwrote the record with whatever they typed.
   */
  protected readonly reads = injectMissingReads();
  protected readonly unread = computed(() => {
    const kind = this.reads.subject();
    return kind && UNREAD[kind];
  });
  /** Nothing to save: the record does not allow it, this person does not, or it is not here. */
  protected readonly locked = computed(() => this.readOnly() || !this.access.canEdit() || !!this.unread());
  /** Said only when it is the person's: a posted document already shows why in its status. */
  protected readonly lookingOnly = computed(() => !this.access.canEdit());
  protected readonly heading = computed(() => (this.lookingOnly() && this.recordName()) || this.title());

  readonly saveLabelKey = input('common.save');
  readonly cancelLabelKey = input('common.cancel');

  /**
   * The document as the relationship map names it, once it exists (a new draft has no chain yet).
   * Given both, the header carries the «Mapa de relaciones» action.
   */
  readonly relationshipMapType = input<string | null>(null);
  readonly relationshipMapId = input<string | null | undefined>(null);

  readonly save = output<void>();
  /**
   * Abandoning the draft.
   *
   * Named `cancelled` and not `cancel`: `cancel` IS a DOM event — a `<dialog>` dismissed with
   * Escape and a file picker closed with no selection both fire one, and it bubbles. A page
   * binding `(cancel)` on the shell would have been called by a native event from any such element
   * inside it, and would have thrown the user's draft away because they closed a file dialog.
   */
  readonly cancelled = output<void>();
  /**
   * El resumen pide el foco para un campo.
   *
   * El armazón ya intenta encontrarlo él mismo (ver `focusProblem`), así que la página solo escucha
   * esto cuando necesita hacer algo más — abrir la pestaña que contiene el campo, por ejemplo.
   */
  readonly focusField = output<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly BackIcon = ArrowLeft;
  protected readonly AlertIcon = AlertTriangle;
  protected readonly CheckIcon = Check;
  protected readonly SavingIcon = Loader;

  /**
   * Qué dice el indicador de estado.
   *
   * `saved` solo después de haber estado sucio: decir «Guardado» a un formulario recién abierto
   * que nadie ha tocado es una afirmación vacía que enseña al usuario a no leer el indicador.
   */
  protected readonly status = computed<'saving' | 'dirty' | 'clean'>(() => {
    if (this.saving()) return 'saving';
    if (this.dirty()) return 'dirty';
    return 'clean';
  });

  /**
   * Un envío ya salió y todavía no se sabe en qué quedó.
   *
   * `saving` llega como `input`, y un `input` se propaga en la detección de cambios, no en el acto.
   * Tres clics dentro de la MISMA tarea —un doble clic rápido, un ratón que rebota, un script—
   * ocurren todos antes de que la página pueda decir «estoy guardando», así que los tres veían
   * `saving() === false` y los tres salían. Medido: tres peticiones, dos respondidas «ya existe un
   * registro con esos datos» sobre el registro que el propio usuario acababa de crear.
   *
   * Este pestillo se echa en el mismo instante del envío, sin esperar a nadie.
   */
  private readonly submitted = signal(false);

  /**
   * El botón de guardar NO se deshabilita cuando el formulario es inválido.
   *
   * Un botón gris no dice qué falta: el usuario repasa el formulario buscando el campo culpable,
   * que suele estar fuera de la pantalla. Pulsar y recibir el resumen —con enlaces a los campos—
   * responde la pregunta en un clic. Solo se bloquea mientras se guarda, que es lo único que un
   * segundo clic puede estropear de verdad. Donde no hay nada que guardar no hay botón, y tampoco
   * envía: Intro en un campo pasa por aquí igual que el clic.
   */
  protected readonly canSubmit = computed(() => !this.saving() && !this.submitted() && !this.locked());

  /**
   * Llevar el foco al campo que el resumen nombra.
   *
   * Lo hace el armazón y no cada página porque es la misma búsqueda diecinueve veces, y porque una
   * página que se olvidara de conectarlo dejaría un enlace que no hace nada — peor que no ofrecerlo.
   *
   * Dos formas de encontrarlo, en orden: por `id`, y si no, por `formControlName`. La segunda
   * cubre los formularios escritos como `<label><span>…</span><input formControlName="x"></label>`,
   * que no ponen `id` porque la asociación es implícita. Del identificador de un control anidado
   * —`lines.1.price`— se usa el último segmento, que es como se llama el control dentro de su fila.
   */
  protected focusProblem(fieldId: string): void {
    this.focusField.emit(fieldId);

    const root = this.host.nativeElement;
    const leaf = fieldId.split('.').pop() ?? fieldId;
    //  Comparación por propiedad en vez de un selector construido con el identificador: un `id`
    //  con un punto —`lines.1.price`— no es un selector válido, y `CSS.escape` no existe en todos
    //  los entornos.
    const byId = Array.from(root.querySelectorAll<HTMLElement>('[id]')).find(
      (element) => element.id === fieldId,
    );
    const byControl = Array.from(
      root.querySelectorAll<HTMLElement>('[formControlName]'),
    ).find((element) => element.getAttribute('formControlName') === leaf);
    const target = byId ?? byControl;

    if (!target) return;
    //  `scrollIntoView` no existe en todos los entornos —jsdom entre ellos— y una excepción aquí
    //  se llevaría por delante el foco, que es lo único que de verdad importa de este método.
    target.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    target.focus();
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (!this.canSubmit()) return;

    this.submitted.set(true);
    this.save.emit();

    //  Se suelta tras el siguiente renderizado, que es cuando ya se sabe qué hizo la página: si
    //  arrancó una petición, `saving` ya vale `true` y mantiene el botón bloqueado; si rechazó el
    //  formulario, el botón tiene que volver a funcionar. Dejar el pestillo echado más tiempo
    //  convertiría un fallo de validación en un formulario que no se puede reenviar.
    afterNextRender(() => this.submitted.set(false), { injector: this.injector });
  }
}

/** `expenseAccountId` → `Expense account id`: el último recurso, legible y nunca una clave cruda. */
function humanise(name: string): string {
  const leaf = name.split('.').pop() ?? name;
  const words = leaf.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}
