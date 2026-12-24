import { ChangeDetectionStrategy, Component, TemplateRef, computed, input, output } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { LucideAngularModule, CheckCircle } from 'lucide-angular';
import { injectMissingReads } from '../../../core/http/reads/window-surface';
import type { InboxItem, InboxSection } from '../../../core/inbox/inbox-item';
import { VxErrorStateComponent } from '../feedback/error-state.component';
import { VxUnknownStateComponent } from '../feedback/unknown-state.component';
import { InboxListComponent } from './inbox-list.component';

export type { InboxAction, InboxItem, InboxSection } from '../../../core/inbox/inbox-item';

/**
 * El gesto INBOX: qué te toca, ordenado por lo que bloquea.
 *
 * ## Por qué secciones y no pestañas
 *
 * Las dos pantallas que este armazón sustituye estaban organizadas en pestañas —Tareas,
 * Aprobaciones, Avisos, Seguridad en una; Facturas, Gastos, Órdenes en la otra—, y una bandeja con
 * pestañas obliga a mirar en cuatro sitios para saber si has terminado. Que es exactamente la
 * pregunta que una bandeja existe para responder.
 *
 * Aquí todo está en un solo recorrido. Los tramos vacíos no desaparecen: se encogen a una línea
 * que dice que ese está al día, porque «no hay nada» también es una respuesta y esconderla obliga a
 * comprobarlo por otro camino.
 *
 * ## Por qué la acción viaja en una plantilla
 *
 * Aprobar y rechazar no son navegación: resuelven el elemento sin salir de la bandeja, y la acción
 * que lo resuelve depende de qué sea. El armazón se queda con la anatomía —qué es, por qué está
 * aquí, desde cuándo, y qué se puede hacer con ello— y la página aporta el botón, con el elemento
 * como contexto.
 */
@Component({
  selector: 'vx-inbox-shell',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule, InboxListComponent, VxErrorStateComponent, VxUnknownStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './inbox-shell.component.html',
  styleUrls: ['./inbox-shell.component.scss'],
})
export class InboxShellComponent {
  readonly titleKey = input.required<string>();
  readonly subtitleKey = input<string | null>(null);

  readonly sections = input.required<InboxSection[]>();

  readonly loading = input(false);
  /** Clave i18n o mensaje ya localizado; ver `ListShellComponent.error`. */
  readonly error = input<string | null>(null);

  /** Plantilla de las acciones de un elemento. Recibe el `InboxItem` como `$implicit`. */
  readonly itemActions = input<TemplateRef<{ $implicit: InboxItem }> | null>(null);

  readonly reload = output<void>();

  private readonly reads = injectMissingReads();

  protected readonly ClearIcon = CheckCircle;

  protected readonly SKELETON = [1, 2, 3, 4] as const;

  /** Cuántas cosas esperan en total. Es el número que responde «¿he terminado?». */
  protected readonly pending = computed(() =>
    this.sections().reduce((total, section) => total + this.countOf(section), 0),
  );

  protected countOf(section: InboxSection): number {
    return section.total ?? section.items.length;
  }

  protected readonly state = computed<'loading' | 'error' | 'unknown' | 'clear' | 'content'>(() => {
    if (this.loading()) return 'loading';
    if (this.error()) return 'error';
    // «Todo al día» es la respuesta buena, y solo se da cuando se sabe (V-22).
    if (this.pending() === 0 && !this.sections().some((section) => section.incomplete)) return this.reads.some() ? 'unknown' : 'clear';
    return 'content';
  });
}
